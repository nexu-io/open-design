import type { Pool } from 'pg';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { extractMessageContent } from './completion.ts';
import { reviewProductionFilm } from './production-review.ts';
import { READER } from '../../../remake/episode-video.ts';
import type { FilmReviewFailure } from '../../../../../../packages/opentv-shared/remake-types.ts';
import type { FilmShot, FilmReview } from './direction/film-review.ts';

// A review is read-only with respect to video production. It cannot enqueue
// shots, update a price confirmation or change a canvas.
export async function checkFilm(db: Pool, env: NodeJS.ProcessEnv, actor: WorkspaceActor,
  projectId: string, assetId: string, shots: FilmShot[]): Promise<FilmReview & { reason?: FilmReviewFailure }> {
  const base = new URL(env.AMR_LINK_INTERNAL_URL || env.AMR_API_INTERNAL_URL!);
  if (!['https:', 'http:'].includes(base.protocol) || base.href !== base.origin + '/') throw new Error('Invalid AMR origin');
  const signal = AbortSignal.timeout(195000);
  // Log only stage and status. Never expose model payloads, credentials or video bytes.
  let reason: FilmReviewFailure = 'timeline';
  let httpStatus: number | undefined;
  const result = await reviewProductionFilm({
    onRead: tooLarge => { reason = tooLarge ? 'size' : 'media'; },
    db, workspaceId: actor.workspaceId, projectId, assetId, shots, signal,
    generate: async ({ system, prompt, video }) => {
      reason = 'timeout';
      const response = await fetch(new URL('/v1/chat/completions', base), {
        method: 'POST', redirect: 'error', signal, headers: {
          'x-internal-token': env.AMR_INTERNAL_TOKEN!, 'x-workspace-team-id': actor.workspaceId,
          'x-workspace-member-id': actor.memberId,
          'Idempotency-Key': 'film-review-' + assetId, 'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: env.OPENTV_ADAPT_FILM_MODEL?.trim() || READER,
          max_tokens: 8192, response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'Return JSON only. ' + system },
            { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: video } }] },
          ],
        }),
      });
      httpStatus = response.status;
      if (!response.ok) {
        reason = 'model';
        if (response.status === 402) reason = 'credits';
        if (response.status === 413) reason = 'size';
        await response.body?.cancel();
        throw new Error('Review unavailable');
      }
      reason = 'invalid';
      const choice = (await response.json()).choices?.[0];
      const finish = choice?.finish_reason;
      if (finish && (typeof finish !== 'string' || finish.trim().toLowerCase() !== 'stop')) throw new Error('Incomplete review');
      return extractMessageContent(choice?.message?.content);
    },
  }).catch(error => {
    if (!signal.aborted) throw error;
    reason = 'timeout';
    return { status: 'unavailable' as const, issues: [] };
  });
  if (result.status !== 'unavailable') return result;
  console.warn('[opentv-film-review-unavailable]', { assetId, reason, httpStatus });
  return { ...result, reason };
}
