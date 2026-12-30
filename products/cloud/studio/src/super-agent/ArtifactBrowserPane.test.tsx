// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserUAs, electronUA } from '../utils/exportDownloadFixtures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { NEW_VIEWER_TAB_ID, type SuperAgentArtifact } from '../../../shared/super-agent';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../shared/public-base';
import { I18nProvider } from '../i18n/I18n';
import type { MotionToolbarHost } from '../motion/superAgentMotionBridge';
import * as diagnostics from '../motion/diagnostics';
import {
  ArtifactBrowserPane, EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS,
  type GameFeedPaneBridge,
} from './ArtifactBrowserPane';
import { bundledGames } from '../motion/game/gameCatalog';
import { FEED_HIGH_INTENT_PLAY_MS } from '../motion/game/GameFeedStage';
import { setMotionSignedIn } from '../motion/trackingContext';
import { GAME_STUDIO_TAB_REGISTRY } from './GameStudioTopbar';
import { resetGamePublishStore } from './gamePublish/gamePublishStore';

vi.mock('../components/WebPublishPopover', () => ({
  WebPublishPopover: ({ iconOnly, triggerClassName, targetKind }: { iconOnly?: boolean; triggerClassName?: string; targetKind?: string }) =>
    iconOnly || targetKind === 'motion' ? <button type="button" aria-label="Share" className={triggerClassName} /> : null,
}));

const webCommandSpy = vi.fn();
let mockWebCurrentUrl = 'https://example.com/docs';

vi.mock('../motion/WebBrowser', async () => {
  const React = await import('react');
  const WebBrowser = React.forwardRef(function MockWebBrowser(
    { url, endpoint, onState }: { url: string; endpoint?: string; onState?: (state: any) => void },
    ref: React.ForwardedRef<any>,
  ) {
    React.useEffect(() => {
      mockWebCurrentUrl = url;
      onState?.({
        url,
        title: '',
        canGoBack: true,
        canGoForward: false,
        loading: false,
        colorScheme: 'auto',
        zoom: 1,
        consoleCount: 0,
        errorCount: 0,
      });
    }, [url]);
    React.useImperativeHandle(ref, () => ({
      command: async (action: string, value?: unknown) => {
        webCommandSpy(action, value);
        const nextUrl = action === 'navigate' && typeof value === 'string' ? value : mockWebCurrentUrl;
        mockWebCurrentUrl = nextUrl;
        const nextState = {
          url: nextUrl,
          title: 'Loaded Web Page',
          canGoBack: true,
          canGoForward: false,
          loading: false,
          colorScheme: 'auto',
          zoom: 1,
          consoleCount: 0,
          errorCount: 0,
        };
        onState?.(nextState);
        return nextState;
      },
      inspectAt: async () => null,
      screenshot: async () => ({
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        mimeType: 'image/png',
        width: 1280,
        height: 800,
        pageUrl: mockWebCurrentUrl,
        pageTitle: 'Loaded Web Page',
      }),
      getViewport: () => ({ width: 1280, height: 800 }),
      getRenderedImage: () => null,
      clearConsole: async () => undefined,
    }));
    return (
      <div
        data-testid="mock-web-browser"
        data-endpoint={endpoint ?? ''}
        onClick={() => {
          mockWebCurrentUrl = `${url.replace(/\/$/, '')}/subpage`;
          onState?.({
            url: mockWebCurrentUrl,
            title: 'Loaded Subpage',
            canGoBack: true,
            canGoForward: false,
            loading: false,
            colorScheme: 'auto',
            zoom: 1,
            consoleCount: 0,
            errorCount: 0,
          });
        }}
      >
        {url}
      </div>
    );
  });
  return { WebBrowser };
});

const selectMotionPreset = vi.fn();
const openMotionHistory = vi.fn();
const captureMotionFrame = vi.fn().mockResolvedValue(undefined);

vi.mock('./MotionProjectArtifactView', async () => {
  const React = await import('react');
  const MotionProjectArtifactView = React.forwardRef(function MockMotionProjectArtifactView(
    { onToolbarHostChange }: { onToolbarHostChange?: (host: MotionToolbarHost | null) => void },
    ref: React.ForwardedRef<any>,
  ) {
    React.useImperativeHandle(ref, () => ({
      captureFrame: captureMotionFrame,
      attachConsoleErrors: vi.fn(),
    }));
    const navigationSlot = React.useRef<HTMLDivElement>(null);
    const shareSlot = React.useRef<HTMLDivElement>(null);
    const menuSlot = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
      onToolbarHostChange?.({
        navigationSlot: navigationSlot.current!,
        shareSlot: shareSlot.current!,
        menuSlot: menuSlot.current!,
        openHistory: openMotionHistory,
        layout: { disabled: false, selectedPreset: 'edit', selectPreset: selectMotionPreset },
      });
      return () => onToolbarHostChange?.(null);
    }, [onToolbarHostChange]);
    return <div data-testid="mock-motion-view">
      <div ref={navigationSlot} />
      <div ref={shareSlot} data-testid="motion-share-slot" />
      <div ref={menuSlot} />
      Motion Preview
    </div>;
  });
  return { MotionProjectArtifactView };
});

vi.mock('../motion/ModelAssetPreview', () => ({
  ModelAssetPreview: ({ src, animation }: { src: string; animation?: string }) => <div data-model-source={src} data-animation={animation} />,
}));

vi.mock('../design/DesignProjectEditor', () => ({
  DesignProjectEditor: vi.fn(() => null),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EXTERNAL_TENNIS: SuperAgentArtifact = {
  id: 'game:community-tennis-go-wild',
  kind: 'game-project',
  title: 'Tennis (Go Wild)',
  url: 'https://tennis.sixfingerpunch.com/',
  createdAt: 1000,
  updatedAt: 1000,
  presentedAt: 1000,
};

const EXTERNAL_EVENSONG: SuperAgentArtifact = {
  id: 'game:community-evensong',
  kind: 'game-project',
  title: 'Evensong',
  url: 'https://evensong-phi.vercel.app/',
  createdAt: 1001,
  updatedAt: 1001,
  presentedAt: 1001,
};

const LOCAL_GAME: SuperAgentArtifact = {
  id: 'game:ball-match',
  kind: 'game-project',
  projectId: 'ball-match',
  title: 'Ball Match',
  url: '/motion-api/games/ball-match/play/index.html',
  createdAt: 1002,
  updatedAt: 1002,
  presentedAt: 1002,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  webCommandSpy.mockReset();
  mockWebCurrentUrl = 'https://example.com/docs';
  resetGamePublishStore();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ games: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  resetGamePublishStore();
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type RenderViewerOptions = {
  expanded?: boolean;
  onToggleExpand?: () => void;
  studioMode?: 'default' | 'game';
  chatId?: string | null;
  chatRunning?: boolean;
  localPreviewArtifactIds?: ReadonlySet<string>;
  pendingCodeFile?: { artifactId: string; filePath: string; seq: number } | null;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string, rootKey?: string) => void;
  onCloseTab?: (tabId: string) => void;
  onAttachBrowserAnnotation?: (attachment: any, sendImmediately?: boolean) => void;
  onModelCatalogAction?: (action: { query?: string } | { id: string }) => Promise<void>;
  onUseGameInAgent?: (artifact: SuperAgentArtifact) => void;
  onOpenInGameStudio?: (projectId: string) => void;
  onNotify?: (notice: { tone?: string; title?: string; message: string; key?: string }) => void;
  gameFeed?: GameFeedPaneBridge;
  onPlayWhileBuilding?: (artifact: SuperAgentArtifact, intent?: 'play' | 'follow') => void;
};

function isGameFeedBridge(value: unknown): value is GameFeedPaneBridge {
  return Boolean(value && typeof value === 'object' && 'currentGame' in value && 'onSurpriseMe' in value);
}

async function renderViewer(
  artifacts: SuperAgentArtifact[],
  initialTabId = artifacts[0]?.id ?? NEW_VIEWER_TAB_ID,
  optionsOrCatalogAction?:
    | RenderViewerOptions
    | GameFeedPaneBridge
    | ((action: { query?: string } | { id: string }) => Promise<void>),
  positionalOpenWebUrl?: (url: string) => void,
) {
  const options: RenderViewerOptions | undefined =
    typeof optionsOrCatalogAction === 'function'
      ? { onModelCatalogAction: optionsOrCatalogAction, ...(positionalOpenWebUrl ? { onOpenWebUrl: positionalOpenWebUrl } : {}) }
      : isGameFeedBridge(optionsOrCatalogAction)
        ? { gameFeed: optionsOrCatalogAction, ...(positionalOpenWebUrl ? { onOpenWebUrl: positionalOpenWebUrl } : {}) }
        : positionalOpenWebUrl
          ? { ...optionsOrCatalogAction, onOpenWebUrl: positionalOpenWebUrl }
          : optionsOrCatalogAction;
  const defaultCatalogAction = vi.fn(async (_action: { query?: string } | { id: string }) => {});
  const noop = () => {};
  let setTabExternal: ((tabId: string) => void) | null = null;
  function Harness({
    extraArtifacts,
    extraOptions,
  }: {
    extraArtifacts?: SuperAgentArtifact[];
    extraOptions?: RenderViewerOptions;
  }) {
    const merged = extraOptions ?? options;
    const activeArtifacts = extraArtifacts ?? artifacts;
    const [activeTabId, setActiveTabId] = useState(initialTabId);
    setTabExternal = setActiveTabId;
    return (
      <ArtifactBrowserPane
        studioMode={merged?.studioMode}
        chatId={merged && 'chatId' in merged ? merged.chatId ?? null : 'chat-game-1'}
        chatRunning={merged?.chatRunning}
        previewBrowserSessionId="preview-session-1"
        localPreviewArtifactIds={merged?.localPreviewArtifactIds}
        pendingCodeFile={merged?.pendingCodeFile}
        artifacts={activeArtifacts}
        openTabIds={activeArtifacts.map(item => item.id)}
        activeTabId={activeTabId}
        expanded={merged?.expanded ?? false}
        workspaceItems={[]}
        onSelectTab={setActiveTabId}
        onCloseTab={merged?.onCloseTab ?? noop}
        onNewTab={() => setActiveTabId(NEW_VIEWER_TAB_ID)}
        onOpenWebUrl={merged?.onOpenWebUrl ?? noop}
        onOpenFilePath={merged?.onOpenFilePath}
        onOpenArtifact={setActiveTabId}
        onModelCatalogAction={merged?.onModelCatalogAction ?? defaultCatalogAction}
        onOpenResource={noop}
        onToggleExpand={merged?.onToggleExpand ?? noop}
        onClosePane={noop}
        onAttachArtifact={noop}
        onAttachBrowserAnnotation={merged?.onAttachBrowserAnnotation}
        onOpenInDesignStudio={noop}
        onOpenInMotionStudio={noop}
        onOpenInGameStudio={merged?.onOpenInGameStudio}
        onOpenInAssets={noop}
        onOpenInBrandKit={noop}
        onUseGameInAgent={merged?.onUseGameInAgent}
        onNotify={merged?.onNotify as any}
        gameFeed={merged?.gameFeed}
        onPlayWhileBuilding={merged?.onPlayWhileBuilding}
      />
    );
  }
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    );
    await Promise.resolve();
  });
  return {
    selectTab: async (tabId: string) => {
      await act(async () => {
        setTabExternal?.(tabId);
        await Promise.resolve();
      });
    },
    rerenderOptions: async (nextOptions: typeof options, nextArtifacts?: SuperAgentArtifact[]) => {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <Harness extraArtifacts={nextArtifacts} extraOptions={nextOptions} />
          </I18nProvider>,
        );
        await Promise.resolve();
      });
    },
  };
}

