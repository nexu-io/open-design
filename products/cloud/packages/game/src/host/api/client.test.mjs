import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { build } from 'vite';
import { productApiPrefix } from '@opendesignai/contracts';
import { LEGACY_API_PREFIX } from '../../../../../shared/api-paths.ts';
import { webPublishRoutes } from '../../../../../shared/web-publish.ts';
import { resolveHost } from '../../../build/resolve-host.ts';
import { createRuntimeConfig } from './config.ts';
import { createGameApi } from './index.ts';
import { mount, signedIn } from '../account/fixture.mjs';

test('mounted clients route account operations to the host and isolate late tuning commits', async t => {
  const root = resolve(import.meta.dirname, '../../..');
  const dir = mkdtempSync(resolve(root, '.game-client-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = resolve(dir, 'entry.ts');
  writeFileSync(entry, `
    export * as chats from '../../../studio/src/super-agent/superAgentClient';
    export * as handoff from '../../../studio/src/motion/superAgentHandoff';
    export { recoverRejectedHandoff } from '../../../studio/src/super-agent/optimisticHandoff';
    export { takeRejectedDraft } from '../../../studio/src/super-agent/rejectedChatDraft';
    export { installCache } from '../src/host/storage/swrCache';
    export { buildHostedChannelPackage } from '../../../studio/src/super-agent/gamePublish/gamePackage';
    export { wechatClient } from '../../../studio/src/super-agent/gamePublish/wechatClient';
    export { bindGameHost } from '../src/host/binding';
    export { gatewayRequest } from '../../../studio/src/motion/gatewayClient';
    export { assetRequest } from '../../../studio/src/motion/assetClient';
    export { captureChatSubmission } from '../../../studio/src/motion/chatOwner';
    export { drawPicture } from '../../../studio/src/motion/game/heroDrawing';
    export { motionApi } from '../../../studio/src/motion/useWorkspace';
    export { useAgentRuntimes, useCloudPickerReturns, notifyRuntimesChanged } from '../../../studio/src/motion/useAgentRuntimes';
    export { useMediaCatalog } from '../../../studio/src/motion/useMediaCatalog';
    export { studioApiFetch, studioProjectUrl } from '../../../studio/src/utils/studioApiFetch';
    export { readPreviewBytes } from '../../../studio/src/motion/gameAssetPreview/formats';
    export { supportsHostedWebPublish, WebPublishApiError, webPublishClient, webPublishErrorKind } from '../../../studio/src/components/webPublishClient';
    export { gameTuningActions, gameTuningSession } from '../../../studio/src/super-agent/gameTuningStore';
    export { createPublishLifetime } from '../../../studio/src/super-agent/gamePublish/gamePublishLifecycle';
    export { resolveMotionExportPlayUrl, resolveMotionExportDownloadUrl } from '../../../studio/src/super-agent/motionExportUrls';
  `);
  const [bundle] = await build({
    configFile: false, root, logLevel: 'silent',
    plugins: [await resolveHost()],
    build: {
      outDir: resolve(dir, 'dist'), lib: { entry, formats: ['es'], fileName: () => 'client.mjs' },
      rolldownOptions: { external: ['react'] },
    },
  });
  const modules = bundle.output.flatMap(chunk => Object.keys(chunk.modules ?? {}));
  assert.ok(modules.some(id => id.endsWith('/host/account/boundary.ts')));
  assert.ok(!modules.some(id => id.endsWith('/gameHostBoundary/account.ts')));
  assert.ok(!modules.some(id => /motion\/(useWorkspace|gatewayClient|assetClient|useMediaCatalog|gatewayCache|diagnosticRequests)\.ts$/.test(id)));
  const ui = await import(pathToFileURL(resolve(dir, 'dist/client.mjs')));
  const accountMount = await mount(t);
  const detachAccount = ui.bindGameHost(accountMount.host);
  try {
    await verifyChannelExport(t, ui, accountMount.host);
    accountMount.state.change(signedIn());
    await verifyChatRequests(t, ui, accountMount.host);
    accountMount.state.change({ state: 'signed-out' });
    assert.equal((await ui.gatewayRequest('settings/account?refresh=true')).state, 'signed-out');
    const login = await ui.gatewayRequest('settings/account/login', 'POST', { hookId: 'game_publish_signin' });
    assert.equal(login.state, 'authorizing');
    assert.equal(accountMount.state.calls.at(-1)[0], 'login');
    assert.equal((await ui.gatewayRequest('settings/account/cancel', 'POST')).state, 'signed-out');
  } finally {
    detachAccount();
    accountMount.abort();
  }
  await t.test('a handoff rechecks the click before fetch and restores rejected drafts through the shell', async t => {
    const { host, state, account } = await mount(t, signedIn());
    ui.bindGameHost(host);
    ui.installCache(account, host.signal);
    host.api = { request: t.mock.fn() };
    ui.handoff.queueSuperAgentHandoff({ prompt: 'Private', autoSend: true });
    const entry = ui.handoff.consumeSuperAgentHandoffEntry();
    const pending = ui.chats.createSuperAgentChat({}, entry.payload.submission);
    state.change(signedIn('next'));
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(host.api.request.mock.callCount(), 0);
    const current = { user: 'user', workspace: 'next' };
    const draft = ui.recoverRejectedHandoff('/', entry, { status: 409, code: 'DRAFT_WORKSPACE_MISMATCH', current });
    assert.equal(draft.text, 'Private');
    assert.deepEqual(draft.submission.binding.owner, current);

    ui.handoff.queueSuperAgentHandoff({ prompt: 'Retry', autoSend: true });
    const retry = ui.handoff.consumeSuperAgentHandoffEntry();
    assert.equal(ui.recoverRejectedHandoff('/', retry, { status: 409, code: 'DRAFT_OWNER_MISMATCH' }), 'held');
    assert.equal(ui.takeRejectedDraft('/'), undefined);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(host.session.getAccount.mock.calls.at(-1).arguments, [{ refresh: true }]);
    assert.equal(ui.takeRejectedDraft('/').text, 'Retry');
    assert.equal(ui.takeRejectedDraft('/'), undefined);
    assert.equal(host.api.request.mock.callCount(), 0);
  });
  await t.test('a drawing keeps the account of the click', async t => {
    const { host, state, account } = await mount(t, signedIn());
    ui.bindGameHost(host);
    ui.installCache(account, host.signal);
    const requests = [];
    host.storage.generation = () => 0;
    host.api = { request: async (_url, init) => {
      requests.push(init);
      return Response.json({ job: { id: 'job', state: 'failed' } });
    } };
    const submission = ui.captureChatSubmission();
    state.change(signedIn('next'));
    await assert.rejects(ui.drawPicture({ id: 'account:image', provider: 'account', modelId: 'image', mode: 'text-to-image' }, 'A robot', { submission }));
    assert.equal(requests.length, 1);
    const headers = new Headers(requests[0].headers);
    assert.equal(headers.get('x-studio-draft-user-id'), 'user');
    assert.equal(headers.get('x-studio-draft-workspace-id'), 'first');
    assert.equal(JSON.parse(requests[0].body).arguments.action, 'generate');
  });
  for (const diskless of [true, false]) {
    await t.test(diskless ? 'cloud skips unknown account plan refresh' : 'local consumers share plan discovery', async t => {
      const window = testWindow(t);
      const root = createRoot(window.document.body);
      const { host, account } = await mount(t, signedIn());
      const refresh = t.mock.fn(async () => signedIn());
      const requests = [];
      const provider = { id: 'account', available: true, mediaEntitlement: 'unknown' };
      const detach = ui.bindGameHost({
        ...host, root: window.document.body, storage: { generation: () => 0 },
        account: { ...account, diskless: () => diskless, refresh },
        api: { async request(path) {
          requests.push(path.split('/models/')[1]);
          return Response.json(path.includes('/status') ? { providers: [provider] } : { models: [] });
        } },
      });
      function Consumer() {
        return ui.useMediaCatalog(true, true).catalog?.status.providers[0].id;
      }
      try {
        await act(async () => root.render(createElement('div', null, createElement(Consumer), !diskless && createElement(Consumer))));
        assert.equal(window.document.body.textContent, diskless ? 'account' : 'accountaccount');
        assert.deepEqual(refresh.mock.calls.map(call => call.arguments), diskless ? [] : [[true]]);
        assert.deepEqual(requests, diskless ? ['status', 'catalog'] :
          ['status', 'catalog', 'status', 'catalog', 'status?refresh=true', 'catalog?refresh=true']);
      } finally {
        await act(async () => root.unmount());
        detach();
        await window.happyDOM.close();
      }
    });
  }
  await t.test('the mounted Pilot picker refreshes on visible returns only while open', async t => {
    const window = testWindow(t);
    let now = performance.now();
    t.mock.method(performance, 'now', () => now);
    let visibility = 'hidden';
    t.mock.getter(window.document, 'visibilityState', () => visibility);
    const root = createRoot(window.document.body);
    const { host } = await mount(t, signedIn());
    const pending = Promise.withResolvers();
    let reads = 0;
    const detach = ui.bindGameHost({
      ...host, root: window.document.body, storage: { generation: () => 0 },
      api: { async request(path) {
        assert.match(path, /agent-runtimes$/);
        if (++reads === 2) return pending.promise;
        return Response.json({ runtimes: [{ name: 'First' }] });
      } },
    });
    function Picker({ open }) {
      ui.useCloudPickerReturns(open);
      const { data, loading } = ui.useAgentRuntimes();
      return loading ? 'Loading' : data?.runtimes[0].name;
    }
    const render = open => act(async () => root.render(createElement(Picker, { open })));
    const focus = () => act(async () => { window.dispatchEvent(new window.Event('focus')); });
    try {
      await render(false);
      visibility = 'visible';
      await focus();
      assert.equal(reads, 1);
      await render(true);
      visibility = 'hidden';
      await focus();
      assert.equal(reads, 1);
      visibility = 'visible';
      await focus();
      assert.equal(reads, 2);
      assert.equal(window.document.body.textContent, 'First');
      await act(async () => { pending.resolve(Response.json({ runtimes: [{ name: 'Updated' }] })); });
      assert.equal(window.document.body.textContent, 'Updated');
      await act(async () => { window.document.dispatchEvent(new window.Event('visibilitychange')); });
      assert.equal(reads, 2);
      await render(false);
      now += 5_000;
      await focus();
      assert.equal(reads, 2);
    } finally {
      await act(async () => root.unmount());
      detach();
      await window.happyDOM.close();
    }
  });
  await t.test('manual recovery and multiple subscribers join the same plan confirmation', async t => {
    const window = testWindow(t);
    const root = createRoot(window.document.body);
    const { host, state } = await mount(t, signedIn());
    const pending = Promise.withResolvers();
    const signals = [];
    const detach = ui.bindGameHost({
      ...host, root: window.document.body, storage: { generation: () => 0 },
      api: { async request(path, { signal }) {
        assert.match(path, /agent-runtimes$/);
        signals.push(signal);
        if (signals.length === 2) return pending.promise;
        return Response.json({ runtimes: [{ name: 'Free' }] });
      } },
    });
    let refresh;
    function Picker() {
      const directory = ui.useAgentRuntimes();
      refresh = directory.refresh;
      return directory.loading ? 'Loading' : directory.data.runtimes[0].name;
    }
    try {
      await act(async () => root.render(createElement('div', null, createElement(Picker), createElement(Picker))));
      assert.equal(window.document.body.textContent, 'FreeFree');
      assert.equal(signals.length, 1);
      await act(async () => { state.update({ available: true, plan: 'plus' }); });
      await act(async () => { refresh({ force: true }); });
      await act(async () => { ui.notifyRuntimesChanged(); });
      assert.equal(signals.length, 2);
      assert.equal(signals[1].aborted, false);
      assert.equal(window.document.body.textContent, 'LoadingLoading');
      await act(async () => { pending.resolve(Response.json({ runtimes: [{ name: 'Plus' }] })); });
      assert.equal(window.document.body.textContent, 'PlusPlus');
    } finally {
      await act(async () => root.unmount());
      detach();
      await window.happyDOM.close();
    }
  });
  await t.test('signed previews wait for the mounted account configuration without blocking other reads', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    let version = 0;
    const storage = { generation: () => version };
    let change;
    const account = { subscribe(fn) { change = () => { version++; fn(); }; return () => {}; } };
    const configs = [];
    const api = {
      url: (_, path) => path,
      async request(url) {
        if (url === '/games/runtime-config') {
          const task = Promise.withResolvers();
          configs.push(task);
          return task.promise;
        }
        return Response.json({ url: 'https://preview.example/games/demo/play' });
      },
    };
    const config = createRuntimeConfig(api, account, signal);
    ui.bindGameHost({ signal, account, config, api, storage });
    try {
      for (const query of ['', '?revision=one&kind=project']) {
        if (query) change();
        let resolved = false;
        const preview = ui.motionApi('/games/demo/preview-url' + query).then(() => {
          resolved = true;
          return config.previewOrigin;
        });
        await ui.motionApi('/games/demo');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(resolved, false);
        assert.equal(config.previewOrigin, undefined);
        configs.at(-1).resolve(Response.json({ previewOrigin: 'https://preview.example' }));
        assert.equal(await preview, 'https://preview.example');
      }
    } finally {
      controller.abort();
    }
  });
  const controller = new AbortController();
  const subscribers = new Set();
  let generation = 0;
  const change = () => { generation++; [...subscribers].forEach(fn => fn()); };
  const pending = [];
  const draft = Promise.withResolvers();
  const readingDraft = Promise.withResolvers();
  const state = { available: true, values: [{ id: 'speed', value: 1 }], liveValues: { speed: 1 }, savedValues: { speed: 1 } };
  const calls = [];
  const base = productApiPrefix('game');
  const release = ui.bindGameHost({
    signal: controller.signal,
    storage: { generation: () => generation },
    route: { current: () => new URL('https://game.invalid/studios/game') },
    account: { subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); } },
    api: {
      url(service, path) {
        assert.equal(service, 'media');
        return new URL(base + path, 'https://game.invalid');
      },
      request(url, init) {
        calls.push({ url, init });
        if (url.endsWith('/tuning')) return Promise.resolve(Response.json(state));
        if (url.endsWith('/tuning/draft')) {
          assert.equal(init.method, 'PUT');
          return Promise.resolve({ ok: true, json() { readingDraft.resolve(); return draft.promise; } });
        }
        if (url.endsWith('/tuning/commit')) {
          const task = Promise.withResolvers();
          pending.push(task);
          return task.promise;
        }
        if (url.includes('web-publish')) return Promise.resolve(Response.json({ code: 'STALE' }, { status: 409 }));
        return Promise.resolve(Response.json({ ok: true }));
      },
    },
  });
  t.after(release);
  const clip = { kind: 'motion-export', url: LEGACY_API_PREFIX + '/exports/one/file' };
  assert.equal(ui.resolveMotionExportPlayUrl(clip, true), base + '/exports/one/view');
  assert.equal(ui.resolveMotionExportDownloadUrl(clip, true), base + '/exports/one/download');
  assert.equal(ui.resolveMotionExportPlayUrl(clip, false), base + '/exports/one/file');
  assert.equal(ui.resolveMotionExportDownloadUrl(clip, false), base + '/exports/one/file');
  assert.deepEqual(calls, []);
  await assert.rejects(ui.studioApiFetch('/__hyperframes_config'), /mapping/);
  await assert.rejects(ui.studioApiFetch('https://other.invalid/api/games'), /mapping/);
  await ui.studioApiFetch(ui.studioProjectUrl(LEGACY_API_PREFIX + '/games/a', 'b'));
  assert.equal(calls.at(-1).url, base + '/games/a?projectId=b');
  await assert.rejects(ui.readPreviewBytes(base + '/assets/a', controller.signal, 1), /File too large/);
  assert.equal(calls.at(-1).init.mode, 'same-origin');
  assert.equal(calls.at(-1).init.redirect, 'error');
  await ui.assetRequest({ action: 'list' });
  assert.equal(calls.at(-1).url, base + '/phase1/call');
  assert.equal(JSON.parse(calls.at(-1).init.body).arguments.action, 'list');
  const drawingArgs = { action: 'generate', modality: 'image', parameters: { mediaWorkbench: 'design' } };
  await ui.assetRequest(drawingArgs, 'game');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), {
    name: 'openmotion_assets_use', channel: 'gui', arguments: drawingArgs, mediaWorkbench: 'game',
  });
  await ui.assetRequest(drawingArgs);
  assert.equal(JSON.parse(calls.at(-1).init.body).mediaWorkbench, undefined);
  await ui.assetRequest({ action: 'status', jobId: 'one' }, 'game');
  assert.equal(JSON.parse(calls.at(-1).init.body).mediaWorkbench, undefined);
  await ui.motionApi('/games?limit=3', {}, 'one two');
  assert.equal(calls.at(-1).url, base + '/games?limit=3&projectId=one%20two');
  await assert.rejects(ui.webPublishClient.list(), ui.WebPublishApiError);
  assert.deepEqual(calls.at(-1), { url: webPublishRoutes.list, init: { method: 'GET' } });
  await assert.rejects(ui.webPublishClient.getStatus('game', 'a', { revision: 'one', refresh: true }),
    error => ui.webPublishErrorKind(error) === 'conflict');
  assert.match(calls.at(-1).url, /revision=one/);
  assert.deepEqual(calls.at(-1).init, { method: 'GET' });
  assert.equal(ui.supportsHostedWebPublish('html'), false);
  for (const kind of ['game', 'motion', 'design']) {
    assert.equal(ui.supportsHostedWebPublish(kind), true);
    await assert.rejects(ui.webPublishClient.publish(kind, 'a'), ui.WebPublishApiError);
    assert.equal(calls.at(-1).init.method, 'POST');
    await assert.rejects(ui.webPublishClient.unpublish(kind, 'a', { filePath: 'index.html' }), ui.WebPublishApiError);
    assert.equal(calls.at(-1).url, webPublishRoutes.target(kind, 'a'));
    assert.equal(calls.at(-1).init.method, 'DELETE');
    assert.equal(JSON.parse(calls.at(-1).init.body).filePath, 'index.html');
  }
  const { gameTuningActions: tuning, gameTuningSession: session } = ui;
  await tuning.load('draft');
  tuning.animatePatch('draft', { speed: 2 }, { persistDraft: true });
  await readingDraft.promise;
  change();
  draft.resolve(state);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session('draft'), null, 'a late draft body cannot recreate the previous account session');
  const old = tuning.commit('same');
  change();
  pending.shift().reject(new Error('old account'));
  await old;
  assert.equal(session('same'), null, 'late failure cannot recreate a session');
  const previous = tuning.commit('same');
  change();
  const current = tuning.commit('same');
  pending.shift().reject(new Error('previous generation'));
  await previous;
  assert.equal(session('same').saving, true, 'old save token is never reused');
  assert.equal(session('same').error, undefined);
  pending.shift().reject(new Error('current generation'));
  await current;
  assert.equal(session('same').error, 'current generation');
  const sessions = new Map([['artifact', {}]]);
  const runs = new Map([['artifact', 1]]);
  const detached = [];
  const publishing = ui.createPublishLifetime(sessions, runs, () => detached.push('released'));
  publishing.activate();
  publishing.activate();
  publishing.autoFixCleanups.set('artifact', detachOnly => detached.push(detachOnly));
  const poll = setInterval(() => assert.fail('detached polling continued'), 10000);
  t.after(() => clearInterval(poll));
  publishing.wechatPolls.set('artifact', poll);
  controller.abort();
  assert.deepEqual(detached, [true, 'released']);
  assert.equal(publishing.generation, 1);
  assert.equal(publishing.wechatPolls.size + publishing.autoFixCleanups.size + runs.size + sessions.size, 0);
  assert.equal(session('same'), null);
  assert.equal(subscribers.size, 0);
});

