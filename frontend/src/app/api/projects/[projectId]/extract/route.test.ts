// « Fond transparent » and « Calques » under a render (2026-12-11): what is
// sent, what it costs, and that whatever was not made is given back.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { prismaMock } from '@/test-utils/prisma-mock';
import { mockNextCookies, __cookieStore } from '@/test-utils/mock-cookies';

mockNextCookies();

vi.mock('@/lib/server/auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/auth')>('@/lib/server/auth');
  return { ...actual, verifyToken: vi.fn() };
});

const m = vi.hoisted(() => ({
  limit: vi.fn(),
  generate: vi.fn(),
  debit: vi.fn(),
  refund: vi.fn(),
  split: vi.fn(),
  kie: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('@/lib/server/middleware/rate-limit-generation', () => ({
  enforceGenerationRateLimit: m.limit,
  releaseGenerationUnits: vi.fn(),
}));
vi.mock('@/lib/server/generation/tier-quota', async (orig) => ({
  ...(await orig<typeof import('@/lib/server/generation/tier-quota')>()),
  debitCredits: m.debit,
  refundCredits: m.refund,
}));
vi.mock('@/lib/server/generation/engines', async (orig) => ({
  ...(await orig<typeof import('@/lib/server/generation/engines')>()),
  generateRender: m.generate,
  isEngineConfigured: () => true,
}));
vi.mock('@/lib/server/generation/engines/kie', async (orig) => ({
  ...(await orig<typeof import('@/lib/server/generation/engines/kie')>()),
  isKieConfigured: m.kie,
}));
vi.mock('@/lib/server/generation/engines/layers', async (orig) => ({
  ...(await orig<typeof import('@/lib/server/generation/engines/layers')>()),
  splitIntoLayers: m.split,
}));
vi.mock('@/lib/server/upload/vercel-blob-client', () => ({
  readableUrl: async (u: string) => u,
  uploadBuffer: m.upload,
}));

import { verifyToken } from '@/lib/server/auth';
import { EngineTimeoutError } from '@/lib/server/generation/engines';
import { POST } from './route';

const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#88aacc' } })
    .jpeg()
    .toBuffer();

async function cutoutPng(): Promise<Buffer> {
  const object = await sharp({
    create: { width: 40, height: 60, channels: 4, background: '#cc3333' },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: object, left: 80, top: 70 }])
    .png()
    .toBuffer();
}

function post(fields: Record<string, unknown>) {
  return POST(
    new NextRequest('https://test/api/projects/p1/extract', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ok',
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-tok',
        cookie: 'app-csrf=csrf-tok',
      },
      body: JSON.stringify({ sourceNodeId: 'source', ...fields }),
    }),
    { params: Promise.resolve({ projectId: 'p1' }) },
  );
}

interface EngineInput {
  sourceImageBuffer: Buffer;
  prompt: string;
  resolution: string;
  referenceImages?: { buffer: Buffer }[];
  background?: string;
}
const sent = (i = 0) => m.generate.mock.calls[i]![1] as EngineInput;
const refunded = () => m.refund.mock.calls.map((c) => c[2] as number);

beforeEach(async () => {
  __cookieStore.clear();
  for (const fn of Object.values(m)) fn.mockReset();
  m.limit.mockResolvedValue(null);
  m.debit.mockResolvedValue({ ok: true, balance: 100 });
  m.kie.mockReturnValue(true);
  m.upload.mockResolvedValue({ blobUrl: 'https://blob.test/out', bytes: 10 });
  m.generate.mockResolvedValue({ imageBuffer: Buffer.from('img'), mimeType: 'image/jpeg' });
  process.env.BLOB_READ_WRITE_TOKEN = 'test-token';
  const user = { email: 'owner@test.local', tokenVersion: 0 };
  vi.mocked(verifyToken).mockResolvedValue({ sub: 'u1', ...user });
  prismaMock.user.findUnique.mockResolvedValue({ id: 'u1', ...user } as never);
  prismaMock.project.findUnique.mockResolvedValue({ userId: 'u1' } as never);
  prismaMock.renderNode.findUnique.mockResolvedValue({
    id: 'source',
    projectId: 'p1',
    blobUrl: 'https://blob.test/source.jpg',
    mimeType: 'image/jpeg',
  } as never);
  prismaMock.material.findMany.mockResolvedValue([]);
  prismaMock.$transaction.mockImplementation(((cb: (tx: typeof prismaMock) => unknown) =>
    cb(prismaMock)) as never);
  let n = 0;
  prismaMock.renderNode.create.mockImplementation((() =>
    Promise.resolve({ id: `new-${++n}` })) as never);
  const source = await photo(1600, 800);
  global.fetch = vi.fn(async () => new Response(new Uint8Array(source))) as never;
});

describe('POST /api/projects/[projectId]/extract', () => {
  it('400s on an unknown kind, before any debit', async () => {
    expect((await post({ kind: 'pack' })).status).toBe(400);
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('404s on an image of another project', async () => {
    prismaMock.renderNode.findUnique.mockResolvedValue({
      id: 'source',
      projectId: 'other',
      blobUrl: 'x',
      mimeType: 'image/jpeg',
    } as never);
    expect((await post({ kind: 'cutout' })).status).toBe(404);
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('503s without Kie: no other engine has a transparent ground', async () => {
    m.kie.mockReturnValue(false);
    expect((await post({ kind: 'cutout' })).status).toBe(503);
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('cutout: Nano Banana 3 in 2K on a transparent ground, trimmed PNG, 6 credits', async () => {
    m.generate.mockResolvedValue({ imageBuffer: await cutoutPng(), mimeType: 'image/png' });
    const res = await post({ kind: 'cutout' });
    expect(res.status).toBe(201);
    expect(m.generate.mock.calls[0]![0]).toBe('nanobanana');
    expect(sent()).toMatchObject({ background: 'transparent', resolution: '2k' });
    expect(m.debit.mock.calls[0]![2]).toBe(6);
    expect(m.refund).not.toHaveBeenCalled();
    const stored = m.upload.mock.calls[0]![1] as Buffer;
    expect(await sharp(stored).metadata()).toMatchObject({ width: 40, height: 60, format: 'png' });
    const body = (await res.json()) as { nodes: unknown[] };
    expect(body.nodes).toEqual([{ id: 'new-1', editType: 'view_cutout', mimeType: 'image/png' }]);
  });

  it('cutout: an opaque answer is a failure, and everything is given back', async () => {
    expect((await post({ kind: 'cutout' })).status).toBe(502);
    expect(refunded()).toEqual([6]);
  });

  it('layers: 4 asked for, pays only for the pieces returned', async () => {
    m.split.mockResolvedValue({
      images: [0, 1, 2].map(() => ({ imageBuffer: Buffer.from('l'), mimeType: 'image/png' })),
      creditsPerImage: 6,
    });
    const res = await post({ kind: 'layers' });
    expect(res.status).toBe(201);
    expect(m.split.mock.calls[0]![0]).toMatchObject({ count: 4, resolution: '2k' });
    expect(m.debit.mock.calls[0]![2]).toBe(24);
    expect(refunded()).toEqual([6]);
    const body = (await res.json()) as { nodes: { editType: string }[] };
    expect(body.nodes.map((n) => n.editType)).toEqual([
      'view_background',
      'view_layer',
      'view_layer',
    ]);
  });

  it('a timeout is a 504, and nothing is charged', async () => {
    m.split.mockRejectedValue(new EngineTimeoutError('nanobanana', 1));
    expect((await post({ kind: 'layers' })).status).toBe(504);
    expect(refunded()).toEqual([24]);
  });
});
