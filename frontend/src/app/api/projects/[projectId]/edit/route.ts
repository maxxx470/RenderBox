// POST /api/projects/[projectId]/edit — Phase 5 advanced editing: add an
// element (with a reference image), retouch a specific zone, or — since
// 2026-10-06 — "annotate": point-and-comment edits (several numbered points,
// one comment each, see generation/annotations.ts), on any RenderNode of the
// project, producing 1-4 sibling variant nodes.
//
// Since 2026-10-06 the source may also be an UPLOADED photo (owner: Commenter
// and Ajouter must work on an image just pinned in the command bar, not only
// on a finished render). A photo has no ambiance, so none is applied: the
// edit changes what was asked and keeps the photo's own light.
//
// Annotate always runs on gpt-image whatever engine the client sends, and
// re-reads the materials from the result: a comment usually changes one.
//
// Multipart (not JSON) because "add_element" needs a file upload alongside
// the other fields — mirrors upload/route.ts's formData() handling. Annotate
// may also carry `markedImage`: the render with its numbered markers drawn
// on, made in the browser, validated and moderated like any upload.
export const runtime = 'nodejs';
// The variants run side by side, each engine call within ENGINE_DEADLINE_MS
// (180 s); the uploads and the rest fit in what is left. 300 s is the
// ceiling on Vercel Hobby with Fluid compute (checked 2026-10-11).
export const maxDuration = 300;

import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { isStockEmpty, serviceBusyResponse } from '@/lib/server/generation/service-busy';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { assertProjectOwner, ProjectNotFoundError } from '@/lib/server/idor/assert-project-owner';
import {
  enforceGenerationRateLimit,
  releaseGenerationUnits,
} from '@/lib/server/middleware/rate-limit-generation';
import { ProjectGoneError, storeRender } from '@/lib/server/generation/store-render';
import {
  creditRefusalResponse,
  debitCredits,
  priceNotVerifiedResponse,
  refundCredits,
} from '@/lib/server/generation/tier-quota';
import { requestPrice } from '@/lib/provider-cost';
import {
  generateRender,
  isEngineConfigured,
  EngineNotConfiguredError,
  EngineTimeoutError,
  ENGINE_NAMES,
  resolveEngineVersion,
  type GenerateRenderOutput,
} from '@/lib/server/generation/engines';
import { ENGINE_VERSION_KEYS } from '@/lib/server/generation/engine-versions';
import { uploadBuffer, readableUrl } from '@/lib/server/upload/vercel-blob-client';
import { checkImageFile } from '@/lib/server/upload/check-image-file';
import { buildRenderTree } from '@/lib/server/render-tree';
import { ZoneSchema } from '@/lib/server/generation/describe-zone';
import {
  buildAddElementPrompt,
  buildAnnotationPrompt,
  buildZonePrompt,
} from '@/lib/server/generation/edit-prompts';
import { log } from '@/lib/server/observability/log';
import { isPresetKey } from '@/lib/server/generation/presets';
import { AnnotationsSchema, MAX_ANNOTATION_PHOTOS } from '@/lib/server/generation/annotations';
import { drawMarkedImage } from '@/lib/server/generation/marked-image';
import { RATIO_KEYS } from '@/lib/server/generation/ratios';
import { RESOLUTION_KEYS } from '@/lib/server/generation/resolutions';
import { detectAndMergeMaterials } from '@/lib/server/materials/detect-and-merge';
import { loadPromptMaterials, toPromptEntries } from '@/lib/server/materials/node-materials';
import type { ResolvedMaterial } from '@/lib/server/materials/resolve';

/** Ajouter with its elements placed on the image. */
const isPointed = (v: { editType: string; annotations?: unknown }) =>
  v.editType === 'add_element' && v.annotations !== undefined;

