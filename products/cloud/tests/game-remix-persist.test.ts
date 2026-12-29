import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { GameProjects } from '../game-projects.ts';
import { buildPublishBundle, clearPublishBundleCache } from '../gateway/web-publish-bundle.ts';
import {
  injectGameRemixStateHtml,
  normalizePersistedRemixState,
  resolveRemixRuntimeOverrides,
} from '../shared/game-remix-inject.ts';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const SECOND_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACcRAwV7cT3PAAAAAElFTkSuQmCC';

function extractInjectedScript(html: string): string {
  const match = html.match(/<script data-om-remix-defaults>([\s\S]*?)<\/script>/);
  assert.ok(match, 'expected data-om-remix-defaults script tag');
  return match[1];
}

function runInjectedScriptInSandbox(
  script: string,
  options: { search?: string; allowReplaceState?: boolean; externalAssetBeforeLoad?: string } = {},
) {
  const location = {
    pathname: '/artifact/proj/slug/index.html',
    search: options.search ?? '',
    hash: '',
  };
  const postedMessages: Array<Record<string, unknown>> = [];
  const docListeners = new Map<string, Array<() => void>>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const win: Record<string, unknown> = {
    location,
    URLSearchParams,
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        if (options.allowReplaceState === false) throw new Error('SecurityError');
        const qIndex = url.indexOf('?');
        const hIndex = url.indexOf('#');
        location.search = qIndex >= 0 ? url.slice(qIndex, hIndex >= 0 ? hIndex : undefined) : '';
      },
    },
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    postMessage: (data: Record<string, unknown>) => {
      postedMessages.push(JSON.parse(JSON.stringify(data)) as Record<string, unknown>);
      for (const fn of winListeners.get('message') ?? []) fn({ data });
    },
  };
  win.window = win;
  const document = {
    readyState: 'loading',
    addEventListener: (type: string, fn: () => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };
  const context = vm.createContext({ window: win, document, URLSearchParams });
  vm.runInContext(script, context);
  if (options.externalAssetBeforeLoad) {
    for (const fn of winListeners.get('message') ?? []) {
      fn({ data: { type: 'og-asset', name: options.externalAssetBeforeLoad, src: 'external.png' } });
    }
  }
  const readSearch = () => vm.runInContext('new window.URLSearchParams(window.location.search)', context) as URLSearchParams;
  const triggerDomReady = () => {
    for (const fn of docListeners.get('DOMContentLoaded') ?? []) fn();
  };
  return { location, postedMessages, readSearch, triggerDomReady };
}

test('injectGameRemixStateHtml applies default query and og-asset overrides standalone, and yields to omRemixHost=1', () => {
  const baseHtml = '<!doctype html><html><head><title>Demo</title></head><body><script>/* game */</script></body></html>';
  assert.equal(injectGameRemixStateHtml(baseHtml, { skinId: 'original', params: {} }), baseHtml);

  const injected = injectGameRemixStateHtml(baseHtml, {
    skinId: 'candy',
    params: { time: 120, hook: 1.8 },
    hero: 'heroes/h6.png',
    heroAsset: 'car',
  });
  assert.ok(injected.includes('data-om-remix-defaults'));
  assert.equal(injectGameRemixStateHtml(injected, { skinId: 'sea', params: {} }), injected);

  // 1. Normal browser / cloud share where history.replaceState succeeds
  const normal = runInjectedScriptInSandbox(extractInjectedScript(injected), { allowReplaceState: true });
  const normalParams = normal.readSearch();
  assert.equal(normalParams.get('skin'), 'candy');
  assert.equal(normalParams.get('time'), '120');
  assert.equal(normalParams.get('hook'), '1.8');
  normal.triggerDomReady();
  assert.deepEqual(normal.postedMessages, [{ type: 'og-asset', name: 'car', src: 'heroes/h6.png', __omDefault: 1 }]);

  // 2. Opaque sandbox iframe where history.replaceState throws SecurityError
  const sandboxed = runInjectedScriptInSandbox(extractInjectedScript(injected), { allowReplaceState: false });
  const sandboxedParams = sandboxed.readSearch();
  assert.equal(sandboxedParams.get('skin'), 'candy');
  assert.equal(sandboxedParams.get('time'), '120');
  assert.equal(sandboxedParams.get('hook'), '1.8');
  sandboxed.triggerDomReady();
  assert.deepEqual(sandboxed.postedMessages, [{ type: 'og-asset', name: 'car', src: 'heroes/h6.png', __omDefault: 1 }]);

  // 3. Studio GameRemixFrame passes ?omRemixHost=1 so live preview / Original comparison stays in Studio control
  const studio = runInjectedScriptInSandbox(extractInjectedScript(injected), { search: '?omRemixHost=1' });
  assert.equal(studio.readSearch().get('skin'), null);
  studio.triggerDomReady();
  assert.deepEqual(studio.postedMessages, []);

  // 4. Respects external og-asset override if parent already sent one
  const external = runInjectedScriptInSandbox(extractInjectedScript(injected), { externalAssetBeforeLoad: 'car' });
  external.triggerDomReady();
  assert.deepEqual(external.postedMessages, []);
});

