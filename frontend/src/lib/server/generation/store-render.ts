// Writing a finished render (2026-12-16). The engine has been paid by the
// time we get here, and the customer may have deleted the source image while
// it worked: the insert then broke on its parent, the request threw, every
// credit came back — with the variants already stored kept for free.
//
//   - source gone, project still there → the render is kept, at the root;
//   - project gone → nothing to attach it to: the file is removed and
//     ProjectGoneError is thrown. The caller does not refund it.
import 'server-only';
import type { Prisma, PrismaClient } from '@prisma/client';
import { deleteBlobs } from '@/lib/server/upload/vercel-blob-client';
import { log } from '@/lib/server/observability/log';

export class ProjectGoneError extends Error {
  constructor() {
    super('The project was deleted while the render was being made');
    this.name = 'ProjectGoneError';
  }
}

const isMissingParent = (err: unknown): boolean => {
  const code = (err as { code?: string } | null)?.code;
  return code === 'P2003' || code === 'P2025';
};

export async function storeRender(
  prisma: PrismaClient,
  node: Prisma.RenderNodeUncheckedCreateInput,
  generation: Omit<Prisma.GenerationUncheckedCreateInput, 'nodeId'>,
): Promise<string> {
  const write = (data: Prisma.RenderNodeUncheckedCreateInput) =>
    prisma.$transaction(async (tx) => {
      const created = await tx.renderNode.create({ data, select: { id: true } });
      await tx.generation.create({ data: { ...generation, nodeId: created.id } });
      return created.id;
    });

  try {
    return await write(node);
  } catch (err) {
    try {
      if (!isMissingParent(err)) throw err;
      const project = await prisma.project.findUnique({
        where: { id: node.projectId },
        select: { id: true },
      });
      if (!project) throw new ProjectGoneError();
      return await write({ ...node, parentId: null });
    } catch (final) {
      // No row points at the file any more: do not leave it behind.
      await deleteBlobs([node.blobUrl]).catch((e: unknown) =>
        log.warn('render: an orphan file could not be removed', { err: String(e) }),
      );
      throw isMissingParent(final) ? new ProjectGoneError() : final;
    }
  }
}
