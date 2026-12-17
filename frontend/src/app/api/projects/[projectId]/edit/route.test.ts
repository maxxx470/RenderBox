// Phase 5 — payload validation (add_element needs a text or a point,
// targeted_retouch needs a zone, variantCount is 1-4), editing an uploaded
// photo without an ambiance, multi-variant creation (N RenderNodes, N-unit rate-limit
// charge), and the moderation gate on the reference image.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prismaMock } from '@/test-utils/prisma-mock';
import { mockNextCookies, __cookieStore } from '@/test-utils/mock-cookies';

mockNextCookies();

vi.mock('@/lib/server/auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/auth')>('@/lib/server/auth');
  return { ...actual, verifyToken: vi.fn() };
});

const {
  mockEnforceGenerationRateLimit,
  mockGenerate,
  mockIsEngineConfigured,
  mockModerateImage,
  mockDebitCredits,
  mockRefundCredits,
  mockDetectMaterials,
  mockDrawMarked,
} = vi.hoisted(() => ({
  mockEnforceGenerationRateLimit: vi.fn(),
  mockGenerate: vi.fn(),
  mockIsEngineConfigured: vi.fn(),
  mockModerateImage: vi.fn(),
  mockDebitCredits: vi.fn(),
  mockRefundCredits: vi.fn(),
  mockDetectMaterials: vi.fn(),
  mockDrawMarked: vi.fn(),
}));

// Null: the markers could not be drawn. Drawn for real in marked-image.test.ts.
vi.mock('@/lib/server/generation/marked-image', () => ({ drawMarkedImage: mockDrawMarked }));

vi.mock('@/lib/server/materials/detect-and-merge', () => ({
  detectAndMergeMaterials: mockDetectMaterials,
}));

vi.mock('@/lib/server/middleware/rate-limit-generation', () => ({
  enforceGenerationRateLimit: mockEnforceGenerationRateLimit,
  releaseGenerationUnits: vi.fn(),
}));

vi.mock('@/lib/server/generation/tier-quota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/generation/tier-quota')>()),
  debitCredits: mockDebitCredits,
  refundCredits: mockRefundCredits,
}));

vi.mock('@/lib/server/generation/engines', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/generation/engines')>(
    '@/lib/server/generation/engines',
  );
  return {
    ...actual,
    generateRender: mockGenerate,
    isEngineConfigured: mockIsEngineConfigured,
  };
});

vi.mock('@/lib/server/upload/vercel-blob-client', () => ({
  readableUrl: async (u: string) => u,
  uploadBuffer: vi.fn().mockResolvedValue({ blobUrl: 'https://blob.test/out.png', bytes: 123 }),
  StorageNotConfiguredError: class StorageNotConfiguredError extends Error {},
}));

vi.mock('@/lib/server/moderation/moderate-image', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/moderation/moderate-image')>(
    '@/lib/server/moderation/moderate-image',
  );
  return { ...actual, moderateImage: mockModerateImage };
});

import { verifyToken } from '@/lib/server/auth';
import { POST, maxDuration } from './route';
import { EngineTimeoutError } from '@/lib/server/generation/engines';
import { buildAddElementPrompt, buildZonePrompt } from '@/lib/server/generation/edit-prompts';
import { GEOMETRY_LOCK } from '@/lib/server/generation/render-profiles';

/**
 * What the route must send for an Ajouter: the server's own builder on the
 * same inputs (the text itself is frozen in generation/edit-prompts.test.ts).
 */
function added(
  rows: [string, string][] = [],
  instruction = 'Un banc en bois',
  engine: 'nanobanana' | 'gpt_image' = 'nanobanana',
  reference = true,
): string {
  return buildAddElementPrompt({
    engine,
    instruction,
    materials: rows.map(([face, valeur]) => ({ face, valeur })),
    images: { reference },
  });
}

const USER_ID = 'user-1';
const PROJECT_ID = 'project-1';
const SOURCE_NODE_ID = 'node-generated';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function makeReq(fields: Record<string, string>, referenceFile?: File): NextRequest {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (referenceFile) form.append('referenceImage', referenceFile);

  return new NextRequest(`https://test/api/projects/${PROJECT_ID}/edit`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-access-token',
      'x-csrf-token': 'csrf-tok',
      cookie: 'app-csrf=csrf-tok',
    },
    body: form,
  });
}

function pngFile(name = 'ref.png'): File {
  return new File([PNG_BYTES], name, { type: 'image/png' });
}

function baseFields(overrides: Record<string, string> = {}) {
  return {
    sourceNodeId: SOURCE_NODE_ID,
    editType: 'targeted_retouch',
    instruction: 'ajoute une fenetre',
    variantCount: '1',
    engine: 'nanobanana',
    zone: JSON.stringify({ x: 10, y: 10, width: 20, height: 20 }),
    ...overrides,
  };
}

function ctx() {
  return { params: Promise.resolve({ projectId: PROJECT_ID }) };
}

const T0 = new Date('2026-10-12T10:00:00Z');

interface DetectionRow {
  nodeId: string;
  face: string;
  valeur: string;
  confidence: number;
  position: number;
}
interface CorrectionRow {
  id: string;
  nodeId: string;
  face: string;
  faceLabel: string | null;
  valeur: string | null;
  createdAt: Date;
  updatedAt: Date;
}
const detection = (
  nodeId: string,
  face: string,
  valeur: string,
  position = 0,
  confidence = 80,
): DetectionRow => ({ nodeId, face, valeur, confidence, position });
const correction = (nodeId: string, face: string, valeur: string | null): CorrectionRow => ({
  id: `c-${nodeId}-${face}`,
  nodeId,
  face,
  faceLabel: null,
  valeur,
  createdAt: T0,
  updatedAt: T0,
});

/** The Phase 7 tables, answered as the database would: only the asked node's rows. */
function imageMaterials(detections: DetectionRow[] = [], corrections: CorrectionRow[] = []) {
  prismaMock.materialDetection.findMany.mockImplementation((async (args: {
    where: { nodeId: string };
  }) => detections.filter((d) => d.nodeId === args.where.nodeId)) as never);
  prismaMock.materialCorrection.findMany.mockImplementation((async (args: {
    where: { nodeId: string };
  }) => corrections.filter((c) => c.nodeId === args.where.nodeId)) as never);
}

