import { runtimeEnv } from '../../shared/runtime-env.ts';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { TestContext } from 'node:test';
import { createDbHandle } from '../../src/db/client.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { createHtmlCommunityCmsRoutes } from '../../src/routes/html-community/cms-admin.ts';
import { createFeishuReviewRoutes } from '../../src/routes/html-community/feishu-review.ts';
import { createPgHtmlCommunityStore } from '../../src/services/html-community/pg-store.ts';
import { createCardSender, reviewSettings, type ReviewAction, type ReviewConfig, type ReviewTarget } from '../../src/services/html-community/review-card.ts';
import { applyReviewAction, retryReviewCard } from '../../src/services/html-community/review-queue.ts';
import { syncNextReview } from '../../src/workers/html-review-sync.ts';
import { createHarness } from './html-community.fixture.ts';

export const reviewerA = 'ou_' + randomBytes(16).toString('hex');
export const reviewerB = 'ou_' + randomBytes(16).toString('hex');
export const config = {
  APP_PUBLIC_ORIGIN: 'https://app.example.org', PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.org',
  HTML_COMMUNITY_REVIEW_PREVIEW_SECRET: randomUUID(),
  FEISHU_APP_ID: randomUUID(), FEISHU_APP_SECRET: randomUUID(), FEISHU_HTML_REVIEW_CHAT_ID: randomUUID(),
  HTML_COMMUNITY_REVIEWER_ACCOUNTS: JSON.stringify([
    { userId: 'reviewer-a', openId: reviewerA }, { userId: 'reviewer-b', openId: reviewerB },
  ]),
  FEISHU_HTML_REVIEW_OPEN_IDS: reviewerA + ', ' + reviewerB, FEISHU_HTML_REVIEW_ENCRYPT_KEY: randomUUID(),
  FEISHU_HTML_REVIEW_VERIFICATION_TOKEN: randomUUID(),
};
export const settings = reviewSettings(config)!;
export const author = { userId: 'creator', signedIn: true, plan: 'free', displayName: 'Creator', handle: 'creator' };
export const bundle = {
  title: 'Orbit', description: 'Explore planets and moons in an interactive sky chart.',
  htmlContent: '<!doctype html><html><head><title>Orbit</title></head><body><main>Orbit<canvas></canvas></main></body></html>',
};
export function payload(target: ReviewTarget, messageId: string, decision: ReviewAction['decision'], actor = reviewerA) {
  return {
    schema: '2.0',
    header: { app_id: settings.appId, token: settings.token, event_type: 'card.action.trigger', event_id: randomUUID() },
    event: { operator: { open_id: actor }, context: { open_message_id: messageId, open_chat_id: settings.chatId },
      action: { tag: 'button', value: { ...target, decision } } },
  };
}

export function signed(data: unknown, options: {
  seconds?: number; timestamp?: string; plaintext?: boolean; nonce?: string; wrongKey?: boolean;
} = {}) {
  const iv = randomBytes(16);
  const key = createHash('sha256').update(options.wrongKey ? randomUUID() : settings.encryptKey).digest();
  const aes = createCipheriv('aes-256-cbc', key, iv);
  const encrypt = Buffer.concat([iv, aes.update(JSON.stringify(data)), aes.final()]).toString('base64');
  const body = JSON.stringify(options.plaintext ? data : { encrypt }, null, 2);
  const time = options.timestamp ?? String(Math.floor(Date.now() / 1000) + (options.seconds ?? 0));
  const nonce = options.nonce ?? randomUUID();
  const signature = createHash('sha256').update(time + nonce + settings.encryptKey + body).digest('hex');
  return { method: 'POST', body, headers: {
    'X-Lark-Request-Timestamp': time, 'X-Lark-Request-Nonce': nonce, 'X-Lark-Signature': signature,
    'Content-Type': 'application/json',
  } };
}

