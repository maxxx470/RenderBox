// « Vues »: what each choice sends to the engine, what it costs, and that
// whatever was not made is given back.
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
vi.mock('@/lib/server/upload/vercel-blob-client', () => ({ uploadBuffer: m.upload }));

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

function post(fields: Record<string, string>, files: Record<string, File> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ sourceNodeId: 'source', ...fields })) form.append(k, v);
  for (const [k, f] of Object.entries(files)) form.append(k, f);
  return POST(
    new NextRequest('https://test/api/projects/p1/views', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ok',
        'x-csrf-token': 'csrf-tok',
        cookie: 'app-csrf=csrf-tok',
      },
      body: form,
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

describe('POST /api/projects/[projectId]/views', () => {
  it('a close-up sends the cropped detail first, then the whole image', async () => {
    const res = await post({ kind: 'closeup', x: '100', y: '0', zoom: 'wide', resolution: '2k' });
    expect(res.status).toBe(201);
    // Half of 1600 x 800, brought up to 1280 px.
    expect(await sharp(sent().sourceImageBuffer).metadata()).toMatchObject({
      width: 1280,
      height: 640,
    });
    expect(sent().referenceImages).toHaveLength(1);
    expect(m.debit.mock.calls[0]![2]).toBe(6);
    expect(m.refund).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({
      nodes: [{ id: 'new-1', editType: 'view_closeup' }],
      creditsBalance: 100,
    });
  });

  it.each([
    ['closeup', {}],
    ['cutout', {}],
    ['closeup', { x: '10' }],
    ['closeup', { x: '101', y: '10' }],
    ['layers', { layers: '7' }],
    ['magic', {}],
  ])('refuses %s with %o before any debit', async (kind, fields) => {
    expect((await post({ kind, ...fields } as Record<string, string>)).status).toBe(400);
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('an angle takes a picture of that side, stays on the ground, and goes to 8K', async () => {
    const side = new File([new Uint8Array(await photo(50, 50))], 'side.jpg', {
      type: 'image/jpeg',
    });
    const res = await post({ kind: 'angle', angle: 'left', resolution: '8k' }, { sideImage: side });
    expect(res.status).toBe(201);
    expect(m.debit.mock.calls[0]![2]).toBe(18);
    expect(sent()).toMatchObject({ resolution: '8k' });
    expect(sent().referenceImages).toHaveLength(1);
    expect(sent().prompt).toContain('Image 2 shows what that side really looks like');
    expect(sent().prompt).toContain('never an aerial');
  });

  it('the pack makes its five images, at 4K at most, in order', async () => {
    const res = await post({ kind: 'pack', resolution: '8k' });
    expect(m.debit.mock.calls[0]![2]).toBe(45);
    expect(m.limit).toHaveBeenCalledWith('u1', 5);
    expect(sent().resolution).toBe('4k');
    const { nodes } = (await res.json()) as { nodes: { editType: string }[] };
    expect(nodes.map((n) => n.editType)).toEqual([
      'view_day',
      'view_night',
      'view_angle',
      'view_closeup',
      'view_closeup',
    ]);
  });

  it('gives back the images of a pack that failed, at the engine or at the storage', async () => {
    m.generate.mockRejectedValueOnce(new Error('engine'));
    m.upload.mockRejectedValueOnce(new Error('storage'));
    const res = await post({ kind: 'pack', resolution: '2k' });
    expect(await res.json()).toMatchObject({ requestedCount: 5, creditsBalance: 112 });
    expect(refunded()).toEqual([12]);
  });

  it('a cut-out is a PNG trimmed to the object, asked on a transparent ground', async () => {
    m.generate.mockResolvedValue({ imageBuffer: await cutoutPng(), mimeType: 'image/png' });
    expect((await post({ kind: 'cutout', x: '50', y: '50' })).status).toBe(201);
    expect(sent().background).toBe('transparent');
    expect(sent().referenceImages).toHaveLength(1);
    const stored = await sharp(m.upload.mock.calls[0]![1] as Buffer).metadata();
    expect(stored).toMatchObject({ format: 'png', width: 40, height: 60 });
  });

  it('a cut-out that comes back opaque is not sold', async () => {
    m.generate.mockResolvedValue({ imageBuffer: await photo(20, 20), mimeType: 'image/jpeg' });
    expect((await post({ kind: 'cutout', instruction: 'le canapé' })).status).toBe(502);
    expect(refunded()).toEqual([4]);
  });

  it('layers: pays only for the pieces returned', async () => {
    const image = { imageBuffer: Buffer.from('x'), mimeType: 'image/png' };
    m.split.mockResolvedValue({ images: [image, image, image], creditsPerImage: 6 });
    const res = await post({ kind: 'layers', layers: '6', resolution: '2k' });
    expect(m.debit.mock.calls[0]![2]).toBe(36);
    expect(refunded()).toEqual([18]);
    const { nodes } = (await res.json()) as { nodes: { editType: string }[] };
    expect(nodes.map((n) => n.editType)).toEqual(['view_background', 'view_layer', 'view_layer']);
  });

  it('a timeout says so and gives everything back', async () => {
    m.split.mockRejectedValue(new EngineTimeoutError('nanobanana', 1));
    expect((await post({ kind: 'layers' })).status).toBe(504);
    expect(refunded()).toEqual([16]);
  });

  it('without Kie, a cut-out and layers are refused before any debit', async () => {
    m.kie.mockReturnValue(false);
    expect((await post({ kind: 'layers' })).status).toBe(503);
    expect((await post({ kind: 'cutout', instruction: 'un arbre' })).status).toBe(503);
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('refuses an image of another project', async () => {
    prismaMock.renderNode.findUnique.mockResolvedValue({ id: 'source', projectId: 'p2' } as never);
    expect((await post({ kind: 'pack' })).status).toBe(404);
    expect(m.debit).not.toHaveBeenCalled();
  });
});
