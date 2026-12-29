// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SimpleMarkdown } from './SimpleMarkdown';
import { PreviewLink, PreviewLinkContext } from './PreviewLink';
import {
  clearCachedSuperAgentFileRoots,
  clearSuperAgentCache,
  fetchSuperAgentWorkspaceFiles,
  readSuperAgentFileContent,
} from './superAgentClient';
import { resolveInternalArtifactRoute } from './SuperAgentWorkspace';
import { normalizeMediaUrl } from './MediaPreviewLightbox';
import type { DesktopBridgeApi } from '../../../shared/platform-host';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../shared/public-base';
import { SUPER_AGENT_API, type SuperAgentArtifact } from '../../../shared/super-agent';

it('opens local game asset references through the file viewer and preserves web links and other text', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const onOpenFilePath = vi.fn();
  const onOpenWebUrl = vi.fn();
  const formats = ['atlas.json', 'rig.fbx', 'body.obj', 'helmet.gltf', 'run.bvh', 'map.ply', 'mesh.stl', 'sprite.webp', 'theme.ogg', 'intro.webm'];
  const content = ['`assets/hero.glb`', '[Hero](<assets/Hero One.glb>)', 'C:\\game\\hero.glb', '/project/hero.glb', ...formats.map(file => `assets/${file}.`),
    'unknown.blob', '`unrelated.ts`', '`https://example.org/m.glb`', '`//example.org/m.glb`', 'https://example.org/other.glb'].join('\n\n');
  await act(async () => root.render(<SimpleMarkdown content={content} onOpenFilePath={onOpenFilePath} onOpenWebUrl={onOpenWebUrl} />));
  try {
    for (const button of host.querySelectorAll<HTMLButtonElement>('button')) button.click();
    expect(onOpenFilePath.mock.calls.map(([path]) => path)).toEqual(['assets/hero.glb', 'assets/Hero One.glb', 'C:\\game\\hero.glb', '/project/hero.glb', ...formats.map(file => `assets/${file}`)]);
    expect(host.querySelector('a')?.href).toBe('https://example.org/other.glb');
    expect(onOpenWebUrl).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each(['ctrlKey', 'metaKey'] as const)('keeps %s navigation outside the right pane for web, workspace and pinned links', async modifier => {
  const parent = document.createElement('div');
  const host = document.createElement('div');
  parent.appendChild(host);
  const root = createRoot(host);
  const onPane = vi.fn();
  const openLocalPreviewFile = vi.fn(async () => {});
  const originalBridge = window.__OPENMOTION_DESKTOP__;
  const selected = { id: 'run', kind: 'asset-3d' as const, assetId: 'hero', versionId: 'v2', animation: 'Run', title: 'Hero', createdAt: 1, updatedAt: 1 };
  const click = (link: HTMLAnchorElement, modified: boolean) => {
    let prevented = false;
    parent.addEventListener('click', event => { prevented = event.defaultPrevented; event.preventDefault(); }, { once: true });
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: modified }));
    return prevented;
  };
  try {
    await act(async () => root.render(<PreviewLinkContext.Provider value={{ chatId: 'my-chat', rootKey: 'game:hero' }}>
      <SimpleMarkdown content={'[Asset notes](./notes.txt) [site](https://example.org/play) [Game](/motion-api/games/hero/play/index.html)'} onOpenWebUrl={onPane} onOpenFilePath={onPane} />
      <PreviewLink artifact={selected} onOpen={() => onPane(selected.id)}>{selected.animation}</PreviewLink>
    </PreviewLinkContext.Provider>));
    const [workspace, website, game, pinned] = [...host.querySelectorAll('a')];
    for (const link of [workspace, website, game]) {
      expect(link.className).toBe('om-sa-link');
      expect(link.querySelector('svg')).toBeNull();
    }
    const raw = new URL(workspace.href);
    expect(raw.pathname).toBe('/cloud-api/super-agent/file-content');
    expect(Object.fromEntries(raw.searchParams)).toEqual({ path: 'notes.txt', raw: '1', chatId: 'my-chat', rootKey: 'game:hero' });
    expect(pinned.getAttribute('href')).toBe('/motion-api/assets/hero/versions/v2/file');
    for (const bridge of [undefined, {} as DesktopBridgeApi]) {
      window.__OPENMOTION_DESKTOP__ = bridge;
      for (const link of [workspace, website, game, pinned]) {
        expect(link.target).toBe('_blank');
        expect(click(link, true)).toBe(false);
      }
    }
    window.__OPENMOTION_DESKTOP__ = { openLocalPreviewFile } as unknown as DesktopBridgeApi;
    expect(click(website, true)).toBe(false);
    expect(click(game, true)).toBe(false);
    expect(click(workspace, true)).toBe(true);
    expect(click(pinned, true)).toBe(true);
    expect(openLocalPreviewFile.mock.calls).toEqual([
      [{ kind: 'workspace-file', conversationId: 'my-chat', rootKey: 'game:hero', path: 'notes.txt' }],
      [{ kind: 'library-asset', assetId: 'hero', versionId: 'v2' }],
    ]);
    expect(onPane).not.toHaveBeenCalled();
    for (const link of [workspace, website, game, pinned]) expect(click(link, false)).toBe(true);
    expect(onPane.mock.calls).toEqual([['./notes.txt', 'Asset notes'], ['https://example.org/play'], ['/motion-api/games/hero/play/index.html'], ['run']]);
  } finally {
    window.__OPENMOTION_DESKTOP__ = originalBridge;
    await act(async () => root.unmount());
  }
});

