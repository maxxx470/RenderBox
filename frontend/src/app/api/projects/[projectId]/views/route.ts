// POST /api/projects/[projectId]/views — « Vues » (owner, 2026-12-10): a
// close-up, another angle, the client pack (5 images), one object on a
// transparent ground, or the image split into layers, from any image of the
// project. See generation/views.ts.
//
// Same guard rail as enhance/route.ts: CSRF, owner check, the whole price
// debited before any engine call, and whatever was not made and stored given
// back. Always on Nano Banana 3, so the client sends no engine.
export const runtime = 'nodejs';
// The images of a pack are made side by side; the slowest call is bounded by
// LONG_DEADLINE_MS (240 s), the storage fits in what is left.
export const maxDuration = 300;

import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import sharp from 'sharp';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { log } from '@/lib/server/observability/log';
import { assertProjectOwner, ProjectNotFoundError } from '@/lib/server/idor/assert-project-owner';
import { enforceGenerationRateLimit } from '@/lib/server/middleware/rate-limit-generation';
import {
  creditRefusalResponse,
  debitCredits,
  refundCredits,
} from '@/lib/server/generation/tier-quota';
import {
  EngineTimeoutError,
  generateRender,
  isEngineConfigured,
  resolveEngineVersion,
  type ReferenceImage,
} from '@/lib/server/generation/engines';
import { isKieConfigured } from '@/lib/server/generation/engines/kie';
import {
  asPngOrJpeg,
  LAYERS_VERSION,
  splitIntoLayers,
} from '@/lib/server/generation/engines/layers';
import { drawMarkedImage } from '@/lib/server/generation/marked-image';
import { RESOLUTION_KEYS } from '@/lib/server/generation/resolutions';
import {
  anglePrompt,
  closeupPrompt,
  cutoutPrompt,
  layersPrompt,
  packPrompt,
} from '@/lib/server/generation/view-prompts';
import {
  ANGLE_KEYS,
  closeupFrame,
  DEFAULT_LAYER_COUNT,
  PACK_SHOTS,
  viewCount,
  VIEW_KINDS,
  viewPrice,
  VIEWS_ENGINE,
  viewSize,
  ZOOM_KEYS,
  type PackShot,
  type ViewEditType,
  type ZoomKey,
} from '@/lib/server/generation/views';
import { checkImageFile } from '@/lib/server/upload/check-image-file';
import { uploadBuffer } from '@/lib/server/upload/vercel-blob-client';

const Percent = z.coerce.number().min(0).max(100);

const Fields = z
  .object({
    sourceNodeId: z.string().min(1),
    kind: z.enum(VIEW_KINDS),
    resolution: z.enum(RESOLUTION_KEYS).default('1k'),
    instruction: z.string().trim().max(1000).default(''),
    x: Percent.optional(),
    y: Percent.optional(),
    zoom: z.enum(ZOOM_KEYS).default('medium'),
    angle: z.enum(ANGLE_KEYS).default('front'),
    layers: z.coerce.number().int().min(3).max(6).default(DEFAULT_LAYER_COUNT),
  })
  .refine((v) => (v.x === undefined) === (v.y === undefined), {
    message: 'x and y go together',
    path: ['x'],
  })
  .refine((v) => v.kind !== 'closeup' || v.x !== undefined, {
    message: 'a point is required for a close-up',
    path: ['x'],
  })
  .refine((v) => v.kind !== 'cutout' || v.x !== undefined || v.instruction.length > 0, {
    message: 'a point or a description is required',
    path: ['instruction'],
  });

interface MadeImage {
  imageBuffer: Buffer;
  mimeType: string;
  editType: ViewEditType;
  prompt: string;
  engineVersion?: string | undefined;
  providerCredits?: number | undefined;
}

const PACK_EDIT_TYPE: Record<PackShot, ViewEditType> = {
  day: 'view_day',
  night: 'view_night',
  angle: 'view_angle',
  closeup_entrance: 'view_closeup',
  closeup_detail: 'view_closeup',
};

