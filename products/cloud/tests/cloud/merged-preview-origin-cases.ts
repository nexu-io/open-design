import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HTML_PASTE_PREVIEW_PATH } from '../../shared/html-paste-preview.ts';
import { apiUrl } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseHTMLContent } from '@hyperframes/core/compiler/html-document';
import { PREVIEW_BRIDGE_ASSET } from '../../src/studio/engine/preview-bridge.ts';
import { MERGED_SITE_ORIGIN_HEADER } from '../../src/infra/merged-site.ts';
import { HTML_DEMO_FRAME_ORIGINS } from '../../shared/html-community-frames.ts';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { registerArchiveOpenCases } from './archive-open-cases.ts';
import type { createApiFixture } from './api-integration.test.ts';

export function registerMergedPreviewOriginCases(fixture: typeof createApiFixture) {
  registerArchiveOpenCases(fixture);
  it('serves the paste relay only on an enabled isolated preview host without changing Studio CSP', async t => {
    const runtimeRoot = await mkdtemp(join(tmpdir(), 'paste-preview-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));
    await mkdir(join(runtimeRoot, 'studio/build'), { recursive: true });
    await writeFile(join(runtimeRoot, 'studio/build/index.html'), '<!doctype html><head></head><body></body>');
    const deps = { runtimeRoot };
    const studio = 'https://studio.example.test';
    const preview = 'https://preview.example.test';
    const config = {
      APP_PUBLIC_ORIGIN: studio, PREVIEW_PUBLIC_ORIGIN: preview, STUDIO_CSP_ENFORCE: 'true',
      WEB_PUBLISH_PUBLIC_ORIGIN: 'https://public.example.test',
    };
    const enabled = fixture({ deps, config: { ...config, HTML_COMMUNITY_ENABLED: 'true' } }).app;
    const disabled = fixture({ deps, config: { ...config, HTML_COMMUNITY_ENABLED: 'false' } }).app;
    const local = fixture({ config: { APP_PUBLIC_ORIGIN: studio, HTML_COMMUNITY_ENABLED: 'true' } }).app;
    const path = HTML_PASTE_PREVIEW_PATH;
    for (const [app, origin] of [[enabled, studio], [disabled, preview], [local, studio]] as const) {
      assert.ok((await app.request(origin + path)).status >= 400);
    }
    const response = await enabled.request(preview + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    const policy = response.headers.get('content-security-policy')!.split('; ');
    for (const directive of [`frame-ancestors ${studio}`, "connect-src 'none'", "frame-src 'none'", "default-src 'none'", "form-action 'none'"]) {
      assert.ok(policy.includes(directive), directive);
    }
    assert.match(await response.text(), /<iframe [^>]*sandbox="allow-scripts"/);
    assert.equal((await enabled.request(preview + path, { method: 'POST' })).status, 403);
    const studioCsp = async (app: typeof enabled) =>
      (await app.request(studio + '/editor/client-route')).headers.get('content-security-policy');
    const policyBefore = await studioCsp(disabled);
    assert.match(policyBefore!, /script-src 'self'/);
    // Enabling HTML Explore adds its demo hosts to frame-src. The paste preview must add nothing else.
    const demoFrames = new Set<string>(HTML_DEMO_FRAME_ORIGINS);
    const withoutDemoFrames = (await studioCsp(enabled))!.split('; ').map(directive => directive.startsWith('frame-src ')
      ? directive.split(' ').filter(source => !demoFrames.has(source)).join(' ') : directive).join('; ');
    assert.equal(withoutDemoFrames, policyBefore);
  });

  it('pins isolated preview messages to the authorized Studio across cached documents and navigation', async () => {
    const legacy = 'https://legacy.test';
    const preview = 'https://preview.test';
    const merged = ['https://first.test', 'https://second.test'];
    const gateway = 'gateway.test';
    const { app } = fixture({ config: {
      APP_PUBLIC_ORIGIN: legacy, PREVIEW_PUBLIC_ORIGIN: preview, TRUST_PROXY_HOPS: '1',
      APP_MERGED_SITE_ORIGIN: merged.join(','), APP_MERGED_SITE_GATEWAY_HOST: gateway,
      APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_PAGE_PREFIX: '/studio',
    } });
    const created = await app.request(apiUrl('projects'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Bridge' }),
    });
    assert.equal(created.status, 201);
    const { projectId } = await created.json() as { projectId: string };
    const path = buildProjectApiPath(projectId, '/preview');
    let etag = '';
    for (const parent of [legacy, ...merged, legacy]) {
      const direct = parent === legacy;
      const headers = {
        host: direct ? new URL(legacy).host : gateway,
        [MERGED_SITE_ORIGIN_HEADER]: direct ? merged[0] : parent,
      };
      const url = (direct ? legacy : `https://${gateway}/studio`) + path;
      const grant = await app.request(url + '-token', {
        headers, method: 'POST', body: JSON.stringify({ assetLease: true, studioOrigin: 'https://untrusted.test' }),
      });
      assert.equal(grant.status, 200);
      const { previewUrl } = await grant.json() as { previewUrl: string };
      const navigation = await app.request(url, {
        headers: { ...headers, 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(navigation.status, 302);
      for (const target of [previewUrl, navigation.headers.get('location')!]) {
        const isolated = new URL(target);
        assert.equal(isolated.origin, preview);
        assert.equal(isolated.pathname, path);
        isolated.searchParams.set('studioOrigin', 'https://untrusted.test');
        const response = await app.request(isolated.href, {
          headers: { host: isolated.host, referer: 'https://untrusted.test/', 'if-none-match': etag },
        });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
        assert.equal(response.headers.get('set-cookie'), null);
        etag = response.headers.get('etag')!;
        const doc = parseHTMLContent(await response.text());
        const bridge = doc.querySelector(`script[src="${preview}${PREVIEW_BRIDGE_ASSET}"]`);
        assert.ok(bridge);
        const settings = Array.from(bridge.attributes).find(attr => attr.value.includes('"studioOrigin"'));
        assert.ok(settings);
        assert.equal(JSON.parse(settings.value).studioOrigin, parent);
      }
    }
  });
}