const FieldsSchema = z
  .object({
    sourceNodeId: z.string().min(1),
    editType: z.enum(['add_element', 'targeted_retouch', 'annotate']),
    // Optional once points are placed (annotate, and Ajouter since
    // 2026-12-10): they carry the instructions, this is an overall note.
    instruction: z.string().trim().max(2000).default(''),
    variantCount: z.coerce.number().int().min(1).max(4),
    engine: z.enum(ENGINE_NAMES),
    zone: ZoneSchema.optional(),
    annotations: AnnotationsSchema.optional(),
    // Every ratio and size on both engines (2026-10-08) — see output-shape.ts.
    ratio: z.enum(RATIO_KEYS).default('auto'),
    resolution: z.enum(RESOLUTION_KEYS).default('1k'),
    // The engine's version; one of the other engine (annotate forces Pixel
    // IA) is ignored for the engine's default — see resolveEngineVersion.
    version: z.enum(ENGINE_VERSION_KEYS).optional(),
  })
  .refine((v) => v.editType === 'annotate' || v.instruction.length > 0 || isPointed(v), {
    message: 'instruction is required',
    path: ['instruction'],
  })
  .refine((v) => v.editType !== 'targeted_retouch' || v.zone !== undefined, {
    message: 'zone is required for targeted_retouch',
    path: ['zone'],
  })
  .refine((v) => v.editType !== 'annotate' || v.annotations !== undefined, {
    message: 'annotations are required for annotate',
    path: ['annotations'],
  });