test('resolveRemixRuntimeOverrides skips AI theme hero when hero or agentHero is active', () => {
  const overridesWithHero = resolveRemixRuntimeOverrides({
    skinId: 'ai-abc123',
    params: { time: 90 },
    hero: 'remix-assets/hero-1.png',
    heroAsset: 'car',
    assets: {
      bg: { src: 'remix-assets/theme-bg-1.webp', fit: 'cover' },
      car: { src: 'remix-assets/theme-car-1.png', fit: 'contain' },
    },
  });
  assert.deepEqual(overridesWithHero, {
    query: { time: '90' },
    assets: [
      { name: 'bg', src: 'remix-assets/theme-bg-1.webp', fit: 'cover' },
      { name: 'car', src: 'remix-assets/hero-1.png' },
    ],
  });

  const overridesWithAgentHero = resolveRemixRuntimeOverrides({
    skinId: 'ai-abc123',
    params: {},
    heroAsset: 'car',
    agentHero: true,
    assets: {
      bg: { src: 'remix-assets/theme-bg-1.webp', fit: 'cover' },
      car: { src: 'remix-assets/theme-car-1.png', fit: 'contain' },
    },
  });
  assert.deepEqual(overridesWithAgentHero, {
    query: {},
    assets: [{ name: 'bg', src: 'remix-assets/theme-bg-1.webp', fit: 'cover' }],
  });

  assert.equal(normalizePersistedRemixState({ skinId: 'original', params: {} }), null);
});