beforeEach(() => {
  __cookieStore.clear();
  vi.mocked(verifyToken).mockReset();
  mockGenerate.mockReset();
  mockIsEngineConfigured.mockReset().mockReturnValue(true);
  mockEnforceGenerationRateLimit.mockReset().mockResolvedValue(null);
  mockDebitCredits.mockReset().mockResolvedValue({ ok: true, balance: 2850 });
  mockRefundCredits.mockReset().mockResolvedValue(undefined);
  mockModerateImage.mockReset().mockResolvedValue({ flagged: false, categories: [] });
  mockDetectMaterials.mockReset().mockResolvedValue(undefined);
  mockDrawMarked.mockReset().mockResolvedValue(null);
  process.env.BLOB_READ_WRITE_TOKEN = 'test-token';

  vi.mocked(verifyToken).mockResolvedValue({
    sub: USER_ID,
    email: 'owner@test.local',
    tokenVersion: 0,
  });
  prismaMock.user.findUnique.mockResolvedValue({
    id: USER_ID,
    email: 'owner@test.local',
    tokenVersion: 0,
  } as never);
  prismaMock.project.findUnique.mockResolvedValue({ userId: USER_ID } as never);
  prismaMock.renderNode.findUnique.mockResolvedValue({
    id: SOURCE_NODE_ID,
    projectId: PROJECT_ID,
    blobUrl: 'https://blob.test/source.png',
    mimeType: 'image/png',
    kind: 'GENERATED',
    preset: 'jour_ext',
  } as never);
  prismaMock.material.findMany.mockResolvedValue([]);
  imageMaterials();
  prismaMock.$transaction.mockImplementation((cb: unknown) => {
    if (typeof cb === 'function') {
      return (cb as (tx: typeof prismaMock) => unknown)(prismaMock) as Promise<unknown>;
    }
    return Promise.resolve(cb);
  });
  let nodeCounter = 0;
  prismaMock.renderNode.create.mockImplementation(
    () => Promise.resolve({ id: `node-new-${++nodeCounter}` }) as never,
  );
  prismaMock.generation.create.mockResolvedValue({ id: 'gen-1' } as never);
  prismaMock.renderNode.findMany.mockResolvedValue([]);

  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
  }) as unknown as typeof fetch;

  mockGenerate.mockResolvedValue({ imageBuffer: Buffer.from('img'), mimeType: 'image/png' });
});

describe('POST /api/projects/[projectId]/edit — validation', () => {
  it('adds an element from the text alone: the photo is optional (2026-12-10)', async () => {
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '', instruction: 'Un palmier' })),
      ctx(),
    );
    expect(res.status).toBe(201);
    const input = mockGenerate.mock.calls[0]?.[1] as { prompt: string; referenceImages?: unknown };
    expect(input.referenceImages).toBeUndefined();
    expect(input.prompt).toBe(added([], 'Un palmier', 'nanobanana', false));
  });

  it('400s when add_element has neither a text nor a point', async () => {
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '', instruction: '' })),
      ctx(),
    );
    expect(res.status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('400s when targeted_retouch has no zone', async () => {
    const res = await POST(makeReq(baseFields({ zone: '' })), ctx());
    expect(res.status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('400s when the zone is out of bounds', async () => {
    const res = await POST(
      makeReq(baseFields({ zone: JSON.stringify({ x: 90, y: 10, width: 20, height: 10 }) })),
      ctx(),
    );
    expect(res.status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('400s when variantCount is out of the 1-4 range', async () => {
    const res = await POST(makeReq(baseFields({ variantCount: '5' })), ctx());
    expect(res.status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('edits an UPLOADED photo too, without imposing an ambiance on it', async () => {
    prismaMock.renderNode.findUnique.mockResolvedValue({
      id: SOURCE_NODE_ID,
      projectId: PROJECT_ID,
      blobUrl: 'https://blob.test/source.png',
      mimeType: 'image/png',
      kind: 'UPLOADED',
      preset: null,
    } as never);
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), pngFile()),
      ctx(),
    );
    expect(res.status).toBe(201);
    const input = mockGenerate.mock.calls[0]?.[1] as { prompt: string };
    expect(input.prompt).toBe(added([], 'ajoute une fenetre'));
    expect(input.prompt).not.toContain('5600 K');
    expect(prismaMock.renderNode.create.mock.calls[0]?.[0]?.data).toMatchObject({
      parentId: SOURCE_NODE_ID,
      preset: null,
    });
  });
});

describe('POST /api/projects/[projectId]/edit — ambiance of the source', () => {
  it('does not run a transformation ambiance again on its own result, but keeps its name', async () => {
    prismaMock.renderNode.findUnique.mockResolvedValue({
      id: SOURCE_NODE_ID,
      projectId: PROJECT_ID,
      blobUrl: 'https://blob.test/source.png',
      mimeType: 'image/png',
      kind: 'GENERATED',
      preset: 'plan_3d',
    } as never);
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), pngFile()),
      ctx(),
    );
    expect(res.status).toBe(201);
    const input = mockGenerate.mock.calls[0]?.[1] as { prompt: string };
    expect(input.prompt).not.toContain('2D floor plan');
    expect(input.prompt).toContain(GEOMETRY_LOCK);
    expect(prismaMock.renderNode.create.mock.calls[0]?.[0]?.data).toMatchObject({
      preset: 'plan_3d',
    });
  });

  it('keeps the light of a day render instead of sending its light again (audit R6, R7)', async () => {
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), pngFile()),
      ctx(),
    );
    expect(res.status).toBe(201);
    const input = mockGenerate.mock.calls[0]?.[1] as { prompt: string };
    expect(input.prompt).not.toContain('5600 K');
    expect(input.prompt).toContain("keep the image's existing light");
  });
});

