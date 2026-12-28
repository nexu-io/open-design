import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Response for a `/editor-assets/*` or `/guide-assets/viewer.*` request whose file is absent.
 *
 * A missing Studio build is a deployment fault (503). A file missing from an existing build is a
 * client error: stale hashed chunks from a previous release, or crawler guesses (404). The 404 is
 * `no-store` so a request that reaches a not-yet-updated replica cannot pin the miss at the edge.
 */
export function missingStudioBuildAssetResponse(buildRoot: string, headOnly: boolean): Response {
  if (existsSync(path.join(buildRoot, 'index.html'))) {
    return new Response(headOnly ? null : 'Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return new Response('Studio bundle asset not found. Run npm run build:studio.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
