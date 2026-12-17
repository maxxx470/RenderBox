// POST /api/projects/[projectId]/extract — « Fond transparent » and
// « Calques » under a finished render (owner, 2026-12-11). See
// generation/extract.ts.
//
// Same guard rail as enhance/route.ts: CSRF, owner check, the whole price
// debited before any engine call, and whatever was not made and stored given
// back. Always Nano Banana 3 through Kie: the only engine that does either.
export const runtime = 'nodejs';
// The layers can take up to LONG_DEADLINE_MS (240 s); the storage fits after.
export const maxDuration = 300;

import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import sharp from 'sharp';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { isStockEmpty, serviceBusyResponse } from '@/lib/server/generation/service-busy';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { log } from '@/lib/server/observability/log';
import { assertProjectOwner, ProjectNotFoundError } from '@/lib/server/idor/assert-project-owner';
import {
  enforceGenerationRateLimit,
  releaseGenerationUnits,
} from '@/lib/server/middleware/rate-limit-generation';
import { ProjectGoneError, storeRender } from '@/lib/server/generation/store-render';
import {
  creditRefusalResponse,
  debitCredits,
  refundCredits,
} from '@/lib/server/generation/tier-quota';
import { EngineTimeoutError, generateRender } from '@/lib/server/generation/engines';
import { isKieConfigured } from '@/lib/server/generation/engines/kie';
import {
  asPngOrJpeg,
  LAYERS_VERSION,
  splitIntoLayers,
} from '@/lib/server/generation/engines/layers';
import { cutoutPrompt, layersPrompt } from '@/lib/server/generation/extract-prompts';
import {
  EXTRACT_KINDS,
  EXTRACT_SIZE,
  extractCount,
  extractPrice,
  LAYER_COUNT,
  type ExtractEditType,
} from '@/lib/server/generation/extract';
import { uploadBuffer, readableUrl } from '@/lib/server/upload/vercel-blob-client';

const Body = z.object({
  sourceNodeId: z.string().min(1),
  kind: z.enum(EXTRACT_KINDS),
  instruction: z.string().trim().max(1000).default(''),
});

interface MadeImage {
  imageBuffer: Buffer;
  mimeType: string;
  editType: ExtractEditType;
  prompt: string;
  engineVersion?: string | undefined;
  providerCredits?: number | undefined;
}

/** Kie made and billed an image, but with no see-through ground: refunded, as
 *  the customer gets nothing, yet counted in the day's attempts. */
class OpaqueCutoutError extends Error {
  constructor() {
    super('cutout: the image came back without transparency');
  }
}

/** A PNG that really has a see-through ground, cut to the object. */
async function trimCutout(buffer: Buffer): Promise<Buffer> {
  const stats = await sharp(buffer).stats();
  if (stats.isOpaque) throw new OpaqueCutoutError();
  return sharp(buffer)
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 5 })
    .png()
    .toBuffer()
    .catch(() => buffer);
}