async function verifyChatRequests(t, { chats, wechatClient }, host) {
  const calls = [];
  const conversation = { id: 'chat', messages: [], updatedAt: 1 };
  host.api = {
    async request(url, init) {
      calls.push([init.method ?? 'GET', url, init.body ? JSON.parse(init.body) : undefined]);
      if (init.body) assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json');
      return Response.json({ conversation, turnStarted: true, attachment: { id: 'file' } });
    },
    url(service, path) {
      assert.equal(service, 'agent');
      return new URL(path, host.route.current());
    },
  };
  const turn = { message: 'Start' };
  const prefix = productApiPrefix('game') + '/super-agent/chats';
  const paths = [
    ['POST', '', { turn }, () => chats.createSuperAgentChat({ turn })],
    ['GET', '/chat', undefined, () => chats.getSuperAgentChat('chat', { fresh: true })],
    ['PATCH', '/chat', { pinned: true }, () => chats.updateSuperAgentChat('chat', { pinned: true })],
    ['POST', '/chat/turn', turn, () => chats.startSuperAgentTurn('chat', turn)],
    ['POST', '/chat/queue', turn, () => chats.enqueueSuperAgentMessage('chat', turn)],
    ['PATCH', '/chat/queue/item', turn, () => chats.updateSuperAgentQueuedMessage('chat', 'item', turn)],
    ['DELETE', '/chat/queue/item', undefined, () => chats.deleteSuperAgentQueuedMessage('chat', 'item')],
    ['POST', '/chat/queue/item/send', {}, () => chats.sendSuperAgentQueuedMessageNow('chat', 'item')],
    ['POST', '/chat/model', { model: 'test' }, () => chats.switchSuperAgentChatModel('chat', 'test')],
    ['POST', '/chat/approve', { approvalId: 'id', accepted: true }, () => chats.approveSuperAgentAction('chat', 'id', true)],
    ['POST', '/chat/compact', {}, () => chats.compactSuperAgentChat('chat')],
    ['POST', '/chat/stop', {}, () => chats.stopSuperAgentChat('chat')],
  ];
  for (const [method, suffix, payload, run] of paths) {
    assert.deepEqual((await run()).conversation, conversation);
    assert.deepEqual(calls.shift(), [method, prefix + suffix, payload]);
  }
  await chats.deleteSuperAgentChat('chat');
  assert.deepEqual(calls.shift(), ['DELETE', prefix + '/chat', undefined]);
  await wechatClient.preview('one');
  assert.deepEqual(calls.shift(), ['POST', LEGACY_API_PREFIX + '/publish/wechat/state/one/preview', {}]);
  const file = new File(['hello'], 'level one.txt', { type: 'text/plain' });
  const chatId = 'a9aa9ac6-e1b1-4af0-a2b0-de3b47cbf6a9';
  const uploadId = '73f4622b-92ac-429d-8044-19c41ef00eb0';
  const uploadUrl = 'https://storage.invalid/object';
  const uploads = productApiPrefix('game') + '/super-agent/uploads/';
  const requests = [];
  let sessionUser = 'user';
  const fetch = async (url, init) => {
    assert.equal(init.method, 'POST');
    assert.equal(url.origin, host.route.current().origin);
    const headers = new Headers(init.headers);
    const user = headers.get('x-studio-draft-user-id');
    requests.push([url.pathname, headers.get('x-studio-draft-state'), user, headers.get('x-studio-draft-workspace-id')]);
    if (url.pathname === uploads + 'tickets') {
      if (user && user !== sessionUser) return Response.json({ code: 'DRAFT_OWNER_MISMATCH' }, { status: 409 });
      assert.deepEqual(JSON.parse(init.body), {
        name: file.name, relativePath: 'folder/' + file.name, chatId, sizeBytes: file.size, mimeType: file.type,
      });
      return Response.json({ uploadId, uploadUrl });
    }
    assert.equal(url.pathname, uploads + uploadId + '/confirm');
    return Response.json({ attachment: { id: 'saved' } });
  };
  host.api = createGameApi({ ...host, origin: host.route.current().origin, sdk: { fetch } });
  const put = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, uploadUrl);
    assert.equal(init.method, 'PUT');
    assert.deepEqual([...new Headers(init.headers)], [['content-type', 'application/octet-stream']]);
    assert.equal(init.body, file);
    return new Response();
  });
  const attachment = await chats.uploadSuperAgentFile(file, 'folder/' + file.name, { chatId });
  assert.deepEqual(attachment, { id: 'saved' });
  const owner = ['owned', 'user', 'first'];
  assert.deepEqual(requests, [[uploads + 'tickets', ...owner], [uploads + uploadId + '/confirm', ...owner]]);
  // The cookie has changed but the mounted account has not received the notification yet.
  sessionUser = 'second';
  const next = new File(['next'], 'second.txt', { type: 'text/plain' });
  await assert.rejects(chats.uploadSuperAgentFile(next, next.name, { chatId }), /HTTP 409/);
  assert.deepEqual(requests.slice(2), [[uploads + 'tickets', ...owner]]);
  assert.equal(put.mock.callCount(), 1);
  put.mock.restore();
  const previous = globalThis.EventSource;
  let source;
  globalThis.EventSource = class extends EventTarget {
    constructor(url) { super(); this.url = url; source = this; }
    close() { this.closed = true; }
  };
  t.after(() => {
    if (previous) globalThis.EventSource = previous;
    else delete globalThis.EventSource;
  });
  const received = [];
  const unsubscribe = chats.subscribeSuperAgentChat('chat', value => received.push(value));
  assert.equal(source.url.pathname, prefix + '/chat/events');
  source.dispatchEvent(new MessageEvent('chat', { data: JSON.stringify(conversation) }));
  assert.deepEqual(received, [conversation]);
  unsubscribe();
  assert.equal(source.closed, true);
}

