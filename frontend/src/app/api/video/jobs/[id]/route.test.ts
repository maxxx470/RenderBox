import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { deleteBlobs } = vi.hoisted(() => ({ deleteBlobs: vi.fn() }));
vi.mock('@/lib/server/upload/vercel-blob-client', () => ({ deleteBlobs }));
vi.mock('@/lib/server/auth', () => ({ verifyCsrf: () => null }));
vi.mock('@/lib/server/middleware', () => ({ requireAuth: async () => ({ user: { sub: 'u1' } }) }));

import { DELETE } from './route';

const call = () =>
  DELETE(new NextRequest('http://localhost/api/video/jobs/j1', { method: 'DELETE' }), {
    params: Promise.resolve({ id: 'j1' }),
  });

beforeEach(() => {
  deleteBlobs.mockReset().mockResolvedValue(undefined);
});

describe('DELETE /api/video/jobs/[id]', () => {
  it('looks for the clip under the signed-in account only', async () => {
    prismaMock.videoJob.findFirst.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
    expect(prismaMock.videoJob.findFirst.mock.calls[0]![0]!.where).toEqual({
      id: 'j1',
      userId: 'u1',
    });
    expect(deleteBlobs).not.toHaveBeenCalled();
  });

  it('removes the file, then empties the row, which stays for the accounts', async () => {
    prismaMock.videoJob.findFirst.mockResolvedValue({
      status: 'SUCCEEDED',
      blobUrl: 'r2:clips/u1/j1.mp4',
    } as never);
    expect((await call()).status).toBe(200);
    expect(deleteBlobs).toHaveBeenCalledWith(['r2:clips/u1/j1.mp4']);
    expect(prismaMock.videoJob.updateMany.mock.calls[0]![0].data).toEqual({
      blobUrl: null,
      sizeBytes: null,
      prompt: '',
    });
  });

  it('keeps the row when the file could not be removed', async () => {
    prismaMock.videoJob.findFirst.mockResolvedValue({
      status: 'SUCCEEDED',
      blobUrl: 'r2:x',
    } as never);
    deleteBlobs.mockRejectedValue(new Error('down'));
    expect((await call()).status).toBe(502);
    expect(prismaMock.videoJob.updateMany).not.toHaveBeenCalled();
  });
});
