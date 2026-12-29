// @vitest-environment happy-dom
import { parse } from 'acorn';
import { gzipSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildPlatformPackage,
  buildPlatformZip,
  buildPlayable,
  buildPlayablePackage,
  findUnresolvedStudioUrls,
  inspectOpenPaaSMainJs,
  loadGameDirectory,
  loadGameExport,
  loadGameHtml,
  reassemblePartFiles,
  rewritePlayableHtml,
  splitInlineScripts,
  unzipArchive,
  zipDeflate,
  zipStore,
} from './gamePackage';
import { PLAYABLE_NETWORKS, playableNetwork } from './playableNetworks';

function readZipEntries(zip: Uint8Array): Map<string, { method: number; text: string; bytes: Uint8Array }> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const out = new Map<string, { method: number; text: string; bytes: Uint8Array }>();
  let offset = 0;
  while (offset + 30 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zip.subarray(offset + 30, offset + 30 + nameLen));
    const raw = zip.subarray(offset + 30 + nameLen + extraLen, offset + 30 + nameLen + extraLen + compSize);
    const bytes = method === 8 ? new Uint8Array(inflateRawSync(raw)) : new Uint8Array(raw);
    out.set(name, { method, text: decoder.decode(bytes), bytes });
    offset += 30 + nameLen + extraLen + compSize;
  }
  return out;
}

const GAME = '<!DOCTYPE html><html><head><title>t</title></head><body><button onclick="openStore(1)">x</button><script>function openStore(s){window.mraid&&mraid.open("a")}</script></body></html>';
const loaded = { html: GAME, inlined: 2, missing: [] };

function moduleFixture(absent?: string) {
  const files: Record<string, string> = {
    'index.html': '<html><head></head><body><script type="module" src="./client.js?v=1"></script></body></html>',
    'client.js?v=1': `import { value } from './logic.js'; import './art.js'; import './logic.js';
      window.moduleResult = value; window.lazyResult = import('./nested/lazy.js').then(m => m.lazy);
      window.open('https://store.example');`,
    'logic.js': `export { value } from './nested/value.js'; export * from './nested/extra.js';`,
    'art.js': `import './nested/value.js'; window.moduleAsset = 'assets/x.png';`,
    'nested/value.js': `import '../logic.js'; export const value = 42;`,
    'nested/extra.js': 'export const extra = 1;',
    'nested/lazy.js': `export { value as lazy } from '../nested/value.js';`,
    'assets/x.png': 'fake image',
  };
  const reads: string[] = [];
  const fetcher: typeof fetch = async input => {
    const path = String(input).split('/play/')[1];
    if (!path) return new Response('', { status: 404 });
    reads.push(path);
    if (path === absent) throw new TypeError('File unavailable');
    return path in files ? new Response(files[path], { headers: { 'content-type': path.endsWith('.png') ? 'image/png' : 'text/javascript' } }) : new Response('', { status: 404 });
  };
  return { files, reads, fetcher };
}

function embeddedModules(html: string): Record<string, string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imports = JSON.parse(doc.querySelector('script[data-game-package-modules]')!.textContent!).imports as Record<string, string>;
  return Object.fromEntries(Object.entries(imports).map(([id, url]) => [id, new TextDecoder().decode(Uint8Array.from(atob(url.split(',')[1].split('#')[0]), char => char.charCodeAt(0)))]));
}