it('keeps edited catalog addresses out of web suggestions and web navigation', async () => {
  const catalog: SuperAgentArtifact = { id: 'catalog', kind: 'model-catalog', title: 'Catalog', createdAt: 1, updatedAt: 1 };
  const navigate = vi.fn((_url: string) => {});
  await renderViewer([catalog], catalog.id, undefined, navigate);
  const input = container.querySelector<HTMLInputElement>('.om-sa-address-form input')!;
  const type = async (text: string) => act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = () => act(async () => { input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await type('catalog://sprites?q=dungeon');
  expect(container.querySelector('.om-sa-address-suggest')).toBeNull();
  await submit();
  expect(navigate).not.toHaveBeenCalled();
  await type('oak trees');
  expect(container.querySelector('.om-sa-address-suggest')).not.toBeNull();
  await submit();
  expect(navigate).toHaveBeenCalledTimes(1);
});

it('browses and searches game assets below the shortcuts without opening a tab or a web search', async () => {
  const action = vi.fn(async (_action: { query?: string } | { id: string }) => {});
  const navigate = vi.fn();
  const queries: string[] = [];
  vi.mocked(fetch).mockImplementation(async input => {
    const url = new URL(String(input), 'http://localhost');
    if (!url.pathname.endsWith('/model-catalog/search')) return Response.json({ games: [] });
    const query = url.searchParams.get('q') || '';
    queries.push(query);
    return Response.json({ models: [{ id: 'oak', title: query || 'Featured oak', provider: 'Library', downloadable: true }] });
  });
  const existing: SuperAgentArtifact = { id: 'catalog', kind: 'model-catalog', title: 'Existing catalog', createdAt: 1, updatedAt: 1 };
  await renderViewer([existing], NEW_VIEWER_TAB_ID, action, navigate);
  const shortcut = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-shortcut-item')].find(b => b.textContent === name)!;
  const input = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  const library = shortcut('Game asset catalog');
  await act(async () => library.click());
  expect(action).not.toHaveBeenCalled();
  expect(library.getAttribute('aria-pressed')).toBe('true');
  expect(shortcut('All resources').getAttribute('aria-pressed')).toBe('false');
  expect(container.querySelector('.om-sa-newtab .om-model-catalog')?.textContent).toContain('Featured oak');
  expect(container.querySelector('.om-sa-newtab-card, .om-sa-newtab-hint, .om-model-catalog input')).toBeNull();
  vi.useFakeTimers();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'oak tree');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(queries).toContain('oak tree');
  expect(container.querySelector('.om-model-grid strong')?.textContent).toBe('oak tree');
  expect(navigate).not.toHaveBeenCalled();
  expect(container.querySelector('.om-sa-newtab-web-cta')).toBeNull();
  await act(async () => [...container.querySelectorAll('button')].find(b => b.textContent === 'Add to workspace')!.click());
  expect(action).toHaveBeenCalledExactlyOnceWith({ id: 'oak' });
  await act(async () => [...container.querySelectorAll('button')].find(b => b.textContent === '2D')!.click());
  expect(input.value).toBe('');
  await act(async () => shortcut('All resources').click());
  expect(library.getAttribute('aria-pressed')).toBe('false');
  expect(container.querySelector('.om-model-catalog')).toBeNull();
  expect(container.querySelector('.om-sa-newtab-card')?.textContent).toContain('Existing catalog');
});

it('renders an Agent catalog search with source-only and downloadable results', async () => {
  const catalog: SuperAgentArtifact = { id: 'catalog', kind: 'model-catalog', title: 'Free 3D models', catalogQuery: 'oak tree', createdAt: 1, updatedAt: 1 };
  const action = vi.fn(async (_action: { query?: string } | { id: string }) => {});
  let failSearch = true;
  vi.mocked(fetch).mockImplementation(async input => {
    if (!String(input).includes('model-catalog/search?q=oak%20tree')) return Response.json({ games: [] });
    if (failSearch) return Response.json({}, { status: 503 });
    return Response.json({ models: [
      { id: 'oak', title: 'Oak tree', provider: 'Library', license: 'CC0', downloadable: true },
      { id: 'trees', title: 'Tree collection', provider: 'Archive', sourceUrl: 'https://example.org/trees', downloadable: false },
    ] });
  });
  await renderViewer([catalog], NEW_VIEWER_TAB_ID, action);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-newtab-card')!.click());
  expect(container.textContent).toContain('Could not load assets');
  failSearch = false;
  const findButton = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent === label)!;
  await act(async () => findButton('Retry').click());
  expect(container.querySelector<HTMLInputElement>('.om-model-catalog input')?.value).toBe('oak tree');
  expect(container.querySelector('.om-model-credit a')?.getAttribute('href')).toBe('https://example.org/trees');
  expect(findButton('Use in chat').disabled).toBe(true);
  expect(container.textContent).toContain('License not specified');
  expect(container.querySelectorAll('.om-model-grid button')).toHaveLength(2);
  await act(async () => findButton('Add to workspace').click());
  expect(action).toHaveBeenCalledWith({ id: 'oak' });
});

it('clears Agent and category searches to discovery and restores the latest search after viewing a model', async () => {
  const catalog: SuperAgentArtifact = { id: 'catalog', kind: 'model-catalog', title: 'Free 3D models', catalogQuery: 'wooden chair', createdAt: 1, updatedAt: 1 };
  const model: SuperAgentArtifact = { id: 'preview', kind: 'asset-3d', title: 'Model preview', url: '/sample.glb', createdAt: 2, updatedAt: 2 };
  const queries: string[] = [];
  let resolveHome: () => void = () => {};
  vi.mocked(fetch).mockImplementation(async input => {
    const url = new URL(String(input), 'https://example.org');
    if (!url.pathname.endsWith('/model-catalog/search')) return Response.json({ games: [] });
    const query = url.searchParams.get('q')!;
    queries.push(query);
    if (query === '') await new Promise<void>(resolve => { resolveHome = resolve; });
    return Response.json({ models: [{ id: 'item', title: query || 'Mixed shelf model', provider: 'Library', downloadable: false }] });
  });
  await renderViewer([catalog, model]);
  const input = () => container.querySelector<HTMLInputElement>('.om-model-catalog input')!;
  const type = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label') === label)!;
  const click = async (label: string) => act(async () => button(label).click());
  expect(input().value).toBe('wooden chair');
  await type('');
  await click('Search');
  expect(queries.at(-1)).toBe('');
  expect(container.querySelector('.om-model-grid li:not([aria-hidden])')).toBeNull();
  expect(button('Discover').getAttribute('aria-pressed')).toBe('true');
  await act(async () => resolveHome());
  expect(container.textContent).toContain('Mixed shelf model');
  await click('Animals');
  expect(button('Animals').getAttribute('aria-pressed')).toBe('true');
  await click('Clear search');
  await act(async () => resolveHome());
  expect(input().value).toBe('');
  expect(button('Discover').getAttribute('aria-pressed')).toBe('true');
  await type('stone bridge');
  await click('Search');
  await click('Model preview');
  await click('Back to asset catalog');
  expect(input().value).toBe('stone bridge');
  expect(queries).toEqual(['wooden chair', '', 'animal', '', 'stone bridge', 'stone bridge']);
});

it('restores 2D topics across preview tabs and distinguishes source pages, preview images and original files', async () => {
  const catalog: SuperAgentArtifact = { id: 'catalog', kind: 'model-catalog', title: 'Game asset catalog', catalogQuery: 'icon', catalogDimension: '2d', createdAt: 1, updatedAt: 1 };
  const file: SuperAgentArtifact = { id: 'png-file', kind: 'workspace-file', title: 'run.png', filePath: 'run.png', createdAt: 2, updatedAt: 2 };
  const sprite = { id: 'sprite', title: 'Run cycle', provider: 'OpenGameArt', thumbnailUrl: 'https://opengameart.org/preview.png', sourceUrl: 'https://opengameart.org/content/run', license: 'CC-BY', downloadable: true };
  const requests: string[] = [];
  vi.mocked(fetch).mockImplementation(async input => {
    const url = new URL(String(input), 'https://example.org');
    if (!url.pathname.endsWith('/model-catalog/search')) return Response.json({ games: [] });
    requests.push(url.search);
    return Response.json({ models: [sprite, { ...sprite, id: 'pack', title: 'Sprite pack', sourceUrl: 'https://artist.itch.io/pack', downloadable: false }] });
  });
  const action = vi.fn(async () => {});
  await renderViewer([catalog, file], catalog.id, action);
  const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label') === label)!;
  const click = (label: string) => act(async () => button(label).click());
  expect(requests.at(-1)).toBe('?q=icon&dimension=2d');
  expect(button('UI icons').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('.om-model-grid li a')?.getAttribute('href')).toBe(sprite.sourceUrl);
  expect(container.querySelector('.om-model-grid li:nth-child(2)')?.textContent).toContain('itch.io');
  expect(container.querySelector('.om-model-grid li:nth-child(2)')?.textContent).not.toContain('Add to workspace');
  const frame = container.querySelector('.om-model-thumbnail')!;
  const image = frame.querySelector('img')!;
  let finishDecode!: () => void;
  Object.defineProperty(image, 'decode', { value: () => new Promise<void>(resolve => { finishDecode = resolve; }) });
  await act(async () => { image.dispatchEvent(new Event('load')); });
  expect(frame.querySelector('.om-model-image-placeholder')).toBeTruthy();
  await act(async () => finishDecode());
  expect(frame.querySelector('.om-model-image-placeholder')).toBeNull();
  expect(image.dataset.ready).toBe('true');
  const secondFrame = container.querySelector('.om-model-grid li:nth-child(2) .om-model-thumbnail')!;
  await act(async () => { secondFrame.querySelector('img')!.dispatchEvent(new Event('error')); });
  expect(secondFrame.textContent).toContain('Preview unavailable');
  expect(secondFrame.querySelector('.om-model-image-placeholder')).toBeNull();
  await click('Preview image');
  expect(document.querySelector('.om-sa-lightbox-stage img')?.getAttribute('src')).toBe(sprite.thumbnailUrl);
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-lightbox-head button')!.click());
  expect(action).not.toHaveBeenCalled();
  await click('Add to workspace');
  expect(action).toHaveBeenCalledWith({ id: sprite.id });
  await click('3D');
  expect(requests.at(-1)).toBe('?q=');
  expect(button('Animation')).toBeTruthy();
  await click('2D');
  await click('Animation frames');
  await click('run.png');
  await click('Back to asset catalog');
  expect(requests.at(-1)).toBe('?q=sprite%20animation&dimension=2d');
  expect(button('2D').getAttribute('aria-pressed')).toBe('true');
  expect(button('Animation frames').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector<HTMLInputElement>('.om-sa-address-form input')?.value).toBe('catalog://sprites?q=sprite%20animation');
  await click('Clear search');
  expect(requests.at(-1)).toBe('?q=&dimension=2d');
  expect(button('Discover').getAttribute('aria-pressed')).toBe('true');
});

it('reads workspace model bytes from the authorized preview URL and changes the clip on the same stage', async () => {
  const previewUrl = '/cloud-api/super-agent/file-content?rootKey=game&path=assets%2Fhero.glb&raw=1';
  const model: SuperAgentArtifact = {
    id: 'first', kind: 'workspace-file', title: 'Hero idle', filePath: 'assets/hero.glb', rootKey: 'game',
    url: 'https://example.org/ignored.glb', animation: 'Idle', createdAt: 1, updatedAt: 1,
  };
  vi.mocked(fetch).mockImplementation(async input => String(input).includes('/file-content?')
    ? Response.json({ path: 'assets/hero.glb', binary: true, sizeBytes: 100, mimeType: 'model/gltf-binary', previewUrl })
    : Response.json({ games: [] }));
  await renderViewer([model, { ...model, id: 'second', title: 'Hero run', animation: 'Run' }]);
  const stage = container.querySelector('[data-model-source]');
  expect(stage?.getAttribute('data-model-source')).toBe(previewUrl);
  expect(stage?.getAttribute('data-animation')).toBe('Idle');
  const runTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-viewer-tab button')].find(button => button.textContent?.includes('Hero run'))!;
  await act(async () => runTab.click());
  expect(container.querySelector('[data-model-source]')).toBe(stage);
  expect(stage?.getAttribute('data-animation')).toBe('Run');
});

