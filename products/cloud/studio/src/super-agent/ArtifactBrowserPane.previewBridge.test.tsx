// @vitest-environment happy-dom
import { bindChatAccount } from '../motion/chatOwner';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { clearGamePreviewOriginCache } from '../motion/game/gameCatalog';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ArtifactBrowserPane } from './ArtifactBrowserPane';

const PREVIEW_ORIGIN = 'https://preview.opengame.test';
const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8X8AAAAASUVORK5CYII=';

let container: HTMLDivElement;
let root: Root;

function setPreviewOriginMeta(origin: string | null) {
  document.head.querySelector('meta[name="openmotion-preview-origin"]')?.remove();
  if (origin) {
    const meta = document.createElement('meta');
    meta.name = 'openmotion-preview-origin';
    meta.content = origin;
    document.head.appendChild(meta);
  }
}

async function flush(ticks = 4) {
  for (let i = 0; i < ticks; i += 1) await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  clearGamePreviewOriginCache();
  bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
  setCachedCloudDisklessMode(true);
  setPreviewOriginMeta(PREVIEW_ORIGIN);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setPreviewOriginMeta(null);
  bindChatAccount(null);
  setCachedCloudDisklessMode(null);
  clearGamePreviewOriginCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function renderPane(props: {
  chatId?: string;
  artifacts: SuperAgentArtifact[];
  activeTabId: string;
  onAttachBrowserAnnotation?: React.ComponentProps<typeof ArtifactBrowserPane>['onAttachBrowserAnnotation'];
}) {
  const noop = vi.fn();
  return act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ArtifactBrowserPane
          active
          chatId={props.chatId ?? 'chat-sc4'}
          artifacts={props.artifacts}
          openTabIds={props.artifacts.map(item => item.id)}
          activeTabId={props.activeTabId}
          expanded={false}
          workspaceItems={[]}
          onSelectTab={noop}
          onCloseTab={noop}
          onNewTab={noop}
          onOpenWebUrl={noop}
          onOpenArtifact={noop}
          onOpenResource={noop}
          onToggleExpand={noop}
          onClosePane={noop}
          onAttachArtifact={noop}
          onAttachBrowserAnnotation={props.onAttachBrowserAnnotation}
          onOpenInDesignStudio={noop}
          onOpenInMotionStudio={noop}
          onOpenInAssets={noop}
          onOpenInBrandKit={noop}
        />
      </I18nProvider>,
    );
  });
}

