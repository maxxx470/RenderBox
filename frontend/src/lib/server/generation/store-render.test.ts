// The engine is paid before the render is stored: what a deletion made
// meanwhile does to it (security pass, 2026-12-16).
import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { deleteBlobs } = vi.hoisted(() => ({ deleteBlobs: vi.fn() }));
vi.mock('@/lib/server/upload/vercel-blob-client', () => ({ deleteBlobs }));

import { ProjectGoneError, storeRender } from './store-render';

const node = {
  projectId: 'p1',
  parentId: 'source',
  kind: 'GENERATED',
  blobUrl: 'r2:images/x',
  mimeType: 'image/png',
  sizeBytes: 1,
};
const generation = { engine: 'nanobanana', prompt: 'x', materialsSnapshot: [] };
const missing = () => Object.assign(new Error('FK'), { code: 'P2003' });

beforeEach(() => {
  deleteBlobs.mockReset().mockResolvedValue(undefined);
  prismaMock.$transaction.mockImplementation((async (cb: (tx: unknown) => unknown) =>
    cb(prismaMock)) as never);
});

describe('storeRender', () => {
  it('keeps the render at the root when only its source was deleted', async () => {
    prismaMock.renderNode.create
      .mockRejectedValueOnce(missing())
      .mockResolvedValueOnce({ id: 'n1' } as never);
    prismaMock.project.findUnique.mockResolvedValue({ id: 'p1' } as never);
    expect(await storeRender(prismaMock, node, generation)).toBe('n1');
    expect(prismaMock.renderNode.create.mock.calls[1]![0].data.parentId).toBeNull();
    expect(deleteBlobs).not.toHaveBeenCalled();
  });

  it('says the project is gone, and leaves no file behind', async () => {
    prismaMock.renderNode.create.mockRejectedValue(missing());
    prismaMock.project.findUnique.mockResolvedValue(null);
    await expect(storeRender(prismaMock, node, generation)).rejects.toBeInstanceOf(
      ProjectGoneError,
    );
    expect(deleteBlobs).toHaveBeenCalledWith(['r2:images/x']);
  });

  it('passes any other failure on, the file removed', async () => {
    prismaMock.renderNode.create.mockRejectedValue(new Error('db down'));
    await expect(storeRender(prismaMock, node, generation)).rejects.toThrow('db down');
    expect(deleteBlobs).toHaveBeenCalledTimes(1);
  });
});