test('zero-flash preload applies skin CSS vars synchronously, resolves skin.json immediately, and chains Image.src safely', async () => {
  const baseHtml = '<!doctype html><html><head><title>Gold Miner</title></head><body></body></html>';
  const skinJson = {
    text: { title: 'Candy Land', start: 'Sweet Start' },
    css: { page: '#2a0f24', accent: '#ff7ac6', badVar: 'red; background:url(x)' },
  };
  const injected = injectGameRemixStateHtml(
    baseHtml,
    { skinId: 'candy', params: { time: 120 }, hero: 'heroes/h6.png', heroAsset: 'car' },
    {
      skinJsonPath: 'skins/candy/skin.json',
      skinJsonText: JSON.stringify(skinJson),
      skinCss: skinJson.css,
    },
  );
  const script = extractInjectedScript(injected);

  const cssVars: Record<string, string> = {};
  const vfsReceivedSrcs: string[] = [];
  const networkFetchCalls: string[] = [];

  class FakeHTMLImageElement {
    private _src = '';
    get src() { return this._src; }
    set src(v: string) {
      vfsReceivedSrcs.push(v);
      this._src = `vfs-blob:${v}`;
    }
  }

  const location = {
    href: 'https://open-design.app/artifact/p/s/index.html',
    pathname: '/artifact/p/s/index.html',
    search: '',
    hash: '',
  };
  const win: Record<string, unknown> = {
    location,
    URLSearchParams,
    HTMLImageElement: FakeHTMLImageElement,
    Response,
    fetch: async (input: string) => {
      networkFetchCalls.push(input);
      return new Response('fallback', { status: 200 });
    },
    history: {
      state: null,
      replaceState: (_s: unknown, _t: string, url: string) => {
        const qIdx = url.indexOf('?');
        location.search = qIdx >= 0 ? url.slice(qIdx) : '';
      },
    },
    addEventListener: () => {},
    postMessage: () => {},
  };
  win.window = win;
  const document = {
    readyState: 'loading',
    baseURI: location.href,
    documentElement: {
      style: {
        setProperty: (k: string, v: string) => { cssVars[k] = v; },
      },
    },
    addEventListener: () => {},
  };
  const context = vm.createContext({
    window: win,
    document,
    URLSearchParams,
    HTMLImageElement: FakeHTMLImageElement,
    Response,
  });
  vm.runInContext(script, context);

  // 1. Safe skin.json CSS variables applied synchronously; unsafe semicolon value dropped
  assert.deepEqual(cssVars, { '--page': '#2a0f24', '--accent': '#ff7ac6' });

  // 2. fetch('skins/candy/skin.json') resolves instantly from inline payload; unrelated URLs hit network
  const fetchFn = win.fetch as (u: string) => Promise<Response>;
  const skinRes = await fetchFn('skins/candy/skin.json');
  assert.equal(skinRes.status, 200);
  assert.deepEqual(await skinRes.json(), skinJson);
  assert.equal(networkFetchCalls.length, 0);

  const otherRes = await fetchFn('skins/other/skin.json');
  assert.equal(await otherRes.text(), 'fallback');
  assert.deepEqual(networkFetchCalls, ['skins/other/skin.json']);

  // 3. Image.prototype.src rewrites exact hero source through VFS setter once, ignores unrelated paths,
  //    and allows onerror fallback back to assets/car.png without looping
  const heroImg = new FakeHTMLImageElement();
  heroImg.src = 'skins/candy/assets/car.png';
  assert.equal(heroImg.src, 'vfs-blob:heroes/h6.png');

  // Simulate onerror fallback on the same Image instance -> must pass through without rewriting again
  heroImg.src = 'assets/car.png';
  assert.equal(heroImg.src, 'vfs-blob:assets/car.png');

  // Unrelated path sharing basename must NOT be rewritten
  const uiImg = new FakeHTMLImageElement();
  uiImg.src = 'ui/car.png';
  assert.equal(uiImg.src, 'vfs-blob:ui/car.png');
  assert.deepEqual(vfsReceivedSrcs, ['heroes/h6.png', 'assets/car.png', 'ui/car.png']);
});