export async function fakeFeishu(t: TestContext, request: typeof fetch = globalThis.fetch) {
  const requests: { method: string; path: string; content: string; uuid: string }[] = [];
  const messages = new Map<string, string>();
  let tokens = 0;
  const failures: ('lost' | 'error')[] = [];
  const server = createServer(async (req, res) => {
    if (req.url?.endsWith('/internal')) {
      tokens++;
      res.end(JSON.stringify({ code: 0, tenant_access_token: randomUUID(), expire: 7200 }));
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const { content, uuid, receive_id, msg_type } = JSON.parse(body);
    assert.ok(req.headers.authorization?.startsWith('Bearer '));
    requests.push({ method: req.method!, path: req.url!, content, uuid });
    const failure = failures.shift();
    if (failure === 'error') return res.end(JSON.stringify({ code: 123 }));
    if (req.method === 'POST') {
      assert.equal(req.url, '/open-apis/im/v1/messages?receive_id_type=chat_id');
      assert.equal(receive_id, settings.chatId);
      assert.equal(msg_type, 'interactive');
      assert.ok(uuid);
      if (!messages.has(uuid)) messages.set(uuid, randomUUID());
      if (failure === 'lost') return res.destroy();
      res.end(JSON.stringify({ code: 0, data: { message_id: messages.get(uuid) } }));
    } else {
      assert.equal(req.method, 'PATCH');
      res.end(JSON.stringify({ code: 0 }));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const previews: ReviewTarget[] = [];
  const transport: typeof fetch = (url, init) => {
    const { pathname, search } = new URL(String(url));
    return request('http://127.0.0.1:' + address.port + pathname + search, init);
  };
  const send = createCardSender(settings, async target => {
    previews.push(target);
    return 'https://preview.example.invalid/review';
  }, transport);
  return { send, transport, requests, messages, failures, previews, tokens: () => tokens };
}

export const pgOnly = { skip: !runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL };
export async function pgReview(t: TestContext, autoApproveEnabled = false,
  seoLlmConfig?: import('../../src/services/html-community/seo-enrichment.ts').HtmlSeoLlmConfig,
  options: { review?: ReviewConfig; schemaVersion?: 43 } = {}) {
  const url = new URL(runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL!);
  const schema = 'review_' + randomBytes(10).toString('hex');
  url.searchParams.set('options', '-c search_path=' + schema);
  const { db, pool, close } = createDbHandle({ connectionString: url.href, max: 6 });
  const background: Promise<unknown>[] = [];
  await pool.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await Promise.allSettled(background);
    try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await close(); }
  });
  const migrations = ['0041_html_community', '0042_html_community_deployments', '0043_html_community_seo_enrichment'];
  if (options.schemaVersion !== 43) migrations.push('0044_html_review_cards');
  for (const name of migrations) {
    await pool.query(await readFile(new URL('../../src/db/migrations/' + name + '.sql', import.meta.url), 'utf8'));
  }
  const reviewConfig = options.review ?? config;
  const h = await createHarness({ store: createPgHtmlCommunityStore(db), autoApproveEnabled, seoLlmConfig, reviewConfig });
  t.after(h.cleanup);
  const enrich = h.service['runSeoEnrichment'].bind(h.service);
  h.service['runSeoEnrichment'] = (...args) => {
    const task = enrich(...args);
    background.push(task);
    return task;
  };
  const fake = await fakeFeishu(t);
  const logger = createLogger({ sink() {} });
  const run = (send: typeof fake.send) => syncNextReview(db, send, logger);
  const next = () => run(fake.send);
  const callbacks = createFeishuReviewRoutes(reviewConfig, input => applyReviewAction(db, h.service, input));
  const cms = createHtmlCommunityCmsRoutes({ service: h.service, authenticate: h.authenticate, publicOrigin: h.appOrigin, retryCard: target => retryReviewCard(db, target) });
  const retry = (target: ReviewTarget, token: string = h.adminToken) => cms.request('/items/' + target.submissionId + '/retry-review-card', {
    method: 'POST', headers: { 'x-html-community-admin-token': token }, body: JSON.stringify({ version: target.version }),
  });
  const post = async (request: ReturnType<typeof signed>) => {
    const response = await callbacks.request('/feishu', request);
    assert.equal(response.status, 200);
    return (await response.json() as { toast: { content: string } }).toast.content;
  };
  const logs = async () => (await pool.query('SELECT actor_id, decision FROM html_community_moderation_log')).rows;
  return { ...h, ...fake, next, run, db, pool, callbacks, cms, post, retry, logs, screening: () => Promise.all(background) };
}

type CardButton = { tag: string; text: { content: string }; behaviors: { type: string; default_url: string; value: ReviewTarget & { decision: ReviewAction['decision'] } }[] };
/** Finds card buttons by behavior, so tests do not depend on the layout. */
export function cardButtons(content: string): CardButton[] {
  const walk = (node: unknown): CardButton[] => !node || typeof node !== 'object' ? []
    : (node as CardButton).tag === 'button' ? [node as CardButton] : Object.values(node).flatMap(walk);
  return walk(JSON.parse(content));
}
export const previewLink = (content: string) =>
  new URL(cardButtons(content).find(button => button.behaviors[0]!.type === 'open_url')!.behaviors[0]!.default_url);
export const decisionValue = (content: string, decision: string) =>
  cardButtons(content).find(button => button.behaviors[0]!.value?.decision === decision)!.behaviors[0]!.value;
