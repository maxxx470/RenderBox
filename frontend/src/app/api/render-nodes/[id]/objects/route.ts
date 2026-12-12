// GET /api/render-nodes/[id]/objects — the objects of one of the account's
// images, for Commenter's hover selection (2026-12-11, after Flow's Nano
// Banana 3 editor). Each object: its name in the visitor's language and its
// box in % of the image (generation/detect-objects.ts).
//
// Free for the user (Kie charges about 0.01 credit a call), so it is capped:
// 60 detections an hour per account, and one image is detected once per
// language and kept in memory while the instance lives.
export const runtime = 'nodejs';
export const maxDuration = 90;

import { NextResponse, type NextRequest } from 'next/server';
import sharp from 'sharp';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { localeFromRequest } from '@/lib/i18n/request-locale';
import { log } from '@/lib/server/observability/log';
import {
  detectObjects,
  DetectError,
  type DetectedObject,
} from '@/lib/server/generation/detect-objects';
import { isKieConfigured } from '@/lib/server/generation/engines/kie';
import { readableUrl } from '@/lib/server/upload/vercel-blob-client';

const HOURLY_LIMIT = 60;
const DETECT_EDGE = 1536;
const CACHE_MAX = 500;

const cache = new Map<string, DetectedObject[]>();
const calls = new Map<string, number[]>();

function overLimit(userId: string): boolean {
  const now = Date.now();
  const recent = (calls.get(userId) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= HOURLY_LIMIT) {
    calls.set(userId, recent);
    return true;
  }
  recent.push(now);
  calls.set(userId, recent);
  return false;
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const auth = await requireAuth(req.headers.get('authorization'));
  if (auth instanceof NextResponse) return auth;

  const { id } = await ctx.params;
  const node = await prisma.renderNode.findUnique({
    where: { id },
    select: { blobUrl: true, project: { select: { userId: true } } },
  });
  if (!node || node.project.userId !== auth.user.sub) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  const locale = localeFromRequest(req) === 'fr' ? 'fr' : 'en';
  const cacheKey = `${id}:${locale}`;
  const hit = cache.get(cacheKey);
  if (hit) return NextResponse.json({ objects: hit });

  if (!isKieConfigured()) {
    return NextResponse.json({ error: 'DETECTION_NOT_CONFIGURED' }, { status: 503 });
  }
  if (overLimit(auth.user.sub)) {
    return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429 });
  }

  try {
    const upstream = await fetch(await readableUrl(node.blobUrl));
    if (!upstream.ok) {
      return NextResponse.json({ error: 'IMAGE_FETCH_FAILED' }, { status: 502 });
    }
    const buffer = await sharp(Buffer.from(await upstream.arrayBuffer()))
      .rotate()
      .resize(DETECT_EDGE, DETECT_EDGE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    const objects = await detectObjects({ buffer, mimeType: 'image/jpeg' }, locale);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(cacheKey, objects);
    return NextResponse.json({ objects });
  } catch (err) {
    log.warn('objects: detection failed', {
      err: err instanceof Error ? err.message : String(err),
      code: err instanceof DetectError ? err.code : null,
    });
    return NextResponse.json({ error: 'DETECTION_FAILED' }, { status: 502 });
  }
}