describe('POST /api/projects/[projectId]/edit — multi-variant', () => {
  it('creates N RenderNodes with the same parentId, charges the rate limit N units, and debits N × the grid price up front (Nano Banana 1K: 4)', async () => {
    const res = await POST(makeReq(baseFields({ variantCount: '3' })), ctx());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { createdCount: number; requestedCount: number };
    expect(body.requestedCount).toBe(3);
    expect(body.createdCount).toBe(3);
    expect(mockGenerate).toHaveBeenCalledTimes(3);
    expect(mockEnforceGenerationRateLimit).toHaveBeenCalledWith(USER_ID, 3);
    expect(mockDebitCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 12);
    expect(mockDebitCredits.mock.invocationCallOrder[0]).toBeLessThan(
      mockGenerate.mock.invocationCallOrder[0]!,
    );
    expect(mockRefundCredits).not.toHaveBeenCalled();
    expect(prismaMock.renderNode.create).toHaveBeenCalledTimes(3);
    for (const call of prismaMock.renderNode.create.mock.calls) {
      expect(call[0]?.data).toMatchObject({ parentId: SOURCE_NODE_ID, kind: 'GENERATED' });
    }
  });

  it('429s before any engine call when the rate limit rejects', async () => {
    const { NextResponse } = await import('next/server');
    mockEnforceGenerationRateLimit.mockResolvedValue(
      NextResponse.json({ error: 'GENERATION_DAILY_LIMIT_EXCEEDED' }, { status: 429 }),
    );
    const res = await POST(makeReq(baseFields({ variantCount: '4' })), ctx());
    expect(res.status).toBe(429);
    expect(mockGenerate).not.toHaveBeenCalled();
    // The 4 × 4 debited just before the limiter come back.
    expect(mockRefundCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 16);
  });

  it('reports partial success when some variants fail to generate, and refunds the variant that failed', async () => {
    mockGenerate
      .mockResolvedValueOnce({ imageBuffer: Buffer.from('a'), mimeType: 'image/png' })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ imageBuffer: Buffer.from('c'), mimeType: 'image/png' });

    const res = await POST(makeReq(baseFields({ variantCount: '3' })), ctx());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { createdCount: number; requestedCount: number };
    expect(body.requestedCount).toBe(3);
    expect(body.createdCount).toBe(2);
    expect(mockDebitCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 12);
    expect(mockRefundCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 4);
  });

  it('never gives back a variant the customer already has when a later one breaks', async () => {
    const { uploadBuffer } = await import('@/lib/server/upload/vercel-blob-client');
    vi.mocked(uploadBuffer)
      .mockResolvedValueOnce({ blobUrl: 'https://blob.test/1.png', bytes: 1 })
      .mockRejectedValue(new Error('storage down'));
    const res = await POST(makeReq(baseFields({ variantCount: '3' })), ctx()).catch(() => null);
    vi.mocked(uploadBuffer).mockReset();
    vi.mocked(uploadBuffer).mockResolvedValue({ blobUrl: 'https://blob.test/out.png', bytes: 123 });
    const back = mockRefundCredits.mock.calls.reduce((n, c) => n + (c[2] as number), 0);
    expect(back).toBe(8); // 12 debited, one variant of 4 kept
    expect(res?.status ?? 500).not.toBe(402);
  });

  it('502s when every variant fails to generate, and refunds every credit', async () => {
    mockGenerate.mockRejectedValue(new Error('boom'));
    const res = await POST(makeReq(baseFields({ variantCount: '2' })), ctx());
    expect(res.status).toBe(502);
    expect(mockRefundCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 8);
  });

  it('prices N variants at 4K at N × the grid (Nano Banana 4K: 9)', async () => {
    const res = await POST(makeReq(baseFields({ variantCount: '2', resolution: '4k' })), ctx());
    expect(res.status).toBe(201);
    expect(mockDebitCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 18);
  });
});

describe('POST /api/projects/[projectId]/edit — credits', () => {
  it('403s with NO_ACTIVE_TIER before any engine call', async () => {
    mockDebitCredits.mockResolvedValue({ ok: false, reason: 'NO_ACTIVE_TIER', balance: null });
    const res = await POST(makeReq(baseFields()), ctx());
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('NO_ACTIVE_TIER');
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('402s with INSUFFICIENT_CREDITS when the batch would overshoot the balance', async () => {
    mockDebitCredits.mockResolvedValue({ ok: false, reason: 'INSUFFICIENT_CREDITS', balance: 100 });
    const res = await POST(makeReq(baseFields({ variantCount: '3' })), ctx());
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: 'INSUFFICIENT_CREDITS', cost: 12 });
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockEnforceGenerationRateLimit).not.toHaveBeenCalled();
  });
});

describe('POST /api/projects/[projectId]/edit — add_element + moderation', () => {
  it('happy path: uploads reference image, passes it to generateRender, creates the node', async () => {
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), pngFile()),
      ctx(),
    );
    expect(res.status).toBe(201);
    expect(mockModerateImage).toHaveBeenCalledTimes(1);
    const call = mockGenerate.mock.calls[0]?.[1] as { referenceImages?: unknown[] };
    expect(call.referenceImages).toHaveLength(1);
  });

  it('422s when the reference image is flagged by moderation, before any engine call', async () => {
    mockModerateImage.mockResolvedValue({ flagged: true, categories: ['violence'] });
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), pngFile()),
      ctx(),
    );
    expect(res.status).toBe(422);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  // 2026-10-28 (owner): this answered 503 and « Ajouter » was dead in
  // production, which has no moderation provider. The reference is a private
  // picture the account uploads for its own render — the same rule as the
  // generator's reference images since 2026-10-25 — so it goes through.
  it('still runs the edit when there is no moderation provider at all', async () => {
    const { ModerationNotConfiguredError } = await import('@/lib/server/moderation/moderate-image');
    mockModerateImage.mockRejectedValue(new ModerationNotConfiguredError());
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), pngFile()),
      ctx(),
    );
    expect(res.status).toBe(201);
    expect(mockGenerate).toHaveBeenCalled();
    // The picture really reached the engine, rather than being dropped.
    expect(mockGenerate.mock.calls[0]?.[1]?.referenceImages).toHaveLength(1);
  });

  it('415s on a magic-byte mismatch for the reference image', async () => {
    const badFile = new File([Buffer.from('not a real png')], 'ref.png', { type: 'image/png' });
    const res = await POST(
      makeReq(baseFields({ editType: 'add_element', zone: '' }), badFile),
      ctx(),
    );
    expect(res.status).toBe(415);
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});

