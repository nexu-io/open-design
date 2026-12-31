import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { createStudioPreviewRoutes } from '../../src/studio/routes/preview.ts';
import { PreviewDocumentCache } from '../../src/studio/engine/preview-document-cache.ts';
import { bundlePreviewInMemory } from '../../src/studio/engine/preview-bundler.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';

const longText = Array.from({ length: 210 }, (_, i) => String.fromCodePoint(0x6000 + i)).join('');
function project(text: string, family = 'Subset Probe') {
  const html = `<html><head><style>body { font-family: "${family}"; }</style></head>
    <body>${longText}${text}</body></html>`;
  return new InMemoryVirtualProject({
    projectId: 'probe', projectName: 'Probe', revision: 'a'.repeat(64), textContents: { 'index.html': html },
    files: [{ path: 'index.html', blobScope: 'workspace', sha256: 'a'.repeat(64),
      sizeBytes: Buffer.byteLength(html), mimeType: 'text/html', isText: true, updatedAt: new Date() }],
  });
}

function face(id: number, family = 'Subset Probe', weight = '400') {
  return `@font-face {font-family: '${family}'; font-style: normal; font-weight: ${weight};
    src: url(https://fonts.gstatic.com/s/probe/${id}.woff2) format('woff2');
    unicode-range: U+${(0x6000 + id).toString(16)};}`;
}

it('leaves large Google stylesheets to the browser and coalesces preview builds', async () => {
  const cache = new PreviewDocumentCache();
  const link = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Subset+Probe">';
  const css = Array.from({ length: 909 }, (_, i) => face(i)).join('\n');
  let builds = 0;
  let downloads = 0;
  const build = async () => {
    builds++;
    const html = await bundlePreviewInMemory(project(link), {
      bridgeOrigin: 'https://preview.test',
      fetchImpl: async input => {
        if (String(input).startsWith('https://fonts.googleapis.com/')) return new Response(css);
        downloads++;
        return new Response('woff2');
      },
    });
    assert.ok(html);
    return { html, revision: 'a', templateBase: '/' };
  };
  const [doc] = await Promise.all(Array.from({ length: 4 }, () => cache.get('probe', 'a', build)));
  assert.equal(builds, 1);
  assert.equal(downloads, 0);
  assert.ok(doc);
  assert.ok(doc.html.includes('https://fonts.googleapis.com/css2?family=Subset+Probe'));
  assert.ok(!doc.html.includes('data:font/woff2;base64,'));
  assert.equal(await cache.get('probe', 'a', build), doc);
  assert.equal(builds, 1);
});

it('adds a stylesheet for same-origin previews without a link and embeds shared weights once for capture', async () => {
  const css = Array.from({ length: 150 }, (_, i) => face(i % 30).replace('weight: 400', `weight: ${100 + 100 * Math.floor(i / 30)}`)).join('\n');
  let downloads = 0;
  const fetchImpl: typeof fetch = async input => {
    if (String(input).startsWith('https://fonts.googleapis.com/')) return new Response(css);
    downloads++;
    return new Response('woff2');
  };
  const preview = await bundlePreviewInMemory(project(''), { fetchImpl });
  assert.ok(preview?.includes('https://fonts.googleapis.com/css2?family=Subset%20Probe'));
  assert.equal(downloads, 0);
  const capture = await bundlePreviewInMemory(project(''), { fetchImpl, capture: true });
  assert.equal(downloads, 30);
  assert.equal(capture?.match(/data:font\/woff2;base64,/g)?.length, 30);
  assert.equal(capture?.match(/font-weight: 100 500/g)?.length, 30);
});

it('inlines Google weight ranges and merges only otherwise identical capture rules', async () => {
  const link = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Subset+Probe:wght@100..900">';
  const css = Array.from({ length: 33 }, (_, i) => [
    face(i, 'Subset Probe', '400 700'),
    face(i, 'Subset Probe', '200'),
    face(i, 'Subset Probe', '600 900'),
    face(i, 'Subset Probe', '100 700').replace('normal', 'italic'),
  ].join('\n')).join('\n');
  let downloads = 0;
  const fetchImpl: typeof fetch = async input => {
    if (String(input).includes('googleapis')) return new Response(css);
    downloads++;
    return new Response('woff2');
  };
  const preview = await bundlePreviewInMemory(project(link), { fetchImpl });
  assert.ok(preview?.includes(link));
  assert.equal(downloads, 0);
  const capture = await bundlePreviewInMemory(project(link), { fetchImpl, capture: true });
  assert.equal(downloads, 66);
  assert.ok(capture && !capture.includes('fonts.googleapis.com'));
  assert.equal(capture.match(/font-style: normal; font-weight: 200 900;/g)?.length, 33);
  assert.equal(capture.match(/font-style: italic; font-weight: 100 700;/g)?.length, 33);
  assert.equal(capture.match(/data:font\/woff2;base64,/g)?.length, 66);
});

it('keeps the Google link without partial ranges on failed downloads, invalid ranges or excess capture rules', async () => {
  const link = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Subset+Probe:wght@100..900">';
  const cases = [
    [129, '100 900'], [257, '100 900'], [129, '900 100'], [129, '0 900'], [129, '100 1001'],
  ] as const;
  for (const [count, weight] of cases) {
    const css = Array.from({ length: count }, (_, i) => face(i, 'Subset Probe', weight)).join('\n');
    let downloads = 0;
    const html = await bundlePreviewInMemory(project(link), {
      capture: true,
      fetchImpl: async input => {
        if (String(input).includes('googleapis')) return new Response(css);
        downloads++;
        return new Response('woff2', { status: downloads === 9 ? 503 : 200 });
      },
    });
    if (count === 129 && weight === '100 900') assert.ok(downloads >= 9);
    else assert.equal(downloads, 0);
    assert.ok(html && html.includes(link));
    assert.ok(!html.includes('data:font/woff2'));
  }
});