export async function POST(
  req: NextRequest,
  ctx0: { params: Promise<{ projectId: string }> },
): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const csrfFail = verifyCsrf(req);
    if (csrfFail) return csrfFail;

    const auth = await requireAuth(req.headers.get('authorization'));
    if (auth instanceof NextResponse) return auth;

    const { projectId } = await ctx0.params;
    try {
      await assertProjectOwner(projectId, auth.user.sub);
    } catch (e) {
      if (e instanceof ProjectNotFoundError) {
        return NextResponse.json(
          { error: 'PROJECT_NOT_FOUND', message: 'Project not found' },
          { status: 404, headers: { 'x-request-id': ctx.requestId } },
        );
      }
      throw e;
    }

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json(
        { code: 'STORAGE_NOT_CONFIGURED', message: 'Storage not configured' },
        { status: 503, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    const form = await req.formData();
    const rawZone = form.get('zone');
    let parsedZone: unknown;
    if (typeof rawZone === 'string' && rawZone.length > 0) {
      try {
        parsedZone = JSON.parse(rawZone);
      } catch {
        return NextResponse.json(
          { error: 'INVALID_ZONE_JSON', message: 'zone must be valid JSON' },
          { status: 400, headers: { 'x-request-id': ctx.requestId } },
        );
      }
    }
    const rawAnnotations = form.get('annotations');
    let parsedAnnotations: unknown;
    if (typeof rawAnnotations === 'string' && rawAnnotations.length > 0) {
      try {
        parsedAnnotations = JSON.parse(rawAnnotations);
      } catch {
        return NextResponse.json(
          { error: 'INVALID_ANNOTATIONS_JSON', message: 'annotations must be valid JSON' },
          { status: 400, headers: { 'x-request-id': ctx.requestId } },
        );
      }
    }

    const parsed = FieldsSchema.safeParse({
      sourceNodeId: form.get('sourceNodeId'),
      editType: form.get('editType'),
      instruction: form.get('instruction') ?? undefined,
      variantCount: form.get('variantCount') ?? '1',
      engine: form.get('engine'),
      zone: parsedZone,
      annotations: parsedAnnotations,
      ratio: form.get('ratio') || undefined,
      resolution: form.get('resolution') || undefined,
      version: form.get('version') || undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error.issues },
        { status: 400, headers: { 'x-request-id': ctx.requestId } },
      );
    }
    const {
      sourceNodeId,
      editType,
      instruction,
      variantCount,
      zone,
      annotations,
      ratio,
      resolution,
    } = parsed.data;
    // Annotate is a gpt-image feature: the client's engine choice does not
    // apply to it (see generation/annotations.ts).
    const engine = parsed.data.engine;
    const version = resolveEngineVersion(engine, parsed.data.version);

    // Ajouter's photo is optional since 2026-12-10 (« ajoute un palmier »
    // needs none).
    const referenceFile = form.get('referenceImage');
    // The photos joined to points: photo0, photo1… without a gap, so a point's
    // `photo` number is its place in the list.
    const photoFiles: File[] = [];
    if (editType !== 'targeted_retouch') {
      for (let i = 0; i < MAX_ANNOTATION_PHOTOS; i++) {
        const file = form.get(`photo${i}`);
        if (!(file instanceof File)) break;
        photoFiles.push(file);
      }
    }
    if (annotations?.some((a) => a.photo !== undefined && a.photo >= photoFiles.length)) {
      return NextResponse.json(
        { error: 'PHOTO_MISSING', message: 'A point names a photo that was not sent' },
        { status: 400, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    const sourceNode = await prisma.renderNode.findUnique({
      where: { id: sourceNodeId },
      select: {
        id: true,
        projectId: true,
        blobUrl: true,
        mimeType: true,
        kind: true,
        preset: true,
      },
    });
    if (!sourceNode || sourceNode.projectId !== projectId) {
      return NextResponse.json(
        { error: 'SOURCE_NODE_NOT_FOUND', message: 'Source render node not found in this project' },
        { status: 404, headers: { 'x-request-id': ctx.requestId } },
      );
    }
    if (!isEngineConfigured(engine)) {
      return NextResponse.json(
        { code: 'AI_ENGINE_NOT_CONFIGURED', message: 'AI generation is not configured' },
        { status: 503, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    // The result still is what its source was (a 3D plan stays a 3D plan):
    // the node keeps the source's ambiance, so the tree names it. The prompt
    // no longer re-sends it (2026-10-19, the owner's prompt audit): an edit
    // keeps the image's own light, on one path whatever the source — see
    // edit-prompts.ts.
    const preset = sourceNode.preset && isPresetKey(sourceNode.preset) ? sourceNode.preset : null;

    // The source image's own materials (étape 3C.3) go into the prompt of an
    // Ajouter or a retouch, to be kept. Commenter sends none and reads none: a
    // comment typically asks for a material to CHANGE. Every variant starts
    // from this one source node, so they share this one list. Read before the
    // credits, the rate limit and the engine; unreadable, the edit stops here
    // rather than run on a partial list or on the project's old sheet.
    let promptMaterials: ResolvedMaterial[] = [];
    if (editType !== 'annotate') {
      try {
        promptMaterials = await loadPromptMaterials(sourceNode.id);
      } catch (e) {
        const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
        log.warn('edit: materials of the source image unavailable', { code });
        return NextResponse.json(
          { error: 'MATERIALS_UNAVAILABLE', message: 'Materials are unavailable, try again' },
          { status: 503, headers: { 'x-request-id': ctx.requestId } },
        );
      }
    }

    // Each variant is a distinct AI call and a distinct image: N variants
    // cost N times one image at the size asked for, priced by the server and
    // debited in full, atomically, before any engine call (tier-quota.ts).
    const cost = requestPrice(engine, resolution, variantCount, version);
    if (cost === null) return priceNotVerifiedResponse(ctx.requestId);
    const debit = await debitCredits(prisma, auth.user.sub, cost);
    if (!debit.ok) return creditRefusalResponse(debit, cost, ctx.requestId);

    // Whatever is still owed back when the request ends: everything until
    // the variants are stored, then the share of those that failed.
    let owed = cost;
    try {
      // Same "charge the full count up front" posture for the hourly cap —
      // never partially (see rate-limit-generation.ts's rollback behavior; on
      // a 429 the credits are refunded below).
      const limited = await enforceGenerationRateLimit(auth.user.sub, variantCount);
      if (limited) return limited;

      // Owner, 2026-10-28: « Ajouter » answered 503 to every request in
      // production, which has no moderation provider — the action was dead.
      // Same rule as the generator's reference images since 2026-10-25: the
      // picture is private to the account and goes through, with its format
      // still checked. A point's photo is the same kind of picture.
      const uploads: { buffer: Buffer; mimeType: string }[] = [];
      const withReference = editType === 'add_element' && referenceFile instanceof File;
      for (const file of [...(withReference ? [referenceFile] : []), ...photoFiles]) {
        const checked = await checkImageFile(
          file,
          ctx.requestId,
          'Reference image',
          'send-unmoderated',
        );
        if (!checked.ok) return checked.res;
        uploads.push({ buffer: checked.buffer, mimeType: checked.mimeType });
      }

      // The project's old sheet, kept whole in Generation.materialsSnapshot (its
      // schema contract); it no longer reaches the prompt.
      const materials = await prisma.material.findMany({
        where: { projectId },
        select: { face: true, valeur: true, source: true, confidence: true },
      });

      const sourceRes = await fetch(await readableUrl(sourceNode.blobUrl));
      if (!sourceRes.ok) {
        return NextResponse.json(
          { code: 'SOURCE_IMAGE_FETCH_FAILED', message: 'Could not read the source image' },
          { status: 502, headers: { 'x-request-id': ctx.requestId } },
        );
      }
      const sourceImageBuffer = Buffer.from(await sourceRes.arrayBuffer());

      const marked =
        annotations && editType !== 'targeted_retouch'
          ? await drawMarkedImage(sourceImageBuffer, annotations)
          : null;
      // The order edit-prompts.ts numbers them in (EditImages).
      const sent = [...(marked ? [marked] : []), ...uploads];
      const referenceImages = sent.length > 0 ? sent : undefined;

      const promptEntries = toPromptEntries(promptMaterials);
      const assembledPrompt =
        editType === 'annotate'
          ? buildAnnotationPrompt({
              engine,
              annotations: annotations!,
              instruction,
              withMarkedImage: marked !== null,
            })
          : editType === 'add_element'
            ? buildAddElementPrompt({
                engine,
                instruction,
                materials: promptEntries,
                annotations,
                images: { marked: marked !== null, reference: withReference },
              })
            : buildZonePrompt({ engine, zone: zone!, instruction, materials: promptEntries });
      const settled = await Promise.allSettled(
        Array.from({ length: variantCount }, () =>
          generateRender(engine, {
            sourceImageBuffer,
            sourceMimeType: sourceNode.mimeType,
            prompt: assembledPrompt,
            referenceImages,
            ...(ratio !== 'auto' ? { aspectRatio: ratio } : {}),
            resolution,
            ...(version ? { version } : {}),
          }),
        ),
      );

      const succeeded: GenerateRenderOutput[] = [];
      for (const r of settled) {
        if (r.status === 'fulfilled') succeeded.push(r.value);
        else if (r.reason instanceof EngineNotConfiguredError) {
          log.warn('edit: engine reported not configured mid-batch', { engine });
        }
      }

      const notMade = settled.filter(
        (r) => r.status === 'rejected' && !(r.reason instanceof EngineTimeoutError),
      ).length;
      await releaseGenerationUnits(auth.user.sub, notMade);

      if (succeeded.length === 0) {
        if (settled.some((r) => r.status === 'rejected' && isStockEmpty(r.reason))) {
          return serviceBusyResponse(prisma, {
            userId: auth.user.sub,
            needed: cost,
            requestId: ctx.requestId,
          });
        }
        // A timeout only when every variant ran out of time; any other failure
        // among them keeps the general answer.
        if (
          settled.every((r) => r.status === 'rejected' && r.reason instanceof EngineTimeoutError)
        ) {
          return NextResponse.json(
            { code: 'GENERATION_TIMEOUT', message: 'Generation timed out' },
            { status: 504, headers: { 'x-request-id': ctx.requestId } },
          );
        }
        return NextResponse.json(
          { code: 'GENERATION_FAILED', message: 'All variant generations failed' },
          { status: 502, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      const createdNodeIds: string[] = [];
      for (const result of succeeded) {
        let uploaded;
        try {
          const pathname = `renderbox/${auth.user.sub}/${projectId}/${randomUUID()}`;
          uploaded = await uploadBuffer(pathname, result.imageBuffer, result.mimeType);
        } catch (e) {
          log.warn('edit: a variant failed to upload (skipped)', { err: String(e) });
          continue;
        }

        try {
          const newNodeId = await storeRender(
            prisma,
            {
              projectId,
              parentId: sourceNodeId,
              kind: 'GENERATED',
              blobUrl: uploaded.blobUrl,
              mimeType: result.mimeType,
              sizeBytes: uploaded.bytes,
              preset,
              engine,
              engineVersion: result.engineVersion ?? null,
              providerCredits: result.providerCredits ?? null,
              editType,
              ...(editType === 'targeted_retouch' ? { editZone: zone! } : {}),
              ...(editType !== 'targeted_retouch' && annotations
                ? { editZone: { annotations } }
                : {}),
            },
            {
              engine,
              preset,
              prompt: assembledPrompt,
              materialsSnapshot: materials,
              // Exactly the materials this variant's prompt lists; [] when none.
              promptMaterials,
            },
          );
          createdNodeIds.push(newNodeId);
        } catch (e) {
          if (e instanceof ProjectGoneError) {
            // Made and billed, then thrown away by its owner: only the
            // variants the engine did not make are given back.
            owed = (cost / variantCount) * (variantCount - succeeded.length);
            return NextResponse.json(
              { error: 'PROJECT_NOT_FOUND', message: 'The project was deleted during the render' },
              { status: 404, headers: { 'x-request-id': ctx.requestId } },
            );
          }
          log.warn('edit: a variant could not be recorded (skipped)', { err: String(e) });
          continue;
        }
        // Stored: that variant is paid for, whatever happens to the next ones.
        owed = (cost / variantCount) * (variantCount - createdNodeIds.length);
      }

      if (createdNodeIds.length === 0) {
        return NextResponse.json(
          { code: 'UPLOAD_FAILED', message: 'Storage write failed for every generated variant' },
          { status: 502, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      // Only the variants ACTUALLY produced + stored are charged — one that
      // failed the engine call or the upload is refunded.
      owed = (cost / variantCount) * (variantCount - createdNodeIds.length);

      // A comment usually changes a material ("façade en bois"), so the
      // project's material memory is re-read from the result, as after a
      // generation. Never fails the edit — the renders are already stored.
      let materialsDetected = false;
      const firstResult = succeeded[0];
      if (editType === 'annotate' && firstResult) {
        try {
          await detectAndMergeMaterials(projectId, firstResult.imageBuffer, firstResult.mimeType);
          materialsDetected = true;
        } catch (e) {
          log.warn('edit: material detection after annotate failed (non-fatal)', {
            err: String(e),
          });
        }
      }

      const nodes = await prisma.renderNode.findMany({
        where: { projectId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          parentId: true,
          kind: true,
          createdAt: true,
          preset: true,
          engine: true,
          engineVersion: true,
        },
      });

      return NextResponse.json(
        {
          tree: buildRenderTree(nodes),
          nodeIds: createdNodeIds,
          requestedCount: variantCount,
          createdCount: createdNodeIds.length,
          materialsDetected,
          creditsBalance: debit.balance + owed,
        },
        { status: 201, headers: { 'x-request-id': ctx.requestId } },
      );
    } finally {
      if (owed > 0) await refundCredits(prisma, auth.user.sub, owed);
    }
  });
}