it.each(['atlas', 'tilemap', null])('uses the workspace metadata kind %s for a truncated JSON excerpt', async previewKind => {
  const path = 'assets/level.json';
  const previewUrl = `/cloud-api/super-agent/file-content?rootKey=game&path=${path}&raw=1`;
  const artifact: SuperAgentArtifact = { id: 'json', kind: 'workspace-file', title: path, filePath: path, rootKey: 'game', createdAt: 1, updatedAt: 1 };
  // For a rejected document, the excerpt alone looks like a complete map.
  const content = (previewKind ? '' : '{"type":"map","layers":[],"tilesets":[]}').padEnd(256 * 1024);
  vi.stubGlobal('IntersectionObserver', undefined);
  try {
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input) === previewUrl) return new Response('{}');
      return Response.json({ path, binary: false, sizeBytes: content.length + 100, mimeType: 'application/json', previewUrl, previewKind, content });
    });
    await renderViewer([artifact]);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === previewUrl)).toBe(Boolean(previewKind));
    expect(Boolean(container.querySelector('.om-game-asset-preview'))).toBe(Boolean(previewKind));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('waits for the isolated trial origin before navigating the game iframe', async () => {
  let resolvePreview: (response: Response) => void = () => {};
  const previewResponse = new Promise<Response>(resolve => { resolvePreview = resolve; });
  vi.mocked(fetch).mockImplementation(async input => {
    if (String(input).endsWith('/games/ball-match/preview-url')) return previewResponse;
    return Response.json({ games: [] });
  });

  await renderViewer([LOCAL_GAME]);
  expect(container.querySelector('iframe')?.getAttribute('src') ?? null).toBeNull();

  const previewUrl = 'http://opengame-preview-0123456789abcdef01234567.localhost:4000/api/games/ball-match/play/index.html';
  await act(async () => { resolvePreview(Response.json({ url: previewUrl })); });
  const iframe = container.querySelector('iframe')!;
  expect(iframe.getAttribute('src')).toContain(previewUrl + '?');
  expect(iframe.getAttribute('src')).toContain('gameStartup=1');
  expect(iframe.getAttribute('sandbox')?.split(' ')).toContain('allow-same-origin');
});

it('mounts design tools in the viewer toolbar without a duplicate title or annotation trigger', async () => {
  const { DesignProjectEditor } = await import('../design/DesignProjectEditor');
  await renderViewer([{
    id: 'design:landing', projectId: 'landing', kind: 'design-project', title: 'Landing', createdAt: 1, updatedAt: 1,
  }]);
  const toolbar = vi.mocked(DesignProjectEditor).mock.lastCall![0].toolbar;
  const row = container.querySelector('.om-sa-viewer-toolbar')!;
  expect(row.querySelector('.om-sa-address-form')).toBeNull();
  expect(toolbar?.panel).toBe(row.querySelector('.om-sa-design-panel-slot'));
  expect(toolbar?.actions).toBe(row.querySelector('.om-sa-design-tools-slot'));
  expect(row.querySelector('.om-sa-annotate-btn')).toBeNull();
});

it('keeps just the exit action in the fullscreen design viewer and preserves tab controls', async () => {
  const onToggleExpand = vi.fn();
  await renderViewer([{
    id: 'design:landing', projectId: 'landing', kind: 'design-project', title: 'Landing', createdAt: 1, updatedAt: 1,
  }], 'design:landing', { expanded: true, onToggleExpand });
  const actions = container.querySelector('.om-sa-viewer-win-actions')!;
  expect(actions.querySelector('.om-sa-close-viewer')).toBeNull();
  expect(container.querySelector('.om-sa-viewer-tab-close')).not.toBeNull();
  const exit = actions.querySelector<HTMLButtonElement>('[aria-label="Exit fullscreen"]')!;
  await act(async () => exit.focus());
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Exit fullscreen');
  await act(async () => exit.click());
  expect(onToggleExpand).toHaveBeenCalledOnce();
});

it('clears the console and disables Fix with Agent when a design preview reloads', async () => {
  const { DesignProjectEditor } = await import('../design/DesignProjectEditor');
  const design: SuperAgentArtifact = {
    id: 'design:landing', projectId: 'landing', kind: 'design-project', title: 'Landing', createdAt: 1, updatedAt: 1,
  };
  await renderViewer([design]);
  const editorProps = () => vi.mocked(DesignProjectEditor).mock.lastCall![0];
  const reloadKey = editorProps().externalReloadKey!;
  await act(async () => editorProps().onConsoleEntry!({
    id: 'first-error', level: 'error', text: 'Design failed to render', timestamp: 1,
  }));
  const openConsole = container.querySelector<HTMLButtonElement>('button[aria-label="Open console"]')!;
  await act(async () => openConsole.click());
  const drawer = container.querySelector('.om-sa-console-drawer')!;
  const fixButton = drawer.querySelector<HTMLButtonElement>('.om-sa-console-fix-btn')!;
  expect(drawer.textContent).toContain('Design failed to render');
  expect(fixButton.disabled).toBe(false);

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!.click());
  expect(editorProps().externalReloadKey).toBe(reloadKey + 1);
  expect(drawer.querySelector('.om-sa-console-row')).toBeNull();
  expect(openConsole.querySelector('.om-sa-console-toolbar-badge')).toBeNull();
  expect(fixButton.disabled).toBe(true);
});

describe('ArtifactBrowserPane external game iframe reveal', () => {
  it('reveals slow external game iframes after timeout, shows background progress, logs diagnostic, and clears on load', async () => {
    vi.spyOn(diagnostics, 'diagnosticsActive').mockReturnValue(true);
    const recordSpy = vi.spyOn(diagnostics, 'recordBrowserDiagnostic').mockImplementation(() => {});

    await renderViewer([EXTERNAL_TENNIS]);

    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).not.toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();

    // Still covered just before the reveal timeout.
    act(() => {
      vi.advanceTimersByTime(EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS - 100);
    });
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).not.toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();
    expect(recordSpy).not.toHaveBeenCalled();

    // Cover dismisses at timeout so already-painted frames become interactive while toolbar progress stays visible.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).not.toBeNull();
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledWith(
      'activity_iframe_slow',
      `game=community-tennis-go-wild host=tennis.sixfingerpunch.com revealAfterMs=${EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS}`,
      '',
      expect.stringContaining('iframe-slow:'),
    );

    // Late window.load clears the toolbar progress bar.
    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Tennis (Go Wild)"]')!;
    act(() => {
      iframe.dispatchEvent(new Event('load'));
    });
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();
  });

  it('cancels the reveal timeout and skips slow diagnostics when an external game loads promptly', async () => {
    vi.spyOn(diagnostics, 'diagnosticsActive').mockReturnValue(true);
    const recordSpy = vi.spyOn(diagnostics, 'recordBrowserDiagnostic').mockImplementation(() => {});

    await renderViewer([EXTERNAL_EVENSONG]);

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Evensong"]')!;
    act(() => {
      vi.advanceTimersByTime(500);
      iframe.dispatchEvent(new Event('load'));
    });

    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS * 2);
    });
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();
    expect(recordSpy).not.toHaveBeenCalled();
  });

  it('resets the loading cover and timer when reloading the same external game URL', async () => {
    await renderViewer([EXTERNAL_TENNIS]);

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS);
    });
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).not.toBeNull();

    const reloadBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!;
    act(() => {
      reloadBtn.click();
    });

    // Reload mounts a fresh iframe with the same URL: cover returns and background progress resets.
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).not.toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS);
    });
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).not.toBeNull();
  });

  it('clears background progress when switching away from a slow external game tab', async () => {
    await renderViewer([EXTERNAL_TENNIS, EXTERNAL_EVENSONG]);

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS);
    });
    expect(container.querySelector('.om-sa-viewer-progress')).not.toBeNull();

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    act(() => {
      tabs[1].click();
    });
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).not.toBeNull();
  });

  it('does not apply the external reveal timeout to local workspace games', async () => {
    await renderViewer([LOCAL_GAME]);

    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS * 3);
    });
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).not.toBeNull();
    expect(container.querySelector('.om-sa-viewer-progress')).toBeNull();

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Ball Match"]')!;
    act(() => {
      iframe.dispatchEvent(new Event('load'));
    });
    expect(container.querySelector('.om-sa-frame-skeleton[data-game-loading]')).toBeNull();
  });

  it('keeps the branded loader until the local game scene is ready and allows retry after failure', async () => {
    await renderViewer([LOCAL_GAME]);
    const getIframe = () => container.querySelector<HTMLIFrameElement>('iframe[title="Ball Match"]')!;
    const signal = (state: string, origin?: string) => {
      const iframe = getIframe();
      const frameOrigin = origin ?? new URL(iframe.src, window.location.href).origin;
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow, origin: frameOrigin, data: { type: 'opengame:startup', state },
      }));
    };
    act(() => { signal('loading', 'https://evil.example.test'); getIframe().dispatchEvent(new Event('load')); });
    expect(container.querySelector('[data-game-loading]')).toBeNull();
    act(() => { signal('loading'); getIframe().dispatchEvent(new Event('load')); });
    expect(container.querySelector('[data-game-loading]')).not.toBeNull();
    act(() => { signal('failed'); });
    const retry = container.querySelector<HTMLButtonElement>('[data-game-failed] button');
    expect(retry?.textContent).toBe('Retry');
    await act(async () => { retry!.click(); });
    expect(container.querySelector('[data-game-failed]')).toBeNull();
    act(() => { signal('loading'); getIframe().dispatchEvent(new Event('load')); signal('ready'); });
    expect(container.querySelector('[data-game-loading]')).toBeNull();
  });

  it('keeps Surprise me in the game trial navigation rail and the new tab quick launch', async () => {
    const sample = bundledGames[0];
    const onNextGame = vi.fn();
    const onPreviousGame = vi.fn();
    const onSurpriseMe = vi.fn();
    const bridge: GameFeedPaneBridge = {
      currentGame: sample,
      canGoPrevious: true,
      totalPoolCount: 291,
      transitionDirection: null,
      cycledNotice: false,
      onNextGame,
      onPreviousGame,
      onSurpriseMe,
    };

    const artifact: SuperAgentArtifact = {
      id: `game:${sample.id}`,
      kind: 'game-project',
      projectId: sample.id,
      title: sample.title,
      url: `/motion-api/games/${sample.id}/play/index.html`,
      createdAt: 1000,
      updatedAt: 1000,
      presentedAt: 1000,
    };

    await renderViewer([artifact], artifact.id, bridge);

    expect(container.querySelector('[data-game-feed-stage]')).not.toBeNull();
    expect(container.querySelector(`iframe[title="${sample.title}"]`)?.getAttribute('src')).toContain('audioBridge=1');
    expect(container.querySelector('[data-browser-game-surprise]')).toBeNull();
    const nextGame = container.querySelector<HTMLButtonElement>('button[aria-label="Next game"]')!;
    expect(nextGame.closest('[data-action="next"]')?.textContent?.trim()).toBe('');

    act(() => {
      nextGame.click();
      container.querySelector<HTMLButtonElement>('button[aria-label="Previous game"]')!.click();
      container.querySelector<HTMLButtonElement>('.om-gf-nav-group button[aria-label="Surprise me"]')!.click();
    });

    expect(onNextGame).toHaveBeenCalledTimes(1);
    expect(onPreviousGame).toHaveBeenCalledTimes(1);
    expect(onSurpriseMe).toHaveBeenCalledTimes(1);

    // Opening a new tab surfaces the "Surprise me" quick-launch card as well.
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="New tab"]')!.click();
    });
    const newTabSurprise = container.querySelector<HTMLButtonElement>('[data-newtab-game-surprise]');
    expect(newTabSurprise).not.toBeNull();
    act(() => {
      newTabSurprise!.click();
    });
    expect(onSurpriseMe).toHaveBeenCalledTimes(2);
  });

  it('keeps trial remix, share, and both open actions on the game feed rail', async () => {
    const sample = bundledGames[0];
    const artifact: SuperAgentArtifact = {
      id: `game:${sample.id}`,
      kind: 'game-project',
      projectId: sample.id,
      title: sample.title,
      createdAt: 1000,
      updatedAt: 1000,
      presentedAt: 1000,
    };
    const onUseGameInAgent = vi.fn();
    const onOpenInGameStudio = vi.fn();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await renderViewer([artifact], artifact.id, {
      studioMode: 'game',
      onUseGameInAgent,
      onOpenInGameStudio,
      gameFeed: {
        currentGame: sample,
        totalPoolCount: 1,
        transitionDirection: null,
        cycledNotice: false,
        onNextGame: vi.fn(),
        onPreviousGame: vi.fn(),
        onSurpriseMe: vi.fn(),
      },
    });

    const rail = container.querySelector('.om-gf-rail')!;
    expect(container.querySelectorAll('button[aria-label="Remix"], button[aria-label="Share"]')).toHaveLength(2);
    expect(rail.querySelector('button[aria-label="Share"]')).not.toBeNull();
    await act(async () => rail.querySelector<HTMLButtonElement>('button[aria-label="Remix"]')!.click());
    expect(onUseGameInAgent).toHaveBeenCalledWith(artifact, sample.templatePublicationId, undefined, undefined, sample);
    expect(container.querySelector('button[aria-label="Open external"]')).toBeNull();

    expect(container.querySelector('button[aria-label="Browser options"]')).toBeNull();
    expect(container.querySelector('.om-sa-game-studio-center button[aria-label="Surprise me"]')).toBeNull();
    expect(rail.querySelector('.om-gf-nav-group button[aria-label="Surprise me"]')).not.toBeNull();
    expect(container.querySelector('.om-sa-game-studio-actions button[aria-label="Close viewer"]')).not.toBeNull();

    const more = rail.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    const menuItem = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.om-gf-more-menu [role="menuitem"]')]
      .find(item => item.textContent === label);

    await act(async () => more.click());
    const openExternal = menuItem('Open external');
    expect(openExternal).toBeDefined();
    await act(async () => openExternal!.click());
    expect(open).toHaveBeenCalledWith(`/motion-api/games/${encodeURIComponent(sample.id)}/play/index.html`, '_blank', 'noopener,noreferrer');

    await act(async () => more.click());
    const openStudio = menuItem('Open in Game Studio');
    expect(openStudio).toBeDefined();
    await act(async () => openStudio!.click());
    expect(onOpenInGameStudio).toHaveBeenCalledExactlyOnceWith(sample.id);
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  it.each(['signed-in', 'signed-out'] as const)('threads %s account state through GameProjectArtifactView into GameFeedStage remix nudges', async state => {
    const sample = bundledGames[0];
    const bridge: GameFeedPaneBridge = {
      currentGame: sample,
      canGoPrevious: false,
      totalPoolCount: 10,
      transitionDirection: null,
      cycledNotice: false,
      onNextGame: vi.fn(),
      onPreviousGame: vi.fn(),
      onSurpriseMe: vi.fn(),
    };
    const artifact: SuperAgentArtifact = {
      id: `game:${sample.id}`,
      kind: 'game-project',
      projectId: sample.id,
      title: sample.title,
      url: `/motion-api/games/${sample.id}/play/index.html`,
      createdAt: 1000,
      updatedAt: 1000,
      presentedAt: 1000,
    };

    // Iframe navigation uses the child window's fetch independently of Studio's API mock.
    const { fetch: frameFetch } = (window as unknown as import('happy-dom').Window).happyDOM.settings;
    const originalInterceptor = frameFetch.interceptor;
    frameFetch.interceptor = {
      beforeAsyncRequest: async ({ request, window: frame }) => {
        if (new URL(request.url).pathname.endsWith(`/games/${sample.id}/play/index.html`)) {
          return new frame.Response('<!doctype html><title>Game preview</title>', { headers: { 'Content-Type': 'text/html' } });
        }
      },
    };
    try {
      vi.mocked(globalThis.fetch).mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/settings/account')) {
          return Response.json({ state, email: state === 'signed-in' ? 'player@example.com' : undefined });
        }
        return new Response(JSON.stringify({ games: [sample] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      setMotionSignedIn(undefined);
      await renderViewer([artifact], artifact.id, { gameFeed: bridge, onUseGameInAgent: vi.fn() });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      const iframe = container.querySelector<HTMLIFrameElement>(`iframe[title="${sample.title}"]`)!;
      expect(iframe).not.toBeNull();
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', {
          source: iframe.contentWindow,
          data: { type: 'opengame:startup', state: 'ready' },
        }));
        iframe.dispatchEvent(new Event('load'));
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(FEED_HIGH_INTENT_PLAY_MS + 100);
        await Promise.resolve();
      });
      const dotLabels = [...container.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')]
        .map(dot => dot.getAttribute('aria-label'));
      const signedIn = state === 'signed-in';
      expect(dotLabels).toContain(signedIn ? '1-Click Remix' : '1-Click Remix & Sign In');
      expect(dotLabels).not.toContain(signedIn ? '1-Click Remix & Sign In' : '1-Click Remix');
    } finally {
      frameFetch.interceptor = originalInterceptor;
      setMotionSignedIn(undefined);
    }
  });
});

