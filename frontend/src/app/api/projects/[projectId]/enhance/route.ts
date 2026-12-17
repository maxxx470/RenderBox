// POST /api/projects/[projectId]/enhance — improves an existing image (the
// /app/enhance page) without redesigning it: sharper, better lit, more
// believable materials. Same guard rail as generate/route.ts (CSRF, owner
// check, credits debited before the engine and refunded if no render is
// stored, hourly rate limit); what differs is the prompt — see generation/enhance.ts — and that
// no ambiance preset applies, so the node carries `editType: 'enhance'` and a
// null preset.
//
// The source may be an upload or a previous render: enhancing a render
// RenderBox itself produced is the main use, but an architect's own render
// from another tool is just as valid an input.
//
// Multipart. Three modes since 2026-12-10 (owner: « Plus net », « Plus
// réaliste », « Agrandir en 4K »): the first two run on the chosen engine with
// the user's own words added; the third is the upscaler, at one price, with no
// engine, ratio or size. Only the source image is ever sent (D8).
export const runtime = 'nodejs';
// The engine call may take up to ENGINE_DEADLINE_MS (180 s); the rest of the
// request fits in what is left. 300 s is the ceiling on Vercel Hobby with
// Fluid compute (checked 2026-10-11).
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
import { requestPrice, UPSCALE_COST } from '@/lib/provider-cost';
import {
  generateRender,
  isEngineConfigured,
  EngineNotConfiguredError,
  EngineTimeoutError,
  ENGINE_NAMES,
  resolveEngineVersion,
} from '@/lib/server/generation/engines';
import { ENGINE_VERSION_KEYS, ENGINE_VERSIONS } from '@/lib/server/generation/engine-versions';
import {
  StorageNotConfiguredError,
  uploadBuffer,
  readableUrl,
} from '@/lib/server/upload/vercel-blob-client';
import { DEFAULT_ENHANCE_MODE, ENHANCE_MODES } from '@/lib/server/generation/enhance';
import { isKieConfigured } from '@/lib/server/generation/engines/kie';
import { UPSCALE_VERSION, upscaleImage } from '@/lib/server/generation/engines/upscale';
import { enhancePrompt } from '@/lib/server/generation/spec-prompts';
import { RATIO_KEYS } from '@/lib/server/generation/ratios';
import { RESOLUTION_KEYS } from '@/lib/server/generation/resolutions';