function makeGameArtifact(id: string, projectId: string, title: string, revision: string): SuperAgentArtifact {
  return {
    id,
    kind: 'game-project',
    projectId,
    title,
    revision,
    url: `/motion-api/games/${projectId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('SC-4 ArtifactBrowserPane cross-origin preview bridge hardening', () => {
  it('rotates omBridge tokens across artifact switches and reloads, isolates console buckets, and tightens postMessage source/origin', async () => {
    const gameA = makeGameArtifact('artifact-game-a', 'proj-game-a', 'Game Alpha', 'rev-a1');
    const gameB = makeGameArtifact('artifact-game-b', 'proj-game-b', 'Game Beta', 'rev-b1');
    const onAttach = vi.fn();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/games/proj-game-a/preview-url')) {
        return new Response(
          JSON.stringify({
            url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_alpha.sig/index.html?rev=rev-a1`,
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/games/proj-game-b/preview-url')) {
        return new Response(
          JSON.stringify({
            url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-b/play/~t/om_gpt_beta.sig/index.html?rev=rev-b1`,
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/games/proj-game-a/card')) {
        return new Response(JSON.stringify({ id: 'proj-game-a', title: 'Game Alpha', source: 'mine', status: 'ready' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/games/proj-game-b/card')) {
        return new Response(JSON.stringify({ id: 'proj-game-b', title: 'Game Beta', source: 'mine', status: 'ready' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await renderPane({
      artifacts: [gameA, gameB],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(6);

    const projectRequest = fetchMock.mock.calls.map(([input]) => String(input)).find(url => url.includes('/games/proj-game-a/preview-url'));
    expect(new URL(projectRequest!, window.location.href).searchParams.has('rev')).toBe(false);
    const iframeA = container.querySelector<HTMLIFrameElement>('iframe[title="Game Alpha"]');
    expect(iframeA).toBeTruthy();
    const srcA = iframeA!.getAttribute('src') ?? '';
    expect(srcA).toContain(`${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_alpha.sig/index.html`);
    expect(iframeA!.getAttribute('sandbox')).toContain('allow-same-origin');
    const tokenA = new URL(srcA).searchParams.get('omBridge')!;
    expect(tokenA).toMatch(/^omb_[a-zA-Z0-9_-]{8,}$/);

    const postSpyA = vi.spyOn(iframeA!.contentWindow!, 'postMessage');

    // Outgoing postMessages to the isolated preview frame must target PREVIEW_ORIGIN, never '*'.
    const annotBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Annotate elements, regions, and drawings"]')!;
    await act(async () => annotBtn.click());
    await flush();
    const selectBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Select')!;
    await act(async () => selectBtn.click());
    await flush();
    expect(postSpyA).toHaveBeenCalledWith(
      { type: 'om:preview-mode', token: tokenA, pick: true },
      PREVIEW_ORIGIN,
    );
    expect(postSpyA.mock.calls.every(([, targetOrigin]) => targetOrigin === PREVIEW_ORIGIN)).toBe(true);

    // Spoofed origin or spoofed source must be rejected even with the valid bridge token.
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeA!.contentWindow,
        origin: 'https://evil.example',
        data: { type: 'om:preview-console', token: tokenA, level: 'error', text: 'EvilOriginError' },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        source: window,
        origin: PREVIEW_ORIGIN,
        data: { type: 'om:preview-console', token: tokenA, level: 'error', text: 'WrongSourceError' },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeA!.contentWindow,
        origin: 'null',
        data: { type: 'om:preview-console', token: tokenA, level: 'error', text: 'OpaqueOriginRejected' },
      }));
    });
    await flush();

    // Legitimate console error from PREVIEW_ORIGIN + iframeA.contentWindow + tokenA is accepted and sanitized.
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeA!.contentWindow,
        origin: PREVIEW_ORIGIN,
        data: {
          type: 'om:preview-console',
          token: tokenA,
          level: 'error',
          text: `Failed to load resource: ${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_alpha.sig/assets/boss.png?omBridge=${tokenA}`,
          url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_alpha.sig/game.js?gpt=om_gpt_q`,
          line: 42,
          timestamp: 100,
        },
      }));
    });
    await flush();

    const consoleBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Open console"]')!;
    await act(async () => consoleBtn.click());
    await flush();
    const drawerTextA = container.querySelector('.om-sa-console-drawer')?.textContent ?? '';
    expect(drawerTextA).toContain('Failed to load resource:');
    expect(drawerTextA).not.toContain('EvilOriginError');
    expect(drawerTextA).not.toContain('WrongSourceError');
    expect(drawerTextA).not.toContain('OpaqueOriginRejected');
    expect(drawerTextA).not.toContain('om_gpt_');
    expect(drawerTextA).not.toContain(tokenA);

    // Attach console errors -> carries projectId, artifactId, artifactKind, revision, and zero token leaks.
    const attachErrorsBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-console-drawer button')].find(
      btn => btn.textContent?.includes('Attach errors'),
    )!;
    await act(async () => attachErrorsBtn.click());
    await flush();

    expect(onAttach).toHaveBeenCalledTimes(1);
    const consoleAttachment = onAttach.mock.calls[0]![0] as SuperAgentResourceAttachment;
    expect(consoleAttachment.annotation).toMatchObject({
      mode: 'console',
      artifactId: 'artifact-game-a',
      artifactKind: 'game-project',
      projectId: 'proj-game-a',
      revision: 'rev-a1',
      pageUrl: '/motion-api/games/proj-game-a/play/index.html',
    });
    const serializedConsoleAtt = JSON.stringify(consoleAttachment);
    expect(serializedConsoleAtt).not.toContain('om_gpt_');
    expect(serializedConsoleAtt).not.toContain('omBridge');
    expect(serializedConsoleAtt).not.toContain('gpt=');
    expect(serializedConsoleAtt).not.toContain('preview.opengame.test');
    expect(consoleAttachment.annotation?.consoleErrors?.[0]).toContain('/motion-api/games/proj-game-a/play/game.js:42');

    // Switch to Game B -> token rotates, Game A console does not leak, late Game A messages with tokenA are dropped.
    await renderPane({
      artifacts: [gameA, gameB],
      activeTabId: gameB.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(6);

    const iframeB = container.querySelector<HTMLIFrameElement>('iframe[title="Game Beta"]');
    expect(iframeB).toBeTruthy();
    const tokenB = new URL(iframeB!.getAttribute('src')!).searchParams.get('omBridge')!;
    expect(tokenB).toBeTruthy();
    expect(tokenB).not.toBe(tokenA);
    expect(container.querySelector('.om-sa-console-drawer')?.textContent ?? '').not.toContain('Failed to load resource:');

    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeB!.contentWindow,
        origin: PREVIEW_ORIGIN,
        data: {
          type: 'om:preview-console',
          token: tokenA,
          level: 'error',
          text: 'StaleTokenFromGameA',
        },
      }));
    });
    await flush();
    expect(container.querySelector('.om-sa-console-drawer')?.textContent ?? '').not.toContain('StaleTokenFromGameA');

    // Reload Game B -> omBridge token rotates again even within the same tab.
    const reloadBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!;
    await act(async () => reloadBtn.click());
    await flush(6);
    const iframeBReloaded = container.querySelector<HTMLIFrameElement>('iframe[title="Game Beta"]')!;
    const tokenBReloaded = new URL(iframeBReloaded.getAttribute('src')!).searchParams.get('omBridge')!;
    expect(tokenBReloaded).toBeTruthy();
    expect(tokenBReloaded).not.toBe(tokenB);

    // Switch back to Game A -> Game A's isolated console history is preserved AND cached preview-url is reused
    // (reloadKey > 0 on Game B must not force-refresh Game A on tab switch).
    const previewUrlCallsBeforeReturn = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/games/proj-game-a/preview-url'),
    ).length;
    await renderPane({
      artifacts: [gameA, gameB],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(6);
    expect(container.querySelector('.om-sa-console-drawer')?.textContent ?? '').toContain('Failed to load resource:');
    const previewUrlCallsAfterReturn = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/games/proj-game-a/preview-url'),
    ).length;
    expect(previewUrlCallsAfterReturn).toBe(previewUrlCallsBeforeReturn);

    // Startup failure pages (503/404) run with `CSP: sandbox allow-scripts` (opaque origin `'null'`).
    // Verify `opengame:startup` failure from `iframe.contentWindow` with `origin: 'null'` is accepted
    // while a forged origin is rejected.
    const iframeAReturn = container.querySelector<HTMLIFrameElement>('iframe[title="Game Alpha"]')!;
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeAReturn.contentWindow,
        origin: 'https://evil.example',
        data: { type: 'opengame:startup', state: 'failed' },
      }));
    });
    await flush();
    expect(container.textContent).not.toContain('This game could not be loaded.');

    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeAReturn.contentWindow,
        origin: 'null',
        data: { type: 'opengame:startup', state: 'failed' },
      }));
    });
    await flush();
    expect(container.textContent).toContain('This game could not be loaded.');
    const retry = container.querySelector<HTMLButtonElement>('[data-game-failed] button')!;
    await act(async () => retry.click());
    await flush();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/games/proj-game-a/preview-url')))
      .toHaveLength(previewUrlCallsAfterReturn + 1);
  });

  it.each(['uploaded', 'timed out'] as const)('attaches sanitized preview metadata when the annotation screenshot upload %s', async uploadResult => {
    const gameA = makeGameArtifact('artifact-game-a', 'proj-game-a', 'Game Alpha', 'rev-a9');
    const onAttach = vi.fn();
    const snapshotBodies: Array<{ path?: string }> = [];
    let annotationUploadSignal: AbortSignal | null | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/games/proj-game-a/preview-url')) {
          return new Response(
            JSON.stringify({
              url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_secret9.sig/index.html?rev=rev-a9`,
              expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/games/proj-game-a/card')) {
          return new Response(JSON.stringify({ id: 'proj-game-a', title: 'Game Alpha', source: 'mine', status: 'ready' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/annotations') && init?.method === 'POST') {
          if (uploadResult === 'timed out' && !annotationUploadSignal) {
            annotationUploadSignal = init.signal;
            return new Promise<Response>(() => {});
          }
          return new Response(
            JSON.stringify({
              id: 'shot-sc4',
              screenshotUrl: '/cloud-api/super-agent/chats/chat-sc4/annotations/shot-sc4.png',
              screenshotPath: '/tmp/shot-sc4.png',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/preview-snapshot') && init?.method === 'POST') {
          snapshotBodies.push(JSON.parse(String(init.body || '{}')) as { path?: string });
          return new Response(JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );

    await renderPane({
      artifacts: [gameA],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(6);

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Game Alpha"]')!;
    const token = new URL(iframe.getAttribute('src')!).searchParams.get('omBridge')!;

    // Intercept outgoing om:preview-capture: first call returns canvas PNG, second call returns null to exercise snapshot fallback.
    let captureCalls = 0;
    const postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: unknown, targetOrigin?: string) => {
      const msg = message as { type?: string; requestId?: string; token?: string };
      if (msg?.type === 'om:preview-capture' && msg.requestId) {
        expect(targetOrigin).toBe(PREVIEW_ORIGIN);
        expect(msg.token).toBe(token);
        captureCalls += 1;
        const dataUrl = captureCalls === 1 ? TINY_PNG_DATA_URL : null;
        window.dispatchEvent(new MessageEvent('message', {
          source: iframe.contentWindow,
          origin: PREVIEW_ORIGIN,
          data: { type: 'om:preview-capture-result', token, requestId: msg.requestId, dataUrl, width: 640, height: 360 },
        }));
      }
    });

    // 1. Open Annotate mode, pick an element carrying a raw tokenized pageUrl, and attach.
    const annotBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Annotate elements, regions, and drawings"]')!;
    await act(async () => annotBtn.click());
    await flush();

    const selectBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Select')!;
    await act(async () => selectBtn.click());
    await flush();

    const frameEl = container.querySelector<HTMLElement>('.om-sa-iframe-frame')!;
    const overlay = container.querySelector<HTMLElement>('.om-sa-annot-layer')!;
    frameEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360, x: 0, y: 0, toJSON: () => ({}) });
    overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360, x: 0, y: 0, toJSON: () => ({}) });

    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow,
        origin: PREVIEW_ORIGIN,
        data: {
          type: 'om:preview-pick',
          token,
          element: {
            tagName: 'button',
            selector: '#start-btn',
            label: `Start om_gpt_lbl9.sig-`,
            text: `Asset ${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_txt9.sig-/hero.png`,
            htmlPreview: `<button id="start-btn" data-src="${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_html9.sig-/hero.png?omBridge=${token}">Start</button>`,
            styles: {
              display: 'inline-block',
              backgroundImage: `url("${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_css9.sig-/bg.png")`,
            },
            rect: { x: 20, y: 20, width: 120, height: 40 },
            viewport: { width: 640, height: 360 },
            pageUrl: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_secret9.sig-/index.html?rev=rev-a9&omBridge=${token}&gpt=om_gpt_q`,
            sourceFile: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-a/play/~t/om_gpt_src9.sig-/src/Start.tsx`,
          },
          viewport: { width: 640, height: 360 },
          rect: { x: 20, y: 20, width: 120, height: 40 },
        },
      }));
    });
    await flush();

    const noteInput = container.querySelector<HTMLInputElement>('.om-sa-annot-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(noteInput, 'Make start button brighter');
      noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const attachBtn = container.querySelector<HTMLButtonElement>('.om-sa-annot-attach-btn')!;
    const sendImmediately = uploadResult === 'timed out';
    if (sendImmediately) {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await act(async () => noteInput.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', ctrlKey: true, bubbles: true,
      })));
    } else {
      await act(async () => attachBtn.click());
    }
    await flush(6);
    if (uploadResult === 'timed out') {
      expect(attachBtn.disabled).toBe(true);
      expect(attachBtn.getAttribute('aria-busy')).toBe('true');
      expect(attachBtn.textContent).toBe('Sending…');
      expect(annotationUploadSignal?.aborted).toBe(false);
      expect(onAttach).not.toHaveBeenCalled();
      bindChatAccount({ state: 'signed-in', userId: 'second', activeWorkspace: { id: 'other' } } as Parameters<typeof bindChatAccount>[0]);
      await act(async () => vi.advanceTimersByTimeAsync(9_000));
      expect(annotationUploadSignal?.aborted).toBe(true);
      vi.useRealTimers();
    }

    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(onAttach.mock.calls[0]![1]).toBe(sendImmediately);
    expect(onAttach.mock.calls[0]![3].binding.owner).toEqual({ user: 'first', workspace: 'shared' });
    const pickAttachment = onAttach.mock.calls[0]![0] as SuperAgentResourceAttachment;
    expect(pickAttachment.annotation).toMatchObject({
      mode: 'select',
      comment: 'Make start button brighter',
      artifactId: 'artifact-game-a',
      artifactKind: 'game-project',
      projectId: 'proj-game-a',
      revision: 'rev-a9',
      pageUrl: '/motion-api/games/proj-game-a/play/index.html?rev=rev-a9',
    });
    expect(pickAttachment.annotation?.screenshotUrl).toBe(uploadResult === 'uploaded'
      ? '/cloud-api/super-agent/chats/chat-sc4/annotations/shot-sc4.png'
      : undefined);
    expect(pickAttachment.annotation?.element?.pageUrl).toBe('/motion-api/games/proj-game-a/play/index.html?rev=rev-a9');
    expect(JSON.stringify(pickAttachment)).not.toMatch(/om_gpt_|omBridge|gpt=|preview\.opengame\.test/);

    // 2. Capture Screenshot button triggers canvas capture (returns null on call #2) -> snapshot fallback receives sanitized cleanPath.
    const captureBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Capture screenshot to chat"]')!;
    await act(async () => captureBtn.click());
    await flush(6);

    expect(snapshotBodies).toHaveLength(1);
    expect(snapshotBodies[0]?.path).toBe('/motion-api/games/proj-game-a/play/index.html');
    expect(onAttach).toHaveBeenCalledTimes(2);
    const shotAttachment = onAttach.mock.calls[1]![0] as SuperAgentResourceAttachment;
    expect(shotAttachment.annotation).toMatchObject({
      mode: 'screenshot',
      artifactId: 'artifact-game-a',
      artifactKind: 'game-project',
      projectId: 'proj-game-a',
      revision: 'rev-a9',
      pageUrl: '/motion-api/games/proj-game-a/play/index.html',
    });
    expect(JSON.stringify(shotAttachment)).not.toMatch(/om_gpt_|omBridge|gpt=|preview\.opengame\.test/);
    expect(postSpy).toHaveBeenCalled();
  });

  it('compresses oversized screenshots in handleCaptureScreenshot before uploading to annotations endpoint', async () => {
    const gameA = makeGameArtifact('artifact-game-compress', 'proj-game-compress', 'Game 4K', 'rev-4k');
    const onAttach = vi.fn();
    const uploadedDataUrls: string[] = [];

    const buf4k = Buffer.alloc(64, 0x42);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).copy(buf4k, 0);
    buf4k.write('IHDR', 12, 'ascii');
    buf4k.writeUInt32BE(3840, 16);
    buf4k.writeUInt32BE(2160, 20);
    const oversized4kPng = `data:image/png;base64,${buf4k.toString('base64')}`;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
      const out = Buffer.alloc(64, 0x43);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).copy(out, 0);
      out.write('IHDR', 12, 'ascii');
      out.writeUInt32BE(this.width, 16);
      out.writeUInt32BE(this.height, 20);
      return `data:image/png;base64,${out.toString('base64')}`;
    });
    vi.stubGlobal('Image', class MockImage {
      naturalWidth = 3840;
      naturalHeight = 2160;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/games/proj-game-compress/preview-url')) {
          return new Response(
            JSON.stringify({
              url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-compress/play/~t/om_gpt_4k.sig/index.html`,
              expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/games/proj-game-compress/card')) {
          return new Response(JSON.stringify({ id: 'proj-game-compress', title: 'Game 4K', source: 'mine', status: 'ready' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/annotations') && init?.method === 'POST') {
          const parsed = JSON.parse(String(init.body || '{}')) as { dataUrl?: string };
          if (parsed.dataUrl) uploadedDataUrls.push(parsed.dataUrl);
          return new Response(
            JSON.stringify({
              id: 'shot-4k',
              screenshotUrl: '/cloud-api/super-agent/chats/chat-sc4/annotations/shot-4k.png',
              screenshotPath: '/tmp/shot-4k.png',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );

    await renderPane({
      artifacts: [gameA],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(6);

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Game 4K"]')!;
    const token = new URL(iframe.getAttribute('src')!).searchParams.get('omBridge')!;
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: unknown) => {
      const msg = message as { type?: string; requestId?: string };
      if (msg?.type === 'om:preview-capture' && msg.requestId) {
        window.dispatchEvent(new MessageEvent('message', {
          source: iframe.contentWindow,
          origin: PREVIEW_ORIGIN,
          data: { type: 'om:preview-capture-result', token, requestId: msg.requestId, dataUrl: oversized4kPng, width: 3840, height: 2160 },
        }));
      }
    });

    const captureBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Capture screenshot to chat"]')!;
    await act(async () => captureBtn.click());
    await flush(8);

    expect(uploadedDataUrls).toHaveLength(1);
    const decoded = Buffer.from(uploadedDataUrls[0]!.slice('data:image/png;base64,'.length), 'base64');
    expect(decoded.readUInt32BE(16)).toBe(1600);
    expect(decoded.readUInt32BE(20)).toBe(900);
  });

  it('drops late screenshot annotation callbacks when chatId switches while upload is in flight (OPEND-6676)', async () => {
    const gameA = makeGameArtifact('artifact-game-switch', 'proj-game-switch', 'Game Switch', 'rev-s1');
    const onAttach = vi.fn();
    let resolveAnnotationUpload!: (response: Response) => void;
    const annotationUploadPromise = new Promise<Response>(resolve => {
      resolveAnnotationUpload = resolve;
    });

    const tinyPng = `data:image/png;base64,${Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10,
    ]).toString('base64')}`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/games/proj-game-switch/preview-url')) {
          return new Response(
            JSON.stringify({
              url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-switch/play/~t/om_gpt_sw.sig/index.html`,
              expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/games/proj-game-switch/card')) {
          return new Response(JSON.stringify({ id: 'proj-game-switch', title: 'Game Switch', source: 'mine', status: 'ready' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/annotations') && init?.method === 'POST') {
          return annotationUploadPromise;
        }
        return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );

    await renderPane({
      chatId: 'chat-origin',
      artifacts: [gameA],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(6);

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Game Switch"]')!;
    const token = new URL(iframe.getAttribute('src')!).searchParams.get('omBridge')!;
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: unknown) => {
      const msg = message as { type?: string; requestId?: string };
      if (msg?.type === 'om:preview-capture' && msg.requestId) {
        window.dispatchEvent(new MessageEvent('message', {
          source: iframe.contentWindow,
          origin: PREVIEW_ORIGIN,
          data: { type: 'om:preview-capture-result', token, requestId: msg.requestId, dataUrl: tinyPng, width: 16, height: 16 },
        }));
      }
    });

    const captureBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Capture screenshot to chat"]')!;
    await act(async () => captureBtn.click());
    await flush(4);

    // Switch to another conversation while the annotation image upload is still pending.
    await renderPane({
      chatId: 'chat-other',
      artifacts: [gameA],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
    });
    await flush(4);

    resolveAnnotationUpload(new Response(
      JSON.stringify({
        id: 'shot-stale',
        screenshotUrl: '/cloud-api/super-agent/chats/chat-origin/annotations/shot-stale.png',
        screenshotPath: '/tmp/shot-stale.png',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    await flush(6);

    expect(onAttach).not.toHaveBeenCalled();
  });

  it('waits past 450ms for isolated preview capture responses without falling back to cloud-absent preview-snapshot', async () => {
    const gameA = makeGameArtifact('game:proj-slow-shot@rev-slow', 'proj-slow-shot', 'Slow Capture Game', 'rev-slow');
    const onAttach = vi.fn();
    const onNotify = vi.fn();
    let snapshotCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/games/proj-slow-shot/preview-url')) {
          return new Response(
            JSON.stringify({
              url: `${PREVIEW_ORIGIN}/motion-api/games/proj-slow-shot/play/~t/om_gpt_slow.sig/index.html?rev=rev-slow`,
              // Mirror the real `/games/:id/preview-url` contract, which echoes the resolved revision so
              // pinned artifacts can be matched against it.
              revision: 'rev-slow',
              expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/games/proj-slow-shot/card')) {
          return new Response(JSON.stringify({ id: 'proj-slow-shot', title: 'Slow Capture Game', source: 'mine', status: 'ready' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/annotations') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'shot-slow',
              screenshotUrl: '/cloud-api/super-agent/chats/chat-sc4/annotations/shot-slow.png',
              screenshotPath: '/tmp/shot-slow.png',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/preview-snapshot')) {
          snapshotCalls += 1;
          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        }
        return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );

    await renderPane({
      artifacts: [gameA],
      activeTabId: gameA.id,
      onAttachBrowserAnnotation: onAttach,
      onNotify,
    });
    await flush(6);

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Slow Capture Game"]')!;
    const token = new URL(iframe.getAttribute('src')!).searchParams.get('omBridge')!;
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: unknown) => {
      const msg = message as { type?: string; requestId?: string };
      if (msg?.type === 'om:preview-capture' && msg.requestId) {
        setTimeout(() => {
          window.dispatchEvent(new MessageEvent('message', {
            source: iframe.contentWindow,
            origin: PREVIEW_ORIGIN,
            data: { type: 'om:preview-capture-result', token, requestId: msg.requestId, dataUrl: TINY_PNG_DATA_URL, width: 640, height: 360 },
          }));
        }, 600);
      }
    });

    const captureBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Capture screenshot to chat"]')!;
    await act(async () => {
      captureBtn.click();
      await new Promise(resolve => setTimeout(resolve, 700));
    });
    await flush(6);

    expect(snapshotCalls).toBe(0);
    expect(onNotify).not.toHaveBeenCalled();
    expect(onAttach).toHaveBeenCalledTimes(1);
    const shotAttachment = onAttach.mock.calls[0]![0] as SuperAgentResourceAttachment;
    expect(shotAttachment.annotation).toMatchObject({
      mode: 'screenshot',
      artifactId: 'game:proj-slow-shot@rev-slow',
      artifactKind: 'game-project',
      projectId: 'proj-slow-shot',
      revision: 'rev-slow',
      screenshotUrl: '/cloud-api/super-agent/chats/chat-sc4/annotations/shot-slow.png',
    });
  });

  it('settles opaque-origin 503/404 startup failure instead of false success when posted on the same tick as cross-origin iframe load (OPEND-6953)', async () => {
    const { buildBrowserTrackingRuntimeConfig } = await import('../../../shared/tracking-runtime-config.ts');
    const { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } = await import('../motion/trackingV2');
    const packets: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];
    const gameA = makeGameArtifact('artifact-game-503', 'proj-game-503', 'Game 503', 'rev-503');

    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '0' });
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
      posthogEnabled: true, allowlistEnabled: true,
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/motion-api/tracking')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof packets };
          if (Array.isArray(body.events)) packets.push(...body.events);
          return Response.json({ ok: true });
        }
        if (url.includes('/games/proj-game-503/preview-url')) {
          return Response.json({
            url: `${PREVIEW_ORIGIN}/motion-api/games/proj-game-503/play/~t/om_gpt_503.sig/index.html?rev=rev-503`,
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          });
        }
        if (url.includes('/games/proj-game-503/card')) {
          return Response.json({ id: 'proj-game-503', title: 'Game 503', source: 'mine', status: 'ready' });
        }
        return Response.json({});
      }),
    );

    try {
      await renderPane({ artifacts: [gameA], activeTabId: gameA.id });
      await flush(6);

      const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Game 503"]')!;
      expect(iframe).toBeTruthy();

      await act(async () => {
        iframe.dispatchEvent(new Event('load'));
        window.dispatchEvent(new MessageEvent('message', {
          source: iframe.contentWindow,
          origin: 'null',
          data: { type: 'opengame:startup', state: 'failed' },
        }));
        await new Promise(resolve => setTimeout(resolve, 20));
      });
      await flushTrackingV2();

      const workLoads = packets.filter(packet => packet.event_name === 'work_load_finished');
      expect(workLoads).toHaveLength(1);
      expect(workLoads[0]).toMatchObject({
        studio: 'game',
        work_type: 'game',
        properties: {
          work_id: 'proj-game-503',
          load_scene: 'studio_preview',
          is_owner_view: true,
          outcome: 'failure',
          failure_code: 'runtime_error',
          failure_category: 'product',
        },
      });
    } finally {
      resetTrackingV2ForTests();
      sessionStorage.clear();
    }
  });
});