test('an owned copy retains its selection on reopen, publishes its edited package, and resets its original artwork', async t => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'og-remix-copy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const template = path.join(root, 'templates', 'small');
  const skinDir = path.join(template, 'skins', 'candy');
  await mkdir(skinDir, { recursive: true });
  await mkdir(path.join(template, 'assets'));
  await writeFile(path.join(skinDir, 'skin.json'), JSON.stringify({ css: { page: '#fff' } }));
  await writeFile(path.join(template, 'assets', 'car.png'), 'stock car');
  await writeFile(path.join(template, 'hero.png'), 'preset car');
  // Enough game files to exercise VFS packing and its interaction with the image preload.
  for (let i = 0; i < 45; i++) await writeFile(path.join(template, 'assets', i + '.png'), Buffer.from('tile' + i));
  await writeFile(path.join(template, 'index.html'), '<html><head><script>/* game-start */</script></head><body></body></html>');
  await writeFile(path.join(template, 'game.json'), JSON.stringify({
    id: 'small', title: 'Small', status: 'ready', multiplayer: false, description: 'Drive', genre: 'casual',
    remix: {
      skins: [{ id: 'original', name: 'Day', hero: 'assets/car.png', thumb: 'hero.png' },
        { id: 'candy', name: 'Candy', thumb: 'hero.png', heroes: [{ id: 'h', name: 'Roadster', src: 'hero.png' }] }],
      heroAsset: 'car', params: [{ id: 'time', min: 20, max: 200, default: 60, step: 1, label: 'Time' }],
      themeAi: { enabled: true, parts: [{ asset: 'sky', role: 'sky', file: 'assets/sky.webp' }, { asset: 'car', role: 'hero', file: 'assets/car.png', fit: 'cover' }] },
    },
  }));
  const workspace = path.join(root, 'workspace');
  const games = new GameProjects(workspace, path.dirname(template));
  const { game } = await games.remix('small', { customization: { skinId: 'candy', params: { time: 150 }, hero: 'hero.png' } });
  const bundle = async () => buildPublishBundle({
    dataDirectory: workspace, kind: 'game', targetId: game.id, sourcePath: path.join(workspace, 'games', game.id), entryPath: 'index.html',
  });
  const first = await bundle();
  const firstEntry = first.files.find(file => file.file === 'index.html')!.data.toString();
  const standalone = runInjectedScriptInSandbox(extractInjectedScript(firstEntry));
  standalone.triggerDomReady();
  assert.deepEqual(standalone.postedMessages, [{ type: 'og-asset', name: 'car', src: 'hero.png', fit: 'cover', __omDefault: 1 }]);
  assert.match(firstEntry, /"skinJsonPath":"skins\/candy\/skin.json"/);
  assert.match(firstEntry, /"page":"#fff"/);
  const vfs = firstEntry.indexOf('_om_packs/vfs.js');
  assert.ok(vfs >= 0 && firstEntry.indexOf('data-om-remix-defaults') > vfs && firstEntry.indexOf('/* game-start */') > firstEntry.indexOf('data-om-remix-defaults'));
  const reopened = new GameProjects(workspace, path.dirname(template));
  const reopenedState = (await reopened.getRemixState(game.id)).remixState!;
  const { fileOverrides, ...selection } = reopenedState;
  assert.ok(fileOverrides);
  assert.deepEqual(selection, { skinId: 'candy', params: { time: 150 }, heroAsset: 'car', hero: 'hero.png' });
  const input = { skinId: 'original', themeId: 'ai-night', params: { time: 100 }, images: { car: TINY_PNG_DATA_URL, sky: SECOND_PNG_DATA_URL } };
  const saved = (await reopened.updateRemixState(game.id, input)).remixState!;
  assert.equal(saved.assets!.car.fit, 'cover');
  assert.equal(saved.assets!.sky.fit, 'cover');
  const second = await bundle();
  assert.notEqual(second.contentFingerprint, first.contentFingerprint);
  assert.ok(second.files.find(file => file.file === '_om_packs/vfs.js')!.data.toString().includes(path.basename(saved.assets!.sky.src)));
  const html = (await reopened.read(game.id, 'index.html')).content;
  assert.equal(html.split('data-om-remix-defaults').length, 2);
  assert.deepEqual(runInjectedScriptInSandbox(extractInjectedScript(html)).readSearch().get('time'), '100');
  assert.deepEqual(await readFile(path.join(workspace, 'games', game.id, 'assets/car.png')), Buffer.from(TINY_PNG_DATA_URL.split(',')[1], 'base64'));
  assert.equal(await readFile(path.join(workspace, 'games', game.id, saved.fileOverrides!['assets/car.png'].original!), 'utf8'), 'stock car');
  await writeFile(path.join(workspace, 'games', game.id, 'assets/car.png'), 'agent car');
  const redrawn = (await reopened.updateRemixState(game.id, { ...input, agentHero: true })).remixState!;
  assert.equal(redrawn.assets!.car, undefined);
  assert.doesNotMatch((await reopened.read(game.id, 'index.html')).content, new RegExp(path.basename(saved.assets!.car.src)));
  await assert.rejects(reopened.updateRemixState(game.id, { hero: 'remix-assets//bad.png' }), /Unknown remix image/);
  assert.deepEqual((await reopened.getRemixState(game.id)).remixState, redrawn);
  const reset = await reopened.updateRemixState(game.id, { skinId: 'original' });
  assert.equal(reset.remixState, undefined);
  assert.doesNotMatch((await reopened.read(game.id, 'index.html')).content, /data-om-remix-defaults/);
  assert.deepEqual(await readdir(path.join(workspace, 'games', game.id, 'remix-assets')), []);
  assert.equal(await readFile(path.join(workspace, 'games', game.id, 'assets/car.png'), 'utf8'), 'agent car');
  await reopened.updateRemixState(game.id, input);
  await reopened.write(game.id, [{ path: 'index.html', content: '<html>New game</html>' }], { replaceAll: true });
  assert.equal((await reopened.get(game.id)).remixState, undefined);
});
