import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';

if (!process.versions.electron)
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron')
        return { shortCircuit: true, url: new URL('./host.mjs', import.meta.url).href };
      return next(specifier, context);
    },
  });
export const current = resolve(import.meta.dirname, '../../..');
export const users = ['first', 'second'];
export const guest = '1958cd08-4777-4560-98ed-1298baa82cb8';
export const draft = (id) => ({
  draftId: 'unsent',
  revision: 1,
  updatedAtMs: 100,
  payloadJson: JSON.stringify({ text: '未发送🎨 ' + id }),
});
export const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
export async function build(dir = current) {
  const load = (path) => import(pathToFileURL(join(dir, path)).href);
  const adapters = 'node_modules/@open-design/desktop-adapters/dist/';
  const api = await load(adapters + 'index.js');
  const journal = adapters + 'telemetry/journal.js';
  return {
    ...api,
    ...(await load('dist/main.js')),
    ...(await load('dist/startup.js')),
    ...(await load('dist/next-identity.js')),
    ...(await load('dist/preferences.js')),
    ...(await load('dist/account-windows.js')),
    ...(existsSync(join(dir, journal)) ? await load(journal) : {}),
    version: dir === current ? '1.0.0-beta.4' : read(join(dir, 'package.json')).version,
  };
}
export function journal(api, root) {
  return api.createJournal({
    root,
    version: api.version,
    arch: 'x64',
    chip: 'x64',
    channel: 'beta',
    target: '0'.repeat(64),
  });
}
export function save(api, root, name, data) {
  return new api.SafeJsonFile({
    filePath: join(root, name),
    schema: z.unknown(),
    currentReaderVersion: 1,
    currentWriterVersion: 1,
  }).write(data);
}
export function seed(api, root, folder) {
  globalThis.profileRoot = root;
  const runtime = api.bootstrapDesktopShell(root);
  runtime.shellStore.saveDraft(draft('shell'));
  runtime.shutdown();
  for (const id of users) {
    const store = api.HardenedSqliteStore.open(api.resolveAccountDbPath(root, id));
    store.saveDraft(draft(id));
    store.close();
  }
  save(api, root, 'studio-profiles.json', { guest, owner: api.deriveAccountKey(users[0]), active: users[1] });
  save(api, root, 'preferences.json', { hardwareAcceleration: false, downloadNotifications: false });
  api
    .desktopOptions?.(root)
    .save({ language: 'zh', directory: folder, confirmQuit: true, automaticUpdates: false });
  if (api.createJournal) assert.equal(journal(api, root)('allow', Date.now()), 'on');
}
export async function activate(runtime, id) {
  const effects = runtime.dispatch({ type: 'ACCOUNT_SWITCH', targetAccountId: id, monotonicNowMs: 1 });
  await runtime.runAccountEffect(effects.find((e) => e.type === 'HYDRATE_ACCOUNT'));
  assert.equal(runtime.getState().session.activeAccountId, id);
}
export async function recent(api, root, write) {
  const { attachRecentProject } = await import('../../../dist/recent-project.js');
  for (const id of users) {
    const runtime = api.bootstrapDesktopShell(root);
    await activate(runtime, id);
    const win = new EventEmitter();
    win.isDestroyed = () => false;
    const project = 'work-' + id;
    const view = (win.webContents = new EventEmitter());
    view.getURL = () => 'https://open-design.ai/studio/' + (write ? 'editor/' + project : '');
    view.session = {
      fetch: async (url) => ({
        ok: true,
        json: () =>
          url.endsWith('auth/me') ? { authenticated: true, user: { id } } : { projects: [{ id: project }] },
      }),
    };
    let opened;
    const reopen = attachRecentProject(
      win,
      runtime,
      false,
      () => true,
      (p) => {
        opened = p.id;
      },
    );
    if (write) win.emit('focus');
    else {
      await reopen();
      assert.equal(opened, project);
    }
    runtime.shutdown();
  }
}