/** The detail under the frame, upright, large enough for the engine to read. */
async function cropDetail(
  source: Buffer,
  point: { x: number; y: number },
  zoom: ZoomKey,
): Promise<ReferenceImage> {
  const { data, info } = await sharp(source)
    .rotate()
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 95 })
    .toBuffer({ resolveWithObject: true });
  const frame = closeupFrame(point, zoom);
  const width = Math.max(1, Math.floor((frame.size / 100) * info.width));
  const height = Math.max(1, Math.floor((frame.size / 100) * info.height));
  const left = Math.min(info.width - width, Math.round((frame.left / 100) * info.width));
  const top = Math.min(info.height - height, Math.round((frame.top / 100) * info.height));
  let detail = sharp(data).extract({ left, top, width, height });
  if (Math.max(width, height) < 1280) {
    detail = detail.resize(1280, 1280, { fit: 'inside', kernel: 'lanczos3' });
  }
  return { buffer: await detail.jpeg({ quality: 94 }).toBuffer(), mimeType: 'image/jpeg' };
}

/** A PNG that really has a see-through ground, cut to the object. */
async function trimCutout(buffer: Buffer): Promise<Buffer> {
  const stats = await sharp(buffer).stats();
  if (stats.isOpaque) throw new Error('cutout: the image came back without transparency');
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

    const form = await req.formData().catch(() => null);
    const text = (key: string) => {
      const v = form?.get(key);
      return typeof v === 'string' && v !== '' ? v : undefined;
    };
    const parsed = Fields.safeParse(
      Object.fromEntries(Object.keys(Fields.shape).map((key) => [key, text(key)])),
    );
    if (!form || !parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error?.issues ?? [] },
        { status: 400, headers },
      );
    }
    const { sourceNodeId, kind, instruction, zoom, angle, layers } = parsed.data;
    const point =
      parsed.data.x !== undefined && parsed.data.y !== undefined
        ? { x: parsed.data.x, y: parsed.data.y }
        : null;
    const resolution = viewSize(kind, parsed.data.resolution);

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
    // The transparent ground, the layers and 8K only exist through Kie.
    const kieOnly = kind === 'cutout' || kind === 'layers' || resolution === '8k';
    if (kieOnly ? !isKieConfigured() : !isEngineConfigured(VIEWS_ENGINE)) {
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

    const count = viewCount(kind, layers);
    const cost = viewPrice(kind, resolution, layers);
    const debit = await debitCredits(prisma, auth.user.sub, cost);
    if (!debit.ok) return creditRefusalResponse(debit, cost, ctx.requestId);

    let owed = cost;
    try {
      const limited = await enforceGenerationRateLimit(auth.user.sub, count);
      if (limited) return limited;

      // « Changer d'angle » may bring a photo or a plan of that side, private
      // to the account like Ajouter's reference.
      const sideFile = kind === 'angle' ? form.get('sideImage') : null;
      let side: ReferenceImage | null = null;
      if (sideFile instanceof File) {
        const checked = await checkImageFile(
          sideFile,
          ctx.requestId,
          'Side image',
          'send-unmoderated',
        );
        if (!checked.ok) return checked.res;
        side = { buffer: checked.buffer, mimeType: checked.mimeType };
      }

      const sourceRes = await fetch(source.blobUrl);
      if (!sourceRes.ok) {
        return NextResponse.json(
          { code: 'SOURCE_IMAGE_FETCH_FAILED', message: 'Could not read the source image' },
          { status: 502, headers },
        );
      }
      const whole: ReferenceImage = {
        buffer: Buffer.from(await sourceRes.arrayBuffer()),
        mimeType: source.mimeType,
      };
      const version = resolveEngineVersion(VIEWS_ENGINE);

      const render = async (
        editType: ViewEditType,
        prompt: string,
        image: ReferenceImage,
        references: ReferenceImage[] = [],
        background?: 'transparent',
      ): Promise<MadeImage> => {
        const out = await generateRender(VIEWS_ENGINE, {
          sourceImageBuffer: image.buffer,
          sourceMimeType: image.mimeType,
          prompt,
          resolution,
          ...(references.length > 0 ? { referenceImages: references } : {}),
          ...(background ? { background } : {}),
          ...(version ? { version } : {}),
        });
        return { ...out, editType, prompt };
      };

      const make = async (): Promise<PromiseSettledResult<MadeImage>[]> => {
        switch (kind) {
          case 'closeup': {
            const detail = await cropDetail(whole.buffer, point!, zoom);
            return Promise.allSettled([
              render('view_closeup', closeupPrompt(instruction), detail, [whole]),
            ]);
          }
          case 'angle':
            return Promise.allSettled([
              render(
                'view_angle',
                anglePrompt({ angle, withSide: side !== null, instruction }),
                whole,
                side ? [side] : [],
              ),
            ]);
          case 'pack':
            return Promise.allSettled(
              PACK_SHOTS.map((shot) =>
                render(PACK_EDIT_TYPE[shot], packPrompt(shot, instruction), whole),
              ),
            );
          case 'cutout': {
            const marked = point ? await drawMarkedImage(whole.buffer, [point]) : null;
            // Without its marker a point says nothing the prompt could use.
            if (!marked && !instruction) throw new Error('cutout: the marker could not be drawn');
            const image = await asPngOrJpeg(whole.buffer, whole.mimeType);
            return Promise.allSettled([
              render(
                'view_cutout',
                cutoutPrompt({ marked: marked !== null, instruction }),
                image,
                marked ? [marked] : [],
                'transparent',
              ).then(async (out) => ({
                ...out,
                imageBuffer: await trimCutout(out.imageBuffer),
                mimeType: 'image/png',
              })),
            ]);
          }
          case 'layers': {
            const prompt = layersPrompt(instruction);
            const split = await splitIntoLayers({
              source: whole.buffer,
              mimeType: whole.mimeType,
              prompt,
              count: layers,
              resolution,
            });
            return split.images.map((image, i) => ({
              status: 'fulfilled' as const,
              value: {
                ...image,
                editType: i === 0 ? ('view_background' as const) : ('view_layer' as const),
                prompt,
                engineVersion: LAYERS_VERSION,
                providerCredits: split.creditsPerImage,
              },
            }));
          }
        }
      };

      const settled = await make().catch((reason: unknown): PromiseSettledResult<MadeImage>[] => [
        { status: 'rejected', reason },
      ]);
      const made = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      for (const r of settled) {
        if (r.status === 'rejected')
          log.warn('views: an image failed', { kind, err: String(r.reason) });
      }
      if (made.length === 0) {
        const timedOut = settled.every(
          (r) => r.status === 'rejected' && r.reason instanceof EngineTimeoutError,
        );
        return timedOut
          ? NextResponse.json(
              { code: 'GENERATION_TIMEOUT', message: 'Generation timed out' },
              { status: 504, headers },
            )
          : NextResponse.json(
              { code: 'GENERATION_FAILED', message: 'Generation failed' },
              { status: 502, headers },
            );
      }

      const materials = await prisma.material.findMany({
        where: { projectId },
        select: { face: true, valeur: true, source: true, confidence: true },
      });
      const uploads = await Promise.allSettled(
        made.map((image) =>
          uploadBuffer(
            `renderbox/${auth.user.sub}/${projectId}/${randomUUID()}`,
            image.imageBuffer,
            image.mimeType,
          ),
        ),
      );

      // One after the other, so the gallery keeps the order of the pack.
      const nodes: { id: string; editType: ViewEditType }[] = [];
      for (const [i, image] of made.entries()) {
        const upload = uploads[i]!;
        if (upload.status === 'rejected') {
          log.warn('views: an image failed to upload (skipped)', { err: String(upload.reason) });
          continue;
        }
        const id = await prisma.$transaction(async (tx) => {
          const node = await tx.renderNode.create({
            data: {
              projectId,
              parentId: source.id,
              kind: 'GENERATED',
              blobUrl: upload.value.blobUrl,
              mimeType: image.mimeType,
              sizeBytes: upload.value.bytes,
              engine: VIEWS_ENGINE,
              engineVersion: image.engineVersion ?? null,
              providerCredits: image.providerCredits ?? null,
              editType: image.editType,
            },
            select: { id: true },
          });
          await tx.generation.create({
            data: {
              nodeId: node.id,
              engine: VIEWS_ENGINE,
              prompt: image.prompt,
              materialsSnapshot: materials,
            },
          });
          return node.id;
        });
        nodes.push({ id, editType: image.editType });
        // Stored: that image is paid for, whatever happens to the next ones.
        owed = (cost / count) * (count - nodes.length);
      }
      if (nodes.length === 0) {
        return NextResponse.json(
          { code: 'UPLOAD_FAILED', message: 'Storage write failed' },
          { status: 502, headers },
        );
      }

      return NextResponse.json(
        { nodes, requestedCount: count, creditsBalance: debit.balance + owed },
        { status: 201, headers },
      );
    } finally {
      if (owed > 0) await refundCredits(prisma, auth.user.sub, owed);
    }
  });
}
