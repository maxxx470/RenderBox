import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('server-only', () => ({}));
const requireAdmin = vi.fn();
const findMany = vi.fn();
const findUnique = vi.fn();
vi.mock('@/lib/server/middleware', () => ({
  requireAdmin: (...a: unknown[]) => requireAdmin(...a),
}));
vi.mock('@/lib/server/middleware/rate-limit-by-userid', () => ({
  enforceAdminRateLimit: async () => null,
}));
vi.mock('@/lib/server/prisma', () => ({
  prisma: {
    videoJob: {
      findMany: (...a: unknown[]) => findMany(...a),
      findUnique: (...a: unknown[]) => findUnique(...a),
    },
  },
}));

import { GET } from './route';
import { GET as GET_FILE } from './[id]/file/route';

const req = (q = '') => new NextRequest(`https://x.test/api/admin/videos${q}`);
const forbidden = () => NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
const row = {
  id: 'v1',
  createdAt: new Date('2026-12-10T21:44:00Z'),
  model: 'veo-3-1',
  duration: 4,
  resolution: '1080p',
  status: 'FAILED',
  creditsCharged: 65,
  refundedAt: new Date('2026-12-10T21:44:02Z'),
  sourceNodeId: 'n1',
  blobUrl: null as string | null,
  user: { id: 'u1', name: null, email: 'a@b.co' },
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ admin: { id: 'adm' } });
});

describe('GET /api/admin/videos', () => {
  it('refuses a non-admin, on the list and on the file', async () => {
    requireAdmin.mockImplementation(async () => forbidden());
    expect((await GET(req())).status).toBe(403);
    const file = await GET_FILE(req('/v1/file'), { params: Promise.resolve({ id: 'v1' }) });
    expect(file.status).toBe(403);
    expect(findMany).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('lists failed clips with their refund and never leaks the stored location', async () => {
    findMany.mockResolvedValue([
      row,
      { ...row, id: 'v2', status: 'SUCCEEDED', refundedAt: null, blobUrl: 'r2:secret/key.mp4' },
    ]);
    const res = await GET(req('?userId=u1'));
    const text = await res.text();
    expect(text).not.toContain('secret');
    const { items } = JSON.parse(text);
    expect(items[0]).toMatchObject({ refunded: true, hasFile: false, creditsCharged: 65 });
    expect(items[1]).toMatchObject({ refunded: false, hasFile: true });
    expect(findMany.mock.calls[0]![0].where).toMatchObject({ userId: 'u1' });
  });

  it('answers 404 for a clip that was never produced', async () => {
    findUnique.mockResolvedValue({ status: 'FAILED', blobUrl: null, mimeType: null });
    const res = await GET_FILE(req('/v1/file'), { params: Promise.resolve({ id: 'v1' }) });
    expect(res.status).toBe(404);
  });
});