describe('POST /api/projects/[projectId]/edit — annotate (point-and-comment)', () => {
  const annotations = JSON.stringify([
    { x: 20, y: 40, comment: 'Façade en bardage bois' },
    { x: 70, y: 85, comment: 'Sol en pierre claire' },
  ]);

  function annotateReq(fields: Record<string, string>, photos: File[] = []): NextRequest {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    photos.forEach((f, i) => form.append(`photo${i}`, f));
    return new NextRequest(`https://test/api/projects/${PROJECT_ID}/edit`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer valid-access-token',
        'x-csrf-token': 'csrf-tok',
        cookie: 'app-csrf=csrf-tok',
      },
      body: form,
    });
  }

  const fields: Record<string, string> = {
    sourceNodeId: SOURCE_NODE_ID,
    editType: 'annotate',
    variantCount: '1',
    engine: 'nanobanana',
    annotations,
  };

  it('runs on the engine the client picks (Nano Banana since 2026-12-11), with no instruction needed', async () => {
    const res = await POST(annotateReq(fields), ctx());
    expect(res.status).toBe(201);
    expect(mockGenerate.mock.calls[0]?.[0]).toBe('nanobanana');
    expect(mockIsEngineConfigured).toHaveBeenCalledWith('nanobanana');
    const input = mockGenerate.mock.calls[0]?.[1] as { prompt: string };
    expect(input.prompt).toContain('- Marker 1, at 20% from the left, 40% from the top');
    expect(input.prompt).toContain('Sol en pierre claire');
    expect(prismaMock.renderNode.create.mock.calls[0]?.[0]?.data).toMatchObject({
      engine: 'nanobanana',
      editType: 'annotate',
    });
  });

  it('400s without annotations, and on invalid annotations JSON', async () => {
    const withoutAnnotations = { ...fields };
    delete withoutAnnotations.annotations;
    expect((await POST(annotateReq(withoutAnnotations), ctx())).status).toBe(400);
    expect((await POST(annotateReq({ ...fields, annotations: '{oops' }), ctx())).status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  const MARKED = { buffer: Buffer.from('marked'), mimeType: 'image/jpeg' };
  const withPhoto = JSON.stringify([
    { x: 20, y: 40, comment: 'Façade en bardage bois' },
    { x: 70, y: 85, comment: 'Mets ce carrelage ici', photo: 0 },
  ]);
  type Sent = { referenceImages?: { buffer: Buffer }[]; prompt: string };

  // 2026-10-18 to 2026-12-10 production, which has no moderation provider,
  // never sent the markers. The server draws them from its own image now.
  it('always sends the numbered copy, drawn here, with no upload to check', async () => {
    const { ModerationNotConfiguredError } = await import('@/lib/server/moderation/moderate-image');
    mockModerateImage.mockRejectedValue(new ModerationNotConfiguredError());
    mockDrawMarked.mockResolvedValue(MARKED);
    const res = await POST(annotateReq(fields), ctx());
    expect(res.status).toBe(201);
    const input = mockGenerate.mock.calls[0]?.[1] as Sent;
    expect(input.referenceImages).toEqual([MARKED]);
    expect(input.prompt).toContain('numbered markers');
    expect(mockModerateImage).not.toHaveBeenCalled();
  });

  it('a point’s photo follows the numbered copy, under the number the prompt gives it', async () => {
    mockDrawMarked.mockResolvedValue(MARKED);
    const res = await POST(annotateReq({ ...fields, annotations: withPhoto }, [pngFile()]), ctx());
    expect(res.status).toBe(201);
    const input = mockGenerate.mock.calls[0]?.[1] as Sent;
    expect(input.referenceImages).toHaveLength(2);
    expect(input.referenceImages?.[1]?.buffer.equals(PNG_BYTES)).toBe(true);
    expect(input.prompt).toContain(
      'Mets ce carrelage ici (use the material or object shown in image 3)',
    );
  });

  it('400s when a point names a photo that was not sent', async () => {
    const res = await POST(annotateReq({ ...fields, annotations: withPhoto }), ctx());
    expect(res.status).toBe(400);
    expect(mockDebitCredits).not.toHaveBeenCalled();
  });

  it('refuses a photo whose bytes are not an image, or that moderation flags', async () => {
    const bad = new File([Buffer.from('not a png')], 'p.png', { type: 'image/png' });
    const body = { ...fields, annotations: withPhoto };
    expect((await POST(annotateReq(body, [bad]), ctx())).status).toBe(415);
    mockModerateImage.mockResolvedValue({ flagged: true, categories: ['violence'] });
    expect((await POST(annotateReq(body, [pngFile()]), ctx())).status).toBe(422);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('Ajouter takes points too, with no text, on the engine chosen', async () => {
    mockDrawMarked.mockResolvedValue(MARKED);
    const res = await POST(
      annotateReq({ ...fields, editType: 'add_element', annotations: withPhoto }, [pngFile()]),
      ctx(),
    );
    expect(res.status).toBe(201);
    expect(mockGenerate.mock.calls[0]?.[0]).toBe('nanobanana');
    const input = mockGenerate.mock.calls[0]?.[1] as Sent;
    expect(input.prompt).toContain('Only add the numbered elements below');
    expect(input.prompt).toContain('Mets ce carrelage ici (it looks like image 3)');
    expect(prismaMock.renderNode.create.mock.calls[0]?.[0]?.data).toMatchObject({
      editType: 'add_element',
    });
  });

  it('re-reads the materials from the result, and a detection failure does not fail the edit', async () => {
    mockDetectMaterials.mockRejectedValue(new Error('vision down'));
    const res = await POST(annotateReq(fields), ctx());
    expect(res.status).toBe(201);
    expect(mockDetectMaterials).toHaveBeenCalledTimes(1);
    const body = (await res.json()) as { materialsDetected: boolean };
    expect(body.materialsDetected).toBe(false);
  });

  it('never re-reads materials for the other edit types', async () => {
    await POST(makeReq(baseFields()), ctx());
    expect(mockDetectMaterials).not.toHaveBeenCalled();
  });
});

// Étape 2B (non-regression): what the engine actually receives from an edit —
// exact prompt, engine, source then reference, ratio and size — for the two
// Ajouter paths and for Commenter. Current behaviours are documented as they
// are, not fixed (the missing preservation sentence: audit F4).
describe('POST /api/projects/[projectId]/edit — what reaches the engine', () => {
  const SOURCE_BYTES = Buffer.from('source-node-bytes');
  // A row of the project's old sheet (étape 3D sent it); since étape 3C.3 the
  // same material reaches the prompt only as a correction on the source image.
  const MATERIAL_ROWS = [
    {
      face: 'facade_principale',
      valeur: 'Enduit blanc taloché',
      source: 'manuel',
      confidence: null,
    },
  ];
  function sourceNode(preset: string | null, kind: 'UPLOADED' | 'GENERATED' = 'GENERATED') {
    prismaMock.renderNode.findUnique.mockResolvedValue({
      id: SOURCE_NODE_ID,
      projectId: PROJECT_ID,
      blobUrl: 'https://blob.test/source-node.jpg',
      mimeType: 'image/jpeg',
      kind,
      preset,
    } as never);
  }

  function engineCall() {
    const [engine, input] = mockGenerate.mock.calls[0] as [
      string,
      Record<string, unknown> & {
        prompt: string;
        sourceImageBuffer: Buffer;
        referenceImages?: { buffer: Buffer; mimeType: string }[];
      },
    ];
    return { engine, input };
  }

  function addFields(overrides: Record<string, string> = {}) {
    return baseFields({
      editType: 'add_element',
      zone: '',
      instruction: 'Un banc en bois',
      ...overrides,
    });
  }

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: () =>
        Promise.resolve(
          SOURCE_BYTES.buffer.slice(
            SOURCE_BYTES.byteOffset,
            SOURCE_BYTES.byteOffset + SOURCE_BYTES.length,
          ),
        ),
    }) as unknown as typeof fetch;
    prismaMock.material.findMany.mockResolvedValue(MATERIAL_ROWS as never);
    imageMaterials([], [correction(SOURCE_NODE_ID, 'facade_principale', 'Enduit blanc taloché')]);
  });

  describe('Ajouter: one path, whatever the source (2026-10-19)', () => {
    it.each([
      ['an uploaded photo', null, 'UPLOADED'],
      ['a render made with no ambiance (C0)', null, 'GENERATED'],
      ['a 3D plan', 'plan_3d', 'GENERATED'],
      ['a jour_ext render', 'jour_ext', 'GENERATED'],
      ['a nuit_int render', 'nuit_int', 'GENERATED'],
      ['an access diagram', 'esquisse', 'GENERATED'],
    ] as const)(
      'on %s: lock, the element, the light kept, the image’s materials',
      async (_l, preset, kind) => {
        sourceNode(preset, kind);
        const res = await POST(makeReq(addFields(), pngFile()), ctx());
        expect(res.status).toBe(201);
        expect(engineCall().input.prompt).toBe(
          added([['facade_principale', 'Enduit blanc taloché']]),
        );
      },
    );

    it('lays the prompt out for the engine the client chose', async () => {
      sourceNode('jour_ext');
      await POST(makeReq(addFields({ engine: 'gpt_image' }), pngFile()), ctx());
      expect(engineCall().input.prompt).toBe(
        added([['facade_principale', 'Enduit blanc taloché']], 'Un banc en bois', 'gpt_image'),
      );
    });

    it('sends the source node image first and the reference as the only reference image', async () => {
      sourceNode(null, 'UPLOADED');
      await POST(makeReq(addFields(), pngFile()), ctx());
      const { input } = engineCall();
      expect(global.fetch).toHaveBeenCalledWith('https://blob.test/source-node.jpg');
      expect(input.sourceImageBuffer.equals(SOURCE_BYTES)).toBe(true);
      expect(input.sourceMimeType).toBe('image/jpeg');
      expect(input.referenceImages).toHaveLength(1);
      expect(input.referenceImages?.[0]?.buffer.equals(PNG_BYTES)).toBe(true);
      expect(input.referenceImages?.[0]?.mimeType).toBe('image/png');
    });

    it('uses the engine the client chose', async () => {
      sourceNode(null, 'UPLOADED');
      await POST(makeReq(addFields({ engine: 'gpt_image' }), pngFile()), ctx());
      expect(engineCall().engine).toBe('gpt_image');
    });

    it('passes an explicit ratio and size on', async () => {
      sourceNode(null, 'UPLOADED');
      await POST(makeReq(addFields({ ratio: '4:5', resolution: '2k' }), pngFile()), ctx());
      expect(engineCall().input).toMatchObject({ aspectRatio: '4:5', resolution: '2k' });
    });

    it("sends no ratio by default ('auto') but always a size (1k by default)", async () => {
      sourceNode(null, 'UPLOADED');
      await POST(makeReq(addFields(), pngFile()), ctx());
      expect(engineCall().input).not.toHaveProperty('aspectRatio');
      expect(engineCall().input.resolution).toBe('1k');
    });
  });

  describe('Ajouter on a render with an ambiance', () => {
    it('sends the same prompt as on a photo: one path, the same protections (audit R6)', async () => {
      sourceNode(null, 'UPLOADED');
      await POST(makeReq(addFields(), pngFile()), ctx());
      const onPhoto = engineCall().input.prompt;
      mockGenerate.mockClear();
      sourceNode('jour_ext');
      await POST(makeReq(addFields(), pngFile()), ctx());
      expect(engineCall().input.prompt).toBe(onPhoto);
    });

    it('keeps the source ambiance on the new node, and sends the same images', async () => {
      sourceNode('jour_ext');
      await POST(makeReq(addFields(), pngFile()), ctx());
      expect(engineCall().input.sourceImageBuffer.equals(SOURCE_BYTES)).toBe(true);
      expect(engineCall().input.referenceImages?.[0]?.buffer.equals(PNG_BYTES)).toBe(true);
      expect(prismaMock.renderNode.create.mock.calls[0]?.[0]?.data).toMatchObject({
        preset: 'jour_ext',
        editType: 'add_element',
      });
    });
  });

  describe('Commenter', () => {
    const ANNOTATIONS = JSON.stringify([
      { x: 20, y: 40, comment: 'Façade en bardage bois' },
      { x: 70, y: 85, comment: 'Sol en pierre claire' },
    ]);

    function commentReq(fields: Record<string, string>): NextRequest {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      return new NextRequest(`https://test/api/projects/${PROJECT_ID}/edit`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid-access-token',
          'x-csrf-token': 'csrf-tok',
          cookie: 'app-csrf=csrf-tok',
        },
        body: form,
      });
    }

    const fields = (overrides: Record<string, string> = {}) => ({
      sourceNodeId: SOURCE_NODE_ID,
      editType: 'annotate',
      variantCount: '1',
      engine: 'gpt_image',
      annotations: ANNOTATIONS,
      ...overrides,
    });

    it('with the marked copy: full prompt, source first, the marked copy as the only reference', async () => {
      sourceNode('jour_ext');
      mockDrawMarked.mockResolvedValue({ buffer: PNG_BYTES, mimeType: 'image/png' });
      await POST(commentReq(fields()), ctx());
      expect((mockDrawMarked.mock.calls[0]?.[0] as Buffer).equals(SOURCE_BYTES)).toBe(true);
      const { engine, input } = engineCall();
      expect(engine).toBe('gpt_image');
      expect(input.sourceImageBuffer.equals(SOURCE_BYTES)).toBe(true);
      expect(input.referenceImages).toHaveLength(1);
      expect(input.referenceImages?.[0]?.buffer.equals(PNG_BYTES)).toBe(true);
      // Neither the materials nor the ambiance are part of a comment edit.
      expect(input.prompt).not.toContain('Recorded materials');
      expect(input.prompt).not.toContain('5600 K');
      await expect(input.prompt).toMatchFileSnapshot('./__prompts__/commenter-avec-copie.txt');
    });

    it('without the marked copy: the points are placed by coordinates, and no reference is sent', async () => {
      sourceNode('jour_ext');
      await POST(commentReq(fields()), ctx());
      const { input } = engineCall();
      expect(input.referenceImages).toBeUndefined();
      await expect(input.prompt).toMatchFileSnapshot('./__prompts__/commenter-sans-copie.txt');
    });

    it('adds the text of the bar as an overall note, last', async () => {
      sourceNode(null, 'UPLOADED');
      await POST(commentReq(fields({ instruction: 'Lumière du soir' })), ctx());
      const { prompt } = engineCall().input;
      expect(prompt).toContain('- Overall note: Lumière du soir\n3. INTEGRATION');
    });

    it('passes an explicit ratio and size on, and keeps the coordinates as sent', async () => {
      sourceNode(null, 'UPLOADED');
      await POST(commentReq(fields({ ratio: '1:1', resolution: '4k' })), ctx());
      const { input } = engineCall();
      expect(input).toMatchObject({ aspectRatio: '1:1', resolution: '4k' });
      expect(input.prompt).toContain(
        '- Marker 1, at 20% from the left, 40% from the top (the middle-left): Façade en bardage bois',
      );
      expect(input.prompt).toContain(
        '- Marker 2, at 70% from the left, 85% from the top (the bottom-right): Sol en pierre claire',
      );
    });
  });
});