const Fields = z
  .object({
    sourceNodeId: z.string().min(1),
    engine: z.enum(ENGINE_NAMES),
    mode: z.enum(ENHANCE_MODES).default(DEFAULT_ENHANCE_MODE),
    instruction: z.string().trim().max(2000).optional(),
    ratio: z.enum(RATIO_KEYS).default('auto'),
    resolution: z.enum(RESOLUTION_KEYS).default('1k'),
    // The engine's version (engine-versions.ts); absent: the engine's default.
    version: z.enum(ENGINE_VERSION_KEYS).optional(),
  })
  .refine((v) => !v.version || ENGINE_VERSIONS[v.version].engine === v.engine, {
    message: 'version does not belong to engine',
    path: ['version'],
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

    const form = await req.formData().catch(() => null);
    if (!form) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', message: 'multipart form expected' },
        { status: 400, headers: { 'x-request-id': ctx.requestId } },
      );
    }
    const text = (key: string) => {
      const v = form.get(key);
      return typeof v === 'string' && v !== '' ? v : undefined;
    };
    const parsed = Fields.safeParse({
      sourceNodeId: text('sourceNodeId'),
      engine: text('engine'),
      mode: text('mode'),
      instruction: text('instruction'),
      ratio: text('ratio'),
      resolution: text('resolution'),
      version: text('version'),
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error.issues },
        { status: 400, headers: { 'x-request-id': ctx.requestId } },
      );
    }
    const { sourceNodeId, engine, mode, instruction, ratio, resolution } = parsed.data;
    const version = resolveEngineVersion(engine, parsed.data.version);

    // No reference image of any kind reaches the engine (D8): refused, not
    // silently dropped, so a stale client learns it at once.
    for (const [key, value] of form.entries()) {
      if (key.startsWith('ref_') && value instanceof File) {
        return NextResponse.json(
          { error: 'REFERENCES_NOT_ACCEPTED', message: 'Only the source image is sent' },
          { status: 400, headers: { 'x-request-id': ctx.requestId } },
        );
      }
    }

    // One image at the size asked for, priced by the server, debited
    // atomically before the engine call — see generate/route.ts.
    const cost = mode === 'upscale' ? UPSCALE_COST : requestPrice(engine, resolution, 1, version);
    if (cost === null) return priceNotVerifiedResponse(ctx.requestId);
    const debit = await debitCredits(prisma, auth.user.sub, cost);
    if (!debit.ok) return creditRefusalResponse(debit, cost, ctx.requestId);

    let owed = cost;
    try {
      const limited = await enforceGenerationRateLimit(auth.user.sub);
      if (limited) return limited;

      const sourceNode = await prisma.renderNode.findUnique({
        where: { id: sourceNodeId },
        select: { id: true, projectId: true, blobUrl: true, mimeType: true },
      });
      if (!sourceNode || sourceNode.projectId !== projectId) {
        return NextResponse.json(
          {
            error: 'SOURCE_NODE_NOT_FOUND',
            message: 'Source render node not found in this project',
          },
          { status: 404, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      if (mode === 'upscale' ? !isKieConfigured() : !isEngineConfigured(engine)) {
        return NextResponse.json(
          { code: 'AI_ENGINE_NOT_CONFIGURED', message: 'AI generation is not configured' },
          { status: 503, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      if (!process.env.BLOB_READ_WRITE_TOKEN) {
        return NextResponse.json(
          { code: 'STORAGE_NOT_CONFIGURED', message: 'Storage not configured' },
          { status: 503, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      const sourceRes = await fetch(await readableUrl(sourceNode.blobUrl));
      if (!sourceRes.ok) {
        return NextResponse.json(
          { code: 'SOURCE_IMAGE_FETCH_FAILED', message: 'Could not read the source image' },
          { status: 502, headers: { 'x-request-id': ctx.requestId } },
        );
      }
      const sourceImageBuffer = Buffer.from(await sourceRes.arrayBuffer());

      const prompt = mode === 'upscale' ? '' : enhancePrompt({ mode, instruction });

      let result: {
        imageBuffer: Buffer;
        mimeType: string;
        engineVersion?: string;
        providerCredits?: number;
      };
      try {
        if (mode === 'upscale') {
          result = {
            ...(await upscaleImage(sourceImageBuffer, sourceNode.mimeType)),
            engineVersion: UPSCALE_VERSION,
          };
        } else {
          // 'auto' keeps the framing — one of the things enhance preserves;
          // any other ratio is the user's explicit choice in the bar.
          result = await generateRender(engine, {
            sourceImageBuffer,
            sourceMimeType: sourceNode.mimeType,
            prompt,
            ...(ratio !== 'auto' ? { aspectRatio: ratio } : {}),
            resolution,
            ...(version ? { version } : {}),
          });
        }
      } catch (e) {
        if (!(e instanceof EngineTimeoutError)) await releaseGenerationUnits(auth.user.sub);
        if (e instanceof EngineNotConfiguredError) {
          return NextResponse.json(
            { code: 'AI_ENGINE_NOT_CONFIGURED', message: 'AI generation is not configured' },
            { status: 503, headers: { 'x-request-id': ctx.requestId } },
          );
        }
        if (isStockEmpty(e)) {
          return serviceBusyResponse(prisma, {
            userId: auth.user.sub,
            needed: cost,
            requestId: ctx.requestId,
          });
        }
        if (e instanceof EngineTimeoutError) {
          return NextResponse.json(
            { code: 'GENERATION_TIMEOUT', message: 'Generation timed out' },
            { status: 504, headers: { 'x-request-id': ctx.requestId } },
          );
        }
        return NextResponse.json(
          { code: 'GENERATION_FAILED', message: 'Generation failed' },
          { status: 502, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      let uploaded;
      try {
        const pathname = `renderbox/${auth.user.sub}/${projectId}/${randomUUID()}`;
        uploaded = await uploadBuffer(pathname, result.imageBuffer, result.mimeType);
      } catch (e) {
        if (e instanceof StorageNotConfiguredError) {
          return NextResponse.json(
            { code: 'STORAGE_NOT_CONFIGURED', message: 'Storage not configured' },
            { status: 503, headers: { 'x-request-id': ctx.requestId } },
          );
        }
        return NextResponse.json(
          { code: 'UPLOAD_FAILED', message: 'Storage write failed' },
          { status: 502, headers: { 'x-request-id': ctx.requestId } },
        );
      }

      const materials = await prisma.material.findMany({
        where: { projectId },
        select: { face: true, valeur: true, source: true, confidence: true },
      });

      let nodeId: string;
      try {
        nodeId = await storeRender(
          prisma,
          {
            projectId,
            parentId: sourceNode.id,
            kind: 'GENERATED',
            blobUrl: uploaded.blobUrl,
            mimeType: result.mimeType,
            sizeBytes: uploaded.bytes,
            engine,
            engineVersion: result.engineVersion ?? null,
            providerCredits: result.providerCredits ?? null,
            editType: 'enhance',
          },
          { engine, prompt, materialsSnapshot: materials },
        );
      } catch (e) {
        if (e instanceof ProjectGoneError) {
          // Made and billed, then thrown away by its owner: not refunded.
          owed = 0;
          return NextResponse.json(
            { error: 'PROJECT_NOT_FOUND', message: 'The project was deleted during the render' },
            { status: 404, headers: { 'x-request-id': ctx.requestId } },
          );
        }
        throw e;
      }

      // The render is stored: the credits are spent for good.
      owed = 0;

      return NextResponse.json(
        {
          nodeId,
          creditsBalance: debit.balance,
        },
        { status: 201, headers: { 'x-request-id': ctx.requestId } },
      );
    } finally {
      if (owed > 0) await refundCredits(prisma, auth.user.sub, owed);
    }
  });
}