it('resolves library asset URLs, /media aliases, same-origin/loopback URLs, and game play asset files instead of falling back to WebBrowser', () => {
  const artifacts: SuperAgentArtifact[] = [
    {
      id: 'game:pond-1',
      kind: 'game-project',
      title: '小鸭捞金',
      projectId: 'pond-1',
      url: '/motion-api/games/pond-1/play/index.html',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'asset:bgm-1:v1',
      kind: 'asset-audio',
      title: '轻快背景音乐',
      assetId: 'bgm-1',
      versionId: 'v1',
      url: '/motion-api/assets/bgm-1/versions/v1/file',
      createdAt: 2,
      updatedAt: 2,
    },
  ];
  const origin = 'http://localhost:4188';

  expect(resolveInternalArtifactRoute('/motion-api/assets/bgm-1/versions/v1/file', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('/motion-api/assets/bgm-1/versions/v1/media', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('http://localhost:4188/motion-api/assets/bgm-1/versions/v1/media', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('http://127.0.0.1:4188/api/assets/bgm-1/versions/v1/file', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('http://localhost:4188/motion-api/assets/duck-3d/versions/v9/media', artifacts, origin)).toEqual({
    kind: 'library-asset',
    assetId: 'duck-3d',
    versionId: 'v9',
    canonicalUrl: '/motion-api/assets/duck-3d/versions/v9/file',
  });
  expect(resolveInternalArtifactRoute('https://example.com/motion-api/assets/duck-3d/versions/v9/file', artifacts, origin)).toBeNull();
  expect(resolveInternalArtifactRoute('http://localhost:9999/motion-api/assets/duck-3d/versions/v9/file', artifacts, origin)).toBeNull();
  expect(resolveInternalArtifactRoute('/motion-api/games/pond-1/play/assets/duck.glb', artifacts, origin)).toEqual({
    kind: 'workspace-file',
    path: 'assets/duck.glb',
    rootKey: 'game:pond-1',
  });
  expect(resolveInternalArtifactRoute('http://localhost:4188/motion-api/games/pond-1/play/assets/bgm.mp3', artifacts, origin)).toEqual({
    kind: 'workspace-file',
    path: 'assets/bgm.mp3',
    rootKey: 'game:pond-1',
  });
  expect(resolveInternalArtifactRoute('/motion-api/games/pond-1/play/index.html', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'game:pond-1',
  });
  expect(resolveInternalArtifactRoute('/motion-api/super-agent/file-content?path=assets%2Fcoin.wav&rootKey=game%3Apond-1&raw=1', artifacts, origin)).toEqual({
    kind: 'workspace-file',
    path: 'assets/coin.wav',
    rootKey: 'game:pond-1',
  });
});

it('resolves local asset-library disk paths (POSIX, file://, Windows, and spaces) into native library assets instead of INVALID_FILE_PATH', async () => {
  const assetId = 'e60723b5-ffff-4cd8-813c-2c79d90359d8';
  const versionId = 'f44d5656-de6d-46ba-bc14-ecd4ff0880c1';
  const sfxId = '4238ea98-d704-4f58-ad8f-5af0c752a938';
  const sfxVer = 'de85c6da-ccda-482a-a13a-902552cf6004';
  const artifacts: SuperAgentArtifact[] = [
    {
      id: `asset:${assetId}:${versionId}`,
      kind: 'asset-3d',
      title: '白天鹅 · 3D 主角',
      assetId,
      url: `/motion-api/assets/${assetId}/versions/${versionId}/file`,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const origin = 'http://localhost:4188';

  // Existing session artifact (even without stored versionId field) resolves directly to the artifact
  expect(resolveInternalArtifactRoute(
    `/data/Library/Application Support/OpenDesign-dev/asset-library/files/${assetId}/${versionId}/media.glb`,
    artifacts,
    origin,
  )).toEqual({
    kind: 'artifact',
    artifactId: `asset:${assetId}:${versionId}`,
  });

  // file:// URL with %20-encoded spaces resolves cleanly
  expect(resolveInternalArtifactRoute(
    `file:///data/Library/Application%20Support/OpenDesign-dev/asset-library/files/${assetId}/${versionId}/media.glb`,
    artifacts,
    origin,
  )).toEqual({
    kind: 'artifact',
    artifactId: `asset:${assetId}:${versionId}`,
  });

  // Unlisted library asset (and Windows backslash path) resolves to canonical library-asset media endpoint
  expect(resolveInternalArtifactRoute(
    `D:\\Data\\AppData\\Roaming\\OpenDesign\\asset-library\\files\\${sfxId}\\${sfxVer}\\media.mp3`,
    artifacts,
    origin,
  )).toEqual({
    kind: 'library-asset',
    assetId: sfxId,
    versionId: sfxVer,
    canonicalUrl: `/motion-api/assets/${sfxId}/versions/${sfxVer}/file`,
  });

  // PreviewLink also upgrades local asset-library disk paths to canonical /motion-api/assets/... hrefs
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <PreviewLinkContext.Provider value={{ chatId: 'chat-1' }}>
        <SimpleMarkdown
          content={`[白天鹅 3D 模型](</data/Library/Application Support/OpenDesign-dev/asset-library/files/${assetId}/${versionId}/media.glb>)`}
          onOpenFilePath={vi.fn()}
        />
      </PreviewLinkContext.Provider>,
    ));
    const link = host.querySelector('a');
    expect(link?.getAttribute('href')).toBe(`/motion-api/assets/${assetId}/versions/${versionId}/file`);
  } finally {
    await act(async () => root.unmount());
  }
});

it('registers pre-chat Coding workingDir via POST /file-roots, uses rootId without raw workingDir, refreshes on 404, and preserves PreviewLink rootId hrefs', async () => {
  clearCachedSuperAgentFileRoots();
  const requests: Array<{ url: string; method: string; body?: string }> = [];
  let registerCount = 0;
  let readAttempts = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    requests.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
    if (url.endsWith('/file-roots') && method === 'POST') {
      registerCount += 1;
      const rootId = registerCount === 1 ? 'a'.repeat(32) : 'b'.repeat(32);
      return new Response(JSON.stringify({
        rootId,
        rootKey: `registered:${rootId}`,
        label: 'my-repo',
        expiresAt: Date.now() + 30 * 60_000,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/files?')) {
      return new Response(JSON.stringify({ items: [{ id: 'f1', kind: 'file', title: 'README.md', filePath: 'README.md', rootKey: `registered:${'a'.repeat(32)}` }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/file-content?')) {
      readAttempts += 1;
      if (readAttempts === 1) {
        return new Response(JSON.stringify({ error: 'FILE_ROOT_NOT_FOUND' }), {
          status: 404, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        path: 'README.md',
        content: '# Hello',
        binary: false,
        sizeBytes: 7,
        mimeType: 'text/markdown',
        previewUrl: `/motion-api/super-agent/file-content?rootKey=registered%3A${'b'.repeat(32)}&path=README.md&raw=1&rootId=${'b'.repeat(32)}`,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    const items = await fetchSuperAgentWorkspaceFiles({ workingDir: '/tmp/my-repo', query: 'README' });
    expect(items).toHaveLength(1);
    expect(registerCount).toBe(1);
    expect(requests.some(r => r.url.includes('workingDir='))).toBe(false);
    expect(requests[1]?.url).toContain(`rootId=${'a'.repeat(32)}`);

    // Cached rootId expires server-side -> reading via registered:<rootId> WITHOUT workingDir
    // auto-extracts rootId, catches 404, re-registers via reverse map, and retries once.
    const file = await readSuperAgentFileContent({
      rootKey: `registered:${'a'.repeat(32)}`,
      path: 'README.md',
    });
    expect(file.content).toBe('# Hello');
    expect(registerCount).toBe(2);
    expect(requests.some(r => r.url.includes('workingDir='))).toBe(false);
    expect(requests.at(-1)?.url).toContain(`rootId=${'b'.repeat(32)}`);

    // After cache reset (e.g., page reload), reading a persisted attachment whose registered:* rootId
    // expired falls back to chatId + path without the stale registered rootKey.
    clearSuperAgentCache();
    readAttempts = 0;
    const fallbackRead = await readSuperAgentFileContent({
      chatId: 'chat-persisted',
      rootKey: `registered:${'a'.repeat(32)}`,
      path: 'README.md',
    });
    expect(fallbackRead.content).toBe('# Hello');
    expect(registerCount).toBe(2);
    const lastUrl = requests.at(-1)?.url ?? '';
    expect(lastUrl).toContain('chatId=chat-persisted');
    expect(lastUrl).not.toContain('rootId=');
    expect(lastUrl).not.toContain('rootKey=');

    // PreviewLink with registered:* rootKey prioritizes rootId over chatId to match server previewUrl.
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
      await act(async () => root.render(
        <PreviewLinkContext.Provider value={{ chatId: 'chat-persisted', rootId: 'b'.repeat(32), rootKey: `registered:${'b'.repeat(32)}` }}>
          <PreviewLink filePath="docs/spec.md">Spec</PreviewLink>
        </PreviewLinkContext.Provider>,
      ));
      const href = host.querySelector('a')?.getAttribute('href') ?? '';
      expect(href).toContain(`rootId=${'b'.repeat(32)}`);
      expect(href).not.toContain('chatId=');
      expect(href).not.toContain('workingDir=');
    } finally {
      await act(async () => root.unmount());
    }
  } finally {
    vi.unstubAllGlobals();
    clearCachedSuperAgentFileRoots();
  }
});

it('falls back to chatId files when codingWorkdir registration fails with 404 without duplicate POST retries', async () => {
  clearCachedSuperAgentFileRoots();
  const requests: Array<{ url: string; method: string }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    requests.push({ url, method });
    if (url.endsWith('/file-roots') && method === 'POST') {
      return new Response(JSON.stringify({ error: 'FILE_ROOT_NOT_FOUND' }), {
        status: 404, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/files?chatId=chat-1')) {
      return new Response(JSON.stringify({ items: [{ id: 'c1', kind: 'file', title: 'app.ts', filePath: 'app.ts', rootKey: 'workspace:chat-1' }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    await expect(fetchSuperAgentWorkspaceFiles({ workingDir: '/tmp/not-yet-typed' })).rejects.toThrow(/FILE_ROOT_NOT_FOUND/);
    expect(requests.filter(r => r.method === 'POST')).toHaveLength(1);

    const chatItems = await fetchSuperAgentWorkspaceFiles({ chatId: 'chat-1', workingDir: '/tmp/not-yet-typed' });
    expect(chatItems.map(i => i.filePath)).toEqual(['app.ts']);
    expect(requests.filter(r => r.method === 'POST')).toHaveLength(2);
    expect(requests.at(-1)?.url).toContain('/files?chatId=chat-1');
    expect(requests.at(-1)?.url).not.toContain('rootId=');
  } finally {
    vi.unstubAllGlobals();
    clearCachedSuperAgentFileRoots();
  }
});

it('resolves explicit OpenTV asset URLs and upgrades bare UUID media chips in TV chats instead of file-content 404', async () => {
  const stitchedMp4 = 'fed0f7b2-d02b-421a-8ce3-4907f99498e6.mp4';
  const origin = 'https://open-design.ai';

  expect(resolveInternalArtifactRoute(`/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`, [], origin)).toEqual({
    kind: 'tv-asset',
    projectId: 'tv-proj-1',
    assetKey: stitchedMp4,
    inferredKind: 'asset-video',
  });
  expect(resolveInternalArtifactRoute(
    `https://open-design.ai/studio/api/opentv/projects/tv-proj-1/assets/file?path=${stitchedMp4}&workspaceId=ws-1`,
    [],
    origin,
  )).toEqual({
    kind: 'tv-asset',
    projectId: 'tv-proj-1',
    assetKey: stitchedMp4,
    workspaceId: 'ws-1',
    inferredKind: 'asset-video',
  });
  expect(resolveInternalArtifactRoute(`https://evil.example/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`, [], origin)).toBeNull();
  expect(resolveInternalArtifactRoute(`/studio/_api/site/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`, [], origin)).toEqual({
    kind: 'tv-asset',
    projectId: 'tv-proj-1',
    assetKey: stitchedMp4,
    inferredKind: 'asset-video',
  });
  expect(resolveInternalArtifactRoute(
    `https://open-design.ai/studio/_api/site/api/opentv/assets/tv-proj-1/${stitchedMp4}/file?workspaceId=ws-team`,
    [],
    origin,
  )).toEqual({
    kind: 'tv-asset',
    projectId: 'tv-proj-1',
    assetKey: stitchedMp4,
    workspaceId: 'ws-team',
    inferredKind: 'asset-video',
  });
  expect(resolveInternalArtifactRoute(
    `https://open-design.ai/studio/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`,
    [],
    origin,
  )).toEqual({
    kind: 'tv-asset',
    projectId: 'tv-proj-1',
    assetKey: stitchedMp4,
    inferredKind: 'asset-video',
  });
  expect(resolveInternalArtifactRoute(
    `https://evil.example/studio/_api/site/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`,
    [],
    origin,
  )).toBeNull();

  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <PreviewLinkContext.Provider value={{ chatId: 'tv-chat-1', tvProjectId: 'tv-proj-1' }}>
        <SimpleMarkdown
          content={`| EP2 | \`${stitchedMp4}\` | \`notes.md\` |`}
          onOpenFilePath={vi.fn()}
        />
      </PreviewLinkContext.Provider>,
    ));
    const links = Array.from(host.querySelectorAll('a'));
    expect(links.map(a => a.getAttribute('href'))).toEqual([
      `/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`,
      `${SUPER_AGENT_API}/file-content?path=notes.md&raw=1&chatId=tv-chat-1`,
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});

it('normalizes OpenTV and Design media URLs with apiPath without rewriting them to /motion-api/, while keeping legacy /api/ rewrites', () => {
  const clearMeta = () => {
    document.querySelector(`meta[name="${PUBLIC_BASE_META_NAME}"]`)?.remove();
    resetPublicBaseCache();
  };
  clearMeta();
  try {
    // Standalone mode (no od-public-base meta)
    expect(normalizeMediaUrl('/api/opentv/assets/proj-1/ep2.mp4/file')).toBe('/api/opentv/assets/proj-1/ep2.mp4/file');
    expect(normalizeMediaUrl('/api/opentv/assets/proj-1/ep2.mp4/file?download=1&filename=ep2.mp4')).toBe(
      '/api/opentv/assets/proj-1/ep2.mp4/file?download=1&filename=ep2.mp4',
    );
    expect(normalizeMediaUrl('/api/design/projects/d-1/files/hero.png')).toBe('/api/design/projects/d-1/files/hero.png');
    expect(normalizeMediaUrl('/api/assets/a-1/versions/v-1/file')).toBe('/motion-api/assets/a-1/versions/v-1/file');
    expect(normalizeMediaUrl('https://s3.example.test/signed.mp4?sig=1')).toBe('https://s3.example.test/signed.mp4?sig=1');

    // Merged-site mode (<meta name="od-public-base" data-api="/studio/_api/site">)
    const meta = document.createElement('meta');
    meta.setAttribute('name', PUBLIC_BASE_META_NAME);
    meta.setAttribute('content', '/studio');
    meta.setAttribute('data-origin', 'https://open-design.ai');
    meta.setAttribute('data-api', '/studio/_api/site');
    meta.setAttribute('data-auth', '/studio/_api/game');
    meta.setAttribute('data-assets', '/studio-assets/game/build-1');
    document.head.appendChild(meta);
    resetPublicBaseCache();

    expect(normalizeMediaUrl('/api/opentv/assets/proj-1/ep2.mp4/file')).toBe(
      '/studio/_api/site/api/opentv/assets/proj-1/ep2.mp4/file',
    );
    expect(normalizeMediaUrl('/api/opentv/assets/proj-1/ep2.mp4/file?download=1&filename=ep2.mp4')).toBe(
      '/studio/_api/site/api/opentv/assets/proj-1/ep2.mp4/file?download=1&filename=ep2.mp4',
    );
    expect(normalizeMediaUrl('/api/design/projects/d-1/files/hero.png')).toBe(
      '/studio/_api/site/api/design/projects/d-1/files/hero.png',
    );
    // Idempotent for already-prefixed merged-site URLs
    expect(normalizeMediaUrl('/studio/_api/site/api/opentv/assets/proj-1/ep2.mp4/file')).toBe(
      '/studio/_api/site/api/opentv/assets/proj-1/ep2.mp4/file',
    );
    expect(normalizeMediaUrl('/studio/_api/site/api/design/projects/d-1/files/hero.png')).toBe(
      '/studio/_api/site/api/design/projects/d-1/files/hero.png',
    );
    // Legacy OpenGame /api/ paths still rewrite to /motion-api/
    expect(normalizeMediaUrl('/api/assets/a-1/versions/v-1/file')).toBe('/motion-api/assets/a-1/versions/v-1/file');
    expect(normalizeMediaUrl('https://s3.example.test/signed.mp4?sig=1')).toBe('https://s3.example.test/signed.mp4?sig=1');
  } finally {
    clearMeta();
  }
});