describe('ArtifactBrowserPane Game Studio mode', () => {
  const MY_GAME: SuperAgentArtifact = {
    id: 'game:my-custom-game',
    kind: 'game-project',
    projectId: 'my-custom-game',
    title: 'My Custom Game',
    url: '/motion-api/games/my-custom-game/play/index.html',
    createdAt: 1002,
    updatedAt: 1002,
    presentedAt: 1002,
  };
  const WEB_REF_ARTIFACT: SuperAgentArtifact = {
    id: 'web:ref-1',
    kind: 'web',
    title: 'Game Design Ref',
    url: 'https://example.com/docs',
    createdAt: 1003,
    updatedAt: 1003,
  };

  it('keeps Preview and Code as tabs and opens Publish from the toolbar action', async () => {
    await renderViewer([MY_GAME], MY_GAME.id, { studioMode: 'game' });

    const viewer = container.querySelector('.om-sa-viewer')!;
    expect(viewer.getAttribute('data-studio-mode')).toBe('game');
    expect(viewer.querySelector('.om-sa-viewer-tabs-bar')).toBeNull();
    expect(viewer.querySelector('.om-sa-game-studio-bar')).not.toBeNull();

    const tabs = [...viewer.querySelectorAll<HTMLButtonElement>('.om-sa-game-studio-tabs [role="tab"]')];
    expect(tabs.map(tab => tab.dataset.tabId)).toEqual(['preview', 'code']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(GAME_STUDIO_TAB_REGISTRY.some(item => item.id === 'cloud' && item.enabled === false)).toBe(true);

    const publishAction = viewer.querySelector<HTMLButtonElement>('.om-sa-game-studio-actions button[aria-label="Publish"]')!;
    expect(viewer.querySelectorAll('[aria-label="Publish"]')).toHaveLength(1);
    await act(async () => publishAction.click());
    expect(publishAction.getAttribute('aria-pressed')).toBe('true');
    const stage = viewer.querySelector('.om-sa-viewer-stage')!;
    expect(stage.getAttribute('data-publish-studio')).toBe('true');
    const publishPanel = viewer.querySelector('aside[aria-label="Publish panel"]');
    expect(publishPanel?.getAttribute('data-presentation')).toBe('studio');

    // Switching back to Preview closes the full-stage publish view
    const previewTab = tabs.find(tab => tab.dataset.tabId === 'preview')!;
    await act(async () => previewTab.click());
    expect(stage.getAttribute('data-publish-studio')).toBeNull();
    expect(viewer.querySelector('aside[aria-label="Publish panel"]')).toBeNull();

    expect(publishAction.getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps runtime errors available after noisy logs and resets them with the game preview', async () => {
    const onAttachBrowserAnnotation = vi.fn();
    const viewer = await renderViewer([MY_GAME, LOCAL_GAME], MY_GAME.id, {
      studioMode: 'game',
      onAttachBrowserAnnotation,
    });
    const report = (level: 'log' | 'error' | 'network', text: string) => {
      const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="My Custom Game"]')!;
      const token = new URL(iframe.src, window.location.href).searchParams.get('omBridge');
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'om:preview-console', token, level, text },
      }));
    };
    const errorButton = () => container.querySelector<HTMLButtonElement>('.om-sa-game-runtime-errors');
    const drawer = () => container.querySelector('.om-sa-console-drawer')!;

    await act(async () => {
      report('error', 'Game scene failed');
      report('network', 'Asset request failed');
      for (let i = 0; i < 85; i++) report('log', `Ordinary log ${i}`);
    });
    expect(errorButton()?.getAttribute('aria-label')).toBe('2 runtime errors');

    await act(async () => errorButton()!.click());
    expect(drawer().querySelector('.om-sa-console-badge')?.textContent).toBe('2');
    expect([...drawer().querySelectorAll('.om-sa-console-text')].map(row => row.textContent))
      .toEqual(['Game scene failed', 'Asset request failed']);
    await act(async () => drawer().querySelector<HTMLButtonElement>('.om-sa-console-fix-btn')!.click());
    expect(onAttachBrowserAnnotation).toHaveBeenCalledWith(expect.objectContaining({
      annotation: expect.objectContaining({
        consoleErrors: [expect.stringContaining('Game scene failed'), expect.stringContaining('Asset request failed')],
      }),
    }), true, 'chat-game-1');

    const clear = [...drawer().querySelectorAll('button')].find(button => button.textContent === 'Clear')!;
    await act(async () => clear.click());
    expect(errorButton()).toBeNull();
    expect(drawer().querySelectorAll('.om-sa-console-row')).toHaveLength(0);

    await act(async () => {
      for (let i = 0; i < 85; i++) report('error', `Runtime failure ${i}`);
    });
    expect(errorButton()?.getAttribute('aria-label')).toBe('85 runtime errors');
    expect(drawer().querySelectorAll('.om-sa-console-row')).toHaveLength(80);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!.click());
    expect(errorButton()).toBeNull();

    await act(async () => report('error', 'Error before switching games'));
    expect(errorButton()?.getAttribute('aria-label')).toBe('1 runtime error');
    await viewer.selectTab(LOCAL_GAME.id);
    expect(errorButton()).toBeNull();
    await viewer.selectTab(MY_GAME.id);
    expect(errorButton()?.getAttribute('aria-label')).toBe('1 runtime error');
  });

  it('keeps a ready trailer accessible from the viewer menu', async () => {
    const trailerUrl = '/motion-api/games/my-custom-game/trailer.mp4';
    vi.mocked(globalThis.fetch).mockImplementation(async () => Response.json({
      games: [{ id: 'my-custom-game', title: 'My Custom Game', source: 'mine', status: 'ready', genre: 'casual', playUrl: MY_GAME.url, trailer: { status: 'ready', videoUrl: trailerUrl } }],
    }));
    await renderViewer([MY_GAME], MY_GAME.id, { studioMode: 'game' });

    const menu = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => menu.click());
    const trailer = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
      .find(item => item.textContent === 'Trailer')!;
    await act(async () => trailer.click());
    expect(container.querySelector('video')?.getAttribute('src')).toBe(trailerUrl);

    const previewTab = container.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Preview"]')!;
    await act(async () => previewTab.click());
    expect(container.querySelector('video')).toBeNull();
    expect(previewTab.getAttribute('aria-selected')).toBe('true');
  });

  it.each([
    { name: 'a template remix that ships cover.webp', cover: 'cover.webp', src: '/motion-api/games/my-custom-game/play/cover.webp' },
    { name: 'a game without a cover', cover: null, src: null },
  ])('shows the real cover or the placeholder in the Publish panel for $name', async ({ cover, src }) => {
    vi.mocked(globalThis.fetch).mockImplementation(async () => Response.json({
      games: [{ id: 'my-custom-game', title: 'My Custom Game', source: 'mine', status: 'draft', genre: 'platformer', cover, playUrl: '/api/games/my-custom-game/play/index.html' }],
    }));
    await renderViewer([MY_GAME], MY_GAME.id, { studioMode: 'game' });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const publishAction = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-actions button[aria-label="Publish"]')!;
    await act(async () => publishAction.click());

    const hero = container.querySelector('aside[aria-label="Publish panel"] .om-gp-hero')!;
    expect(hero).not.toBeNull();
    expect(hero.querySelector('img')?.getAttribute('src') ?? null).toBe(src);
    expect(Boolean(hero.querySelector('.om-gp-hero-placeholder'))).toBe(src === null);
    expect(container.innerHTML).not.toContain('/play/assets/cover.png');

    // A cover that fails to load falls back to the placeholder instead of a broken image.
    const img = hero.querySelector('img');
    if (img) {
      await act(async () => { img.dispatchEvent(new Event('error')); });
      expect(hero.querySelector('img')).toBeNull();
      expect(hero.querySelector('.om-gp-hero-placeholder')).not.toBeNull();
    }
  });

  it('integrates browser URL navigation, multi-tab switching, and web history controls inside Preview mode', async () => {
    const onOpenWebUrl = vi.fn();
    const onCloseTab = vi.fn();
    await renderViewer([MY_GAME, WEB_REF_ARTIFACT], MY_GAME.id, {
      studioMode: 'game',
      onOpenWebUrl,
      onCloseTab,
    });

    const viewer = container.querySelector('.om-sa-viewer')!;
    // Back and Forward are web controls, and Reload sits beside the Game Studio tabs.
    expect(viewer.querySelector('.om-sa-game-browser-bar button[aria-label="Back"]')).toBeNull();
    expect(viewer.querySelector('.om-sa-game-browser-bar button[aria-label="Reload"]')).toBeNull();
    expect(viewer.querySelector('.om-sa-game-studio-views button[aria-label="Reload"]')).not.toBeNull();

    const switcher = viewer.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
    expect(switcher.textContent).toContain('My Custom Game');
    expect(switcher.querySelector('.om-sa-game-target-icon')).toBeNull();
    expect(switcher.querySelector('.om-sa-device-caret')).not.toBeNull();
    expect(switcher.querySelector('.om-sa-game-tab-count')?.textContent).toBe('2');

    await act(async () => switcher.click());
    const popover = document.querySelector('.om-sa-game-switcher-popover')!;
    expect(popover).not.toBeNull();

    // Switch to the open web reference tab
    const tabOptions = [...popover.querySelectorAll<HTMLButtonElement>('.om-sa-game-tab-select')];
    expect(tabOptions).toHaveLength(2);
    await act(async () => tabOptions[1].click());

    // Now on the web tab, Back/Forward browser controls appear inside the integrated capsule
    expect(switcher.querySelector('.om-sa-game-target-icon')).not.toBeNull();
    expect(viewer.querySelector('.om-sa-game-browser-bar button[aria-label="Back"]')).not.toBeNull();
    expect(viewer.querySelector('.om-sa-game-browser-bar button[aria-label="Forward"]')).not.toBeNull();
    expect(viewer.querySelector('.om-sa-game-studio-tabs [role="tab"][data-tab-id="code"]')).toBeNull();
    expect(viewer.querySelector('.om-sa-game-studio-actions button[aria-label="Publish"]')).toBeNull();

    // Open switcher again to test live tab filtering, URL navigation, and tab close
    await act(async () => switcher.click());
    const urlInput = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(urlInput.hasAttribute('data-panel-search-input')).toBe(true);
    const form = urlInput.closest('form')!;
    const setInputValue = (value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(urlInput, value);
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    };

    // Typing filters open tabs live while also offering web search / URL navigation
    await act(async () => setInputValue('Design Ref'));
    const filteredTabRows = document.querySelectorAll('.om-sa-game-switcher-popover .om-sa-game-tab-row');
    expect(filteredTabRows).toHaveLength(1);
    expect(filteredTabRows[0].textContent).toContain('Game Design Ref');

    await act(async () => setInputValue('localhost:5173'));
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onOpenWebUrl).toHaveBeenCalledWith('http://localhost:5173');

    await act(async () => switcher.click());
    expect(switcher.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.om-sa-game-switcher-popover')).not.toBeNull();
    // Clicking into an iframe blurs the parent window and dismisses the switcher popover
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      vi.runAllTimers();
    });
    expect(switcher.getAttribute('aria-expanded')).toBe('false');

    await act(async () => switcher.click());
    const closeBtn = document.querySelector<HTMLButtonElement>('.om-sa-game-tab-close')!;
    await act(async () => closeBtn.click());
    expect(onCloseTab).toHaveBeenCalledWith(MY_GAME.id);
  });

  it('keeps Preview and viewport presets for external games without a Code tab or Publish action', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await renderViewer([EXTERNAL_TENNIS], EXTERNAL_TENNIS.id, { studioMode: 'game' });

    const viewer = container.querySelector('.om-sa-viewer')!;
    const tabs = [...viewer.querySelectorAll<HTMLButtonElement>('.om-sa-game-studio-tabs [role="tab"]')];
    expect(tabs.map(tab => tab.dataset.tabId)).toEqual(['preview']);
    expect(viewer.querySelector('.om-sa-game-studio-actions button[aria-label="Publish"]')).toBeNull();
    expect(viewer.querySelector('button[aria-label="Viewport presets"]')).not.toBeNull();
    expect(viewer.querySelector('.om-sa-game-studio-bar button[aria-label="Open external"]')).toBeNull();
    const more = viewer.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => more.click());
    const openExternal = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-browser-menu [role="menuitem"]')]
      .find(item => item.textContent === 'Open external');
    expect(openExternal).toBeDefined();
    await act(async () => openExternal!.click());
    expect(open).toHaveBeenCalledExactlyOnceWith(EXTERNAL_TENNIS.url, '_blank', 'noopener,noreferrer');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    // External cross-origin games cannot be injected, so the root-level audio button is omitted
    expect(viewer.querySelector('.om-sa-game-audio-btn')).toBeNull();
  });

  it('controls local game audio at the root level via mute toggle and iframe postMessage handshake', async () => {
    await renderViewer([MY_GAME], MY_GAME.id, { studioMode: 'game' });

    const viewer = container.querySelector('.om-sa-viewer')!;
    const iframe = viewer.querySelector<HTMLIFrameElement>('iframe[title="My Custom Game"]')!;
    const postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');

    const reload = viewer.querySelector<HTMLButtonElement>('.om-sa-game-studio-views button[aria-label="Reload"]')!;
    const muteBtn = viewer.querySelector<HTMLButtonElement>('.om-sa-game-studio-views .om-sa-game-audio-btn')!;
    expect(muteBtn).not.toBeNull();
    expect(reload.parentElement?.nextElementSibling).toBe(muteBtn);
    expect(viewer.querySelector('.om-sa-viewer-stage-body .om-sa-game-audio-btn')).toBeNull();
    expect(muteBtn.getAttribute('aria-pressed')).toBe('false');

    await act(async () => muteBtn.click());
    expect(muteBtn.getAttribute('aria-pressed')).toBe('true');
    expect(muteBtn.hasAttribute('data-muted')).toBe(true);
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'om:preview-audio', token: expect.any(String), muted: true, volume: 0.7 }),
      '*',
    );

    postSpy.mockClear();
    // When the injected audio guard signals ready, parent immediately re-syncs muted state
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'om:audio-guard-ready' },
      }));
    });
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'om:preview-audio', token: expect.any(String), muted: true, volume: 0.7 }),
      '*',
    );
  });

  it('reconciles Game Studio active tab to Preview when switching from game Code view to a web artifact', async () => {
    const webArtifact: SuperAgentArtifact = {
      id: 'web:docs',
      kind: 'web',
      title: 'Example Docs',
      url: 'https://example.com',
      updatedAt: 101,
    };
    const { selectTab } = await renderViewer([MY_GAME, webArtifact], MY_GAME.id, { studioMode: 'game' });

    const codeTab = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-tab[data-tab-id="code"]')!;
    expect(codeTab).not.toBeNull();
    await act(async () => codeTab.click());
    expect(codeTab.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('.om-sa-game-browser-bar')).toBeNull();

    // Switching to a web artifact (no Code view) in the same mounted viewer must fall back to Preview so the browser bar stays visible
    await selectTab(webArtifact.id);

    const previewTab = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-tab[data-tab-id="preview"]')!;
    expect(previewTab.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('.om-sa-game-browser-bar')).not.toBeNull();
  });

  it('closes an open Publish panel when pendingCodeFile targets the active local game', async () => {
    const baseOpts = { studioMode: 'game' as const };
    const { rerenderOptions } = await renderViewer([MY_GAME], MY_GAME.id, baseOpts);

    const publishAction = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-actions button[aria-label="Publish"]')!;
    await act(async () => publishAction.click());
    expect(container.querySelector('aside[aria-label="Publish panel"]')).not.toBeNull();

    await rerenderOptions({
      ...baseOpts,
      pendingCodeFile: { artifactId: MY_GAME.id, filePath: 'src/main.ts', seq: 1 },
    });

    const codeTab = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-tab[data-tab-id="code"]')!;
    expect(container.querySelector('aside[aria-label="Publish panel"]')).toBeNull();
    expect(codeTab.getAttribute('aria-selected')).toBe('true');
  });

  it('focuses the New Tab search input when clicking the Browser shortcut in Game Studio mode', async () => {
    await renderViewer([MY_GAME], NEW_VIEWER_TAB_ID, { studioMode: 'game' });

    const newTabInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
    const browserShortcut = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-shortcut-item')]
      .find(button => button.textContent?.includes('Browser'))!;
    expect(newTabInput).not.toBeNull();
    expect(browserShortcut).not.toBeNull();

    await act(async () => browserShortcut.click());
    expect(document.activeElement).toBe(newTabInput);
  });

  it('restores the switcher address draft when dismissed without submitting', async () => {
    await renderViewer([MY_GAME], MY_GAME.id, { studioMode: 'game' });

    const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
    await act(async () => switcher.click());

    const input = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(input.value).toBe('My Custom Game');

    const clearBtn = document.querySelector<HTMLButtonElement>('.om-sa-game-url-clear')!;
    await act(async () => clearBtn.click());
    expect(input.value).toBe('');

    // Dismiss switcher without submitting via blur -> closes cleanly and resets draft on reopen
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      vi.runAllTimers();
    });
    expect(switcher.getAttribute('aria-expanded')).toBe('false');

    // Reopening restores the active artifact display name instead of staying cleared
    await act(async () => switcher.click());
    const reopenedInput = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(reopenedInput.value).toBe('My Custom Game');
  });

  it('navigates an open web tab back to its original URL after in-page subpage navigation', async () => {
    const onOpenWebUrl = vi.fn();
    await renderViewer([WEB_REF_ARTIFACT], WEB_REF_ARTIFACT.id, {
      studioMode: 'game',
      onOpenWebUrl,
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Simulate clicking a link inside Puppeteer to navigate away to a subpage
    const mockBrowser = container.querySelector<HTMLElement>('[data-testid="mock-web-browser"]')!;
    expect(mockBrowser).not.toBeNull();
    await act(async () => mockBrowser.click());
    webCommandSpy.mockClear();

    // Resubmit the tab's original base URL -> navigates the Puppeteer tab instead of calling onOpenWebUrl as a no-op focus
    const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
    await act(async () => switcher.click());
    const input = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(input.value).toBe('https://example.com/docs/subpage');

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'https://example.com/docs');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(webCommandSpy).toHaveBeenCalledWith('navigate', 'https://example.com/docs');
    expect(onOpenWebUrl).not.toHaveBeenCalled();
  });

  it('keeps local preview web tabs on standalone preview browser endpoints after chatId changes and uploads standalone screenshots', async () => {
    const uploadedTargets: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/preview-annotations/') && init?.method === 'POST') {
        uploadedTargets.push(url);
        return Response.json({
          id: 'shot-standalone-1',
          screenshotUrl: '/cloud-api/super-agent/preview-annotations/preview-session-1/shot-standalone-1.png',
          screenshotPath: '/tmp/preview-session-1/shot-standalone-1.png',
        });
      }
      return Response.json({ games: [] });
    });

    const onAttachBrowserAnnotation = vi.fn();
    const localIds = new Set([WEB_REF_ARTIFACT.id]);
    const { rerenderOptions } = await renderViewer([WEB_REF_ARTIFACT], WEB_REF_ARTIFACT.id, {
      studioMode: 'game',
      chatId: null,
      localPreviewArtifactIds: localIds,
      onAttachBrowserAnnotation,
    });
    await act(async () => {
      await Promise.resolve();
    });

    const endpointBefore = container.querySelector('[data-testid="mock-web-browser"]')?.getAttribute('data-endpoint');
    expect(endpointBefore).toBe('/cloud-api/super-agent/browser/preview-session-1/web-ref-1');

    // Capture screenshot before a chat exists -> uses standalone /preview-annotations/:sessionId
    const captureBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Capture screenshot to chat"]')!;
    expect(captureBtn).not.toBeNull();
    await act(async () => {
      captureBtn.click();
      await Promise.resolve();
    });
    expect(uploadedTargets).toEqual(['/cloud-api/super-agent/preview-annotations/preview-session-1']);
    expect(onAttachBrowserAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'browser-annotation',
        previewUrl: '/cloud-api/super-agent/preview-annotations/preview-session-1/shot-standalone-1.png',
      }),
      false,
      null,
    );

    // Transition chatId from null -> real UUID while local preview web tab stays open
    await rerenderOptions({
      studioMode: 'game',
      chatId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      localPreviewArtifactIds: localIds,
      onAttachBrowserAnnotation,
    });
    const endpointAfter = container.querySelector('[data-testid="mock-web-browser"]')?.getAttribute('data-endpoint');
    expect(endpointAfter).toBe('/cloud-api/super-agent/browser/preview-session-1/web-ref-1');
  });

  it('shows the address input on web and new tabs without repeating the active Motion project name', async () => {
    const motion: SuperAgentArtifact = {
      id: 'motion:m1', kind: 'motion-project', projectId: 'm1', title: 'Intro Trailer', updatedAt: 1005,
    };
    const { selectTab } = await renderViewer([motion, WEB_REF_ARTIFACT], motion.id);
    const address = () => container.querySelector<HTMLInputElement>('.om-sa-address-form input');
    const expectSharedToolbar = () => {
      const editor = container.querySelector('[data-testid="mock-motion-view"]')!;
      expect(container.querySelector('.om-sa-viewer-toolbar')).toBeNull();
      expect(editor.querySelector('button[aria-label="Attach selection"]')).toBeNull();
      expect(editor.querySelector('button[aria-label="Capture frame"]')).toBeNull();
      expect(editor.querySelector('[data-testid="motion-share-slot"] button[aria-label="Share"]')).not.toBeNull();
      for (const action of ['Reload', 'Browser options']) {
        expect(editor.querySelector(`button[aria-label="${action}"]`)).not.toBeNull();
      }
      expect(address()).toBeNull();
    };
    expectSharedToolbar();
    await selectTab(WEB_REF_ARTIFACT.id);
    expect(address()?.value).toBe(WEB_REF_ARTIFACT.url);
    await selectTab(NEW_VIEWER_TAB_ID);
    expect(address()?.value).toBe('');
    await selectTab(motion.id);
    expectSharedToolbar();
  });

  it('captures a Motion frame only from More and closes the menu', async () => {
    const motion: SuperAgentArtifact = {
      id: 'motion:m1', kind: 'motion-project', projectId: 'm1', title: 'Intro Trailer', updatedAt: 1005,
    };
    await renderViewer([motion], motion.id);
    const more = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => more.click());
    const capture = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-browser-menu [role="menuitem"]')]
      .filter(button => button.textContent === 'Capture frame');
    expect(capture).toHaveLength(1);
    await act(async () => capture[0].click());
    expect(captureMotionFrame).toHaveBeenCalledTimes(1);
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens Motion version history from More with a persistent anchor and closes the menu', async () => {
    const motion: SuperAgentArtifact = {
      id: 'motion:m1', kind: 'motion-project', projectId: 'm1', title: 'Intro Trailer', updatedAt: 1005,
    };
    await renderViewer([motion, WEB_REF_ARTIFACT], motion.id);
    const more = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => more.click());
    const entries = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-browser-menu [role="menuitem"]')];
    const history = entries.filter(item => item.textContent === 'Version history');
    expect(history).toHaveLength(1);
    expect(history[0].getAttribute('aria-haspopup')).toBe('dialog');
    await act(async () => history[0].click());
    expect(openMotionHistory).toHaveBeenCalledExactlyOnceWith(more);
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps Motion layout presets in More and applies the choice to the embedded editor', async () => {
    const motion: SuperAgentArtifact = {
      id: 'motion:m1', kind: 'motion-project', projectId: 'm1', title: 'Intro Trailer', updatedAt: 1005,
    };
    await renderViewer([motion], motion.id);
    const more = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => more.click());
    const menu = document.querySelector<HTMLElement>('.om-sa-browser-menu')!;
    expect(menu.textContent).toContain('Panels and layout');
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(options.map(option => option.textContent)).toEqual(['Fit timeline to content', 'Focus preview', 'Restore default layout']);
    expect(options.map(option => option.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    await act(async () => options[1].click());
    expect(selectMotionPreset).toHaveBeenCalledWith('preview');
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  it('exposes Motion project toolbar actions cleanly and dismisses open topbar popovers on tab switch', async () => {
    const motionArtifact: SuperAgentArtifact = {
      id: 'motion:m1',
      kind: 'motion-project',
      projectId: 'm1',
      title: 'Intro Trailer',
      updatedAt: 1005,
    };
    const { selectTab } = await renderViewer([MY_GAME, motionArtifact], MY_GAME.id, { studioMode: 'game' });

    const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
    await act(async () => switcher.click());
    expect(switcher.getAttribute('aria-expanded')).toBe('true');

    await selectTab(motionArtifact.id);
    expect(switcher.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-testid="mock-motion-view"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Capture frame"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Browser options"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Attach selection"]')).toBeNull();
  });

  it('reloads the current page on unchanged address submit and opens a search tab for new non-URL queries', async () => {
    const onOpenWebUrl = vi.fn();
    await renderViewer([EXTERNAL_TENNIS, WEB_REF_ARTIFACT], EXTERNAL_TENNIS.id, {
      studioMode: 'game',
      onOpenWebUrl,
    });

    const iframeBefore = container.querySelector<HTMLIFrameElement>('iframe[title="Tennis (Go Wild)"]')!;
    expect(iframeBefore).not.toBeNull();

    // 1. Submitting unchanged external game host reloads only the current preview iframe without opening a web tab
    const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
    await act(async () => switcher.click());
    const input = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(input.value).toBe('tennis.sixfingerpunch.com');
    await act(async () => {
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onOpenWebUrl).not.toHaveBeenCalled();
    const iframeAfter = container.querySelector<HTMLIFrameElement>('iframe[title="Tennis (Go Wild)"]')!;
    expect(iframeAfter).not.toBe(iframeBefore);

    // 2. Typing new non-URL search text (including version-like strings) opens a new search-engine tab
    await act(async () => switcher.click());
    const input2 = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input2, 'v1.2 pixel game');
      input2.dispatchEvent(new Event('input', { bubbles: true }));
      input2.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onOpenWebUrl).toHaveBeenCalledWith('https://www.bing.com/search?q=v1.2%20pixel%20game');

    onOpenWebUrl.mockClear();
    await act(async () => switcher.click());
    const input3 = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input3, 'v1.2');
      input3.dispatchEvent(new Event('input', { bubbles: true }));
      input3.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onOpenWebUrl).toHaveBeenCalledWith('https://www.bing.com/search?q=v1.2');
  });

  it('reloads an active web tab via browser command when submitting its unchanged URL', async () => {
    const onOpenWebUrl = vi.fn();
    await renderViewer([WEB_REF_ARTIFACT], WEB_REF_ARTIFACT.id, {
      studioMode: 'game',
      onOpenWebUrl,
    });
    await act(async () => {
      await Promise.resolve();
    });
    webCommandSpy.mockClear();

    const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
    await act(async () => switcher.click());
    const input = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(input.value).toBe('https://example.com/docs');

    await act(async () => {
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(webCommandSpy).toHaveBeenCalledWith('reload', undefined);
    expect(onOpenWebUrl).not.toHaveBeenCalled();

    // Case-sensitive path changes must navigate instead of treating the URL as unchanged
    webCommandSpy.mockClear();
    await act(async () => switcher.click());
    const caseInput = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(caseInput, 'https://example.com/Docs');
      caseInput.dispatchEvent(new Event('input', { bubbles: true }));
      caseInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(webCommandSpy).not.toHaveBeenCalled();
    expect(onOpenWebUrl).toHaveBeenCalledWith('https://example.com/Docs');

    // On a subpage, cosmetic scheme/host case or trailing slash differences reload the subpage instead of opening a duplicate tab
    onOpenWebUrl.mockClear();
    const mockBrowser = container.querySelector<HTMLElement>('[data-testid="mock-web-browser"]')!;
    await act(async () => mockBrowser.click());
    await act(async () => switcher.click());
    const subpageInput = document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')!;
    expect(subpageInput.value).toBe('https://example.com/docs/subpage');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(subpageInput, 'HTTPS://EXAMPLE.COM/docs/subpage/');
      subpageInput.dispatchEvent(new Event('input', { bubbles: true }));
      subpageInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(webCommandSpy).toHaveBeenCalledWith('reload', undefined);
    expect(onOpenWebUrl).not.toHaveBeenCalled();
  });

  it('shows the waiting stage while building and the stopped card once the turn ends without a playable build', async () => {
    const halfBuilt = {
      id: 'half-built',
      title: 'Half Built',
      status: 'building',
      source: 'mine',
      genre: 'casual',
      orientation: 'landscape',
      playUrl: '/api/games/half-built/play/index.html',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };
    let resolveMetadata!: (response: Response) => void;
    const metadata = new Promise<Response>(resolve => { resolveMetadata = resolve; });
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (url.includes('/handoff')) return Response.json({ agentInstruction: 'continue half-built' });
      if (url.includes('/games/half-built')) return metadata;
      return Response.json({ games: [halfBuilt] });
    });
    const building: SuperAgentArtifact = {
      id: 'game:half-built',
      kind: 'game-project',
      projectId: 'half-built',
      title: 'Half Built',
      url: '/motion-api/games/half-built/play/index.html',
      revision: '2026-12-01T10:00:00.000Z',
      buildPhase: 'building',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const onPlayWhileBuilding = vi.fn();
    const gameFeed: GameFeedPaneBridge = {
      currentGame: bundledGames[0],
      canGoPrevious: false,
      totalPoolCount: 1,
      transitionDirection: null,
      cycledNotice: false,
      onNextGame: vi.fn(),
      onPreviousGame: vi.fn(),
      onSurpriseMe: vi.fn(),
    };
    const options = { studioMode: 'game' as const, gameFeed, onPlayWhileBuilding };
    const { rerenderOptions } = await renderViewer([building], building.id, { ...options, chatRunning: true });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('.om-sa-build-wait-track')).not.toBeNull();
    expect(container.querySelector('[data-browser-game-surprise]')).toBeNull();
    const playWhileWaiting = container.querySelector<HTMLButtonElement>('.om-sa-build-wait-play')!;
    await act(async () => playWhileWaiting.click());
    expect(onPlayWhileBuilding).toHaveBeenCalledWith(building, 'play');
    await act(async () => resolveMetadata(Response.json(halfBuilt)));

    await rerenderOptions({ ...options, chatRunning: false }, [building]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('.om-sa-build-wait-track')).toBeNull();
    expect(container.querySelector('[data-browser-game-surprise]')).toBeNull();
    expect(container.querySelector('iframe[title="Half Built"]')).toBeNull();
    expect(container.textContent).toContain('The Agent stopped before finishing this game.');
    // OPEND-6782: an unfinished game offers neither Publish nor Share.
    expect(container.querySelector('.om-sa-share-trigger')).toBeNull();
  });

  it('OPEND-5975: unlocks early playable preview during building, auto-updates while untouched, and defers reload to topbar pill + toast after user interaction', async () => {
    const onNotify = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/games/duck-dash')) {
        return new Response(JSON.stringify({
          id: 'duck-dash',
          title: 'Duck Dash',
          status: 'building',
          source: 'mine',
          genre: 'arcade',
          orientation: 'landscape',
          playUrl: '/api/games/duck-dash/play/index.html',
          updatedAt: '2026-11-30T10:00:00.000Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ games: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const gameV1: SuperAgentArtifact = {
      id: 'game:duck-dash',
      kind: 'game-project',
      projectId: 'duck-dash',
      title: 'Duck Dash',
      url: '/motion-api/games/duck-dash/play/index.html',
      revision: '2026-11-30T10:00:00.000Z',
      buildPhase: 'playable_preview',
      playableRevision: 'fp-v1',
      createdAt: 1000,
      updatedAt: 1000,
      presentedAt: 1000,
    };

    const { rerenderOptions } = await renderViewer([gameV1], gameV1.id, {
      studioMode: 'game',
      chatRunning: true,
      onNotify,
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1. Early playable preview unlocks iframe immediately even while game status === 'building' and chat is running.
    const iframeV1 = container.querySelector<HTMLIFrameElement>('iframe[title="Duck Dash"]');
    expect(iframeV1).toBeTruthy();
    expect(iframeV1?.getAttribute('src')).toContain('rev=fp-v1');
    expect(container.querySelector('.om-sa-game-building')).toBeNull();
    const optimizingPill = container.querySelector('.om-sa-game-update-pill[data-state="optimizing"]');
    expect(optimizingPill?.textContent).toContain('Optimizing in background…');

    // 2. While user has NOT interacted yet, a newer playableRevision updates silently without showing the refresh CTA.
    const gameV2: SuperAgentArtifact = {
      ...gameV1,
      revision: '2026-11-30T10:01:00.000Z',
      playableRevision: 'fp-v2',
      updatedAt: 2000,
    };
    await rerenderOptions({ studioMode: 'game', chatRunning: true, onNotify }, [gameV2]);
    const iframeV2 = container.querySelector<HTMLIFrameElement>('iframe[title="Duck Dash"]');
    expect(iframeV2?.getAttribute('src')).toContain('rev=fp-v2');
    expect(container.querySelector('.om-sa-game-update-pill[data-state="ready"]')).toBeNull();

    // 3. User starts playing inside the sandboxed game iframe (reported via preview-bridge postMessage).
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframeV2!.contentWindow,
        data: { type: 'om:preview-user-interacted' },
      }));
    });

    // 4. Subsequent playableRevision + presentedAt update must NOT remount or reload the live game iframe!
    const gameV3: SuperAgentArtifact = {
      ...gameV2,
      revision: '2026-11-30T10:02:00.000Z',
      buildPhase: 'ready',
      playableRevision: 'fp-v3',
      updatedAt: 3000,
      presentedAt: 3000,
    };
    await rerenderOptions({ studioMode: 'game', chatRunning: true, onNotify }, [gameV3]);
    const iframeAfterBgUpdate = container.querySelector<HTMLIFrameElement>('iframe[title="Duck Dash"]');
    expect(iframeAfterBgUpdate).toBe(iframeV2);
    expect(iframeAfterBgUpdate?.getAttribute('src')).toContain('rev=fp-v2');

    // Topbar switches to clickable "New version ready · Refresh" pill.
    const refreshPill = container.querySelector<HTMLButtonElement>('.om-sa-game-update-pill[data-state="ready"]');
    expect(refreshPill).toBeTruthy();
    expect(refreshPill?.textContent).toContain('New version ready · Refresh');

    // 5. Turn completes while user is still playing the older preview -> fires non-layout Toast once.
    await rerenderOptions({ studioMode: 'game', chatRunning: false, onNotify }, [gameV3]);
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify.mock.calls[0]?.[0]).toContain('Final version is ready');
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Duck Dash"]')?.getAttribute('src')).toContain('rev=fp-v2');

    // 6. Clicking the refresh pill loads fp-v3 and dismisses the pill.
    await act(async () => {
      refreshPill!.click();
    });
    const iframeV3 = container.querySelector<HTMLIFrameElement>('iframe[title="Duck Dash"]');
    expect(iframeV3?.getAttribute('src')).toContain('rev=fp-v3');
    expect(container.querySelector('.om-sa-game-update-pill')).toBeNull();
  });

  it('renders GameBuildWaitStage immediately while game metadata is loading or still draft during an active Cloud Pilot build, then transitions cleanly once playable', async () => {
    let resolveLookup!: (res: Response) => void;
    const pendingLookup = new Promise<Response>(resolve => {
      resolveLookup = resolve;
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/games/cloud-draft-1')) {
        return pendingLookup;
      }
      return new Response(JSON.stringify({ games: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const buildingGame: SuperAgentArtifact = {
      id: 'game:cloud-draft-1',
      kind: 'game-project',
      title: 'Starfall Tactics',
      projectId: 'cloud-draft-1',
      scenario: 'landscape',
      url: '/motion-api/games/cloud-draft-1/play/index.html',
      revision: '100',
      buildPhase: 'building',
      createdAt: 100,
      updatedAt: 100,
    };

    const { rerenderOptions } = await renderViewer([buildingGame], buildingGame.id, {
      studioMode: 'game',
      chatRunning: true,
    });

    // 1. Before game lookup resolves (gameMeta === null), GameBuildWaitStage shows immediately without flashing an iframe.
    expect(container.querySelector('.om-sa-build-wait-track')).toBeTruthy();
    expect(container.querySelector('iframe[title="Starfall Tactics"]')).toBeNull();

    // 2. When lookup returns a mine/draft game while the Pilot turn is still running, GameBuildWaitStage stays visible.
    await act(async () => {
      resolveLookup(new Response(JSON.stringify({
        id: 'cloud-draft-1',
        title: 'Starfall Tactics',
        source: 'mine',
        status: 'draft',
        genre: 'strategy',
        orientation: 'landscape',
        playUrl: '/api/games/cloud-draft-1/play/index.html',
        updatedAt: '2026-12-09T10:00:00.000Z',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('.om-sa-build-wait-track')).toBeTruthy();
    expect(container.querySelector('iframe[title="Starfall Tactics"]')).toBeNull();

    // 3. When the turn stops without becoming playable, the build wait clears instead of spinning forever.
    await rerenderOptions({ studioMode: 'game', chatRunning: false }, [buildingGame]);
    expect(container.querySelector('.om-sa-build-wait-track')).toBeNull();

    // 4. Once playable_preview / ready arrives, the preview iframe unlocks smoothly.
    const playableGame: SuperAgentArtifact = {
      ...buildingGame,
      buildPhase: 'playable_preview',
      playableRevision: 'rev-ready-1',
      updatedAt: 200,
    };
    await rerenderOptions({ studioMode: 'game', chatRunning: true }, [playableGame]);
    expect(container.querySelector('.om-sa-build-wait-track')).toBeNull();
    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Starfall Tactics"]');
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute('src')).toContain('rev=rev-ready-1');
  });

  it('keeps uploaded clipboard PNG images visibly rendered in the file viewer across observer updates and reload (OPEND-6618)', async () => {
    const uploadId = 'd19c5eaf-d4b9-4f1c-bde7-999d0a807bbd';
    const previewUrl = `/cloud-api/super-agent/uploads/${uploadId}`;
    const clipboardPng: SuperAgentArtifact = {
      id: `file:${uploadId}`,
      kind: 'workspace-file',
      title: 'clipboard.png',
      subtitle: 'clipboard.png',
      projectId: uploadId,
      filePath: 'clipboard.png',
      rootKey: 'upload',
      sizeBytes: 310,
      mimeType: 'image/png',
      url: previewUrl,
      downloadUrl: `${previewUrl}?download=1`,
      createdAt: 1000,
      updatedAt: 1000,
    };

    const observerCallbacks: IntersectionObserverCallback[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: IntersectionObserverCallback) { observerCallbacks.push(cb); }
      observe() {}
      disconnect() {}
    });

    try {
      vi.mocked(fetch).mockImplementation(async input => {
        const url = String(input);
        if (url.includes(`/uploads/${uploadId}?format=json`)) {
          return Response.json({
            path: 'clipboard.png',
            binary: true,
            sizeBytes: 310,
            mimeType: 'image/png',
            previewUrl,
          });
        }
        return Response.json({ games: [] });
      });

      await renderViewer([clipboardPng]);

      // Header metadata shows PNG, 310 B, and download link.
      expect(container.querySelector('.om-sa-code-lang')?.textContent).toBe('PNG');
      expect(container.textContent).toContain('310 B');
      expect(container.querySelector(`a[href="${previewUrl}?download=1"], a[href="${previewUrl}"]`)).toBeTruthy();

      // Uploaded chat image must render directly in ImageArtifactView (not SpritePreview / GameAssetPreview)
      // so IntersectionObserver flips or blob revocation can never blank out the preview stage.
      const img = container.querySelector<HTMLImageElement>('.om-sa-workspace-file-body img');
      expect(img).toBeTruthy();
      expect(img?.getAttribute('src')).toBe(previewUrl);
      expect(container.querySelector('.om-game-asset-preview')).toBeNull();

      // Even if any observer fires a non-intersecting transition or reload is clicked, the image stays rendered.
      await act(async () => {
        for (const cb of observerCallbacks) {
          cb([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
        }
      });
      expect(container.querySelector<HTMLImageElement>('.om-sa-workspace-file-body img')?.getAttribute('src')).toBe(previewUrl);

      const reloadButton = container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]');
      expect(reloadButton).toBeTruthy();
      await act(async () => {
        reloadButton!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector<HTMLImageElement>('.om-sa-workspace-file-body img')?.getAttribute('src')).toBe(previewUrl);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([...browserUAs, { client: 'Electron', ua: electronUA }])('downloads a Motion export from the menu in $client', async ({ client, ua }) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    setCachedCloudDisklessMode(true);
    try {
      await renderViewer([{ id: 'e', kind: 'motion-export', jobId: 'one', title: 'Film', createdAt: 1, updatedAt: 1 }], 'e');
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!.click());
      const link = document.querySelector<HTMLAnchorElement>('.om-sa-browser-menu a[download]')!;
      const stream = client === 'Electron';
      const url = '/motion-api/exports/one/download' + (stream ? '?delivery=stream' : '');
      expect(link.getAttribute('href')).toBe(url);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      await act(async () => { link.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(stream);
      if (stream) {
        expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'HEAD' }));
        expect(click.mock.instances[0].getAttribute('href')).toBe(url);
      } else {
        expect(fetch).not.toHaveBeenCalledWith(url, expect.anything());
      }
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('downloads a file opened from a chat path link under its own file name (OPEND-6755)', async () => {
    const previewUrl = '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fpixel_tree.jpg&raw=1';
    const linked: SuperAgentArtifact = {
      id: 'file:ref:/workspace/projects/_outputs/assets/pixel_tree.jpg',
      kind: 'workspace-file',
      title: 'assets/pixel_tree.jpg',
      filePath: '/workspace/projects/_outputs/assets/pixel_tree.jpg',
      createdAt: 1,
      updatedAt: 1,
    };
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes('/file-content?')) {
        return Response.json({ path: 'assets/pixel_tree.jpg', binary: true, sizeBytes: 115229, mimeType: 'image/jpeg', previewUrl });
      }
      return Response.json({ games: [] });
    });

    await renderViewer([linked]);

    const download = container.querySelector<HTMLAnchorElement>('a[aria-label="Download"]');
    expect(download?.getAttribute('href')).toBe(previewUrl);
    expect(download?.getAttribute('download')).toBe('pixel_tree.jpg');
  });
});

describe('SuperAgent game preview work_load_finished v2 telemetry (OPEND-6953)', () => {
  type TrackedPacket = { event_name: string; studio: string; work_type: string; trace_id?: string; properties: Record<string, unknown> };
  const CREATOR_GAME: SuperAgentArtifact = {
    id: 'game:creator-dungeon',
    kind: 'game-project',
    projectId: 'creator-dungeon',
    title: 'Creator Dungeon',
    url: '/motion-api/games/creator-dungeon/play/index.html',
    createdAt: 1002,
    updatedAt: 1002,
    presentedAt: 1002,
  };

  async function enableV2Tracking() {
    const { buildBrowserTrackingRuntimeConfig } = await import('../../../shared/tracking-runtime-config.ts');
    const { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } = await import('../motion/trackingV2');
    const packets: TrackedPacket[] = [];
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '0' });
    vi.mocked(fetch).mockImplementation(async (input, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/motion-api/tracking')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: TrackedPacket[] };
        if (Array.isArray(body.events)) packets.push(...body.events);
        return Response.json({ ok: true });
      }
      return Response.json({ games: [] });
    });
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
      posthogEnabled: true, allowlistEnabled: true,
    }));
    return {
      packets,
      workLoads: () => packets.filter(packet => packet.event_name === 'work_load_finished'),
      flush: flushTrackingV2,
      cleanup: () => {
        resetTrackingV2ForTests();
        sessionStorage.clear();
      },
    };
  }

  it('emits studio_preview work_load_finished after macrotask confirmation and lets same-tick startup failure win over iframe load', async () => {
    const tracker = await enableV2Tracking();
    try {
      await renderViewer([CREATOR_GAME]);
      const getIframe = () => container.querySelector<HTMLIFrameElement>('iframe[title="Creator Dungeon"]')!;
      const frame = getIframe();
      const frameOrigin = new URL(frame.src, window.location.href).origin;

      // Same-tick race: iframe onLoad fires alongside inline 503/404 opengame:startup='failed' postMessage.
      act(() => {
        frame.dispatchEvent(new Event('load'));
        window.dispatchEvent(new MessageEvent('message', {
          source: frame.contentWindow,
          origin: frameOrigin,
          data: { type: 'opengame:startup', state: 'failed' },
        }));
      });
      await act(async () => {
        vi.advanceTimersByTime(10);
      });
      await tracker.flush();

      expect(tracker.workLoads()).toHaveLength(1);
      const failureEvent = tracker.workLoads()[0]!;
      expect(failureEvent).toMatchObject({
        studio: 'game',
        work_type: 'game',
        properties: {
          work_id: 'creator-dungeon',
          load_scene: 'studio_preview',
          is_owner_view: true,
          outcome: 'failure',
          failure_code: 'runtime_error',
          failure_category: 'product',
        },
      });
      expect(failureEvent.trace_id).toBe(failureEvent.properties.load_id);

      // Clicking Retry increments reloadKey, creating a new load_id that settles as success after one macrotask.
      const retry = container.querySelector<HTMLButtonElement>('[data-game-failed] button')!;
      await act(async () => { retry.click(); });
      const retriedFrame = getIframe();
      expect(retriedFrame).not.toBe(frame);
      act(() => { retriedFrame.dispatchEvent(new Event('load')); });
      await tracker.flush();
      // Macrotask has not fired yet -> still only the prior failure event.
      expect(tracker.workLoads()).toHaveLength(1);

      await act(async () => { vi.advanceTimersByTime(0); });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(2);
      const successEvent = tracker.workLoads()[1]!;
      expect(successEvent).toMatchObject({
        studio: 'game',
        work_type: 'game',
        properties: {
          work_id: 'creator-dungeon',
          load_scene: 'studio_preview',
          is_owner_view: true,
          outcome: 'success',
        },
      });
      expect(successEvent.properties.load_id).not.toBe(failureEvent.properties.load_id);
      expect(successEvent.trace_id).toBe(successEvent.properties.load_id);
    } finally {
      tracker.cleanup();
    }
  });

  it('settles 120s startup loading timeout as failure(timeout/infra) and mid-load Code switch or game switch as cancelled', async () => {
    const tracker = await enableV2Tracking();
    const secondGame: SuperAgentArtifact = {
      ...CREATOR_GAME,
      id: 'game:star-dash',
      projectId: 'star-dash',
      title: 'Star Dash',
      url: '/motion-api/games/star-dash/play/index.html',
    };
    try {
      const viewer = await renderViewer([CREATOR_GAME, secondGame], CREATOR_GAME.id, { studioMode: 'game' });
      const frame1 = container.querySelector<HTMLIFrameElement>('iframe[title="Creator Dungeon"]')!;
      const origin1 = new URL(frame1.src, window.location.href).origin;

      // 120s startup timeout settles as timeout / infra.
      act(() => {
        window.dispatchEvent(new MessageEvent('message', {
          source: frame1.contentWindow,
          origin: origin1,
          data: { type: 'opengame:startup', state: 'loading' },
        }));
      });
      await act(async () => { vi.advanceTimersByTime(120_000); });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(1);
      expect(tracker.workLoads()[0]!.properties).toMatchObject({
        work_id: 'creator-dungeon',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'failure',
        failure_code: 'timeout',
        failure_category: 'infra',
      });

      // Switch to secondGame, then switch to Code mid-load -> settles cancelled for star-dash.
      await viewer.selectTab(secondGame.id);
      const codeTab = container.querySelector<HTMLButtonElement>('button[data-tab-id="code"]')!;
      await act(async () => { codeTab.click(); });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(2);
      expect(tracker.workLoads()[1]!.properties).toMatchObject({
        work_id: 'star-dash',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'cancelled',
      });

      // Return to Preview -> starts a fresh attempt that settles as success on load.
      const previewTab = container.querySelector<HTMLButtonElement>('button[data-tab-id="preview"]')!;
      await act(async () => { previewTab.click(); });
      const frame2 = container.querySelector<HTMLIFrameElement>('iframe[title="Star Dash"]')!;
      act(() => { frame2.dispatchEvent(new Event('load')); });
      await act(async () => { vi.advanceTimersByTime(0); });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(3);
      expect(tracker.workLoads()[2]!.properties).toMatchObject({
        work_id: 'star-dash',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'success',
      });
      expect(tracker.workLoads()[2]!.properties.load_id).not.toBe(tracker.workLoads()[1]!.properties.load_id);

      // Mid-load switch from Game A back to Game B must attribute cancelled to the departing game, never the incoming one.
      await viewer.selectTab(CREATOR_GAME.id);
      await viewer.selectTab(secondGame.id);
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(4);
      expect(tracker.workLoads()[3]!.properties).toMatchObject({
        work_id: 'creator-dungeon',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'cancelled',
      });
    } finally {
      tracker.cleanup();
    }
  });

  it('preserves an in-flight load across async gameMeta hydration and emits zero events in trailer mode or trialActionRail', async () => {
    const { gameApi } = await import('../motion/game/gameCatalog');
    const tracker = await enableV2Tracking();
    let resolveLookup!: (value: any) => void;
    const lookupSpy = vi.spyOn(gameApi, 'lookup').mockImplementation(
      () => new Promise(resolve => { resolveLookup = resolve; }),
    );
    try {
      // 1. Slow gameMeta hydration mid-load must not tear down the active attempt or emit cancelled.
      await renderViewer([CREATOR_GAME], CREATOR_GAME.id, { studioMode: 'game' });
      await act(async () => {
        resolveLookup({
          id: 'creator-dungeon',
          source: 'mine',
          title: 'Creator Dungeon',
          genre: 'casual',
          description: '',
          style: null,
          setting: null,
          multiplayer: false,
          maxPlayers: 1,
          status: 'ready',
          cover: null,
          playUrl: CREATOR_GAME.url,
          controls: '',
          remixOf: null,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          createdAt: '2026-12-01',
          updatedAt: '2026-12-02',
          trailer: { status: 'ready', videoUrl: '/motion-api/games/creator-dungeon/trailer.mp4' },
        });
      });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(0);

      const frame = container.querySelector<HTMLIFrameElement>('iframe[title="Creator Dungeon"]')!;
      act(() => { frame.dispatchEvent(new Event('load')); });
      await act(async () => { vi.advanceTimersByTime(0); });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(1);
      expect(tracker.workLoads()[0]!.properties).toMatchObject({
        work_id: 'creator-dungeon',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'success',
      });

      // 2. Switching to Trailer mode and unmounting must emit zero work_load_finished events.
      const optionsBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
      expect(optionsBtn).toBeTruthy();
      await act(async () => { optionsBtn.click(); });
      const trailerItem = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
        .find(btn => btn.textContent?.trim() === 'Trailer');
      expect(trailerItem).toBeTruthy();
      await act(async () => { trailerItem!.click(); });
      expect(container.querySelector('video')).toBeTruthy();
      act(() => { root.unmount(); });
      await tracker.flush();
      expect(tracker.workLoads()).toHaveLength(1);

      // 3. Trial feed (trialActionRail) renders GameFeedStage and must not emit studio_preview from GameProjectArtifactView.
      tracker.packets.length = 0;
      root = createRoot(container);
      const sample = bundledGames[0]!;
      const trialArtifact: SuperAgentArtifact = {
        id: `game:${sample.id}`,
        kind: 'game-project',
        projectId: sample.id,
        title: sample.title,
        url: sample.playUrl,
        createdAt: 1,
        updatedAt: 1,
      };
      const feedBridge: GameFeedPaneBridge = {
        currentGame: sample,
        canGoPrevious: false,
        totalPoolCount: 1,
        transitionDirection: null,
        cycledNotice: false,
        onNextGame: vi.fn(),
        onPreviousGame: vi.fn(),
        onSurpriseMe: vi.fn(),
      };
      lookupSpy.mockResolvedValue(sample);
      await renderViewer([trialArtifact], trialArtifact.id, { gameFeed: feedBridge });
      act(() => { root.unmount(); });
      await tracker.flush();
      expect(tracker.workLoads().filter(e => e.properties.load_scene === 'studio_preview')).toHaveLength(0);
    } finally {
      lookupSpy.mockRestore();
      tracker.cleanup();
    }
  });

  it('never exposes Surprise me or hides session tabs for non-game image artifacts even when gameFeed is provided (OPEND-8471)', async () => {
    const sample = bundledGames[0]!;
    const imageArtifact: SuperAgentArtifact = {
      id: 'asset:houyi-img',
      kind: 'asset-image',
      title: 'houyi-shoots-the-suns.png',
      url: 'https://example.test/houyi-shoots-the-suns.png',
      createdAt: 1000,
      updatedAt: 1000,
      presentedAt: 1000,
    };
    const trialArtifact: SuperAgentArtifact = {
      id: `game:${sample.id}`,
      kind: 'game-project',
      projectId: sample.id,
      title: sample.title,
      url: sample.playUrl,
      createdAt: 1001,
      updatedAt: 1001,
    };
    const feedBridge: GameFeedPaneBridge = {
      currentGame: sample,
      canGoPrevious: false,
      totalPoolCount: 1,
      transitionDirection: null,
      cycledNotice: false,
      onNextGame: vi.fn(),
      onPreviousGame: vi.fn(),
      onSurpriseMe: vi.fn(),
    };

    // 1. Pure image artifact must not show Surprise me button or GameFeedStage.
    await renderViewer([imageArtifact], imageArtifact.id, {
      chatId: 'chat-houyi-image',
      studioMode: 'default',
      gameFeed: feedBridge,
    });
    expect(container.querySelector('[data-game-feed-stage]')).toBeNull();
    expect(container.querySelector('[data-browser-game-surprise]')).toBeNull();
    expect(container.querySelector('.om-sa-viewer-tabs-bar')).not.toBeNull();
    expect(container.querySelector('.om-sa-viewer-tabs-bar')?.textContent).toContain('houyi-shoots-the-suns.png');

    // 2. Even if a trial game tab is active in the same chat alongside the image tab, the horizontal
    // artifact tab bar stays visible so the user can always click back to the image tab.
    await renderViewer([imageArtifact, trialArtifact], trialArtifact.id, {
      chatId: 'chat-houyi-image',
      studioMode: 'game',
      gameFeed: feedBridge,
    });
    expect(container.querySelector('.om-sa-viewer-tabs-bar')).not.toBeNull();
    expect(container.querySelector('.om-sa-viewer-tabs-bar')?.textContent).toContain('houyi-shoots-the-suns.png');
  });

  it('normalizes OpenTV asset-video playback/download URLs and passes tvProjectId into workspace Markdown PreviewLinkContext under merged site', async () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', PUBLIC_BASE_META_NAME);
    meta.setAttribute('content', '/studio');
    meta.setAttribute('data-origin', 'https://open-design.ai');
    meta.setAttribute('data-api', '/studio/_api/site');
    meta.setAttribute('data-auth', '/studio/_api/game');
    meta.setAttribute('data-assets', '/studio-assets/game/build-1');
    document.head.appendChild(meta);
    resetPublicBaseCache();

    const stitchedMp4 = 'fed0f7b2-d02b-421a-8ce3-4907f99498e6.mp4';
    const tvStudioTab: SuperAgentArtifact = {
      id: 'tv:tv-proj-md:canvas-1',
      kind: 'web',
      title: 'Short Drama',
      projectId: 'tv-proj-md',
      url: '/opentv-app/projects/tv-proj-md/canvas/canvas-1?cloud=1&embed=studio&workspaceId=ws-drama-md',
      createdAt: 1000,
      updatedAt: 1000,
    };
    const tvVideoArtifact: SuperAgentArtifact = {
      id: `tv-asset:tv-proj-md:${stitchedMp4}`,
      kind: 'asset-video',
      title: 'EP2 Final Cut',
      projectId: 'tv-proj-md',
      url: `/api/opentv/assets/tv-proj-md/${stitchedMp4}/file`,
      downloadUrl: `/api/opentv/assets/tv-proj-md/${stitchedMp4}/file?download=1&filename=ep2.mp4`,
      createdAt: 1001,
      updatedAt: 1001,
    };
    const mdArtifact: SuperAgentArtifact = {
      id: 'file:notes.md',
      kind: 'workspace-file',
      title: 'notes.md',
      filePath: 'notes.md',
      mimeType: 'text/markdown',
      createdAt: 1002,
      updatedAt: 1002,
    };

    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/super-agent/file-content')) {
        return Response.json({
          path: 'notes.md',
          content: `Final cut: \`${stitchedMp4}\``,
          binary: false,
          sizeBytes: 64,
          mimeType: 'text/markdown',
        });
      }
      return Response.json({ games: [] });
    });

    try {
      // 1. OpenTV asset-video tab in ArtifactBrowserPane uses merged-site /studio/_api/site URLs
      await renderViewer([tvStudioTab, tvVideoArtifact], tvVideoArtifact.id, { chatId: 'chat-tv-md' });
      const video = container.querySelector<HTMLVideoElement>('video');
      expect(video?.getAttribute('src')).toBe(`/studio/_api/site/api/opentv/assets/tv-proj-md/${stitchedMp4}/file`);
      const more = container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
      await act(async () => more.click());
      const downloadLink = document.querySelector<HTMLAnchorElement>('.om-sa-browser-menu a[download]');
      expect(downloadLink?.getAttribute('href')).toBe(
        `/studio/_api/site/api/opentv/assets/tv-proj-md/${stitchedMp4}/file?download=1&filename=ep2.mp4`,
      );

      // 2. Workspace Markdown tab receives tvProjectId so bare UUID TV media chips get OpenTV hrefs
      await renderViewer([tvStudioTab, mdArtifact], mdArtifact.id, {
        chatId: 'chat-tv-md',
        onOpenFilePath: vi.fn(),
      });
      await act(async () => {
        await Promise.resolve();
      });
      const chip = container.querySelector<HTMLAnchorElement>('.om-sa-markdown-doc a.om-sa-file-chip');
      expect(chip?.getAttribute('href')).toBe(`/studio/_api/site/api/opentv/assets/tv-proj-md/${stitchedMp4}/file`);
    } finally {
      document.querySelector(`meta[name="${PUBLIC_BASE_META_NAME}"]`)?.remove();
      resetPublicBaseCache();
    }
  });
});