async function verifyChannelExport(t, ui, host) {
  const origin = host.route.current().origin;
  const before = globalThis.location;
  globalThis.location = new URL(origin);
  const downloadUrl = 'https://storage.invalid/game-export-staging/item?X-Amz-SignedHeaders=host%3Bx-game-export-proof&X-Amz-Expires=60&X-Amz-Signature=fixture';
  const downloadProof = 'd'.repeat(64);
  const fetch = async url => {
    assert.equal(url.href, origin + productApiPrefix('game') + '/games/demo/export?format=taptap&revision=rev1&report=1');
    return Response.json({ fileName: 'demo.zip', bytes: 3, checks: [], downloadUrl, downloadProof });
  };
  host.api = createGameApi({ ...host, origin, sdk: { fetch } });
  const direct = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, downloadUrl);
    assert.deepEqual([...new Headers(init.headers)], [['x-game-export-proof', downloadProof]]);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    return new Response('zip');
  });
  try {
    const pkg = await ui.buildHostedChannelPackage('demo', new URLSearchParams('format=taptap&revision=rev1'));
    assert.equal(pkg.fileName, 'demo.zip');
    assert.equal(await pkg.blob.text(), 'zip');
    assert.equal(direct.mock.callCount(), 1);
  } finally {
    direct.mock.restore();
    if (before) globalThis.location = before;
    else delete globalThis.location;
  }
}

function testWindow(t) {
  const window = new Window();
  const globals = { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  return window;
}
