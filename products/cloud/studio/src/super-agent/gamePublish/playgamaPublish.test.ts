// @vitest-environment happy-dom
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gamePublishPlatforms } from '../../../../tracking/events.ts';
import {
  GAME_SDK_ALL_GLOBAL_NAMES,
  PLAYGAMA_ADAPTER_SCRIPT_FILE,
  PLAYGAMA_BRIDGE_CDN_URL,
  PLAYGAMA_BRIDGE_CONFIG_FILE,
  PLAYGAMA_MAX_ARCHIVE_MB,
  hasOrderedPlaygamaBridgeScripts,
} from '../../../../shared/game-sdk/index.ts';
import { buildPlatformPackage, zipStore } from './gamePackage';
import { ENABLED_PUBLISH_PLATFORMS, GAME_PUBLISH_PLATFORMS, gamePublishPlatform } from './platforms';

function readZipEntries(zip: Uint8Array): Map<string, string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const out = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zip.subarray(offset + 30, offset + 30 + nameLen));
    const raw = zip.subarray(offset + 30 + nameLen + extraLen, offset + 30 + nameLen + extraLen + compSize);
    const bytes = method === 8 ? new Uint8Array(inflateRawSync(raw)) : new Uint8Array(raw);
    out.set(name, decoder.decode(bytes));
    offset += 30 + nameLen + extraLen + compSize;
  }
  return out;
}