it('never enters the compiler cache on an unavailable full stylesheet', async () => {
  for (const failure of ['http', 'offline', 'timeout']) {
    const source = project('<p style="font-family: Another Probe">text</p>', 'Probe ' + failure);
    await Promise.all([{}, { bridgeOrigin: 'https://preview.test' }, { capture: true }].map(async mode => {
      let requests = 0;
      const html = await bundlePreviewInMemory(source, {
        ...mode,
        fetchImpl: async (_url, init) => {
          requests++;
          if (failure === 'http') return new Response(null, { status: 503 });
          if (failure === 'offline') throw new Error('offline');
          assert.ok(init?.signal);
          return new Promise<Response>(() => {});
        },
      });
      assert.equal(requests, 2, 'both requests start together without retrying through the compiler');
      assert.equal(html?.match(/https:\/\/fonts.googleapis.com\/css2/g)?.length, 2);
      assert.ok(html && html.length < 32 * 1024 && !html.includes('data:font/woff2'));
    }));
  }
});

it('preserves authored styles and falls back atomically if a capture file is unavailable', async () => {
  const url = 'https://fonts.googleapis.com/css2?family=Subset+Probe&display=swap';
  const styles = `<style>@import url("${url}"); @import url("https://example.test/theme.css");
    @font-face {font-family: Local; src: url(local.woff2)}</style>`;
  const css = Array.from({ length: 150 }, (_, i) => face(i)).join('\n');
  for (const ok of [true, false]) {
    const html = await bundlePreviewInMemory(project(styles), {
      capture: true,
      fetchImpl: async input => String(input).includes('googleapis') ? new Response(css)
        : new Response('woff2', { status: ok ? 200 : 503 }),
    });
    assert.ok(html?.includes('https://example.test/theme.css'));
    assert.ok(html?.includes('local.woff2'));
    assert.equal(html?.includes(url), !ok);
    assert.equal(html?.includes('data:font/woff2'), ok);
  }
});

it('allows a slow stylesheet for capture and emits the authored family spelling', async () => {
  const html = await bundlePreviewInMemory(project('', 'Noto+Sans+SC'), {
    capture: true,
    fetchImpl: async input => {
      if (!String(input).includes('googleapis')) return new Response('woff2');
      await new Promise(resolve => setTimeout(resolve, 1450));
      return new Response(Array.from({ length: 130 }, (_, i) => face(i, 'Noto Sans SC')).join('\n'));
    },
  });
  assert.equal(html?.match(/data:font\/woff2/g)?.length, 130);
  assert.equal(html?.match(/@font-face\s*\{\s*font-family:\s*['"]Noto\+Sans\+SC['"]/g)?.length, 130);
});

it('uses the authored alias for large interactive and capture faces', async () => {
  for (const [family, canonical] of [['Noto+Serif+SC', 'Noto Serif SC'], ['Helvetica', 'Inter']]) {
    const fetchImpl: typeof fetch = async input => String(input).includes('googleapis')
      ? new Response(Array.from({ length: 130 }, (_, i) => face(i, canonical)).join('\n'))
      : new Response('woff2');
    for (const capture of [false, true]) {
      const html = await bundlePreviewInMemory(project('', family), { capture, fetchImpl });
      const declarations = Array.from(html!.matchAll(/@font-face\s*\{\s*font-family:\s*['"]([^'"]+)['"]/g));
      assert.equal(declarations.length, 130);
      assert.ok(declarations.every(match => match[1] === family));
    }
  }
});

it('shares a failed font build without caching or revalidating its fallback', async () => {
  for (const failure of ['stylesheet', 'file']) {
    const source = project('');
    let builds = 0;
    let healthy = false;
    const app = createStudioPreviewRoutes({
      workspace: { getProject: async () => source },
      files: { loadVirtualProject: async () => { builds++; return source; }, hasFile: async () => true },
      resolveAuth: () => ({ workspaceId: 'w', authMethod: 'session_cookie', role: 'owner', scopes: ['projects:read'] }),
      fetchImpl: async (input: RequestInfo | URL) => {
        const css = String(input).includes('googleapis');
        if (!healthy && css === (failure === 'stylesheet')) return new Response(null, { status: 503 });
        return new Response(css ? Array.from({ length: 130 }, (_, i) => face(i)).join('\n') : 'woff2');
      },
    } as unknown as Parameters<typeof createStudioPreviewRoutes>[0]);
    const preview = buildProjectApiPath('probe', '/preview');
    const path = preview + '?capture=1';
    const [fallback] = await Promise.all(Array.from({ length: 4 }, () => app.request(path)));
    assert.equal(builds, 1);
    assert.equal(fallback.status, 200);
    assert.equal(fallback.headers.get('cache-control'), 'no-store');
    assert.equal(fallback.headers.get('etag'), null);
    assert.ok(!(await fallback.text()).includes('data:font/woff2'));
    if (failure === 'stylesheet') {
      const normal = await app.request(preview);
      assert.equal(normal.headers.get('cache-control'), 'no-store');
      assert.equal(normal.headers.get('etag'), null);
    }
    healthy = true;
    const retry = await app.request(path, { headers: { 'If-None-Match': fallback.headers.get('etag') ?? '' } });
    assert.equal(retry.status, 200);
    assert.equal((await retry.text()).match(/data:font\/woff2/g)?.length, 130);
    const etag = retry.headers.get('etag');
    assert.ok(etag);
    assert.equal((await app.request(path, { headers: { 'If-None-Match': etag } })).status, 304);
    assert.equal(builds, failure === 'stylesheet' ? 3 : 2);
  }
});
