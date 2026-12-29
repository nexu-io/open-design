// Run with node --test tests/account-cache-cross-tab-browser.mjs.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('account changes retire private caches and live task streams in another tab', { timeout: 60_000 }, async () => {
  // Exercise the production cache and SSE modules with synthetic account data.
  const bundle = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { setPrivateSwrIdentity, getPrivateSwrIdentity, readSwrCache, writeSwrCache } from './studio/src/motion/swrCache';
        import { runCachedAssetList, peekCachedAssetList, saveCachedAssetHistory, peekCachedAssetHistory } from './studio/src/motion/assetCache';
        import { acquireSharedPreviewGrant } from './studio/src/player/lib/previewLease';
        import { superAgentCacheOwner, subscribeSuperAgentCacheOwner, subscribeSuperAgentChat, listSuperAgentChats, peekCachedSuperAgentChatList } from './studio/src/super-agent/superAgentClient';
        import { setCloudAuthHint, dispatchCloudSignOutAccountChanged, useIsKnownCloudGuest } from './studio/src/utils/cloudRuntime';
        import { useReadTaskResults } from './studio/src/super-agent/useReadTaskResults';
        import { summarizeSuperAgentChat } from './shared/super-agent';
        const readChat = { id: 'old-chat', title: 'old task', state: 'idle', messages: [{}], artifacts: [], approvals: [], updatedAt: 1, createdAt: 1 };
        let taskRead = false;
        function OldTask() {
          // Deliberately leave the old result mounted while the tab changes owner.
          taskRead = useReadTaskResults(readChat)(summarizeSuperAgentChat(readChat));
          return null;
        }
        const previewOrigin = 'https://preview.example.test';
        let latestChat = null;
        function Stream() {
          const owner = React.useSyncExternalStore(subscribeSuperAgentCacheOwner, superAgentCacheOwner);
          const guest = useIsKnownCloudGuest();
          React.useEffect(() => {
            latestChat = null;
            if (guest) return;
            return subscribeSuperAgentChat('example', chat => { latestChat = chat.title; });
          }, [owner, guest]);
          return null;
        }
        window.fixture = {
          switchAccount(user) {
            setCloudAuthHint('authenticated');
            setPrivateSwrIdentity({ userId: user, workspaceId: 'workspace' });
            window.dispatchEvent(new Event('motion:account-changed'));
          },
          signOut() {
            setPrivateSwrIdentity(null);
            dispatchCloudSignOutAccountChanged();
          },
          async populate() {
            await runCachedAssetList({}, async () => ({ assets: [], total: 1, nextOffset: null }));
            saveCachedAssetHistory({ jobs: [], conversations: [] });
            await listSuperAgentChats();
            writeSwrCache('private', 'test', { private: true });
            writeSwrCache('public', 'test', { public: true });
            await acquireSharedPreviewGrant('example', previewOrigin, new AbortController().signal);
          },
          async newGrant() {
            await acquireSharedPreviewGrant('example', previewOrigin, new AbortController().signal);
          },
          observe() { createRoot(document.getElementById('root')).render(
            React.createElement(React.Fragment, null, React.createElement(Stream), React.createElement(OldTask))); },
          readState() { return { marker: localStorage.getItem('motion.super-agent.read-result.old-chat') !== null, taskRead }; },
          state() {
            return {
              scope: getPrivateSwrIdentity(),
              assets: Boolean(peekCachedAssetList({})),
              history: Boolean(peekCachedAssetHistory()),
              tasks: Boolean(peekCachedSuperAgentChatList()),
              privateSwr: Boolean(readSwrCache('private', 'test')),
              publicSwr: Boolean(readSwrCache('public', 'test')),
              chat: latestChat,
            };
          },
        };
      `,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    outfile: 'fixture.js',
    banner: { js: 'const emptyGlob = () => ({});' },
    loader: { '.css': 'empty', '.svg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.glob': 'emptyGlob' },
    // The account check loads settings lazily, so the bundle needs Vite's virtual modules.
    plugins: [{
      name: 'vite-modules',
      setup(plugin) {
        plugin.onResolve({ filter: /^virtual:openmotion-i18n|\?url$/ }, args => ({ path: args.path, namespace: 'vite' }));
        plugin.onLoad({ filter: /.*/, namespace: 'vite' }, () => ({
          contents: 'export const knownMessageDeltas = [], legacyZhReverse = {}; export default {}',
        }));
      },
    }],
  });
  let account = 'first';
  const requests = [];
  const connections = new Set();
  const opened = [];
  const server = createServer((req, res) => {
    const send = (body, type = 'application/json') => {
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (req.url === '/') return send('<meta name="openmotion-runtime" content="cloud-diskless"><div id="root"></div><script type="module" src="/fixture.js"></script>', 'text/html');
    if (req.url === '/fixture.js') return send(bundle.outputFiles[0].text, 'text/javascript');
    if (req.url.endsWith('/preview-token')) {
      const user = account;
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        requests.push({ account: user, body: JSON.parse(body) });
        send(JSON.stringify({
          previewOrigin: 'https://preview.example.test', token: 'fake-' + user,
          assetLease: 'fake-lease-' + user, expiresAt: new Date(Date.now() + 120_000).toISOString(),
        }));
      });
      return;
    }
    if (req.url.endsWith('/chats')) return send(JSON.stringify({ conversations: [], externalTasks: [] }));
    if (req.url.endsWith('/events')) {
      const user = account;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('event: chat\ndata: ' + JSON.stringify({ id: 'example', title: user, updatedAt: 1, state: 'idle', messages: [] }) + '\n\n');
      const connection = { user, res };
      connections.add(connection);
      opened.push(user);
      res.on('close', () => connections.delete(connection));
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.HYPERFRAMES_BROWSER_PATH || (process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'),
      headless: true,
    });
    const context = await browser.newContext();
    const url = `http://127.0.0.1:${server.address().port}/`;
    const first = await context.newPage();
    const second = await context.newPage();
    await first.goto(url);
    await first.waitForFunction(() => window.fixture);
    await first.evaluate(() => window.fixture.switchAccount('first'));
    await second.goto(url);
    await second.waitForFunction(() => window.fixture);
    await second.evaluate(async () => {
      await window.fixture.populate();
      window.fixture.observe();
    });
    await second.waitForFunction(() => window.fixture.state().chat === 'first');
    await second.waitForFunction(() => window.fixture.readState().marker);
    await second.evaluate(() => localStorage.setItem('motion.studio.locale', 'en'));
    assert.deepEqual(await second.evaluate(() => window.fixture.state()), {
      scope: 'first:workspace', assets: true, history: true, tasks: true, privateSwr: true, publicSwr: true, chat: 'first',
    });

    account = 'second';
    await first.evaluate(() => window.fixture.switchAccount('second'));
    await second.waitForFunction(() => window.fixture.state().chat === 'second');
    assert.deepEqual(await second.evaluate(() => window.fixture.state()), {
      scope: 'second:workspace', assets: false, history: false, tasks: false, privateSwr: false, publicSwr: true, chat: 'second',
    });
    assert.deepEqual(await second.evaluate(() => window.fixture.readState()), { marker: false, taskRead: false });
    // A queued notification may outlive the value it originally represented.
    await second.evaluate(async () => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'motion.super-agent.read-result.old-chat',
        storageArea: localStorage,
        newValue: JSON.stringify({ state: 'idle', messageCount: 1, updatedAt: 1 }),
      }));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.deepEqual(await second.evaluate(() => window.fixture.readState()), { marker: false, taskRead: false });
    assert.equal(await second.evaluate(() => localStorage.getItem('motion.studio.locale')), 'en');
    assert.ok(opened.includes('second'));
    assert.ok([...connections].every(connection => connection.user !== 'first'));
    await second.evaluate(() => window.fixture.newGrant());
    assert.deepEqual(requests.at(-1), { account: 'second', body: { assetLease: true } });
    await second.evaluate(() => window.fixture.populate());

    await second.evaluate(() => localStorage.setItem('motion.super-agent.read-result.second-chat', '{}'));
    account = 'signed-out';
    await first.evaluate(() => window.fixture.signOut());
    await second.waitForFunction(() => {
      const state = window.fixture.state();
      return state.scope === null && state.chat === null && !state.assets && !state.tasks && !state.history;
    });
    assert.deepEqual(await second.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('motion.super-agent.read-result.'))), []);
    assert.equal(await second.evaluate(() => localStorage.getItem('motion.studio.locale')), 'en');
    assert.equal(await second.evaluate(() => window.fixture.state().privateSwr), false);
    assert.equal(await second.evaluate(() => window.fixture.state().publicSwr), true);
    await Promise.all([...connections].map(({ res }) => once(res, 'close')));
    assert.equal(connections.size, 0);
    assert.ok(!opened.includes('signed-out'));
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
