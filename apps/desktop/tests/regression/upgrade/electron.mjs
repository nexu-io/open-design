// Run with the workspace Electron against verified historical application modules.
// No Studio requests, OS login or live credentials. Only a disposable Chromium profile.
import { app, BrowserWindow, session } from 'electron';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { build, current, seed, users, guest, draft } from './fixture.mjs';

const [dir, source, mode] = process.argv.slice(-3);
const root = join(dir, 'unified-v1');
mkdirSync(join(root, 'profile'), { recursive: true });
app.setPath('userData', join(root, 'profile'));
app.setPath('sessionData', join(root, 'profile'));
app.on('session-created', (ses) =>
  ses.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_, done) => done({ cancel: true })),
);
const url = 'https://local.invalid/';
// Electron delays ready until the entry module finishes evaluating.
let stage;
function progress(name) {
  stage = name;
  writeFileSync(join(dir, 'result'), 'stalled at ' + name);
}
async function run() {
  progress('initialize');
  const api = await build(source === '4' ? current : source);
  progress('ready');
  await app.whenReady();
  const partitions = users.map((id, i) =>
    session.fromPartition('persist:studio-v2-' + (i ? api.deriveAccountKey(id) : 'guest-' + guest)),
  );
  if (mode === 'seed') {
    progress('write');
    seed(api, root, dir);
    for (const [i, profile] of partitions.entries()) {
      await profile.cookies.set({ url, name: 'mock', value: String(i), expirationDate: Date.now() / 1000 + 3600 });
      await profile.cookies.flushStore();
    }
  }
  progress('restore');
  const runtime = api.bootstrapDesktopShell(root);
  let window, loaded;
  await api.openAccountWindows(root, runtime, (profile) => {
    assert.equal(profile, partitions[1]);
    window = new BrowserWindow({ show: false, webPreferences: { session: profile, sandbox: true } });
    return {
      win: window,
      open: () => {
        loaded = window.loadURL('data:text/html,<p>Local workspace</p>');
      },
    };
  });
  await loaded;
  progress('visible');
  assert(window.isVisible());
  assert.equal(await window.webContents.executeJavaScript('document.body.innerText.trim()'), 'Local workspace');
  assert.equal(runtime.getState().session.activeAccountId, users[1]);
  assert.equal(runtime.shellStore.getDraft('unsent').payloadJson, draft('shell').payloadJson);
  progress('partitions');
  for (const [i, profile] of partitions.entries()) {
    const values = (await profile.cookies.get({ url, name: 'mock' })).map((row) => row.value);
    assert.deepEqual(values, mode === 'missing' ? [] : [String(i)]);
  }
  if (mode === 'missing') {
    progress('reauth');
    const { attachStudio, studio } = await import('../../../dist/studio.js');
    attachStudio(window, false, () => {});
    const done = once(window.webContents, 'did-finish-load');
    window.webContents.emit('did-navigate', {}, studio, 401);
    await done;
    assert.match(await window.webContents.executeJavaScript('document.body.innerText'), /sign in again/i);
  }
  writeFileSync(join(dir, 'result'), 'PASS');
  app.exit(0);
}
void run().catch((error) => {
  writeFileSync(
    join(dir, 'result'),
    stage +
      ' ' +
      error.name +
      ' ' +
      (error.code ?? '') +
      ' ' +
      String(error.stack)
        .split('\n')
        .filter((s) => s.includes(' at '))
        .slice(0, 2)
        .map((s) =>
          s
            .split(/[\\/]/)
            .at(-1)
            .replace(/[^a-zA-Z0-9.:-]/g, ''),
        )
        .join(' '),
  );
  app.exit(1);
});
