import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, it, expect, vi } from 'vitest';

const { deleteBlobs } = vi.hoisted(() => ({ deleteBlobs: vi.fn() }));
vi.mock('@/lib/server/upload/vercel-blob-client', () => ({ deleteBlobs }));

import { purgeDeletedAccounts } from './soft-delete';

beforeEach(() => {
  deleteBlobs.mockReset().mockResolvedValue(undefined);
  prismaMock.$transaction.mockImplementation((async (cb: (tx: unknown) => unknown) =>
    cb(prismaMock)) as never);
  prismaMock.renderNode.findMany.mockResolvedValue([]);
  prismaMock.videoJob.findMany.mockResolvedValue([]);
});

describe('purgeDeletedAccounts', () => {
  it('removes the images and clips with the account', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([{ id: 'u1' }] as never);
    prismaMock.renderNode.findMany.mockResolvedValue([{ blobUrl: 'r2:images/a' }] as never);
    prismaMock.videoJob.findMany.mockResolvedValue([{ blobUrl: 'r2:clips/b' }] as never);
    await purgeDeletedAccounts({ prisma: prismaMock });
    expect(deleteBlobs).toHaveBeenCalledWith(['r2:images/a', 'r2:clips/b']);
  });

  it('never touches the files of an account that cannot be deleted', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([{ id: 'u1' }] as never);
    prismaMock.renderNode.findMany.mockResolvedValue([{ blobUrl: 'r2:images/a' }] as never);
    prismaMock.user.delete.mockRejectedValue(Object.assign(new Error('FK'), { code: 'P2003' }));
    expect(await purgeDeletedAccounts({ prisma: prismaMock })).toEqual({ purged: 0, skipped: 1 });
    expect(deleteBlobs).not.toHaveBeenCalled();
  });

  it('keeps the account for the next run when its files could not be removed', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([{ id: 'u1' }] as never);
    prismaMock.renderNode.findMany.mockResolvedValue([{ blobUrl: 'r2:images/a' }] as never);
    deleteBlobs.mockRejectedValue(new Error('R2 down'));
    expect(await purgeDeletedAccounts({ prisma: prismaMock })).toEqual({ purged: 0, skipped: 1 });
  });

  it('hard-deletes candidates past the grace window', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([{ id: 'u1' }, { id: 'u2' }] as never);
    prismaMock.user.delete.mockResolvedValue({} as never);

    const result = await purgeDeletedAccounts({ prisma: prismaMock, graceDays: 30 });

    expect(result).toEqual({ purged: 2, skipped: 0 });
    expect(prismaMock.user.delete).toHaveBeenCalledTimes(2);
    const whereArg = prismaMock.user.findMany.mock.calls[0]![0]!.where as {
      deletedAt: { lt: Date };
    };
    expect(whereArg.deletedAt.lt).toBeInstanceOf(Date);
  });

  it('returns { purged: 0, skipped: 0 } with no candidates (no delete calls)', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([] as never);
    const result = await purgeDeletedAccounts({ prisma: prismaMock });
    expect(result).toEqual({ purged: 0, skipped: 0 });
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it('skips (does not throw) a row that fails with FK restrict P2003', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([{ id: 'u1' }, { id: 'u2' }] as never);
    prismaMock.user.delete
      .mockRejectedValueOnce(Object.assign(new Error('FK restrict'), { code: 'P2003' }))
      .mockResolvedValueOnce({} as never);

    const result = await purgeDeletedAccounts({ prisma: prismaMock });
    expect(result).toEqual({ purged: 1, skipped: 1 });
  });

  it('re-throws an unrelated error', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([{ id: 'u1' }] as never);
    prismaMock.user.delete.mockRejectedValueOnce(new Error('boom'));
    await expect(purgeDeletedAccounts({ prisma: prismaMock })).rejects.toThrow('boom');
  });

  it('uses batchSize as the findMany take', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([] as never);
    await purgeDeletedAccounts({ prisma: prismaMock, batchSize: 42 });
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 42 }));
  });
});