// Étape 3C.3: an Ajouter or a retouch lists the materials of the SOURCE
// image — its detections and the user's corrections on it, resolved — to be
// kept, and every variant's Generation.promptMaterials keeps exactly that
// list; since 2026-10-19 whatever the source's ambiance (one path). Commenter
// reads none and sends none ([]). The project's old sheet stays whole in
// materialsSnapshot only.
describe('POST /api/projects/[projectId]/edit — materials of the source image (étape 3C.3)', () => {
  const OTHER_NODE_ID = 'node-other';
  const SHEET = [
    { face: 'facade_principale', valeur: 'Bardage bois', source: 'auto', confidence: 92 },
    { face: 'toiture', valeur: 'Zinc', source: 'manuel', confidence: null },
  ];

  function sourceIs(id: string, preset: string | null, kind = 'GENERATED') {
    prismaMock.renderNode.findUnique.mockResolvedValue({
      id,
      projectId: PROJECT_ID,
      blobUrl: `https://blob.test/${id}.jpg`,
      mimeType: 'image/jpeg',
      kind,
      preset,
    } as never);
  }

  const addFields = (overrides: Record<string, string> = {}) =>
    baseFields({ editType: 'add_element', zone: '', instruction: 'Un banc en bois', ...overrides });
  const prompt = (i = 0) => (mockGenerate.mock.calls[i]?.[1] as { prompt: string }).prompt;
  const stored = () =>
    prismaMock.generation.create.mock.calls.map(
      (c) =>
        c[0]?.data as unknown as {
          prompt: string;
          materialsSnapshot: unknown;
          promptMaterials: { face: string; valeur: string }[];
        },
    );

  function commentReq(overrides: Record<string, string> = {}): NextRequest {
    const form = new FormData();
    for (const [k, v] of Object.entries({
      sourceNodeId: SOURCE_NODE_ID,
      editType: 'annotate',
      variantCount: '1',
      engine: 'nanobanana',
      annotations: JSON.stringify([{ x: 50, y: 50, comment: 'Volets rouges' }]),
      ...overrides,
    }))
      form.append(k, v);
    return new NextRequest(`https://test/api/projects/${PROJECT_ID}/edit`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer valid-access-token',
        'x-csrf-token': 'csrf-tok',
        cookie: 'app-csrf=csrf-tok',
      },
      body: form,
    });
  }

  const dbDown = () =>
    Object.assign(new Error('Can’t reach database server at db.internal:5432'), {
      code: 'P1001',
    });

  describe('isolation per image', () => {
    it('two images of one project: each edit lists its own correction, never the other’s', async () => {
      imageMaterials(
        [],
        [
          correction(SOURCE_NODE_ID, 'toiture', 'Ardoise'),
          correction(OTHER_NODE_ID, 'toiture', 'Tuile'),
        ],
      );
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      await POST(makeReq(addFields(), pngFile()), ctx());
      sourceIs(OTHER_NODE_ID, 'jour_ext');
      await POST(makeReq(addFields({ sourceNodeId: OTHER_NODE_ID }), pngFile()), ctx());

      expect(prompt(0)).toBe(added([['toiture', 'Ardoise']]));
      expect(prompt(1)).toBe(added([['toiture', 'Tuile']]));
      expect(
        prismaMock.materialCorrection.findMany.mock.calls.map(
          (c) => (c[0] as { where: unknown }).where,
        ),
      ).toEqual([{ nodeId: SOURCE_NODE_ID }, { nodeId: OTHER_NODE_ID }]);
      const [first, second] = stored();
      expect(first?.promptMaterials).toEqual([
        { face: 'toiture', valeur: 'Ardoise', origin: 'correction', nodeId: SOURCE_NODE_ID },
      ]);
      expect(second?.promptMaterials).toEqual([
        { face: 'toiture', valeur: 'Tuile', origin: 'correction', nodeId: OTHER_NODE_ID },
      ]);
    });

    it('an image with nothing of its own does not inherit the project’s old manual corrections', async () => {
      sourceIs(SOURCE_NODE_ID, 'nuit_int');
      prismaMock.material.findMany.mockResolvedValue(SHEET as never);
      imageMaterials([], [correction(OTHER_NODE_ID, 'toiture', 'Ardoise')]);
      const res = await POST(makeReq(addFields(), pngFile()), ctx());
      expect(res.status).toBe(201);
      expect(prompt()).toBe(added());
      expect(stored()[0]?.promptMaterials).toEqual([]);
      expect(stored()[0]?.materialsSnapshot).toEqual(SHEET);
      expect(prismaMock.material.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('priority, on Ajouter and the retouch', () => {
    it('a correction replaces its detected face, a null correction removes one, the others stay', async () => {
      sourceIs(SOURCE_NODE_ID, 'esquisse');
      imageMaterials(
        [
          detection(SOURCE_NODE_ID, 'facade_principale', 'Enduit blanc', 0, 90),
          detection(SOURCE_NODE_ID, 'toiture', 'Tuile', 1, 75),
          detection(SOURCE_NODE_ID, 'sol', 'Parquet', 2, 60),
        ],
        [
          correction(SOURCE_NODE_ID, 'facade_principale', 'Bardage bois'),
          correction(SOURCE_NODE_ID, 'toiture', null),
        ],
      );
      await POST(makeReq(addFields(), pngFile()), ctx());
      expect(prompt()).toBe(
        added([
          ['facade_principale', 'Bardage bois'],
          ['sol', 'Parquet'],
        ]),
      );
      expect(stored()[0]?.promptMaterials).toEqual([
        {
          face: 'facade_principale',
          valeur: 'Bardage bois',
          origin: 'correction',
          nodeId: SOURCE_NODE_ID,
        },
        {
          face: 'sol',
          valeur: 'Parquet',
          origin: 'detection',
          nodeId: SOURCE_NODE_ID,
          confidence: 60,
        },
      ]);
    });

    it('a retouch on a zone uses the same list as Ajouter', async () => {
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      imageMaterials([detection(SOURCE_NODE_ID, 'sol', 'Parquet')], []);
      await POST(makeReq(baseFields()), ctx());
      expect(prompt()).toBe(
        buildZonePrompt({
          engine: 'nanobanana',
          zone: { x: 10, y: 10, width: 20, height: 20 },
          instruction: 'ajoute une fenetre',
          materials: [{ face: 'sol', valeur: 'Parquet' }],
        }),
      );
      expect(stored()[0]?.promptMaterials.map((m) => m.face)).toEqual(['sol']);
    });
  });

  describe('variants', () => {
    it('every variant carries the snapshot of its own prompt — one read, one source image', async () => {
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      imageMaterials([], [correction(SOURCE_NODE_ID, 'toiture', 'Ardoise')]);
      await POST(makeReq(addFields({ variantCount: '3' }), pngFile()), ctx());
      expect(mockGenerate).toHaveBeenCalledTimes(3);
      const rows = stored();
      expect(rows).toHaveLength(3);
      rows.forEach((row, i) => {
        expect(row.prompt).toBe(prompt(i));
        expect(row.promptMaterials).toEqual([
          { face: 'toiture', valeur: 'Ardoise', origin: 'correction', nodeId: SOURCE_NODE_ID },
        ]);
      });
      expect(prismaMock.materialCorrection.findMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.materialDetection.findMany).toHaveBeenCalledTimes(1);
    });

    it('a partial success stores the same snapshot on each variant actually made', async () => {
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      imageMaterials([], [correction(SOURCE_NODE_ID, 'toiture', 'Ardoise')]);
      mockGenerate
        .mockResolvedValueOnce({ imageBuffer: Buffer.from('a'), mimeType: 'image/png' })
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({ imageBuffer: Buffer.from('c'), mimeType: 'image/png' });
      const res = await POST(makeReq(addFields({ variantCount: '3' }), pngFile()), ctx());
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ requestedCount: 3, createdCount: 2 });
      expect(stored()).toHaveLength(2);
      for (const row of stored()) {
        expect(row.promptMaterials).toEqual([
          { face: 'toiture', valeur: 'Ardoise', origin: 'correction', nodeId: SOURCE_NODE_ID },
        ]);
      }
      expect(mockRefundCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 4);
    });
  });

  describe('Commenter reads none; Ajouter reads them whatever the source', () => {
    it('Commenter reads no material and sends none: [] on every variant', async () => {
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      imageMaterials([], [correction(SOURCE_NODE_ID, 'toiture', 'Ardoise')]);
      prismaMock.material.findMany.mockResolvedValue(SHEET as never);
      const res = await POST(commentReq({ variantCount: '2' }), ctx());
      expect(res.status).toBe(201);
      expect(prismaMock.materialCorrection.findMany).not.toHaveBeenCalled();
      expect(prismaMock.materialDetection.findMany).not.toHaveBeenCalled();
      for (let i = 0; i < 2; i++) {
        expect(prompt(i)).not.toContain('Recorded materials');
        expect(prompt(i)).not.toContain('Ardoise');
        expect(prompt(i)).not.toContain('Zinc');
      }
      expect(stored().map((r) => r.promptMaterials)).toEqual([[], []]);
    });

    it('Commenter still works when the materials could not be read: it never reads them', async () => {
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      prismaMock.materialCorrection.findMany.mockRejectedValue(dbDown());
      const res = await POST(commentReq(), ctx());
      expect(res.status).toBe(201);
    });

    it.each([
      ['an uploaded photo', null, 'UPLOADED'],
      ['a render made with no ambiance (C0)', null, 'GENERATED'],
      ['a 3D plan', 'plan_3d', 'GENERATED'],
    ] as const)(
      'Ajouter on %s reads the image’s materials and keeps them',
      async (_l, preset, kind) => {
        sourceIs(SOURCE_NODE_ID, preset, kind);
        imageMaterials([], [correction(SOURCE_NODE_ID, 'toiture', 'Ardoise')]);
        await POST(makeReq(addFields(), pngFile()), ctx());
        expect(prompt()).toBe(added([['toiture', 'Ardoise']]));
        expect(prismaMock.materialCorrection.findMany).toHaveBeenCalledTimes(1);
        expect(stored()[0]?.promptMaterials).toEqual([
          { face: 'toiture', valeur: 'Ardoise', origin: 'correction', nodeId: SOURCE_NODE_ID },
        ]);
      },
    );
  });

  describe('when the materials of the image cannot be read', () => {
    it.each([
      ['its corrections', 'materialCorrection'],
      ['its detections', 'materialDetection'],
    ] as const)(
      'a failed read of %s is a 503 MATERIALS_UNAVAILABLE, before the rate limit, the quota and the engine',
      async (_label, table) => {
        sourceIs(SOURCE_NODE_ID, 'jour_ext');
        imageMaterials(
          [detection(SOURCE_NODE_ID, 'sol', 'Parquet')],
          [correction(SOURCE_NODE_ID, 'toiture', 'Ardoise')],
        );
        prismaMock[table].findMany.mockRejectedValue(dbDown());
        prismaMock.material.findMany.mockResolvedValue(SHEET as never);

        const res = await POST(makeReq(addFields({ variantCount: '2' }), pngFile()), ctx());
        expect(res.status).toBe(503);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body).toEqual({
          error: 'MATERIALS_UNAVAILABLE',
          message: 'Materials are unavailable, try again',
        });
        expect(JSON.stringify(body)).not.toContain('db.internal');
        // Nothing charged, nothing produced, no partial list, no fallback.
        expect(mockEnforceGenerationRateLimit).not.toHaveBeenCalled();
        expect(mockDebitCredits).not.toHaveBeenCalled();
        expect(mockModerateImage).not.toHaveBeenCalled();
        expect(global.fetch).not.toHaveBeenCalled();
        expect(mockGenerate).not.toHaveBeenCalled();
        expect(prismaMock.material.findMany).not.toHaveBeenCalled();
        expect(prismaMock.renderNode.create).not.toHaveBeenCalled();
        expect(prismaMock.generation.create).not.toHaveBeenCalled();
        expect(mockRefundCredits).not.toHaveBeenCalled();
      },
    );

    it('is not a timeout: no 504, no GENERATION_TIMEOUT code', async () => {
      sourceIs(SOURCE_NODE_ID, 'jour_ext');
      prismaMock.materialCorrection.findMany.mockRejectedValue(dbDown());
      const res = await POST(makeReq(addFields(), pngFile()), ctx());
      const body = (await res.json()) as Record<string, unknown>;
      expect(res.status).not.toBe(504);
      expect(body).not.toHaveProperty('code');
      expect(body.error).not.toBe('GENERATION_TIMEOUT');
    });
  });
});

