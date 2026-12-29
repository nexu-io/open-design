import { runtimeEnv } from '../../shared/runtime-env.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import type { HtmlCommunityItem } from '../../shared/html-community.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { createCardSender } from '../../src/services/html-community/review-card.ts';
import { config, payload, pgOnly, pgReview, reviewerA, settings, signed } from './html-review.fixture.ts';

test('a queued card opens an isolated pending upload and approval publishes it', pgOnly, async t => {
  const { createApiApp } = await import('../../src/entrypoints/api.ts');
  const h = await pgReview(t);
  const previewOrigin = 'https://preview.example.org';
  const logs: string[] = [];
  const runtime = createApiApp({
    config: parseConfig({
      ...config, NODE_ENV: 'test', WORKER_ROLE: 'api', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
      APP_PUBLIC_ORIGIN: h.appOrigin, PREVIEW_PUBLIC_ORIGIN: previewOrigin, WEB_PUBLISH_PUBLIC_ORIGIN: h.shareOrigin,
      APP_DATA_DIR: h.dataDir, HTML_COMMUNITY_ENABLED: 'true', HTML_COMMUNITY_REVIEW_PREVIEW_SECRET: randomUUID(),
      DATABASE_URL: runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL, REDIS_URL: 'redis://localhost',
    }),
    db: h.db, storage: {} as never, queues: {} as never,
    eventBus: { publish: async () => {}, subscribe: () => () => {}, checkHealth: async () => true } as never,
    disableWelcomeBootstrap: true, logger: createLogger({ sink: (_, line) => logs.push(line) }),
  });
  t.after(() => runtime.unregisterShelfBridge());
  const issue = runtime.services.createReviewerPreviewUrl;
  assert.ok(issue);
  const send = createCardSender(settings, issue, h.transport);
  const files = [
    { path: 'index.html', text: '<!doctype html><title>Orbit</title><main>Orbit</main><script src="orbit.js"></script>' },
    { path: 'orbit.js', text: '/*' + 'a'.repeat(2_100_000) + '*/' },
  ];
  const response = await h.app.request(apiUrl('html-community/upload-deploy'), {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': 'user-free-1' },
    body: JSON.stringify({ files, title: 'Orbit', entryPath: 'index.html' }),
  });
  assert.equal(response.status, 201);
  const { submission } = await response.json() as { submission: HtmlCommunityItem };
  const share = new URL('index.html', submission.shareUrl).href;
  const listed = async () => {
    const feed = await h.app.request(apiUrl('html-community/feed') + '?q=Orbit');
    return (await feed.json()).items.some((item: HtmlCommunityItem) => item.id === submission.id);
  };
  assert.equal(await listed(), false);
  assert.equal((await runtime.app.request(share)).status, 404);
  assert.equal(await h.run(send), true);
  const { content, uuid } = h.requests[0];
  const elements = JSON.parse(content).body.elements;
  const link = new URL(elements.find((element: { tag: string }) => element.tag === 'button').behaviors[0].default_url);
  assert.equal(link.origin, previewOrigin);
  assert.equal((await runtime.app.request(link.origin + link.pathname)).status, 200);
  const open = () => runtime.app.request(link.origin + link.pathname + '/open', {
    headers: { authorization: 'Bearer ' + link.hash.slice(1) },
  });
  const exchange = await open();
  assert.equal(exchange.status, 200);
  const { prefix, entry } = await exchange.json();
  const cookie = exchange.headers.get('set-cookie')!.split(';')[0]!;
  const file = () => runtime.app.request(previewOrigin + prefix + entry, { headers: { cookie } });
  assert.equal(await (await file()).text(), files[0].text);
  const button = elements[3].columns[0].elements[0].behaviors[0].value;
  assert.equal(button.decision, 'approved');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', weekday: 'long', day: '2-digit', month: 'short', year: '2-digit',
    hour: '2-digit', hourCycle: 'h23', minute: '2-digit', second: '2-digit',
  }).formatToParts();
  const { weekday, day, month, year, hour, minute, second } = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const timestamp = `${weekday}, ${day}-${month}-${year} ${hour}:${minute}:${second} CST`;
  const { header, event } = payload(button, h.messages.get(uuid)!, button.decision);
  const card = {
    schema: '2.0',
    header: { ...header, create_time: String(Date.now() * 1000), tenant_key: randomUUID() },
    event: { ...event, token: randomUUID(), host: 'im_message', operator: { ...event.operator, user_id: randomUUID() } },
  };
  const click = signed(card, { timestamp });
  const route = apiUrl('html-review/feishu');
  assert.equal((await runtime.app.request(previewOrigin + route, click)).status, 403);
  const post = (data: unknown) => runtime.app.request(h.appOrigin + route, signed(data, { timestamp }));
  for (const invalid of [
    { ...card, header: { ...header, token: randomUUID() } },
    { ...card, header: { ...header, app_id: randomUUID() } },
    { ...card, event: { ...event, context: { ...event.context, open_chat_id: randomUUID() } } },
  ]) assert.equal((await post(invalid)).status, 403);
  const visitor = await post({ ...card, event: { ...event, operator: { open_id: randomUUID() } } });
  assert.match(await visitor.text(), /没有审核权限/);
  const stale = await post({ ...card, event: { ...event, action: {
    ...event.action, value: { ...button, version: 'a'.repeat(64) },
  } } });
  assert.match(await stale.text(), /无效/);
  assert.deepEqual(await h.logs(), []);
  const result = await runtime.app.request(h.appOrigin + route, click);
  assert.equal(result.status, 200);
  assert.match(await result.text(), /审核已完成/);
  assert.deepEqual(await h.logs(), [{ actor_id: reviewerA, decision: 'approved' }]);
  assert.equal(await listed(), true);
  assert.equal((await runtime.app.request(share)).status, 200);
  assert.equal((await open()).status, 403);
  assert.equal((await file()).status, 403);
  assert.equal(await h.run(send), true);
  assert.equal(h.requests[1].method, 'PATCH');
  assert.match(h.requests[1].content, /通过/);
  assert.ok(!h.requests[1].content.includes(link.hash.slice(1)));
  for (const value of [link.hash.slice(1), cookie.split('=')[1]!, settings.token, settings.secret]) {
    assert.ok(!logs.join(' ').includes(value));
  }
});
