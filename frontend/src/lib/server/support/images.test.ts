import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/server/middleware', () => ({ requireAuth: vi.fn(), requireAdmin: vi.fn() }));
vi.mock('@/lib/server/upload/vercel-blob-client', () => ({
  readableUrl: vi.fn(async () => 'https://signed.example/x.jpg'),
  deleteBlobs: vi.fn(async () => undefined),
}));

import { requireAdmin, requireAuth } from '@/lib/server/middleware';
import { deleteBlobs } from '@/lib/server/upload/vercel-blob-client';
import { GET } from '@/app/api/support/images/[messageId]/[index]/route';
import { splitImages, withImages } from './images';
import { purgeAnsweredMessages, readUserConversation } from './messages';

const KEY = 'r2:renderbox/support/u1/a.jpg';
const stored = withImages('Voici', [KEY]);
const get = (index = '0') =>
  GET(new NextRequest('http://localhost/x'), {
    params: Promise.resolve({ messageId: 'm1', index }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuth).mockResolvedValue({ user: { sub: 'u1' } } as never);
  vi.mocked(requireAdmin).mockResolvedValue(
    NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 }) as never,
  );
  prismaMock.supportMessage.findUnique.mockResolvedValue({
    userId: 'u1',
    fromAdmin: true,
    body: stored,
  } as never);
});

describe('pictures in a team answer', () => {
  it('come back out of the text, several or alone', () => {
    expect(splitImages({ body: withImages('A\nB', ['r2:x', 'r2:y']), fromAdmin: true })).toEqual({
      body: 'A\nB',
      stored: ['r2:x', 'r2:y'],
    });
    expect(splitImages({ body: withImages('', ['r2:x']), fromAdmin: true }).body).toBe('');
  });

  it('never come from what a user typed', async () => {
    expect(splitImages({ body: stored, fromAdmin: false }).stored).toEqual([]);
    prismaMock.supportMessage.findUnique.mockResolvedValue({
      userId: 'u1',
      fromAdmin: false,
      body: stored,
    } as never);
    expect((await get()).status).toBe(404);
  });

  it('the user gets a count, never the stored address', async () => {
    prismaMock.supportMessage.findMany.mockResolvedValueOnce([
      { id: 'm1', fromAdmin: true, body: stored, createdAt: new Date(), readAt: null },
    ] as never);
    const [m] = await readUserConversation(prismaMock, 'u1');
    expect(m).toMatchObject({ body: 'Voici', images: 1 });
  });

  it('opens for its user and for an admin, not for another account', async () => {
    expect((await get()).headers.get('location')).toBe('https://signed.example/x.jpg');
    expect((await get('1')).status).toBe(404);

    vi.mocked(requireAuth).mockResolvedValue({ user: { sub: 'other' } } as never);
    expect((await get()).status).toBe(404);
    vi.mocked(requireAdmin).mockResolvedValue({ admin: { id: 'adm' } } as never);
    expect((await get()).status).toBe(302);
  });

  it('the files go when the answer is purged', async () => {
    (prismaMock.$queryRaw as unknown as Mock).mockResolvedValueOnce([{ body: stored }]);
    await purgeAnsweredMessages(prismaMock, new Date());
    expect(deleteBlobs).toHaveBeenCalledWith([KEY]);
  });
});
