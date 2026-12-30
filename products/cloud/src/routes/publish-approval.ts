import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { parseAccept } from 'hono/utils/accept';
import { matchStudioLocale } from '../../packages/design-system/metadata.js';
import { isHtmlApproval, publishApprovalId, type PublishApproval, type PublishApprovals } from '../../shared/publish-approval.ts';
import { isPublishApprovalSubmission, publishApprovalPage, publishApprovalPageHeaders } from '../../shared/publish-approval-page.ts';
import { getAuthContext, type AuthEnv } from '../auth/middleware.ts';
import { cloudPublishIdentity, isCloudPublishBrowserActor } from '../services/publish-approval.ts';

export function publishApprovalRoutes(
  approvals: PublishApprovals, auth: MiddlewareHandler<AuthEnv>, origin: string,
  completeReview?: (id: string, record: PublishApproval) => Promise<'published' | 'undelivered' | 'unavailable'>,
) {
  const router = new Hono<AuthEnv>();
  router.use('/:id', async (c, next) => {
    const response = await auth(c, next);
    const result = response instanceof Response ? response : c.res;
    return result.status === 401
      ? new Response(publishApprovalPage('signed_out'), { status: 401, headers: publishApprovalPageHeaders })
      : result;
  });
  router.post('/:id', bodyLimit({ maxSize: 1024, onError: () =>
    new Response(publishApprovalPage('unavailable'), { status: 413, headers: publishApprovalPageHeaders })
  }));
  router.on(['GET', 'POST'], '/:id', async c => {
    const id = c.req.param('id');
    const actor = getAuthContext(c);
    const respond = (status: number, state: Parameters<typeof publishApprovalPage>[0], record?: Parameters<typeof publishApprovalPage>[1]) => {
      const locale = record && isHtmlApproval(record)
        ? matchStudioLocale(parseAccept(c.req.header('Accept-Language') ?? '').filter(({ q }) => q > 0).map(({ type }) => type))
        : undefined;
      return new Response(publishApprovalPage(state, record, false, locale), { status, headers: publishApprovalPageHeaders });
    };
    if (!isCloudPublishBrowserActor(actor, c.req.header('Authorization'))) return respond(401, 'signed_out');
    if (!publishApprovalId.test(id)) return respond(404, 'unavailable');

    const identity = cloudPublishIdentity(actor);
    const record = await approvals.read(id, identity);
    if (!record) return respond(404, 'unavailable');
    if (isHtmlApproval(record)) {
      if (actor.authMethod !== 'session_cookie') return respond(401, 'signed_out');
      if (record.ownerId !== (actor.appUserId ?? actor.userId)) return respond(404, 'unavailable');
    }
    if (c.req.method === 'GET') return respond(200, record.approved ? 'approved' : 'pending', record);
    if (!isPublishApprovalSubmission({
      origin: c.req.header('Origin'), site: c.req.header('Sec-Fetch-Site'), mode: c.req.header('Sec-Fetch-Mode'),
      destination: c.req.header('Sec-Fetch-Dest'), activation: c.req.header('Sec-Fetch-User'),
    }, origin)) return respond(403, 'unavailable');
    const decision = new URLSearchParams(await c.req.text()).get('decision');
    if (decision !== 'approve' && decision !== 'decline') return respond(400, 'unavailable');
    if (!await approvals.decide(id, identity, decision === 'approve')) return respond(409, 'unavailable');
    if (decision === 'approve' && completeReview && record.action === 'deploy'
      && record.parameters.channel === 'feishu' && record.parameters.feishuReview) {
      const result = await completeReview(id, record);
      return respond(result === 'unavailable' ? 409 : 200, result, record);
    }
    return respond(200, decision === 'approve' ? 'approved' : 'declined', record);
  });
  return router;
}