describe('Playgama publishing', () => {
  it('registers Playgama in the global publish platforms and keeps tracking enums in sync', () => {
    expect(ENABLED_PUBLISH_PLATFORMS).toContain('playgama');
    expect([...gamePublishPlatforms].sort()).toEqual(GAME_PUBLISH_PLATFORMS.map(p => p.id).sort());

    const playgama = gamePublishPlatform('playgama');
    expect(playgama).toBeTruthy();
    expect(playgama?.group).toBe('Global');
    expect(playgama?.steps.map(step => step.packageTarget ?? step.kind ?? 'guide')).toEqual(['playgama', 'guide', 'guide']);
    expect(playgama?.steps[1].links?.[0]?.href).toBe('https://developer.playgama.com/');
  });

  it('builds a Playgama zip with Bridge CDN first in <head>, default config, adapter script, and clean checks', async () => {
    const files: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Orbital Dash</title></head><body><script src="./app.js"></script></body></html>',
      'app.js': 'window.OpenDesignGameSDK?.ads?.showRewarded("revive"); window.GameBridge?.ads?.showInterstitial("game_over");',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(files).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg', 'playgama', 'orbital-dash', fetchMock, { orientation: 'portrait' });
    expect(pkg.fileName).toBe('orbital-dash-playgama.zip');
    expect(pkg.limitBytes).toBe(PLAYGAMA_MAX_ARCHIVE_MB * 1024 * 1024);
    expect(pkg.checks.some(c => c.tone === 'fail')).toBe(false);
    expect(pkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('ok');
    expect(pkg.checks.find(c => c.label === 'External resources')?.tone).toBe('ok');
    expect(pkg.checks.find(c => c.label === 'File names')?.tone).toBe('ok');
    expect(pkg.checks.find(c => c.label === 'In-game ads')?.tone).toBe('ok');

    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect([...entries.keys()].sort()).toEqual([
      'app.js',
      'index.html',
      PLAYGAMA_BRIDGE_CONFIG_FILE,
      PLAYGAMA_ADAPTER_SCRIPT_FILE,
    ]);
    const html = entries.get('index.html')!;
    expect(html).toContain(PLAYGAMA_BRIDGE_CDN_URL);
    expect(html.indexOf(PLAYGAMA_BRIDGE_CDN_URL)).toBeLessThan(html.indexOf(PLAYGAMA_ADAPTER_SCRIPT_FILE));
    expect(html.indexOf(PLAYGAMA_ADAPTER_SCRIPT_FILE)).toBeLessThan(html.indexOf('./app.js'));

    const adapterScript = entries.get(PLAYGAMA_ADAPTER_SCRIPT_FILE)!;
    for (const globalName of GAME_SDK_ALL_GLOBAL_NAMES) {
      expect(adapterScript).toContain(globalName);
    }
  });

  it('flags non-ASCII filenames, disallowed external hosts, and missing ad hooks', async () => {
    const files: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Bad</title></head><body><script src="https://evil.cdn.example/bad.js"></script></body></html>',
      'assets/中文.png': 'png',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(files).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg-bad', 'playgama', 'bad-game', fetchMock);
    expect(pkg.checks.find(c => c.label === 'File names')?.tone).toBe('fail');
    expect(pkg.checks.find(c => c.label === 'External resources')?.tone).toBe('fail');
    const adsCheck = pkg.checks.find(c => c.label === 'In-game ads');
    expect(adsCheck?.tone).toBe('warn');
    expect(adsCheck?.value).toContain('OpenDesignGameSDK.ads.showInterstitial()');
  });

  it('ignores commented Playgama CDN scripts when injecting and scans JS/CSS archive entries for external URLs', async () => {
    const files: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Masked CDN</title><!-- <script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script> --></head><body><script src="./app.js"></script></body></html>',
      'app.js': 'window.OpenDesignGameSDK.ads.showInterstitial("win"); fetch("https://evil.example/api");',
      'styles.css': 'body { background: url(https://fonts.example/a.woff2); }',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(files).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg-ext', 'playgama', 'ext-game', fetchMock);
    expect(pkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('ok');
    const extCheck = pkg.checks.find(c => c.label === 'External resources');
    expect(extCheck?.tone).toBe('fail');
    expect(String(extCheck?.vars?.hosts ?? '')).toContain('evil.example');
    expect(String(extCheck?.vars?.hosts ?? '')).toContain('fonts.example');
  });

  it('orders adapter after existing CDN tag, rejects async CDN, and flags srcset + protocol-relative CSS URLs', async () => {
    const cdnOnlyFiles: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script></head><body><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>',
    };
    const cdnOnlyFetch: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(cdnOnlyFiles).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in cdnOnlyFiles ? new Response(cdnOnlyFiles[rel]) : new Response('', { status: 404 });
    };
    const cdnOnlyPkg = await buildPlatformPackage('g-pg-cdn-only', 'playgama', 'cdn-only', cdnOnlyFetch);
    expect(cdnOnlyPkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('ok');

    const badFiles: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><script async src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script></head><body><img srcset="https://img1.evil.example/a.png 1x, //img2.evil.example/b.png 2x"><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>',
      'styles.css': 'body { background: url(//fonts.evil.example/a.woff2); }',
    };
    const badFetch: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(badFiles).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in badFiles ? new Response(badFiles[rel]) : new Response('', { status: 404 });
    };
    const badPkg = await buildPlatformPackage('g-pg-async-srcset', 'playgama', 'async-srcset', badFetch);
    expect(badPkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('fail');
    const badExt = badPkg.checks.find(c => c.label === 'External resources');
    expect(badExt?.tone).toBe('fail');
    const hostsVar = String(badExt?.vars?.hosts ?? '');
    expect(hostsVar).toContain('img1.evil.example');
    expect(hostsVar).toContain('img2.evil.example');
    expect(hostsVar).toContain('fonts.evil.example');
  });

  it('ignores textarea scripts and flags unquoted inline style plus //IPv4 script URLs', async () => {
    const files: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Edge</title></head><body><textarea><script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script><script src="./playgama-opengame-bridge.js"></script></textarea><div style=background:url(//unquoted.evil.example/bg.png)></div><script>window.OpenDesignGameSDK.ads.showInterstitial("win"); fetch("//1.2.3.4/api.js");</script></body></html>',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(files).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg-r3-edges', 'playgama', 'r3-edges', fetchMock);
    expect(pkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('ok');
    const ext = pkg.checks.find(c => c.label === 'External resources');
    expect(ext?.tone).toBe('fail');
    const hosts = String(ext?.vars?.hosts ?? '');
    expect(hosts).toContain('unquoted.evil.example');
    expect(hosts).toContain('1.2.3.4');
  });

  it('keeps script-hidden textarea strings and detects IPv6-mapped IPv4 external hosts', async () => {
    const files: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>R4</title></head><body><script>const s = "<textarea>"; window.OpenDesignGameSDK.ads.showInterstitial("win"); fetch("//[::ffff:192.0.2.1]/asset");</script><img src="https://evil.example/a.png"></body></html>',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(files).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg-r4-edges', 'playgama', 'r4-edges', fetchMock);
    expect(pkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('ok');
    const ext = pkg.checks.find(c => c.label === 'External resources');
    expect(ext?.tone).toBe('fail');
    const hosts = String(ext?.vars?.hosts ?? '');
    expect(hosts).toContain('[::ffff:c000:201]');
    expect(hosts).toContain('evil.example');
  });

  it('still injects Playgama CDN and adapter scripts when an inline JS string mentions the CDN script tag', async () => {
    const files: Record<string, string> = {
      'index.html': `<!DOCTYPE html><html><head><title>InlineString</title><script>const doc='<script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js">'; window.OpenDesignGameSDK.lifecycle.ready();</script></head><body><script src="main.js"></script></body></html>`,
      'main.js': 'window.OpenDesignGameSDK.ads.showInterstitial("win");',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(files).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg-r5-script-str', 'playgama', 'r5-script-str', fetchMock);
    expect(pkg.checks.find(c => c.label === 'Playgama Bridge SDK')?.tone).toBe('ok');
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect(hasOrderedPlaygamaBridgeScripts(entries.get('index.html') ?? '')).toBe(true);
  });

  it('requests ?target=playgama so >64 MiB Playgama games avoid the default 64 MiB /export 413 and still fail closed over 300 MiB', async () => {
    const archive = zipStore([
      {
        name: 'index.html',
        data: '<!DOCTYPE html><html><head><title>Large Playgama</title></head><body><img src="./_shared-assets/hero.png"><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>',
      },
      { name: '_shared-assets/hero.png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
    ]);
    const seenUrls: string[] = [];
    const fetchLargeOk: typeof fetch = async input => {
      const url = String(input);
      seenUrls.push(url);
      if (url === '/motion-api/games/g-big-pg/export') {
        return new Response(JSON.stringify({ error: 'Game export exceeds 64 MiB limit' }), {
          status: 413,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/motion-api/games/g-big-pg/export?target=playgama') {
        return new Response(archive, { status: 200, headers: { 'content-type': 'application/zip' } });
      }
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }] }));
      return new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-big-pg', 'playgama', 'large-playgama', fetchLargeOk);
    expect(seenUrls).toContain('/motion-api/games/g-big-pg/export?target=playgama');
    expect(seenUrls).not.toContain('/motion-api/games/g-big-pg/export');
    expect(pkg.limitBytes).toBe(PLAYGAMA_MAX_ARCHIVE_MB * 1024 * 1024);
    expect(pkg.checks.some(c => c.tone === 'fail')).toBe(false);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect(entries.has('_shared-assets/hero.png')).toBe(true);
    expect(hasOrderedPlaygamaBridgeScripts(entries.get('index.html') ?? '')).toBe(true);

    // Above 300 MiB, ?target=playgama responds with 413 and must not silently fall back to raw /files.
    const seenOverLimit: string[] = [];
    const fetchOverLimit: typeof fetch = async input => {
      const url = String(input);
      seenOverLimit.push(url);
      if (url === '/motion-api/games/g-over-300/export?target=playgama') {
        return new Response('', { status: 413 });
      }
      return new Response('', { status: 404 });
    };
    await expect(buildPlatformPackage('g-over-300', 'playgama', 'too-big', fetchOverLimit)).rejects.toThrow(
      new RegExp(`exceeds ${PLAYGAMA_MAX_ARCHIVE_MB} MiB limit`, 'i'),
    );
    expect(seenOverLimit).toEqual(['/motion-api/games/g-over-300/export?target=playgama']);
  });

  it('passes interstitial minIntervalSec into playgama-bridge-config.json and strips external og:image/twitter:image meta tags', async () => {
    const archive = zipStore([
      {
        name: 'index.html',
        data: [
          '<!DOCTYPE html><html><head>',
          '<title>Sky Hop</title>',
          '<meta property="og:title" content="Sky Hop · OpenGame" />',
          '<meta property="og:image" content="https://releases.open-design.ai/open-motion/media/default.jpg" />',
          '<meta name="twitter:image" content="https://releases.open-design.ai/open-motion/media/default.jpg" />',
          '</head><body><script>window.OpenDesignGameSDK.ads.showInterstitial("round_end");</script></body></html>',
        ].join('\n'),
      },
    ]);
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url === '/motion-api/games/g-pg-meta/export?target=playgama') {
        return new Response(archive, { status: 200, headers: { 'content-type': 'application/zip' } });
      }
      if (url === '/motion-api/games/g-pg-meta') {
        return new Response(JSON.stringify({
          ads: {
            placements: [
              { id: 'revive', kind: 'rewarded', label: 'Revive' },
              { id: 'stage_clear', kind: 'interstitial', label: 'Stage', minIntervalSec: 90 },
              { id: 'round_end', kind: 'interstitial', label: 'Round', minIntervalSec: 30 },
            ],
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    };

    const pkg = await buildPlatformPackage('g-pg-meta', 'playgama', 'sky-hop', fetchMock);
    expect(pkg.checks.some(c => c.tone === 'fail')).toBe(false);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    const cfg = JSON.parse(entries.get(PLAYGAMA_BRIDGE_CONFIG_FILE)!);
    expect(cfg.advertisement.minimumDelayBetweenInterstitial).toBe(30);
    const adapterJs = entries.get('playgama-opengame-bridge.js')!;
    expect(adapterJs).toContain('"og_pg:g-pg-meta:"');
    expect(adapterJs).toContain('"__om_pg_pending__:g-pg-meta"');
    expect(adapterJs).toContain('"stage_clear":90');
    expect(adapterJs).toContain('"round_end":30');
    const html = entries.get('index.html')!;
    expect(html).not.toContain('releases.open-design.ai');
    expect(html).not.toContain('og:image');
    expect(html).not.toContain('twitter:image');
    expect(html).toContain('og:title');
  });
});