// Étape 3B.4: a 504 only when every variant ran out of time.
describe('POST /api/projects/[projectId]/edit — engine deadline (étape 3B.4)', () => {
  const timeout = () => new EngineTimeoutError('nanobanana', 180_000);

  it('declares a 300 s maxDuration', () => {
    expect(maxDuration).toBe(300);
  });

  it('504s with GENERATION_TIMEOUT when every variant runs out of time, and charges nothing', async () => {
    mockGenerate.mockRejectedValue(timeout());
    const res = await POST(makeReq(baseFields({ variantCount: '2' })), ctx());
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({
      code: 'GENERATION_TIMEOUT',
      message: 'Generation timed out',
    });
    expect(mockRefundCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 8);
  });

  it('keeps 502 when the variants fail for mixed reasons (a timeout and another error)', async () => {
    mockGenerate.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(new Error('boom'));
    const res = await POST(makeReq(baseFields({ variantCount: '2' })), ctx());
    expect(res.status).toBe(502);
    expect(((await res.json()) as { code: string }).code).toBe('GENERATION_FAILED');
  });

  it('keeps the partial success when one variant runs out of time and another succeeds', async () => {
    mockGenerate
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce({ imageBuffer: Buffer.from('b'), mimeType: 'image/png' });
    const res = await POST(makeReq(baseFields({ variantCount: '2' })), ctx());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { createdCount: number; requestedCount: number };
    expect(body).toMatchObject({ requestedCount: 2, createdCount: 1 });
    expect(mockRefundCredits).toHaveBeenCalledWith(prismaMock, USER_ID, 4);
  });
});