describe('gamePackage', () => {
  it('embeds the complete module graph, cycles, re-exports, literal dynamic imports and assets once', async () => {
    const fixture = moduleFixture();
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    const modules = Object.values(embeddedModules(result.html));
    expect(modules).toHaveLength(6);
    expect(modules.join('\n')).toContain('export const value = 42');
    expect(modules.join('\n')).toContain('data:image/png;base64,');
    expect(modules.join('\n')).not.toMatch(/["']\.{1,2}\/[^"']*\.js/);
    expect(result.html).not.toMatch(/src=["'][^"']*\.js/);
    expect(fixture.reads.filter(path => path === 'nested/value.js')).toHaveLength(1);
    expect(fixture.reads.filter(path => path === 'logic.js')).toHaveLength(1);
    expect(result.inlined).toBe(7);
  });

  it('paths written in module comments are not files to read', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `// resource '../textures/texture.png' loads from a CDN
      /* see 'docs/example.png' */ window.icon = 'assets/x.png';`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(fixture.reads).not.toContain('textures/texture.png');
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain('data:image/png;base64,');
  });

  it('asset strings in a nested module load against the page, as the browser does', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import './nested/main.js';`;
    fixture.files['nested/main.js'] = `window.icon = 'assets/x.png';`;
    fixture.files['nested/assets/x.png'] = 'wrong image';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(fixture.reads).toContain('assets/x.png');
    expect(fixture.reads).not.toContain('nested/assets/x.png');
    expect(result.missing).toEqual([]);
  });

  it('an async openStore in a module stays async after the CTA rewrite', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `export async function openStore() { await Promise.resolve(); window.open('https://store.example'); }`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const rewrite = rewritePlayableHtml({ html: result.html, network: playableNetwork('applovin')!, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
    const source = Object.values(embeddedModules(rewrite.html)).find(text => text.includes('function openStore'))!;
    expect(source).toContain('export async function openStore() {return window.__omCta();}');
    expect(() => parse(source, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it('keeps JSON modules as JSON and does not fail on them', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import config from './config.json' with { type: 'json' }; window.speed = config.speed;`;
    fixture.files['config.json'] = '{"speed":3}';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const imports = JSON.parse(doc.querySelector('script[type="importmap"]')!.textContent!).imports as Record<string, string>;
    const json = Object.values(imports).filter(uri => uri.startsWith('data:application/json;base64,'));
    expect(json).toHaveLength(1);
    expect(Object.values(embeddedModules(result.html))).toContain('{"speed":3}');
  });

  it('a module that exports openStore keeps the export and routes it to the network CTA', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import { openStore } from './store.js'; window.tap = () => openStore();`;
    fixture.files['store.js'] = `export function openStore() { window.open('https://store.example'); }`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const rewrite = rewritePlayableHtml({ html: result.html, network: playableNetwork('applovin')!, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
    const store = Object.values(embeddedModules(rewrite.html)).find(source => source.includes('function openStore'))!;
    expect(store).toContain('export function openStore() {return window.__omCta();}');
    expect(() => parse(store, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    expect(store).not.toContain('window.open(');
  });

  it('handles inline entries, URL normalization, queries and identical modules without matching import-like text', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><script type="module">import './nested/../logic.js'; import './duplicate.js?v=1'; import './duplicate.js?v=2';</script></head>
      <body><script type="module" src="./logic.js"></script><script src="classic.js"></script></body></html>`;
    fixture.files['duplicate.js?v=1'] = fixture.files['duplicate.js?v=2'] = `window.executions = (window.executions || 0) + 1;
      const text = "import './not-a-module.js'"; const template = \`export * from './also-not-a-module.js'\`;
      // import './comment.js';
      /* export { x } from './comment-export.js'; */
      window.unicode = '游戏';`;
    fixture.files['classic.js'] = 'window.classic = true;';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const imports = JSON.parse(doc.querySelector('script[type="importmap"]')!.textContent!).imports;
    expect(new Set(Object.values(imports)).size).toBe(Object.keys(imports).length);
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain("window.unicode = '游戏'");
    expect(fixture.reads.filter(path => path === 'logic.js')).toHaveLength(1);
    expect(fixture.reads).toContain('duplicate.js?v=1');
    expect(fixture.reads).toContain('duplicate.js?v=2');
    expect(doc.head.firstElementChild?.getAttribute('type')).toBe('importmap');
    expect(result.html).toContain('window.classic = true;');
  });

  it('reports HTTP errors and lists every missing module in playable Local files checks', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import './a.js'; import './b.js'; import './c.js'; import './d.js'; import './a.js';`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing.sort()).toEqual(['a.js', 'b.js', 'c.js', 'd.js']);
    expect(fixture.reads.filter(path => path === 'a.js')).toHaveLength(1);
    for (const pkg of [buildPlayable(result, { networkName: 'meta', slug: 'g', buttonText: 'Download' }), await buildPlayablePackage('modules', { networkName: 'google', slug: 'g', buttonText: 'Download' }, fixture.fetcher)]) {
      const check = pkg.checks.find(check => check.label === 'Local files')!;
      expect(check).toMatchObject({ tone: 'fail', vars: { count: 4 } });
      expect(String(check.vars!.files).split(', ').sort()).toEqual(['a.js', 'b.js', 'c.js', 'd.js']);
    }
  });

  it('inlines resources named in nested modules (page-relative, as the browser loads them) before encoding', async () => {
    const fixture = moduleFixture();
    fixture.files['nested/extra.js'] = `export const image = 'assets/x.png';`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain('export const image = \'data:image/png;base64,');
    expect(fixture.reads.filter(path => path === 'assets/x.png')).toHaveLength(1);
  });

  it('reports failed module reads in missing and fails Local files for every playable network', async () => {
    const result = await loadGameHtml('modules', moduleFixture('nested/value.js').fetcher);
    expect(result.missing).toEqual(['nested/value.js']);
    const packages = PLAYABLE_NETWORKS.map(network => buildPlayable(result, { networkName: network.id, slug: 'g', buttonText: 'Download' }));
    for (const pkg of packages) expect(pkg.checks).toContainEqual(expect.objectContaining({ label: 'Local files', tone: 'fail', vars: { count: 1, files: 'nested/value.js' } }));
  });

  it.each(PLAYABLE_NETWORKS.map(network => network.id))('preserves the complete graph and rewrites module CTAs in both %s builders', async networkName => {
    const fixture = moduleFixture();
    const result = await loadGameHtml('modules', fixture.fetcher);
    const input = { networkName, slug: 'g', buttonText: 'Download' };
    for (const pkg of [buildPlayable(result, input), await buildPlayablePackage('modules', input, fixture.fetcher)]) {
      const html = pkg.fileName.endsWith('.zip')
        ? readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer())).get('index.html')!.text
        : await pkg.blob.text();
      const modules = embeddedModules(html);
      expect(Object.keys(modules)).toHaveLength(6);
      expect(Object.values(modules).join('\n')).toContain('window.__omCta(');
      expect(Object.values(modules).join('\n')).not.toContain('window.open(');
      for (const source of Object.values(modules)) {
        const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
        expect(ast).toBeDefined();
        for (const match of source.matchAll(/@openmotion\/game-package\/\d+/g)) expect(modules).toHaveProperty(match[0]);
      }
      expect(pkg.bytes).toBe(pkg.blob.size);
    }
  });

  it('preserves JSON modules through playable CTA rewrites', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import config from './config.json' with { type: 'json' }; window.open(config.store);`;
    fixture.files['config.json'] = '{"store":"https://store.example","note":"window.open("}';
    const pkg = await buildPlayablePackage('modules', { networkName: 'meta', slug: 'g', buttonText: 'Download' }, fixture.fetcher);
    const modules = Object.values(embeddedModules(await pkg.blob.text()));
    expect(modules).toContain(fixture.files['config.json']);
    expect(modules.join('\n')).toContain('window.__omCta(config.store)');
  });

  it('keeps import.meta.url a valid base after modules become data URLs', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import './nested/value.js'; window.__base = new URL('.', import.meta.url).href;`;
    fixture.files['nested/value.js'] = `export const at = import.meta.url;`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html)).join('\n');
    expect(modules).not.toContain('import.meta.url');
    expect(modules).toContain('new URL("client.js?v=1", document.baseURI).href');
    expect(modules).toContain('new URL("nested/value.js", document.baseURI).href');
  });

  it('resolves relative imports through the game import map before reading files', async () => {
    const fixture = moduleFixture();
    const mapped = 'data:text/javascript,export const value = 42;';
    fixture.files['index.html'] = `<html><head><script type="importmap">${JSON.stringify({ imports: { './lib.js': mapped, './alias/': './nested/' } })}</script></head><body><script type="module" src="./client.js?v=1"></script></body></html>`;
    fixture.files['client.js?v=1'] = `import { value } from './lib.js'; import { value as other } from './alias/value.js'; window.__v = value + other;`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html)).join('\n');
    expect(result.missing).toEqual([]);
    expect(fixture.reads).not.toContain('lib.js');
    expect(fixture.reads).toContain('nested/value.js');
    expect(modules).toContain(JSON.stringify(mapped));
  });

  it('resolves scoped bare names and files named next to a nested module', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><script type="importmap">${JSON.stringify({ scopes: { './nested/': { logic: './nested/extra.js' } } })}</script></head><body><script type="module" src="./nested/client.js"></script></body></html>`;
    fixture.files['nested/client.js'] = `import 'logic'; window.__icon = new URL('./icon.png', import.meta.url).href;`;
    fixture.files['nested/extra.js'] = `export const extra = 1;`;
    fixture.files['icon.png'] = 'root';
    fixture.files['nested/icon.png'] = 'nested';
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html));
    expect(result.missing).toEqual([]);
    expect(modules).toContain(fixture.files['nested/extra.js']);
    expect(modules.join('\n')).not.toContain(`'logic'`);
    expect(fixture.reads).toContain('nested/icon.png');
    expect(fixture.reads).not.toContain('icon.png');
  });

  it('bundles mapped # names, matches scope keys without ./ and leaves directory URLs alone', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><script type="importmap">${JSON.stringify({ imports: { '#logic': './logic.js' }, scopes: { 'nested/': { extra: './nested/extra.js' } } })}</script></head><body><script type="module" src="./nested/client.js"></script></body></html>`;
    fixture.files['nested/client.js'] = `import '#logic'; import 'extra'; const dir = new URL('.', import.meta.url); const sprite = new URL('./sprite.svg#coin', import.meta.url);`;
    fixture.files['logic.js'] = `export const logic = 1;`;
    fixture.files['nested/extra.js'] = `export const extra = 1;`;
    fixture.files['nested/sprite.svg'] = '<svg/>';
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html));
    expect(result.missing).toEqual([]);
    expect(modules).toContain(fixture.files['logic.js']);
    expect(modules).toContain(fixture.files['nested/extra.js']);
    const client = modules.find(source => source.includes('sprite'))!;
    expect(client).toContain('new URL(".", new URL("nested/client.js", document.baseURI).href)');
    expect(client).toMatch(/new URL\("data:[^"]+#coin"\)/);
  });

  it('keeps an unparseable module without rejecting the export', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = 'const unsupported = ;';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(Object.values(embeddedModules(result.html))).toEqual([fixture.files['client.js?v=1']]);
    expect(() => buildPlayable(result, { networkName: 'meta', slug: 'g', buttonText: 'Download' })).not.toThrow();
  });

  it('ignores asset paths in inline module comments and embeds template strings with queries', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head></head><body><script type="module">
      // '../missing.png'
      /* 'docs/missing.svg' */
      window.icon = \`./assets/x.png?v=1\`;
    </script></body></html>`;
    fixture.files['assets/x.png?v=1'] = 'queried image';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(fixture.reads).toEqual(['index.html', 'assets/x.png?v=1']);
    expect(result.html).toContain('base64,cXVlcmllZCBpbWFnZQ==');
  });

  it.each(['export function', 'export async function', 'export default function', 'export default async function'])('preserves inline %s openStore syntax and routes it to the CTA', async declaration => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head></head><body><script type="module">${declaration} openStore() { window.open('https://store.example'); }</script></body></html>`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const rewrite = rewritePlayableHtml({ html: result.html, network: playableNetwork('meta')!, buttonText: 'Download' });
    const doc = new DOMParser().parseFromString(rewrite.html, 'text/html');
    const source = doc.querySelector('script[type="module"]')!.textContent!;
    expect(source).toBe(`${declaration} openStore() {return window.__omCta();}`);
    expect(() => parse(source, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    expect(rewrite.injectedButton).toBe(false);
  });

  it('preserves classic inline-handler CTA rewrites', () => {
    const rewrite = rewritePlayableHtml({ html: '<html><body><button onclick="window.open(\'https://store.example\')">Go</button></body></html>', network: playableNetwork('meta')!, buttonText: 'Download' });
    expect(rewrite.html).toContain('onclick="window.__omCta(');
    expect(rewrite.injectedButton).toBe(false);
  });

  it('keeps Mintegral and Moloco checks aware of embedded JavaScript', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = 'gameReady(); gameEnd(); gameRetry(); new XMLHttpRequest();';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(buildPlayable(result, { networkName: 'mintegral', slug: 'g', buttonText: 'Download' }).checks)
      .toContainEqual(expect.objectContaining({ label: 'Mintegral hooks', tone: 'ok' }));
    expect(buildPlayable(result, { networkName: 'moloco', slug: 'g', buttonText: 'Download' }).checks)
      .toContainEqual(expect.objectContaining({ label: 'XMLHttpRequest', tone: 'fail' }));
  });

  it('reuses chunked module and resource reads while keeping the current chunk map behavior', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head></head><body><script>var MAP={"./client.js":["client.js.part0","client.js.part1"],"assets/x.png":["x.png.part0","x.png.part1"]};</script><script type="module" src="./client.js"></script></body></html>`;
    fixture.files['client.js.part0'] = `import './logic.js'; window.icon = `;
    fixture.files['client.js.part1'] = `'assets/x.png';`;
    fixture.files['assets/x.png.part0'] = 'chunked ';
    fixture.files['assets/x.png.part1'] = 'image';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(result.html).toContain('var MAP=');
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain('base64,Y2h1bmtlZCBpbWFnZQ==');
    expect(fixture.reads.filter(path => path === 'assets/x.png.part0')).toHaveLength(1);
    expect(fixture.reads).not.toContain('client.js');
  });

  it.each(['itch', 'douyin'] as const)('preserves the %s directory ZIP path and original module imports', async target => {
    const fixture = moduleFixture();
    fixture.files['client.js'] = fixture.files['client.js?v=1'];
    delete fixture.files['client.js?v=1'];
    const fetcher: typeof fetch = async (input, init) => String(input).endsWith('/files')
      ? new Response(JSON.stringify({ files: Object.keys(fixture.files).map(path => ({ path })) }))
      : fixture.fetcher(input, init);
    const pkg = await buildPlatformPackage('modules', target, 'g', fetcher);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect(entries.get('index.html')!.text).toContain('type="module" src="./client.js?v=1"');
    expect(entries.get('index.html')!.text).not.toContain('data-game-package-modules');
    expect(entries.get('client.js')!.text).toBe(fixture.files['client.js']);
    expect(entries.get('logic.js')!.text).toBe(fixture.files['logic.js']);
    expect([...entries.keys()].some(name => /^module-\d+/.test(name))).toBe(false);
  });

  it('requests ?bundle=es2017 and enforces Xiaohongshu AST, CSP, Chrome 61 RegExp, extension whitelist, and text budget checks', async () => {
    const seenUrls: string[] = [];
    const badZip = zipStore([
      {
        name: 'index.html',
        data: '<!DOCTYPE html><html><head><meta property="og:image" content="https://cdn.example.com/og.png"></head><body><button onclick="go()">Go</button><script src="./main.js"></script></body></html>',
      },
      {
        name: 'main.js',
        data: 'const re = /(?<=a)b/; const x = eval("1+1"); fetch("https://api.example.com/x");',
      },
      {
        name: 'sfx.wav',
        data: new Uint8Array([82, 73, 70, 70]),
      },
    ]);
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      seenUrls.push(url);
      if (url.endsWith('/export?bundle=es2017')) {
        return new Response(badZip, { headers: { 'content-type': 'application/zip' } });
      }
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({ files: [{ path: 'index.html' }, { path: 'main.js' }, { path: 'sfx.wav' }] }));
      }
      return new Response('', { status: 404 });
    };
    const pkg = await buildPlatformPackage('xhs-bad', 'xiaohongshu', 'demo', fetcher);
    expect(seenUrls).toContain('/motion-api/games/xhs-bad/export?bundle=es2017');
    expect(pkg.checks.find(c => c.label === 'ES2017')?.tone).toBe('fail');
    expect(pkg.checks.find(c => c.label === 'Inline event handlers')?.tone).toBe('fail');
    expect(pkg.checks.find(c => c.label === 'Dynamic code')?.tone).toBe('fail');
    expect(pkg.checks.find(c => c.label === 'Unsupported files')).toMatchObject({
      tone: 'fail',
      vars: { files: 'sfx.wav' },
    });
    expect(pkg.checks.find(c => c.label === 'External resources')).toMatchObject({
      tone: 'fail',
      vars: { hosts: expect.stringContaining('cdn.example.com') },
    });
    expect(pkg.checks.find(c => c.label === 'External resources')?.vars?.hosts).toContain('api.example.com');
  });

  it('detects every Xiaohongshu remote resource form across HTML, CSS, JS, SVG, and JSON without false positives', async () => {
    const buildXhsFromFiles = async (files: Array<{ name: string; data: string }>) => {
      const archive = zipStore(files);
      const fetcher: typeof fetch = async input => {
        const url = String(input);
        if (url.endsWith('/export?bundle=es2017')) {
          return new Response(archive, { headers: { 'content-type': 'application/zip' } });
        }
        if (url.endsWith('/files')) {
          return new Response(JSON.stringify({ files: files.map(f => ({ path: f.name })) }));
        }
        return new Response('', { status: 404 });
      };
      return buildPlatformPackage('xhs-ext', 'xiaohongshu', 'demo', fetcher);
    };

    // 1. Protocol-relative URLs in HTML src/href and CSS url()/@import
    const protoRelPkg = await buildXhsFromFiles([
      {
        name: 'index.html',
        data: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"><link rel="icon" href="//icon.example.com/f.ico"></head><body><img src="//img.example.com/a.png"><script src="./app.js"></script></body></html>',
      },
      {
        name: 'style.css',
        data: '@import "//fonts.example.com/f.css"; .hero { background: url(//bg.example.com/bg.png); }',
      },
      { name: 'app.js', data: 'window.ok = true;' },
    ]);
    const protoHosts = String(protoRelPkg.checks.find(c => c.label === 'External resources')?.vars?.hosts ?? '');
    expect(protoRelPkg.checks.find(c => c.label === 'External resources')?.tone).toBe('fail');
    for (const host of ['icon.example.com', 'img.example.com', 'fonts.example.com', 'bg.example.com']) {
      expect(protoHosts).toContain(host);
    }

    // 2. HTML srcset, poster, and data attributes
    const htmlAttrsPkg = await buildXhsFromFiles([
      {
        name: 'index.html',
        data: [
          '<!DOCTYPE html><html><body>',
          '<img srcset="https://srcset-a.example.com/1x.png 1x, //srcset-b.example.com/2x.png 2x">',
          '<video poster="https://poster.example.com/cover.jpg"></video>',
          '<object data="//object.example.com/widget.svg"></object>',
          '<script src="./app.js"></script>',
          '</body></html>',
        ].join(''),
      },
      { name: 'app.js', data: 'window.ok = true;' },
    ]);
    const attrHosts = String(htmlAttrsPkg.checks.find(c => c.label === 'External resources')?.vars?.hosts ?? '');
    expect(htmlAttrsPkg.checks.find(c => c.label === 'External resources')?.tone).toBe('fail');
    for (const host of ['srcset-a.example.com', 'srcset-b.example.com', 'poster.example.com', 'object.example.com']) {
      expect(attrHosts).toContain(host);
    }

    // 3. JS network APIs (string + template literals): fetch, WebSocket, XMLHttpRequest.open, EventSource, sendBeacon, new URL
    const jsApisPkg = await buildXhsFromFiles([
      {
        name: 'index.html',
        data: '<!DOCTYPE html><html><body><script src="./app.js"></script></body></html>',
      },
      {
        name: 'app.js',
        data: [
          'var id = 7;',
          'fetch(`https://fetch-tpl.example.com/items/${id}`);',
          'fetch(`//fetch-rel.example.com/${id}`);',
          'new WebSocket(`wss://ws-tpl.example.com/${id}`);',
          'var xhr = new XMLHttpRequest();',
          'xhr.open("GET", "https://xhr-str.example.com/a");',
          'xhr.open("POST", `//xhr-tpl.example.com/${id}`);',
          'new EventSource(`https://sse-tpl.example.com/${id}`);',
          'navigator.sendBeacon(`//beacon-tpl.example.com/${id}`, "ok");',
          'sendBeacon("https://beacon-str.example.com/ping", "ok");',
          'new URL("https://url-str.example.com/x.png", document.baseURI);',
          'new URL("//url-rel.example.com/y.png", document.baseURI);',
        ].join('\n'),
      },
    ]);
    const jsHosts = String(jsApisPkg.checks.find(c => c.label === 'External resources')?.vars?.hosts ?? '');
    expect(jsApisPkg.checks.find(c => c.label === 'External resources')?.tone).toBe('fail');
    for (const host of [
      'fetch-tpl.example.com',
      'fetch-rel.example.com',
      'ws-tpl.example.com',
      'xhr-str.example.com',
      'xhr-tpl.example.com',
      'sse-tpl.example.com',
      'beacon-tpl.example.com',
      'beacon-str.example.com',
      'url-str.example.com',
      'url-rel.example.com',
    ]) {
      expect(jsHosts).toContain(host);
    }

    // 4. Remote URLs inside allowed .svg and .json files
    const svgJsonPkg = await buildXhsFromFiles([
      {
        name: 'index.html',
        data: '<!DOCTYPE html><html><body><img src="./icon.svg"><script src="./app.js"></script></body></html>',
      },
      { name: 'app.js', data: 'window.ok = true;' },
      {
        name: 'icon.svg',
        data: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="https://svg-xlink.example.com/a.png"/><image href="//svg-href.example.com/b.png"/><rect fill="url(https://svg-url.example.com/p.svg#g)"/></svg>',
      },
      {
        name: 'config.json',
        data: JSON.stringify({
          cdn: 'https://json-https.example.com/a.png',
          legacy: 'http://json-http.example.com/b.png',
          proto: '//json-rel.example.com/c.png',
        }),
      },
    ]);
    const svgJsonHosts = String(svgJsonPkg.checks.find(c => c.label === 'External resources')?.vars?.hosts ?? '');
    expect(svgJsonPkg.checks.find(c => c.label === 'External resources')?.tone).toBe('fail');
    for (const host of [
      'svg-xlink.example.com',
      'svg-href.example.com',
      'svg-url.example.com',
      'json-https.example.com',
      'json-http.example.com',
      'json-rel.example.com',
    ]) {
      expect(svgJsonHosts).toContain(host);
    }
    expect(svgJsonHosts).not.toContain('www.w3.org');

    // 5. Positive test: standard SVG XML namespaces, HTML/CSS/JS comments, and plain non-URL text must NOT false-fail
    const cleanPkg = await buildXhsFromFiles([
      {
        name: 'index.html',
        data: [
          '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body>',
          '<!-- <img src="https://commented.example.com/x.png"><video poster="//commented2.example.com/p.jpg"></video> -->',
          '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xml:lang="en"><circle cx="8" cy="8" r="6"/></svg>',
          '<img src="./icon.svg">',
          '<script src="./app.js"></script>',
          '</body></html>',
        ].join('\n'),
      },
      {
        name: 'style.css',
        data: '/* @import "//commented-css.example.com/f.css"; background: url(https://commented-css.example.com/bg.png); */ body { margin: 0; }',
      },
      {
        name: 'icon.svg',
        data: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><!-- <image href="https://commented-svg.example.com/x.png"/> --><rect width="16" height="16"/></svg>',
      },
      {
        name: 'config.json',
        data: JSON.stringify({
          nsSvg: 'http://www.w3.org/2000/svg',
          nsXlink: 'http://www.w3.org/1999/xlink',
          nsXml: 'http://www.w3.org/XML/1998/namespace',
          note: 'Tap to jump // combo x2',
          local: './icon.svg',
        }),
      },
      {
        name: 'app.js',
        data: [
          '// fetch("https://commented-js.example.com/api")',
          '/* xhr.open("GET", "//commented-js2.example.com/api") */',
          'var docs = "See https://docs.example.com for rules";',
          'var dataUrl = new URL("data:text/plain,hi", document.baseURI);',
          'window.ok = Boolean(docs && dataUrl);',
        ].join('\n'),
      },
    ]);
    expect(cleanPkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
    expect(cleanPkg.checks.find(c => c.label === 'External resources')).toMatchObject({ tone: 'ok', value: 'None' });
  });

  it('ignores commented-out HTML and CSS references in Xiaohongshu missing-file checks', async () => {
    const buildWithHtml = async (html: string, extraCss = '') => {
      const files = [
        { name: 'index.html', data: html },
        { name: 'app.js', data: 'window.ready = true;' },
        ...(extraCss ? [{ name: 'style.css', data: extraCss }] : []),
      ];
      const archive = zipStore(files);
      const fetcher: typeof fetch = async input => {
        const url = String(input);
        if (url.endsWith('/export?bundle=es2017')) {
          return new Response(archive, { headers: { 'content-type': 'application/zip' } });
        }
        if (url.endsWith('/files')) {
          return new Response(JSON.stringify({ files: files.map(f => ({ path: f.name })) }));
        }
        return new Response('', { status: 404 });
      };
      return buildPlatformPackage('xhs-comment-refs', 'xiaohongshu', 'demo', fetcher);
    };

    const commentedPkg = await buildWithHtml(
      [
        '<!DOCTYPE html><html><head>',
        '<!-- <link rel="stylesheet" href="./removed.css"> -->',
        '<link rel="stylesheet" href="./style.css">',
        '<style>/* background: url(./removed-inline.png); */</style>',
        '</head><body>',
        '<!-- <img src="./removed.png"> -->',
        '<!-- <script src="./old.js"></script> -->',
        '<script src="./app.js"></script>',
        '</body></html>',
      ].join('\n'),
      '/* background: url(./removed-css.png); */ body { margin: 0; }',
    );
    expect(commentedPkg.checks.find(c => c.label === 'Local files')?.tone).toBe('ok');
    expect(commentedPkg.checks.filter(c => c.tone === 'fail')).toEqual([]);

    const realMissingPkg = await buildWithHtml(
      '<!DOCTYPE html><html><body><!-- <img src="./removed.png"> --><img src="./actually-missing.png"><script src="./app.js"></script></body></html>',
    );
    expect(realMissingPkg.checks.find(c => c.label === 'Local files')).toMatchObject({
      tone: 'fail',
      vars: { count: 1, files: 'actually-missing.png' },
    });
  });

  it('keeps resource inlining in classic scripts, styles and JSON script data', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><style>canvas { background: url(assets/x.png); }</style></head><body>
      <script>window.icon = 'assets/x.png';</script>
      <script type="application/json">{"icon":"assets/x.png"}</script>
    </body></html>`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(result.inlined).toBe(1);
    expect(result.html.match(/data:image\/png;base64,/g)).toHaveLength(3);
    expect(fixture.reads.filter(path => path === 'assets/x.png')).toHaveLength(1);
  });

  it('writes a valid stored zip', () => {
    const zip = zipStore([{ name: 'index.html', data: 'hello' }, { name: 'config.json', data: '{}' }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    // CRC-32 of "hello"
    expect(view.getUint32(14, true)).toBe(0x3610a686);
  });

  it('pins the directory, entry and nested resources to the selected revision', async () => {
    const seen: URL[] = [];
    const fetcher: typeof fetch = async input => {
      const url = new URL(String(input), location.origin);
      seen.push(url);
      if (url.pathname.endsWith('/files')) return Response.json({ files: [{ path: 'index.html', bytes: 35 }, { path: 'assets/icon.svg', bytes: 6 }] });
      if (url.pathname.endsWith('/index.html')) return new Response('<img src="assets/icon.svg?color=red">');
      return new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } });
    };
    const revision = 'release/1 + draft';
    expect((await loadGameDirectory('g1', fetcher, revision)).files.has('assets/icon.svg')).toBe(true);
    expect((await loadGameHtml('g1', revision, fetcher)).inlined).toBe(1);
    expect(seen.map(url => url.pathname)).toEqual(['/motion-api/games/g1/files', '/motion-api/games/g1/play/index.html',
      '/motion-api/games/g1/play/assets/icon.svg', '/motion-api/games/g1/play/index.html', '/motion-api/games/g1/play/assets/icon.svg']);
    expect(seen.every(url => url.searchParams.get('revision') === revision)).toBe(true);
    expect(seen.at(-1)?.searchParams.get('color')).toBe('red');
  });

  it.each([403, 404])('identifies a file loading failure with status %s', async status => {
    const fetcher = async () => new Response(null, { status });
    const message = status === 403 ? /access denied/i : /not found/i;
    await expect(loadGameDirectory('g1', '1', fetcher)).rejects.toThrow(message);
    await expect(loadGameHtml('g1', '1', fetcher)).rejects.toThrow(message);
  });

  it('routes the store button to each network CTA', () => {
    for (const network of PLAYABLE_NETWORKS) {
      const { html, rewrites, injectedButton } = rewritePlayableHtml({ html: GAME, network, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
      expect(rewrites).toBe(1);
      expect(injectedButton).toBe(false);
      expect(html).toContain(network.ctaCode);
      expect(html).not.toContain('function openStore(');
      const hasMraid = html.includes('<script src="mraid.js"></script>');
      expect(hasMraid).toBe(['mraid', 'applovin', 'liftoff'].includes(network.id));
    }
  });

  it('adds a store button when the game has none', () => {
    const { html, injectedButton } = rewritePlayableHtml({ html: '<html><head></head><body></body></html>', network: playableNetwork('meta')!, buttonText: 'Download' });
    expect(injectedButton).toBe(true);
    expect(html).toContain('id="om-cta"');
  });

  it('measures the real file and flags a package over the limit', () => {
    const big = { ...loaded, html: GAME.replace('<title>t</title>', `<title>${'x'.repeat(2.2 * 1024 * 1024)}</title>`) };
    const meta = buildPlayable(big, { networkName: 'Meta (≤2 MB)', slug: 'g', ios: 'https://a', android: 'https://b', buttonText: 'Download' });
    expect(meta.checks[0]).toMatchObject({ label: 'Package size', tone: 'fail' });
    expect(meta.bytes).toBe(meta.blob.size);
    const tiktok = buildPlayable(loaded, { networkName: 'TikTok / Pangle', slug: 'g', ios: 'https://a', buttonText: 'Download' });
    expect(tiktok.fileName).toBe('g-tiktok.zip');
    expect(tiktok.checks.find(check => check.label === 'config.json')?.tone).toBe('ok');
  });

  it('moves inline scripts into files for Xiaohongshu and counts inline handlers', () => {
    const split = splitInlineScripts(GAME);
    expect(split.scripts).toHaveLength(1);
    expect(split.html).toContain('src="script-1.js"');
    expect(split.inlineHandlers).toBe(1);
    const zip = buildPlatformZip(loaded, 'douyin', 'g');
    expect(zip.limitBytes).toBe(8 * 1024 * 1024);
    expect(zip.checks[0]).toMatchObject({ label: 'Package size', tone: 'ok' });
  });

  it.each(['xiaohongshu', 'douyin'] as const)('flags actual %s archives exceeding 8 MB', target => {
    const normal = buildPlatformZip(loaded, target, 'g');
    expect(normal.limitBytes).toBe(8 * 1024 * 1024);
    // Multi-byte text and ZIP entry headers count towards the downloaded size.
    const oversized = buildPlatformZip({ ...loaded, html: `<html><body>${'月'.repeat(3 * 1024 * 1024)}</body></html>` }, target, 'g');
    expect(oversized.bytes).toBe(oversized.blob.size);
    expect(oversized.bytes).toBeGreaterThan(8 * 1024 * 1024);
    expect(oversized.checks[0]).toMatchObject({ label: 'Package size', tone: 'fail' });
  });

  it('inlines the actual local game scripts, styles and images and reports missing files', async () => {
    const source = '<html><head><link rel="stylesheet" href="style.css"></head><body><img src="assets/icon.svg"><script src="client.js"></script><audio src="missing.mp3"></audio></body></html>';
    const files: Record<string, [string, string]> = {
      'index.html': [source, 'text/html'],
      'style.css': ['canvas { display: block; }', 'text/css'],
      'client.js': ['window.gameLoaded = true;', 'text/javascript'],
      'assets/icon.svg': ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'],
    };
    const result = await loadGameHtml('game-id', async input => {
      const file = String(input).split('/play/')[1];
      const value = files[file];
      return value ? new Response(value[0], { headers: { 'content-type': value[1] } }) : new Response('', { status: 404 });
    });
    expect(result.inlined).toBe(3);
    expect(result.missing).toEqual(['missing.mp3']);
    expect(result.html).toContain('<style>canvas { display: block; }</style>');
    expect(result.html).toContain('window.gameLoaded = true;');
    expect(result.html).toContain('data:image/svg+xml;base64,');
    expect(result.html).not.toContain('src="client.js"');
    expect(buildPlatformZip(result, 'itch', 'g').checks).toContainEqual(expect.objectContaining({ label: 'Local files', tone: 'fail' }));
  });

  it('compresses compressible assets with Deflate (method 8) and keeps already-compressed binaries stored', async () => {
    const repetitive = JSON.stringify({ level: Array.from({ length: 400 }, (_, i) => ({ id: i, kind: 'tile' })) });
    const fakePng = new Uint8Array(300).fill(0x89);
    const zip = await zipDeflate([
      { name: 'assets/level.json', data: repetitive },
      { name: 'assets/icon.png', data: fakePng },
    ]);
    const entries = readZipEntries(zip);
    expect(entries.get('assets/level.json')?.method).toBe(8);
    expect(entries.get('assets/level.json')?.text).toBe(repetitive);
    expect(entries.get('assets/icon.png')?.method).toBe(0);
    expect(entries.get('assets/icon.png')?.bytes).toEqual(fakePng);
    expect(zip.byteLength).toBeLessThan(repetitive.length);
  });

  it('reassembles split .part0/.part1 files and clears the chunk shim map in index.html', () => {
    const enc = new TextEncoder();
    const map = new Map<string, Uint8Array>([
      ['index.html', enc.encode('<script>var MAP={"assets/big.json":["big.json.part0","big.json.part1"]};</script>')],
      ['assets/big.json.part1', enc.encode(',"ok":true}')],
      ['assets/big.json.part0', enc.encode('{"part":1')],
    ]);
    const count = reassemblePartFiles(map);
    expect(count).toBe(1);
    expect(map.has('assets/big.json.part0')).toBe(false);
    expect(map.has('assets/big.json.part1')).toBe(false);
    expect(new TextDecoder().decode(map.get('assets/big.json'))).toBe('{"part":1,"ok":true}');
    expect(new TextDecoder().decode(map.get('index.html'))).toContain('var MAP={};');
  });

  it('packages multi-file game directories with chunk reassembly and non-colliding Xiaohongshu scripts', async () => {
    const indexHtml = '<!DOCTYPE html><html><head><title>3D</title></head><body><script>var MAP={"assets/internal/0f.json":["0f.json.part0","0f.json.part1"]};window.boot=1;</script><script src="script-1.js"></script></body></html>';
    const disk: Record<string, string> = {
      'index.html': indexHtml,
      'script-1.js': 'console.log("existing");',
      'assets/internal/0f.json.part0': '{"mesh":[',
      'assets/internal/0f.json.part1': '1,2,3]}',
      'game.json': '{"meta":true}',
      'publish/ignore.txt': 'ignored',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          files: Object.keys(disk).map(path => ({ path, bytes: disk[path].length })),
        }), { headers: { 'content-type': 'application/json' } });
      }
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk
        ? new Response(disk[rel], { headers: { 'content-type': 'application/octet-stream' } })
        : new Response('', { status: 404 });
    };

    const dir = await loadGameDirectory('game-3d', fetchMock);
    expect(dir).not.toBeNull();
    expect(dir!.missing).toEqual([]);
    expect(dir!.files.has('game.json')).toBe(false);
    expect(dir!.files.has('publish/ignore.txt')).toBe(false);
    expect(dir!.files.has('assets/internal/0f.json')).toBe(true);

    const pkg = await buildPlatformPackage('game-3d', 'xiaohongshu', 'goose-3d', fetchMock);
    expect(pkg.fileName).toBe('goose-3d-xiaohongshu.zip');
    expect(pkg.checks.some(c => c.tone === 'fail')).toBe(false);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    // Existing script-1.js must remain intact; extracted inline script uses script-2.js.
    expect(entries.get('script-1.js')?.text).toBe('console.log("existing");');
    expect(entries.get('script-2.js')?.text).toContain('var MAP={};');
    expect(entries.get('index.html')?.text).toContain('src="script-2.js"');
    expect(entries.get('assets/internal/0f.json')?.text).toBe('{"mesh":[1,2,3]}');
  });

  it('unzips stored and deflated archives with UTF-8 names and rejects corrupt or traversal archives', async () => {
    const repetitive = JSON.stringify({ tiles: Array.from({ length: 120 }, (_, i) => ({ id: i, kind: 'wall' })) });
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const deflated = await zipDeflate([
      { name: 'assets/', data: new Uint8Array() },
      { name: 'assets/角色/level.json', data: repetitive },
      { name: 'assets/icon.png', data: binary },
    ]);
    // Append a valid ZIP archive comment to exercise backwards EOCD scanning.
    const comment = new TextEncoder().encode('openmotion export');
    const withComment = new Uint8Array(deflated.byteLength + comment.byteLength);
    withComment.set(deflated, 0);
    withComment.set(comment, deflated.byteLength);
    new DataView(withComment.buffer).setUint16(deflated.byteLength - 2, comment.byteLength, true);

    const extracted = await unzipArchive(withComment);
    expect([...extracted.keys()].sort()).toEqual(['assets/icon.png', 'assets/角色/level.json']);
    expect(new TextDecoder().decode(extracted.get('assets/角色/level.json'))).toBe(repetitive);
    expect(extracted.get('assets/icon.png')).toEqual(binary);

    // Corrupt a payload byte to verify CRC-32 detection.
    const stored = zipStore([{ name: 'index.html', data: 'hello world' }]);
    const corrupted = stored.slice();
    corrupted[30 + 'index.html'.length] ^= 0xff;
    await expect(unzipArchive(corrupted)).rejects.toThrow(/CRC mismatch/i);

    // Reject path traversal entries.
    const traversal = zipStore([{ name: '../escape.txt', data: 'nope' }]);
    await expect(unzipArchive(traversal)).rejects.toThrow(/unsafe entry path/i);
    await expect(unzipArchive(new Uint8Array([1, 2, 3]))).rejects.toThrow(/truncated/i);
  });

  it('loads platform packages from /export with _shared-assets, strips injected offline helpers, and keeps game-owned helpers', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const exportArchive = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><title>AI Game</title></head><body><img src="./_shared-assets/a1-v1.png"><script src="./game.js"></script></body></html>' },
      { name: 'game.js', data: 'window.hero = "./_shared-assets/a1-v1.png";' },
      { name: '_shared-assets/a1-v1.png', data: pngBytes },
      { name: 'serve.mjs', data: '// custom game server helper' },
      { name: 'Start-Mac.command', data: '#!/bin/bash\nnode serve.mjs --open\n' },
      { name: 'Start-Windows.bat', data: '@echo off\r\nnode serve.mjs --open\r\n' },
      { name: 'PLAY-README.txt', data: 'Play this game locally\n======================\nBrowsers block ES modules\n' },
    ]);
    const requestedUrls: string[] = [];
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/export')) {
        return new Response(exportArchive, { status: 200, headers: { 'content-type': 'application/zip' } });
      }
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          files: [{ path: 'index.html' }, { path: 'game.js' }, { path: 'serve.mjs' }],
        }), { headers: { 'content-type': 'application/json' } });
      }
      throw new Error(`Unexpected raw file read: ${url}`);
    };

    const taptap = await buildPlatformPackage('g-ai', 'taptap', 'ai-hero', fetchMock, { orientation: 'landscape' });
    expect(taptap.checks.some(c => c.tone === 'fail')).toBe(false);
    const taptapEntries = readZipEntries(new Uint8Array(await taptap.blob.arrayBuffer()));
    expect([...taptapEntries.keys()].sort()).toEqual([
      'ai-hero/',
      'ai-hero/_shared-assets/a1-v1.png',
      'ai-hero/game.js',
      'ai-hero/index.html',
      'ai-hero/serve.mjs',
    ]);
    expect(taptapEntries.get('ai-hero/_shared-assets/a1-v1.png')?.bytes).toEqual(pngBytes);
    expect(taptapEntries.get('ai-hero/serve.mjs')?.text).toBe('// custom game server helper');
    expect(requestedUrls.some(url => url.includes('/play/'))).toBe(false);

    // Other platform targets (itch / douyin / xiaohongshu) also consume /export and keep _shared-assets/.
    const itch = await buildPlatformPackage('g-ai', 'itch', 'ai-hero', fetchMock);
    const itchEntries = readZipEntries(new Uint8Array(await itch.blob.arrayBuffer()));
    expect(itchEntries.get('_shared-assets/a1-v1.png')?.bytes).toEqual(pngBytes);
    expect(itchEntries.has('Start-Mac.command')).toBe(false);
    expect(itchEntries.has('PLAY-README.txt')).toBe(false);
  });

  it('strips generated offline helpers by signature when /files is unavailable or when a game-owned path was replaced by the generated helper', async () => {
    const generatedMac = '#!/bin/bash\ncd "$(dirname "$0")"\nnode serve.mjs --open\npython3 -m http.server 8765 --bind 127.0.0.1\n';
    const generatedReadme = 'Play this game locally\n======================\nBrowsers block ES modules\n- macOS: double-click Start-Mac.command\n';
    const exportArchive = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><title>T</title></head><body></body></html>' },
      { name: 'serve.mjs', data: 'export const customGameLogic = true;' },
      { name: 'Start-Mac.command', data: generatedMac },
      { name: 'PLAY-README.txt', data: generatedReadme },
    ]);
    const fetchNoFiles: typeof fetch = async input => String(input).endsWith('/export')
      ? new Response(exportArchive, { status: 200, headers: { 'content-type': 'application/zip' } })
      : new Response('', { status: 404 });

    const dir = await loadGameExport('g-sig', fetchNoFiles);
    expect(dir).not.toBeNull();
    expect([...dir!.files.keys()].sort()).toEqual(['index.html', 'serve.mjs']);

    // Even when `/files` lists PLAY-README.txt (e.g. VFS packed the game's own copy and exportZip
    // injected OpenGame's generated one at root), the generated helper is still stripped while
    // the custom serve.mjs stays intact.
    const fetchWithOwned: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/export')) return new Response(exportArchive, { status: 200, headers: { 'content-type': 'application/zip' } });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }, { path: 'serve.mjs' }, { path: 'PLAY-README.txt' }] }));
      return new Response('', { status: 404 });
    };
    const dirOwned = await loadGameExport('g-sig', fetchWithOwned);
    expect([...dirOwned!.files.keys()].sort()).toEqual(['index.html', 'serve.mjs']);
  });

  it('never falls back to raw /files when /export responds with 413, 500, or a real JSON 404 error', async () => {
    const seen: string[] = [];
    const fetch413: typeof fetch = async input => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Game export exceeds 64 MiB limit' }), {
          status: 413,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should never be reached', { status: 200 });
    };
    await expect(buildPlatformPackage('g-big', 'taptap', 'big-game', fetch413)).rejects.toThrow(/64 MiB/i);
    expect(seen).toEqual(['/motion-api/games/g-big/export']);

    const seen500: string[] = [];
    const fetch500: typeof fetch = async input => {
      const url = String(input);
      seen500.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Export bundler crashed' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should never be reached', { status: 200 });
    };
    await expect(buildPlatformPackage('g-err', 'taptap', 'err-game', fetch500)).rejects.toThrow('Export bundler crashed');
    expect(seen500).toEqual(['/motion-api/games/g-err/export']);

    // Real 404 JSON errors (GAME_NOT_FOUND or server-side ENOENT) must throw instead of falling back.
    const seen404: string[] = [];
    const fetchMissingGame: typeof fetch = async input => {
      const url = String(input);
      seen404.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Game not found', code: 'GAME_NOT_FOUND' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should never be reached', { status: 200 });
    };
    await expect(buildPlatformPackage('g-gone', 'taptap', 'gone', fetchMissingGame)).rejects.toThrow('Game not found');
    expect(seen404).toEqual(['/motion-api/games/g-gone/export']);

    // Older servers returning `{ error: "Unknown game endpoint" }` still fall back cleanly.
    const fetchOldServer: typeof fetch = async input => String(input).endsWith('/export')
      ? new Response(JSON.stringify({ error: 'Unknown game endpoint' }), { status: 404, headers: { 'content-type': 'application/json' } })
      : new Response('', { status: 404 });
    await expect(loadGameExport('g-old', fetchOldServer)).resolves.toBeNull();
  });

  it('preserves VFS chunk maps when /export contains _om_packs/vfs.js and scans packed text files for unresolved Studio URLs', async () => {
    const html = '<!DOCTYPE html><html><head><script src="./_om_packs/vfs.js"></script></head><body><script>var MAP={"assets/a.json":["a.json.part0"]};</script></body></html>';
    const packedJson = new TextEncoder().encode('{"bg":"/motion-api/assets/packed_missing/versions/v2/media"}');
    const gzPack = new Uint8Array(gzipSync(packedJson));
    const manifest = {
      packs: [['p0.ompack', gzPack.byteLength, 1, 0]],
      mimes: ['application/json'],
      dirs: ['assets'],
      entries: [[0, 'level.json', 0, 0, packedJson.byteLength, 0]],
    };
    const vfsJs = `(function(){\n"use strict";\nvar V=${JSON.stringify(manifest)};\nvar P=V.packs,M=V.mimes,D=V.dirs,E=V.entries;\n})();`;
    const exportArchive = zipStore([
      { name: 'index.html', data: html },
      { name: '_om_packs/vfs.js', data: vfsJs },
      { name: '_om_packs/p0.ompack', data: gzPack },
      { name: 'extra.js.part0', data: 'console.log(1);' },
    ]);
    const fetchMock: typeof fetch = async input => String(input).endsWith('/export')
      ? new Response(exportArchive, { status: 200 })
      : new Response('', { status: 404 });

    const dir = await loadGameExport('g-vfs', fetchMock);
    expect(dir!.html).toContain('var MAP={"assets/a.json":["a.json.part0"]};');
    expect(dir!.files.has('_om_packs/vfs.js')).toBe(true);
    expect(dir!.files.has('extra.js.part0')).toBe(true);
    expect(dir!.missing).toEqual(['/motion-api/assets/packed_missing/versions/v2/media']);

    const pkg = await buildPlatformPackage('g-vfs', 'taptap', 'vfs-game', fetchMock, { orientation: 'landscape' });
    expect(pkg.checks.find(c => c.label === 'Local files')).toMatchObject({
      tone: 'fail',
      vars: { count: 1, files: '/motion-api/assets/packed_missing/versions/v2/media' },
    });
  });

  it('flags unresolved static and interpolated Studio URLs while ignoring JS comments and third-party HTTPS URLs', async () => {
    expect(findUnresolvedStudioUrls([
      { name: 'game.js', data: '// old: /motion-api/assets/a1/versions/v1/media\nconst ok = "./_shared-assets/a1-v1.png";' },
      // Classic sloppy-mode script with commented-out Studio URL and legitimate third-party HTTPS /api/ URLs.
      {
        name: 'legacy.js',
        data: `with (window) {
          /* /motion-api/assets/commented/versions/v1/media */
          var remote1 = "https://backend.example.com/api/games/chess/play/start";
          var remote2 = "https://cdn.example.com/api/assets/hero/versions/v1/media";
        }`,
      },
    ])).toEqual([]);

    expect(findUnresolvedStudioUrls([
      {
        name: 'game.js',
        data: [
          'const broken = "/motion-api/assets/a1/versions/v1/media";',
          'const dynAsset = `/motion-api/assets/${id}/versions/${ver}/media`;',
          'const dynQuery = `/motion-api/assets/a2/versions/v2/media?t=${Date.now()}`;',
          'const dynPlay = `/motion-api/games/${gameId}/play/assets/hero.png`;',
          'const ignoredComment = `ok-${/* /motion-api/assets/c1/versions/v1/media */ 1}`;',
        ].join('\n'),
      },
      { name: 'index.html', data: '<img src="/api/games/g1/play/assets/hero.png">' },
    ])).toEqual([
      '/motion-api/assets/a1/versions/v1/media',
      '/motion-api/assets/${id}/versions/${ver}/media',
      '/motion-api/assets/a2/versions/v2/media?t=${Date.now()}',
      '/motion-api/games/${gameId}/play/assets/hero.png',
      '/api/games/g1/play/assets/hero.png',
    ]);

    // Even if a legacy server lacks /export (404) and falls back to /files, raw Studio asset URLs fail preflight.
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><body><img src="/motion-api/assets/missing1/versions/v1/media"></body></html>',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }] }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };
    const pkg = await buildPlatformPackage('g-raw', 'taptap', 'raw-game', fetchMock, { orientation: 'portrait' });
    const localFiles = pkg.checks.find(check => check.label === 'Local files');
    expect(localFiles).toMatchObject({
      tone: 'fail',
      vars: { count: 1, files: '/motion-api/assets/missing1/versions/v1/media' },
    });
  });

  it('inspects SUD OpenPaaS Runtime 3 main.js with Acorn AST rules', () => {
    expect(inspectOpenPaaSMainJs(`require('./openpaas-ads-bridge.js'); const c = sud.createCanvas();`)).toEqual({
      validSyntax: true,
      hasEsmSyntax: false,
      loadsBridge: true,
      usesSudApi: true,
    });
    expect(inspectOpenPaaSMainJs(`(function () { require('./openpaas-ads-bridge'); function boot() { globalThis.sud?.onTouchStart(() => {}); } boot(); })();`)).toEqual({
      validSyntax: true,
      hasEsmSyntax: false,
      loadsBridge: true,
      usesSudApi: true,
    });
    expect(inspectOpenPaaSMainJs(`require('./openpaas-ads-bridge.js'); GameGlobal.sud.createCanvas();`).usesSudApi).toBe(true);
    // Comments, strings, property calls, and uncalled helper functions do not satisfy eager bridge loading.
    expect(inspectOpenPaaSMainJs(`// require('./openpaas-ads-bridge.js')\nconst s = "require('./openpaas-ads-bridge.js')";\nobj.require('./openpaas-ads-bridge.js');\nfunction unused() { require('./openpaas-ads-bridge.js'); }\nsud.createCanvas();`).loadsBridge).toBe(false);
    // Rejects conditional bridge requires, canvas creation before bridge, dead code after return, and dynamic import().
    expect(inspectOpenPaaSMainJs(`if (false) require('./openpaas-ads-bridge.js'); sud.createCanvas();`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`globalThis.flag && require('./openpaas-ads-bridge.js'); sud.createCanvas();`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`sud.createCanvas(); require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`return; require('./openpaas-ads-bridge.js'); sud.createCanvas();`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`globalThis.fn?.(require('./openpaas-ads-bridge.js')); sud.createCanvas();`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`globalThis.a?.b.c(require('./openpaas-ads-bridge.js')); sud.createCanvas();`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`sud?.createCanvas(); require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`if (globalThis.sud) sud.createCanvas(); require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`globalThis.sud && sud.createCanvas(); require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`globalThis.sud ? sud.createCanvas() : null; require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`try { boot(); } catch (e) { sud.createCanvas(); } require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    expect(inspectOpenPaaSMainJs(`globalThis.fn?.(sud.createCanvas()); require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(false);
    // Uncalled helper declarations inside conditional branches before the bridge remain allowed.
    expect(inspectOpenPaaSMainJs(`if (globalThis.sud) { function make() { sud.createCanvas(); } } require('./openpaas-ads-bridge.js');`).loadsBridge).toBe(true);
    expect(inspectOpenPaaSMainJs(`require('./openpaas-ads-bridge.js')?.init(); sud.createCanvas();`).loadsBridge).toBe(true);
    expect(inspectOpenPaaSMainJs(`require('./openpaas-ads-bridge.js'); import('./lazy.js'); sud.createCanvas();`)).toMatchObject({
      validSyntax: true,
      hasEsmSyntax: true,
      loadsBridge: false,
    });
    // Rejects ES module import/export syntax while tolerating syntax errors cleanly.
    expect(inspectOpenPaaSMainJs(`import x from './x.js'; sud.createCanvas();`)).toMatchObject({
      validSyntax: true,
      hasEsmSyntax: true,
      loadsBridge: false,
    });
    expect(inspectOpenPaaSMainJs(`function broken( {`)).toMatchObject({
      validSyntax: false,
      hasEsmSyntax: false,
      loadsBridge: false,
    });
  });

  it('fails the Runtime 3 entry check for a plain browser H5 game (even with a module main.js) so silent auto-adapt runs', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>OpenPaaS Game</title></head><body><script type="module" src="./main.js"></script></body></html>',
      'main.js': 'window.OpenDesignGameSDK?.ads?.showRewarded("revive");',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-op')) {
        return new Response(JSON.stringify({
          id: 'g-op',
          ads: {
            placements: [
              { id: 'revive', kind: 'rewarded', label: 'Revive' },
              { id: 'stage_clear', kind: 'interstitial', label: 'Stage clear', minIntervalSec: 30 },
            ],
          },
        }));
      }
      if (url.endsWith('/export')) return new Response('', { status: 404 });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }, { path: 'main.js' }] }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-op', 'openpaas', 'star-dodge', fetchMock, {
      orientation: 'portrait',
      openpaasUnits: {
        defaultRewardedUnitId: 'adunit-sud-revive-01',
        defaultInterstitialUnitId: 'adunit-sud-int-02',
      },
    });
    expect(pkg.fileName).toBe('star-dodge-openpaas.zip');
    expect(pkg.checks.find(check => check.label === 'OpenPaaS Ads bridge')?.tone).toBe('ok');
    expect(pkg.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Missing openpaas-minigame/main.js (Runtime 3 entry)',
    });
    expect(pkg.checks.find(check => check.label === 'OpenPaaS ad units')).toMatchObject({
      tone: 'ok',
      vars: { count: 2 },
    });
  });

  it('flattens a verified openpaas-minigame/ port to zip root, injects fresh bridge and adUnitIds, and excludes test/HTML artifacts', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Web</title></head><body><canvas></canvas></body></html>',
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js');\nconst core = require('./game-core.js');\ncore.boot();\n",
      'openpaas-minigame/game-core.js': 'exports.boot = function () { const canvas = sud.createCanvas(); return canvas; };',
      'openpaas-minigame/openpaas-ads-bridge.js': '// stale stub should be overwritten',
      'openpaas-minigame/index.html': '<!DOCTYPE html><title>stray html</title>',
      'openpaas-minigame/mock-sud-test.js': 'console.log("ok");',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed', output: 'ok' }),
      'openpaas-minigame/images/hero.png': 'PNGDATA',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-op-port')) {
        return new Response(JSON.stringify({
          id: 'g-op-port',
          ads: {
            placements: [
              { id: 'revive', kind: 'rewarded', label: 'Revive' },
              { id: 'stage_clear', kind: 'interstitial', label: 'Stage clear', minIntervalSec: 30 },
            ],
          },
        }));
      }
      if (url.endsWith('/export')) return new Response('', { status: 404 });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-op-port', 'openpaas', 'star-dodge', fetchMock, {
      orientation: 'portrait',
      openpaasUnits: {
        defaultRewardedUnitId: 'adunit-sud-revive-99',
        defaultInterstitialUnitId: 'adunit-sud-int-88',
      },
    });
    expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(pkg.checks.find(check => check.label === 'Entry')?.value).toBe('main.js at the root of the zip (Runtime 3)');
    expect(pkg.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'ok',
      value: 'Verified openpaas-minigame/main.js passed smoke test (ready for PinK import)',
    });

    const entries = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
    const decoder = new TextDecoder('utf-8');
    expect(entries.has('main.js')).toBe(true);
    expect(entries.has('game-core.js')).toBe(true);
    expect(entries.has('images/hero.png')).toBe(true);
    expect(entries.has('openpaas-ads-bridge.js')).toBe(true);
    expect(entries.has('publish/ads-config.json')).toBe(true);
    expect(entries.has('mock-sud-test.js')).toBe(false);
    expect(entries.has('port-report.json')).toBe(false);
    expect(entries.has('index.html')).toBe(false);
    const bridgeCode = decoder.decode(entries.get('openpaas-ads-bridge.js')!);
    expect(bridgeCode).not.toContain('stale stub');
    expect(bridgeCode).toContain('OpenDesignGameSDK');
    expect(bridgeCode).toContain('OpenGameSDK');
    expect(bridgeCode).toContain('GameBridge');
    expect(bridgeCode).toContain('OpenGamePlaygama');
    expect(() => parse(bridgeCode, { ecmaVersion: 5, sourceType: 'script' })).not.toThrow();
    expect(JSON.parse(decoder.decode(entries.get('publish/ads-config.json')!))).toMatchObject({
      provider: 'openpaas',
      units: {
        revive: 'adunit-sud-revive-99',
        stage_clear: 'adunit-sud-int-88',
      },
    });

    // Non-OpenPaaS targets exclude openpaas-minigame/ completely.
    for (const otherTarget of ['itch', 'playgama'] as const) {
      const otherPkg = await buildPlatformPackage('g-op-port', otherTarget, 'star-dodge', fetchMock);
      const otherEntries = await unzipArchive(new Uint8Array(await otherPkg.blob.arrayBuffer()));
      expect(otherEntries.has('index.html')).toBe(true);
      expect([...otherEntries.keys()].some(name => name.startsWith('openpaas-minigame/'))).toBe(false);
    }
  });

  it('reports specific failure diagnostics for an incomplete openpaas-minigame/ port', async () => {
    const makeFetch = (disk: Record<string, string>): typeof fetch => async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-bad')) return new Response(JSON.stringify({ id: 'g-bad' }));
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };

    const unverified = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); sud.createCanvas();",
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'failed' }),
    }));
    expect(unverified.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Runtime 3 smoke test has not passed yet',
    });
    expect(unverified.checks.find(check => check.label === 'OpenPaaS Ads bridge')?.tone).toBe('ok');

    const esm = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "import './openpaas-ads-bridge.js'; sud.createCanvas();",
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(esm.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js uses ES module import/export syntax unsupported by Runtime 3',
    });

    const syntaxErr = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': 'function broken( {',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(syntaxErr.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js has a JavaScript syntax error',
    });

    const missingBridge = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': 'sud.createCanvas();',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(missingBridge.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js does not require openpaas-ads-bridge.js',
    });

    const missingSud = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); console.log('noop');",
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(missingSud.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/ does not bind SUD Runtime 3 APIs (sud.*)',
    });

    // Missing or stripped relative require() fails Local files and refuses ready-port status.
    const missingDep = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); require('./removed.js'); require('./mock-sud-test.js'); sud.createCanvas();",
      'openpaas-minigame/mock-sud-test.js': 'console.log("mock");',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(missingDep.checks.find(check => check.label === 'Local files')?.tone).toBe('fail');
    expect(missingDep.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Runtime 3 smoke test has not passed yet',
    });

    // Stale port-report.json file sizes fail with smoke-unverified.
    const staleReport = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); sud.createCanvas();",
      'openpaas-minigame/port-report.json': JSON.stringify({
        smokeTest: 'passed',
        files: [{ path: 'main.js', bytes: 9999 }],
      }),
    }));
    expect(staleReport.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Runtime 3 smoke test has not passed yet',
    });

    // Dynamic import() inside a required port helper is caught as ESM syntax.
    const nestedEsm = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); require('./helper'); sud.createCanvas();",
      'openpaas-minigame/helper.js': "exports.load = function () { return import('./x.js'); };",
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(nestedEsm.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js uses ES module import/export syntax unsupported by Runtime 3',
    });

    // External URLs in port JS entries are reported even when an extra file uses dynamic import().
    const remotePort = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); sud.createCanvas();",
      'openpaas-minigame/extra.js': "const u = 'https://cdn.example.com/tex.png'; exports.load = () => import('./lazy.js');",
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(remotePort.checks.find(check => check.label === 'External resources')).toMatchObject({
      tone: 'fail',
      vars: { hosts: 'cdn.example.com' },
    });

    // Module eagerly required before openpaas-ads-bridge.js calling createCanvas() fails bridge-order check.
    const lateBridge = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./boot.js'); require('./openpaas-ads-bridge.js');",
      'openpaas-minigame/boot.js': 'sud.createCanvas();',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(lateBridge.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js does not require openpaas-ads-bridge.js',
    });

    // Definitions-only helper module required before the bridge (no eager createCanvas call) is allowed.
    const helperBeforeBridge = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "const boot = require('./boot.js'); require('./openpaas-ads-bridge.js'); boot.make();",
      'openpaas-minigame/boot.js': 'exports.make = function () { return sud.createCanvas(); };',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(helperBeforeBridge.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'ok',
      value: 'Verified openpaas-minigame/main.js passed smoke test (ready for PinK import)',
    });

    // Conditional createCanvas() or conditional pre-bridge require() before the bridge fails bridge-order check.
    const conditionalLateBridge = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "if (globalThis.sud) require('./boot.js'); require('./openpaas-ads-bridge.js');",
      'openpaas-minigame/boot.js': 'if (globalThis.sud) sud.createCanvas();',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(conditionalLateBridge.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js does not require openpaas-ads-bridge.js',
    });

    // Extensionless required module (`boot`) is parsed for dynamic import() and transitive requires.
    const extlessEsm = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); require('./boot'); sud.createCanvas();",
      'openpaas-minigame/boot': "require('./missing-leaf.js'); exports.x = () => import('./x.js');",
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    }));
    expect(extlessEsm.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'openpaas-minigame/main.js uses ES module import/export syntax unsupported by Runtime 3',
    });
    expect(extlessEsm.checks.find(check => check.label === 'Local files')?.tone).toBe('fail');

    // port-report.json files entries omitting `bytes` are rejected as smoke-unverified.
    const missingBytesReport = await buildPlatformPackage('g-bad', 'openpaas', 'demo', makeFetch({
      'openpaas-minigame/main.js': "require('./openpaas-ads-bridge.js'); sud.createCanvas();",
      'openpaas-minigame/port-report.json': JSON.stringify({
        smokeTest: 'passed',
        files: [{ path: 'main.js' }],
      }),
    }));
    expect(missingBytesReport.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Runtime 3 smoke test has not passed yet',
    });
  });

  it('isolates openpaas-minigame/ from single-HTML fallback, ignores non-canonical case, and resolves root module scripts', async () => {
    // Single-HTML fallback refuses to inline openpaas-minigame/ files even if index.html references them.
    const leakDisk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><body><script src="./openpaas-minigame/shared.js"></script></body></html>',
      'openpaas-minigame/shared.js': 'window.__LEAKED__ = true;',
    };
    const leakFetch: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/export') || url.endsWith('/files')) return new Response('', { status: 404 });
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in leakDisk ? new Response(leakDisk[rel]) : new Response('', { status: 404 });
    };
    const itchFallback = await buildPlatformPackage('g-leak', 'itch', 'leak-game', leakFetch);
    expect(itchFallback.checks.find(check => check.label === 'Local files')?.tone).toBe('fail');
    const itchEntries = await unzipArchive(new Uint8Array(await itchFallback.blob.arrayBuffer()));
    expect(new TextDecoder('utf-8').decode(itchEntries.get('index.html')!)).not.toContain('__LEAKED__');

    // Chunk map redirecting a normal asset name into openpaas-minigame/ is blocked in single-HTML fallback.
    const chunkLeakDisk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><script>var MAP = {"texture.json":["openpaas-minigame/texture.part0"]};</script></head><body><script src="./texture.json"></script></body></html>',
      'openpaas-minigame/texture.part0': 'window.__CHUNK_LEAK__ = true;',
    };
    const chunkLeakFetch: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/export') || url.endsWith('/files')) return new Response('', { status: 404 });
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in chunkLeakDisk ? new Response(chunkLeakDisk[rel]) : new Response('', { status: 404 });
    };
    const chunkItch = await buildPlatformPackage('g-chunk-leak', 'itch', 'leak-game', chunkLeakFetch);
    expect(chunkItch.checks.find(check => check.label === 'Local files')?.tone).toBe('fail');
    const chunkEntries = await unzipArchive(new Uint8Array(await chunkItch.blob.arrayBuffer()));
    expect(new TextDecoder('utf-8').decode(chunkEntries.get('index.html')!)).not.toContain('__CHUNK_LEAK__');

    // Non-canonical case folder OpenPaaS-MiniGame/ is ignored by the port loader (matching lowercase auxiliary status rule).
    const caseDisk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><body><canvas></canvas></body></html>',
      'OpenPaaS-MiniGame/main.js': "require('./openpaas-ads-bridge.js'); sud.createCanvas();",
      'OpenPaaS-MiniGame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    };
    const caseFetch: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-case')) return new Response(JSON.stringify({ id: 'g-case' }));
      if (url.endsWith('/export')) return new Response('', { status: 404 });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(caseDisk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in caseDisk ? new Response(caseDisk[rel]) : new Response('', { status: 404 });
    };
    const casePkg = await buildPlatformPackage('g-case', 'openpaas', 'case-game', caseFetch);
    expect(casePkg.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Missing openpaas-minigame/main.js (Runtime 3 entry)',
    });

    // Leading-slash, percent-encoded, and HTML-entity-encoded `<script type="module" src="...">` are recognized as ES module entries.
    for (const srcAttr of ['/main.js?v=1', '/%6dain.js?v=1', '/mai&#110;.js?v=1']) {
      const slashModuleDisk: Record<string, string> = {
        'index.html': `<!DOCTYPE html><html><body><script type="module" src="${srcAttr}"></script></body></html>`,
        'main.js': "require('./openpaas-ads-bridge.js'); sud.createCanvas();",
      };
      const slashFetch: typeof fetch = async input => {
        const url = String(input);
        if (url.endsWith('/motion-api/games/g-slash')) return new Response(JSON.stringify({ id: 'g-slash' }));
        if (url.endsWith('/export')) return new Response('', { status: 404 });
        if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(slashModuleDisk).map(path => ({ path })) }));
        const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
        return rel in slashModuleDisk ? new Response(slashModuleDisk[rel]) : new Response('', { status: 404 });
      };
      const slashPkg = await buildPlatformPackage('g-slash', 'openpaas', 'slash-game', slashFetch);
      expect(slashPkg.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
        tone: 'fail',
        value: 'Missing openpaas-minigame/main.js (Runtime 3 entry)',
      });
    }

    // Restores loose JSON/JS dependencies packed into browser `_om_packs/vfs.js` by `/export` for dual-runtime root `main.js`.
    const vfsZip = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><script src="./_om_packs/vfs.js"></script></head><body></body></html>' },
      { name: '_om_packs/vfs.js', data: '/* vfs runtime */' },
      { name: 'main.js', data: "require('./openpaas-ads-bridge.js'); const levels = require('./levels.json'); sud.createCanvas(levels);" },
    ]);
    const rawDualDisk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head></head><body></body></html>',
      'main.js': "require('./openpaas-ads-bridge.js'); const levels = require('./levels.json'); sud.createCanvas(levels);",
      'levels.json': '{"stages":[1,2,3]}',
    };
    const vfsFetch: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-vfs')) return new Response(JSON.stringify({ id: 'g-vfs' }));
      if (url.endsWith('/export')) return new Response(vfsZip, { headers: { 'content-type': 'application/zip' } });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(rawDualDisk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in rawDualDisk ? new Response(rawDualDisk[rel]) : new Response('', { status: 404 });
    };
    const vfsPkg = await buildPlatformPackage('g-vfs', 'openpaas', 'dual-vfs', vfsFetch);
    expect(vfsPkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(vfsPkg.checks.find(check => check.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'ok',
      value: 'Dual-runtime main.js detected at zip root (ready for PinK import)',
    });
    const vfsOut = await unzipArchive(new Uint8Array(await vfsPkg.blob.arrayBuffer()));
    expect(new TextDecoder('utf-8').decode(vfsOut.get('levels.json')!)).toBe('{"stages":[1,2,3]}');
  });

  it('accepts a hand-authored dual-runtime root main.js without requiring openpaas-minigame/', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Dual</title></head><body><script src="./client.js"></script></body></html>',
      'client.js': 'console.log("web");',
      'main.js': "require('./openpaas-ads-bridge.js'); const canvas = sud.createCanvas();",
      // Leftover report or asset files under openpaas-minigame/ without main.js must not shadow a valid root dual-runtime main.js.
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'failed' }),
      'openpaas-minigame/images/hero.png': 'LEFTOVER_PNG',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-dual')) return new Response(JSON.stringify({ id: 'g-dual' }));
      if (url.endsWith('/export')) return new Response('', { status: 404 });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-dual', 'openpaas', 'star-dodge', fetchMock);
    expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(pkg.checks.find(check => check.label === 'Entry')?.value).toBe('main.js at the root of the zip (Runtime 3)');
    expect(pkg.checks.find(check => check.label === 'Runtime 3 entry')?.tone).toBe('ok');
    expect(pkg.checks.find(check => check.label === 'OpenPaaS ad units')).toMatchObject({
      tone: 'warn',
      value: 'No adUnitId set yet: ad calls stay disabled until configured',
    });
    const entries = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
    const decoder = new TextDecoder('utf-8');
    expect(entries.has('main.js')).toBe(true);
    expect(entries.has('openpaas-ads-bridge.js')).toBe(true);
    expect(decoder.decode(entries.get('index.html')!)).toContain('src="./openpaas-ads-bridge.js"');
  });

  it('builds a Douyin Mini Game package with opengame-minigame-bridge.js, publish/ads-config.json, and 8 MB limit', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Dy</title></head><body><script src="./app.js"></script></body></html>',
      'app.js': 'console.log("douyin");',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-dy')) {
        return new Response(JSON.stringify({
          id: 'g-dy',
          ads: {
            placements: [
              { id: 'revive', kind: 'rewarded', label: 'Revive' },
              { id: 'between_levels', kind: 'interstitial', label: 'Between levels' },
            ],
          },
        }));
      }
      if (url.endsWith('/export')) return new Response('', { status: 404 });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-dy', 'douyin-minigame', 'star-dodge', fetchMock, {
      minigameUnits: {
        defaultRewardedUnitId: 'dy-rew-001',
        defaultInterstitialUnitId: 'dy-int-002',
      },
    });
    expect(pkg.fileName).toBe('star-dodge-douyin-minigame.zip');
    expect(pkg.limitBytes).toBe(8 * 1024 * 1024);
    expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(pkg.checks.find(check => check.label === 'Douyin SDK bridge')).toMatchObject({
      tone: 'ok',
      value: 'opengame-minigame-bridge.js and publish/ads-config.json included',
    });
    expect(pkg.checks.find(check => check.label === 'Douyin ad units')).toMatchObject({
      tone: 'ok',
      value: '{count} ad unit ID(s) bound',
      vars: { count: 2 },
    });

    const entries = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
    const decoder = new TextDecoder('utf-8');
    expect(entries.has('opengame-minigame-bridge.js')).toBe(true);
    expect(entries.has('publish/ads-config.json')).toBe(true);
    const html = decoder.decode(entries.get('index.html')!);
    expect(html).toContain('src="./opengame-minigame-bridge.js"');
    const adsConfig = JSON.parse(decoder.decode(entries.get('publish/ads-config.json')!));
    expect(adsConfig.platform).toBe('douyin');
    expect(adsConfig.placements.revive.adUnitId).toBe('dy-rew-001');
    expect(adsConfig.placements.between_levels.adUnitId).toBe('dy-int-002');
    const bridge = decoder.decode(entries.get('opengame-minigame-bridge.js')!);
    expect(bridge).toContain('dy-rew-001');
    expect(bridge).toContain('dy-int-002');

    // Blank ad units still produce a valid test-mode package with a warn notice
    const blankPkg = await buildPlatformPackage('g-dy', 'douyin-minigame', 'star-dodge', fetchMock);
    expect(blankPkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(blankPkg.checks.find(check => check.label === 'Douyin ad units')).toMatchObject({
      tone: 'warn',
      value: 'No adUnitId set yet: ad calls stay disabled until configured',
    });
  });

  it('pins /play reads to the revision returned by /files when caller passes no explicit revision (OPEND-6670)', async () => {
    const requestedUrls: string[] = [];
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head></head><body><script src="./app.js"></script></body></html>',
      'app.js': 'console.log("pinned");',
      'openpaas-minigame/main.js': 'require("./openpaas-ads-bridge.js"); sud.createCanvas();',
      'openpaas-minigame/port-report.json': JSON.stringify({ smokeTest: 'passed' }),
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          revision: 'rev-pinned-99',
          files: Object.keys(disk).map(path => ({ path, bytes: disk[path].length })),
        }));
      }
      if (url.includes('/export')) return new Response('', { status: 404 });
      if (url.includes('/play/')) {
        const [relPart, query] = url.split('/play/')[1]!.split('?');
        expect(new URLSearchParams(query).get('revision')).toBe('rev-pinned-99');
        const rel = decodeURIComponent(relPart);
        return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
      }
      return new Response('', { status: 404 });
    };

    const dir = await loadGameDirectory('g-pin', fetchMock);
    expect(dir).not.toBeNull();
    expect(dir!.files.has('index.html')).toBe(true);
    expect(dir!.files.has('app.js')).toBe(true);

    const openpaasPkg = await buildPlatformPackage('g-pin', 'openpaas', 'pinned-game', fetchMock);
    expect(openpaasPkg.fileName).toContain('openpaas');
    const playCalls = requestedUrls.filter(url => url.includes('/play/'));
    expect(playCalls.length).toBeGreaterThanOrEqual(4);
    expect(playCalls.every(url => url.includes('revision=rev-pinned-99'))).toBe(true);
  });
});
