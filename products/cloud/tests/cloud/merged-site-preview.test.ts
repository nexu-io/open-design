import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseHTMLContent } from '@hyperframes/core/compiler';
import { Hono } from 'hono';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { MERGED_SITE_ORIGIN_HEADER } from '../../src/infra/merged-site.ts';
import { InMemoryVirtualProject, sha256Hex, type DisklessStudioDeps } from '../../src/studio/index.ts';
import { createStudioPreviewRoutes } from '../../src/studio/routes/preview.ts';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';

it('keeps preview resources and validators separate across merged and legacy requests', async () => {
  const app = new Hono();
  const prefix = '/studio';
  const origin = 'https://merged.test';
  installMergedSite(app, {
    APP_PUBLIC_ORIGIN: 'https://legacy.test', APP_MERGED_SITE_ORIGIN: origin,
    APP_MERGED_SITE_GATEWAY_HOST: 'gateway.test', TRUST_PROXY_HOPS: 1, APP_MERGED_SITE_PASSTHROUGH: true,
    APP_MERGED_SITE_PAGE_PREFIX: prefix, APP_MERGED_SITE_API_PREFIX: prefix, APP_MERGED_SITE_AUTH_PREFIX: prefix,
    APP_MERGED_SITE_ASSET_PREFIX: prefix, APP_MERGED_SITE_SESSION_PATH: prefix,
  });
  const projectId = 'fixture';
  const html = '<html><head></head><body><audio src="/assets/test.mp3"></audio></body></html>';
  const project = new InMemoryVirtualProject({
    projectId, projectName: 'Fixture', revision: sha256Hex(html), textContents: { 'index.html': html },
    files: [{
      path: 'index.html', blobScope: 'workspace', sha256: sha256Hex(html), sizeBytes: Buffer.byteLength(html),
      mimeType: 'text/html', isText: true, updatedAt: new Date(),
    }],
  });
  app.route('/', createStudioPreviewRoutes({
    workspace: { getProject: async () => project },
    files: { loadVirtualProject: async () => project, hasFile: async () => true },
    resolveAuth: () => ({ workspaceId: 'workspace', authMethod: 'session_cookie', role: 'owner', scopes: ['projects:read'] }),
    skipDeterministicFonts: true,
  } as unknown as DisklessStudioDeps));

  let etag = '';
  for (const base of ['', prefix, '']) {
    const host = base ? 'gateway.test' : 'legacy.test';
    const path = base + buildProjectApiPath(projectId, '/preview');
    const response = await app.request(`https://${host}${path}`, {
      headers: { host, 'If-None-Match': etag, ...(base ? { [MERGED_SITE_ORIGIN_HEADER]: origin } : {}) },
    });
    assert.equal(response.status, 200);
    etag = response.headers.get('etag')!;
    const doc = parseHTMLContent(await response.text());
    assert.equal(doc.querySelector('base')?.getAttribute('href'), path + '/');
    assert.equal(doc.querySelector('audio')?.getAttribute('src'), path + '/assets/test.mp3');
    assert.ok(doc.querySelector(`script[src="${base}/api/runtime.js"]`));
  }
});
