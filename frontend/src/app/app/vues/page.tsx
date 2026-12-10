// /app/vues — other images of a project already rendered: a close-up, another
// angle, the client pack, a transparent background, layers (owner, 2026-12-10).
//
// Opened from a render it arrives with ?projet=&image= and starts on that
// image. Ownership is not checked here: the image proxy and the views route
// both refuse a node the caller does not own.
import { loadAppSurface } from '../surface-data';
import { loadShell } from '../shell-data';
import { loadRecentRenders } from '../recent-renders';
import { ViewsClient } from './ViewsClient';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export default async function AppViewsPage({
  searchParams,
}: {
  searchParams: Promise<{ projet?: string | string[]; image?: string | string[] }>;
}) {
  const [surface, params, { auth }] = await Promise.all([
    loadAppSurface('views'),
    searchParams,
    loadShell(),
  ]);
  const recentRenders = await loadRecentRenders(auth.user.sub);
  const projectId = typeof params.projet === 'string' ? params.projet : '';
  const nodeId = typeof params.image === 'string' ? params.image : '';
  return (
    <ViewsClient
      surface={surface}
      initialSession={
        ID.test(projectId) && ID.test(nodeId) ? { projectId, sourceNodeId: nodeId } : null
      }
      recentRenders={recentRenders}
    />
  );
}