export async function POST(
  req: NextRequest,
  ctx0: { params: Promise<{ projectId: string }> },
): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };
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
          { status: 404, headers },
        );
      }
      throw e;
    }

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error.issues },
        { status: 400, headers },
      );
    }
    const { sourceNodeId, kind, instruction } = parsed.data;

    const source = await prisma.renderNode.findUnique({
      where: { id: sourceNodeId },
      select: { id: true, projectId: true, blobUrl: true, mimeType: true },
    });
    if (!source || source.projectId !== projectId) {
      return NextResponse.json(
        { error: 'SOURCE_NODE_NOT_FOUND', message: 'Source render node not found in this project' },
        { status: 404, headers },
      );
    }
    if (!isKieConfigured()) {
      return NextResponse.json(
        { code: 'AI_ENGINE_NOT_CONFIGURED', message: 'AI generation is not configured' },
        { status: 503, headers },
      );
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json(
        { code: 'STORAGE_NOT_CONFIGURED', message: 'Storage not configured' },
        { status: 503, headers },
      );
    }

    const count = extractCount(kind);
    const cost = extractPrice(kind);
    const debit = await debitCredits(prisma, auth.user.sub, cost);
    if (!debit.ok) return creditRefusalResponse(debit, cost, ctx.requestId);

    let owed = cost;
    try {
      const limited = await enforceGenerationRateLimit(auth.user.sub, count);
      if (limited) return limited;

      const sourceRes = await fetch(await readableUrl(source.blobUrl));
      if (!sourceRes.ok) {
        return NextResponse.json(
          { code: 'SOURCE_IMAGE_FETCH_FAILED', message: 'Could not read the source image' },
          { status: 502, headers },
        );
      }
      const whole = await asPngOrJpeg(Buffer.from(await sourceRes.arrayBuffer()), source.mimeType);

      const make = async (): Promise<MadeImage[]> => {
        if (kind === 'cutout') {
          const prompt = cutoutPrompt(instruction);
          const out = await generateRender('nanobanana', {
            sourceImageBuffer: whole.buffer,
            sourceMimeType: whole.mimeType,
            prompt,
            resolution: EXTRACT_SIZE,
            background: 'transparent',
            version: 'visio-nb3',
          });
          return [
            {
              imageBuffer: await trimCutout(out.imageBuffer),
              mimeType: 'image/png',
              editType: 'view_cutout',
              prompt,
              engineVersion: out.engineVersion,
              providerCredits: out.providerCredits,
            },
          ];
        }
        const prompt = layersPrompt(instruction);
        const split = await splitIntoLayers({
          source: whole.buffer,
          mimeType: whole.mimeType,
          prompt,
          count: LAYER_COUNT,
          resolution: EXTRACT_SIZE,
        });
        return split.images.map((image, i) => ({
          ...image,
          editType: i === 0 ? 'view_background' : 'view_layer',
          prompt,
          engineVersion: LAYERS_VERSION,
          providerCredits: split.creditsPerImage,
        }));
      };

      let made: MadeImage[];
      try {
        made = await make();
      } catch (err) {
        log.warn('extract: failed', { kind, err: String(err) });
        if (!(err instanceof EngineTimeoutError) && !(err instanceof OpaqueCutoutError)) {
          await releaseGenerationUnits(auth.user.sub, count);
        }
        if (isStockEmpty(err)) {
          return serviceBusyResponse(prisma, {
            userId: auth.user.sub,
            needed: cost,
            requestId: ctx.requestId,
          });
        }
        return err instanceof EngineTimeoutError
          ? NextResponse.json(
              { code: 'GENERATION_TIMEOUT', message: 'Generation timed out' },
              { status: 504, headers },
            )
          : NextResponse.json(
              { code: 'GENERATION_FAILED', message: 'Generation failed' },
              { status: 502, headers },
            );
      }

      const uploads = await Promise.allSettled(
        made.map((image) =>
          uploadBuffer(
            `renderbox/${auth.user.sub}/${projectId}/${randomUUID()}`,
            image.imageBuffer,
            image.mimeType,
          ),
        ),
      );

      // One after the other, so the gallery keeps the order of the layers.
      const nodes: { id: string; editType: ExtractEditType; mimeType: string }[] = [];
      for (const [i, image] of made.entries()) {
        const upload = uploads[i]!;
        if (upload.status === 'rejected') {
          log.warn('extract: an image failed to upload (skipped)', { err: String(upload.reason) });
          continue;
        }
        let id: string;
        try {
          id = await storeRender(
            prisma,
            {
              projectId,
              parentId: source.id,
              kind: 'GENERATED',
              blobUrl: upload.value.blobUrl,
              mimeType: image.mimeType,
              sizeBytes: upload.value.bytes,
              engine: 'nanobanana',
              engineVersion: image.engineVersion ?? null,
              providerCredits: image.providerCredits ?? null,
              editType: image.editType,
            },
            {
              engine: 'nanobanana',
              prompt: image.prompt,
              materialsSnapshot: [],
            },
          );
        } catch (err) {
          if (err instanceof ProjectGoneError) {
            // Made and billed, then thrown away by its owner: not refunded.
            owed = 0;
            return NextResponse.json(
              { error: 'PROJECT_NOT_FOUND', message: 'The project was deleted during the render' },
              { status: 404, headers },
            );
          }
          throw err;
        }
        nodes.push({ id, editType: image.editType, mimeType: image.mimeType });
        // Stored: that image is paid for, whatever happens to the next ones.
        owed = Math.max(0, cost - (cost / count) * nodes.length);
      }
      if (nodes.length === 0) {
        return NextResponse.json(
          { code: 'UPLOAD_FAILED', message: 'Storage write failed' },
          { status: 502, headers },
        );
      }

      return NextResponse.json(
        { nodes, creditsBalance: debit.balance + owed },
        { status: 201, headers },
      );
    } finally {
      if (owed > 0) await refundCredits(prisma, auth.user.sub, owed);
    }
  });
}
