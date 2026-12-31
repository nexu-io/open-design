// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { CLOUD_P1_FEATURES, setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { providerSettingsPreview } from '../../../shared/workspace-url';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { MotionApp } from './MotionApp';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { trackMotion } from './tracking';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { AssetsPage, preloadAssetsPageSubsurfaces } from './AssetsPage';
import { CaptionsPanel } from './CaptionsPanel';
import { TimelineCaptionActions } from './TimelineCaptionActions';
import { TimelineCaptionsMenu } from './TimelineCaptionsMenu';
import { ReviewPlayerControls } from './ReviewPlayerControls';
import { ReviewCommentsPanel } from './ReviewCommentsPanel';
import { SoundParameters } from './SoundParameters';
import { MediaGenerator } from './MediaGenerator';
import { ModeComposerTopBar, DEFAULT_MODE_COMPOSER_OPTIONS } from '../super-agent/ModeComposerControls';
import { emptyParameters } from './GenerationParameters';
import { generationOptions } from '../../../shared/generation-options';
import type { Model } from '../../../shared/gateway';
import { useDockLayoutStore } from '../components/dock/dockLayoutStore';

const studioMocks = vi.hoisted(() => ({
  transcriptCalls: [] as unknown[],
  upload: vi.fn(async () => ['assets/recording.wav']),
  toast: vi.fn(),
  waitForSaves: vi.fn(async () => {}),
}));

vi.mock('./MotionProjectEditor', () => ({ preloadMotionProjectEditor: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./ArtifactViewer', () => ({
  ArtifactViewer: ({ artifact }: { artifact: { projectId: string } }) => {
    const { registerEditor } = useWorkspaceChrome();
    useEffect(() => {
      registerEditor({ blocked: false, saveState: '', message: '', waitForSaves: async () => {} });
      return () => registerEditor(null);
    }, [registerEditor]);
    return <div data-project={artifact.projectId} />;
  },
}));
vi.mock('../contexts/StudioContext', () => ({
  useStudioShellContext: () => ({
    projectId: 'project-1',
    activeCompPath: 'index.html',
    setActiveCompPath: vi.fn(),
    waitForPendingDomEditSaves: studioMocks.waitForSaves,
    writeBlockedReason: null,
    previewIframeRef: { current: null },
    showToast: studioMocks.toast,
    renderQueue: { isRendering: false },
  }),
  useStudioPlaybackContext: () => ({
    timelineElements: [],
    refreshKey: 0,
  }),
}));
vi.mock('../contexts/FileManagerContext', () => ({
  useFileManagerContext: () => ({
    uploadProjectFiles: studioMocks.upload,
    refreshFileTree: vi.fn(async () => {}),
    fileTree: [],
  }),
}));
vi.mock('../contexts/DomEditContext', () => ({
  useDomEditContext: () => ({
    domEditSelectionRef: { current: null },
    buildDomSelectionFromTarget: vi.fn(),
    applyDomSelection: vi.fn(),
  }),
}));
vi.mock('./ResizablePane', () => ({ ResizablePane: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./transcriptClient', () => ({
  downloadTranscript: vi.fn(),
  transcriptRequest: vi.fn(async (input: { command?: string }) => {
    studioMocks.transcriptCalls.push(input);
    if (input.command === 'caption_tracks') return { tracks: [] };
    return { documents: [], jobs: [], sources: [], models: [], defaultModel: null };
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const projectId = '11111111-1111-1111-1111-111111111111';
const catalog = {
  activeId: projectId,
  projects: [{ id: projectId, title: 'Cloud Project' }],
  sessions: [{ id: projectId, artifacts: [{ id: projectId, projectId, kind: 'motion-project', title: 'Cloud Project' }] }],
};
const integrationInfo = {
  name: 'OpenMotion',
  version: '1.2.3',
  previewUrl: 'https://cloud.example.com',
  dataDirectory: '',
  templateSource: 'repository',
  tools: [],
  transport: { type: 'streamable-http', url: 'https://cloud.example.com/mcp', auth: { mode: 'dev', oauth2: true, pat: true } },
};

let root: Root;
let container: HTMLDivElement;
let fetcher: Mock<(input: string, init?: RequestInit) => Promise<Response>>;

beforeAll(() => Promise.all([preloadAllWorkspacePages(), preloadAssetsPageSubsurfaces()]));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'openmotion');
  studioMocks.transcriptCalls = [];
  studioMocks.toast.mockReset();
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(true);
  useDockLayoutStore.setState({ visiblePanels: new Set(['captions', 'timeline', 'comments']) });

  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  fetcher = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, location.origin);
    if (url.pathname.endsWith('/projects') && !init?.method) return Response.json(catalog);
    if (url.pathname.includes('/sessions/')) return Response.json(catalog.sessions[0]);
    if (url.pathname.endsWith('/open')) return Response.json({ projectId, revision: 'r1' });
    if (url.pathname.endsWith('/models/catalog')) return Response.json({ provider: 'opendesign', mode: 'opendesign', models: [], defaults: {} });
    if (url.pathname.endsWith('/models/status')) return Response.json({ providers: [{ id: 'opendesign', label: 'OpenDesign', protocol: 'account', category: 'account', kinds: ['image', 'video', 'audio'], available: true, configured: true, enabled: true }], routes: {}, agents: [], capabilities: [] });
    if (url.pathname.endsWith('/integration')) return Response.json(integrationInfo);
    if (url.pathname.endsWith('/template-catalog')) return Response.json({ items: [{ id: 'product-promo', title: 'Product Promo', description: 'A reveal.', kind: 'builtin', tags: [] }], next: null, catalogVersion: 'test' });
    if (url.pathname.endsWith('/assets') || url.pathname.endsWith('/phase1/call')) {
      return Response.json({ assets: [], total: 0, nextOffset: null, jobs: [] });
    }
    return Response.json({ projectId, revision: 'r1', version: '1.2.3', state: 'signed-in', authMode: 'dev', user: { name: 'Dev' } });
  });
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  resetAccountSummaryCacheForTest();
  document.head
    .querySelectorAll('meta[name="openmotion-runtime"], meta[name="openmotion-auth"]')
    .forEach(el => el.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

async function mountApp(path: string, key = 0) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp key={key} /></I18nProvider>));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

const calledUrls = () => fetcher.mock.calls.map(([input]) => new URL(String(input), location.origin).pathname);

describe('Cloud Phase 1 feature gates', () => {
  it('shows executable hosted model cards and sends the campaign claim to attributed Pricing', async () => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T10:00:00+08:00'));
    const model = (id: string) => ({ id: `opendesign:${id}`, modelId: id, label: id, provider: 'opendesign', modality: 'image', mode: 'text-to-image', source: 'live' });
    const available = model('seedream-5.5');
    const preview = model('nano-banana-2');
    const fallback = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const path = new URL(input, location.origin).pathname;
      if (path.endsWith('/models/catalog')) return Response.json({ mode: 'opendesign', models: [available, preview] });
      if (path.endsWith('/models/status')) return Response.json({ providers: [{ id: 'opendesign', available: true }],
        capabilities: [{ modality: 'image', available: true, modelIds: [available.id] }] });
      return fallback(input, init);
    });
    try {
      await mountApp('/explore');
      await act(() => vi.dynamicImportSettled());
      expect([...container.querySelectorAll<HTMLElement>('.om-home-model-tile')].map(tile => tile.dataset.model)).toEqual([
        'magi-2', 'doubao-seedance-2-5-260628', 'gpt-image-2.6-sunburst', 'doubao-seedance-2-5-flash-261115', available.modelId, preview.modelId,
      ]);
      const claim = container.querySelector<HTMLAnchorElement>('.om-home-grid-campaign-cta')!;
      const url = new URL(claim.href);
      expect(url.origin + url.pathname).toBe('https://open-design.ai/pricing/');
      expect(url.searchParams.get('od_origin')).toBe('opengame');
      expect(url.searchParams.get('od_entry_id')).toMatch(/^opengame-[0-9a-f-]{36}$/);
      expect(url.searchParams.get('od_entry_source')).toBe('explore_bf_grid');
      expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__explore__all');
      expect(url.searchParams.get('od_campaign_id')).toBe('year_end_2026');
      claim.addEventListener('click', event => event.preventDefault(), { once: true });
      await act(async () => claim.click());
      expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ hook_id: 'explore_bf_grid',
        entry_id: url.searchParams.get('od_entry_id')!.slice('opengame-'.length), destination: 'landing_pricing' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    '/studios/game', '/studio/game/', '/studios/ads', '/studio/ads/',
    '/motion', '/studio/motion/', '/design', '/studio/design/',
  ])('docks workspace navigation on %s', async url => {
    const meta = document.createElement('meta');
    if (url.startsWith('/studio/')) {
      meta.name = 'od-public-base';
      meta.content = '/studio';
      Object.assign(meta.dataset, { origin: location.origin, api: '/studio/_api/site', auth: '/studio/_api/game', assets: '/studio-assets/game/abc123' });
      document.head.append(meta);
    }
    resetPublicBaseCache();
    try {
      setCloudFeatureOverridesForTest({ gameStudio: true, designStudio: true });
      await mountApp(url);
      expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
      expect(container.querySelector('.om-home-topnav')).toBeNull();
    } finally {
      meta.remove();
      resetPublicBaseCache();
    }
  });

  it.each([
    ['/agent', 390, true],
    ['/agent/review-chat', 375, true],
    ['/agent/review-chat', 767, true],
    ['/agent?mode=game', 390, true],
    ['/agent?mode=motion', 390, true],
    ['/agent?mode=game', 768, false],
    ['/agent', 768, false],
    ['/agent/review-chat', 1440, false],
    ['/studios/game', 390, true],
    ['/studio/game/', 390, true],
    ['/studio/game/', 768, false],
    ['/explore', 390, false],
  ] as const)('places Help beside navigation on narrow Studio/Agent pages (%s, %d px)', async (path, width, inDrawer) => {
    vi.stubGlobal('innerWidth', width);
    const meta = document.createElement('meta');
    if (path.startsWith('/studio/')) {
      meta.name = 'od-public-base';
      meta.content = '/studio';
      Object.assign(meta.dataset, { origin: location.origin, api: '/studio/_api/site', auth: '/studio/_api/game', assets: '/studio-assets/game/abc123' });
      document.head.append(meta);
    }
    resetPublicBaseCache();
    setCloudFeatureOverridesForTest({ gameStudio: true });
    try {
      await mountApp(path);
      const floating = document.querySelector('[data-testid="floating-help-widget"]');
      if (!inDrawer) {
        expect(floating?.querySelector('[aria-label="Help"]')).toBeTruthy();
        return;
      }
      expect(floating).toBeNull();
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open sidebar"]')!.click());
      expect(document.querySelector('.om-app-sidebar-drawer .om-app-sidebar-foot')?.textContent).toContain('Help');
    } finally {
      meta.remove();
      resetPublicBaseCache();
    }
  });

  it.each([
    ['/studios/tv', 1280, 800, true],
    ['/studios/tv/interactive', 390, 844, true],
    ['/studios/tv/projects/demo/canvas/c1', 1280, 800, false],
  ] as const)('moves host Help to navigation only for embedded TV on %s at %d × %d', async (path, width, height, embedded) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    setCloudFeatureOverridesForTest({ opentvCloud: true });
    const set = HTMLIFrameElement.prototype.setAttribute;
    vi.spyOn(HTMLIFrameElement.prototype, 'setAttribute').mockImplementation(function (this: HTMLIFrameElement, key, value) {
      set.call(this, key === 'src' ? 'data-src' : key, value);
    });
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
    await mountApp(path);
    expect(Boolean(container.querySelector('.om-tv-studio-host:not([hidden]) iframe.om-tv-studio-frame'))).toBe(embedded);
    expect(Boolean(document.querySelector('[data-testid="floating-help-widget"]'))).toBe(!embedded);
    if (!embedded) return;
    if (width === 390) {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open sidebar"]')!.click());
    }
    const help = [...document.querySelectorAll<HTMLButtonElement>('.om-app-sidebar-foot button')]
      .find(button => button.textContent?.trim() === 'Help');
    await act(async () => help!.click());
    expect(document.querySelector('[role="menu"][aria-label="Help"]')?.textContent).toContain('Help Center');
  });

  it.each([[1440, 900], [1280, 800], [390, 844]])('keeps Help in navigation without covering workflow actions at %d × %d', async (width, height) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    await mountApp('/apps/drama-ad');
    await act(() => vi.dynamicImportSettled());
    expect(container.textContent).toContain('Generate turnarounds & queue');
    expect(document.querySelector('[data-testid="floating-help-widget"]')).toBeNull();
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('.od-wa-queue-toggle')).toBeNull();
    const exportButton = [...container.querySelectorAll('.od-wa-pane-queue button')]
      .find(button => button.textContent?.trim() === 'Choose files for ZIP');
    expect(exportButton).toBeDefined();
    expect(container.querySelector('.od-wa-stage')).not.toBeNull();
    if (width !== 390) {
      expect(container.querySelector('.om-app-sidebar-foot')?.textContent).toContain('Help');
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Collapse sidebar"]')!.click());
      expect(container.querySelector('.om-app-sidebar-slot')?.hasAttribute('inert')).toBe(true);
    }
    expect(document.querySelector('[data-testid="floating-help-widget"], .om-app-floating-login-bonus')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open sidebar"]')!.click());
    const sidebar = width === 390 ? '.om-app-sidebar-drawer' : '.om-app-sidebar-slot:not([inert])';
    const help = [...document.querySelectorAll<HTMLButtonElement>(sidebar + ' .om-app-sidebar-foot button')].find(button => button.textContent?.trim() === 'Help');
    await act(async () => help!.click());
    expect(document.querySelector('[role="menu"][aria-label="Help"]')?.textContent).toContain('Help Center');
  });

  it('suppresses the floating guest signup-grant card on /odi and /channels at 390x844 and issues zero guest /personal-agent 401s across navigation', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const authMeta = Object.assign(document.createElement('meta'), { name: 'openmotion-auth', content: 'guest' });
    authMeta.setAttribute('data-one-tap', '0');
    document.head.append(Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' }), authMeta);

    const signupGrantOffer = { enabled: true, defaultImageModelId: 'seedream-5.5', models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }] };
    const fallback = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const path = new URL(input, location.origin).pathname;
      if (path.endsWith('/account/signup-grant-usage')) return Response.json(signupGrantOffer);
      if (path.endsWith('/personal-agent') || path.endsWith('/channels')) return Response.json({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, { status: 401 });
      if (path.endsWith('/account/summary')) return Response.json({ authenticated: false, authMode: 'oidc' });
      return fallback(input, init);
    });
    const waitTick = (ms = 25) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
    const odiCalls = () => calledUrls().filter(path => path.endsWith('/personal-agent'));

    setCloudFeatureOverridesForTest({ gameStudio: true, designStudio: true, workflows: true });
    await mountApp('/odi');
    await waitTick();
    expect(document.querySelector('.om-app-floating-login-bonus, [data-testid="sidebar-login-bonus-card"]')).toBeNull();
    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    expect(container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')?.disabled).toBe(false);
    expect(odiCalls()).toEqual([]);

    await mountApp('/channels', 1);
    await waitTick();
    expect(document.querySelector('.om-app-floating-login-bonus')).toBeNull();

    for (const nextPath of ['/studios/ads', '/studios/game', '/agent?mode=motion', '/design']) {
      await mountApp(nextPath, 2);
      await waitTick(15);
      expect(odiCalls()).toEqual([]);
    }
    await mountApp('/explore', 3);
    await waitTick();
    expect(document.querySelector('.om-app-floating-login-bonus')).not.toBeNull();

    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    await mountApp('/odi', 4);
    await waitTick();
    expect(document.querySelector('.om-app-floating-login-bonus')).toBeNull();
    expect(document.querySelector('.om-app-sidebar-bonus [data-testid="sidebar-login-bonus-card"]')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Collapse sidebar"]')!.click());
    expect(document.querySelector('.om-app-floating-login-bonus')).toBeNull();
    expect(odiCalls()).toEqual([]);
  });

  it('keeps hosted OpenGame creation available alongside external media MCP setup', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setCloudFeatureOverridesForTest({ gameStudio: true, localAgents: true });
    await mountApp('/explore');

    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('textarea[aria-label="Create anything"]')).not.toBeNull();
    expect(container.querySelector('.om-app-sidebar')!.textContent).toContain('MCP');
    expect(container.querySelector('.om-capability-index')!.textContent).not.toContain('Connect Agent');
    expect(container.textContent).not.toContain('Connect OpenDesign MCP');

    await mountApp('/settings/general', 1);
    expect(container.querySelector('.om-settings-sections')!.textContent).not.toContain('Local Agents');
    expect(container.querySelector('.om-settings-sections')!.textContent).toContain('MCP');
    expect(container.querySelector('.om-settings-main')!.textContent).toContain('Set up connection');

    setCloudFeatureOverridesForTest({ gameStudio: false });
    await mountApp('/explore', 2);
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('.om-home-landing')).not.toBeNull();
    expect(container.querySelector('.om-home-agent')).toBeNull();
    expect(container.querySelector('[data-arcade-hero="yearend-purple"]')).toBeNull();
    expect(container.querySelector('[data-bf-spotlight]')).toBeNull();
  });

  it.each([
    ['/settings/local', '/settings/models'],
  ])('replaces hosted OpenGame setup link %s with %s', async (from, to) => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setCloudFeatureOverridesForTest({ gameStudio: true, localAgents: true });
    const length = history.length;
    await mountApp(from);

    expect(location.pathname + location.search).toBe(to);
    expect(history.length).toBe(length);
    expect(container.querySelector('#mcp-title')).toBeNull();
    expect(container.textContent).not.toContain('Set up connection');
  });

  it.each(['/mcp-setup/codex?setup=manual', '/settings/mcp'])('opens hosted OpenGame connection UI at %s', async path => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    await mountApp(path);
    expect(location.pathname + location.search).toBe(path);
    expect(container.querySelector('#mcp-title')).not.toBeNull();
    expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    const mcpNavBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-app-sidebar button')].find(
      btn => btn.getAttribute('aria-label') === 'MCP' || btn.textContent?.trim() === 'MCP',
    ) ?? null;
    expect(mcpNavBtn).not.toBeNull();
    expect(mcpNavBtn?.getAttribute('data-active')).toBe('true');
    expect(container.querySelector('.om-app-sidebar [data-studio="motion"]')?.getAttribute('data-active')).toBeNull();
  });

  it('keeps local OpenGame setup links and Settings available', async () => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setCachedCloudDisklessMode(false);
    await mountApp('/settings/general');
    expect(container.querySelector('.om-settings-sections')!.textContent).toContain('Local Agents');
    expect(container.querySelector('.om-settings-main')!.textContent).toContain('Set up connection');
    await mountApp('/mcp-setup/codex', 1);
    expect(location.pathname).toBe('/mcp-setup/codex');
    expect(container.querySelector('#mcp-title')).not.toBeNull();
  });

  it('hides deferred P2 surfaces on Explore while keeping Image creation and core navigation intact', async () => {
    localStorage.setItem('openmotion.app-sidebar.studios-expanded', '1');
    await mountApp('/explore');

    await act(() => vi.dynamicImportSettled());
    const header = container.querySelector('.om-app-sidebar')!;
    const headerButtons = [...header.querySelectorAll('button')].map(el => el.getAttribute('aria-label') || el.querySelector('.om-app-sidebar-item-label')?.textContent || el.textContent?.trim());
    expect(headerButtons).toContain('Explore');
    expect(headerButtons).toContain('Marketing & Ads');
    expect(headerButtons).toContain('Image');
    expect(headerButtons).toContain('Video');
    expect(headerButtons).toContain('MCP');
    expect(headerButtons).toContain('Motion Studio');

    expect(headerButtons).not.toContain('Workflows');
    expect(headerButtons).not.toContain('Design Studio');
    expect(headerButtons).not.toContain('Game Studio');
    expect(headerButtons).not.toContain('Brand Kit');

    // Explore body hides deferred sections while retaining Image creation
    expect(container.querySelector('.om-home-agent')).not.toBeNull();
    expect(container.querySelector('[data-arcade-hero="yearend-purple"]')).toBeNull();
    expect(container.querySelector('[data-bf-spotlight]')).toBeNull();
    expect(container.querySelector('.om-home-templates [aria-label="Design templates"]')).toBeNull();
    expect(container.querySelector('[data-studio="design"]')).toBeNull();
    expect(container.querySelector('[data-studio="game"]')).toBeNull();
    expect(container.querySelector('[data-scene="ai-influencer"]')).toBeNull();
    expect(container.querySelector('[data-slide-action="workflow"]')).toBeNull();

    const footer = container.querySelector('.om-capability-index')!;
    expect(footer.textContent).toContain('Workflows');
    expect(footer.textContent).toContain('Marketing Studio');
    expect(footer.textContent).not.toContain('Ad Studio');
    expect(footer.textContent).not.toContain('Design Studio');
    expect(footer.textContent).not.toContain('Game Studio');
    expect(footer.textContent).not.toContain('Brand Kit');
    expect(footer.textContent).toContain('Motion Studio');
    expect(footer.textContent).toContain('Workspace assets');

    // No deferred backend API calls fired on Explore
    const urls = calledUrls();
    expect(urls.some(u => u.includes('/design/'))).toBe(false);
    expect(urls.some(u => u.includes('/scenarios'))).toBe(false);
    expect(urls.some(u => u.includes('/games'))).toBe(false);
    expect(urls.some(u => u.includes('/brand-kits'))).toBe(false);

    // Studios retain the full sidebar and its feature-filtered search.
    await mountApp('/studios/motion', 1);
    const searchTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Search workspace"]')!;
    await act(async () => searchTrigger.click());
    await act(() => vi.dynamicImportSettled());
    const input = container.querySelector<HTMLInputElement>('.om-app-sidebar-head input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Studio');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => vi.dynamicImportSettled());
    const searchPanel = document.querySelector('.om-sidebar-search-results')!;
    const studios = searchPanel.querySelector('[aria-label="Studios"]')!;
    expect(studios.querySelector('button[aria-label="Motion Studio"]')).not.toBeNull();
    expect(searchPanel.textContent).not.toContain('Design Studio');
    expect(searchPanel.textContent).not.toContain('Game Studio');
  });

  it.each([
    '/settings/local',
    '/settings/providers',
    '/settings/providers?provider=opendesign',
  ])('redirects %s to /settings/models via replace, hides Model providers and Local Agents, and hides Settings gateway links', async blockedSettingsPath => {
    const historyLengthBefore = history.length;
    await mountApp(blockedSettingsPath);

    expect(location.pathname).toBe('/settings/models');
    expect(location.search).toBe('');
    expect(history.length).toBe(historyLengthBefore);
    const nav = container.querySelector('.om-settings-sections')!;
    expect(nav.textContent).not.toContain('Local Agents');
    expect(nav.textContent).not.toContain('Model providers');
    expect(nav.textContent).not.toContain('Default Agent & models');
    expect(nav.textContent).toContain('Default models');
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toContain('Default models');
    expect(container.querySelector('[aria-label="Model settings"]')).toBeNull();
    expect(container.querySelector('.om-settings-main h1')?.textContent).toBe('Default models');
    expect(calledUrls().some(u => u.includes('/agents'))).toBe(false);

    // Empty-models guide in Default models keeps account/plan guidance but hides the Model gateway jump button.
    const emptyGuide = container.querySelector('[data-empty-models="true"]');
    expect(emptyGuide).not.toBeNull();
    const emptyGuideButtons = [...emptyGuide!.querySelectorAll('button')].map(btn => btn.textContent?.trim());
    expect(emptyGuideButtons).toContain('Check account & plan');
    expect(emptyGuideButtons).not.toContain('Model settings');

    // ModelSwitcher popover inside Default models also omits the Model gateway footer button.
    const chooseBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Select model"]')!;
    await act(async () => chooseBtn.click());
    const popoverButtons = [...document.querySelectorAll('.om-model-picker button')].map(btn => btn.textContent?.trim());
    expect(popoverButtons).not.toContain('Model settings');

    // Account settings page hides Model providers / BYOK copy & buttons in Cloud P1 (OPEND-6658).
    const accountNavBtn = [...nav.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Account')!;
    await act(async () => accountNavBtn.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(location.pathname).toBe('/settings/account');
    const accountMain = container.querySelector('.om-settings-main')!;
    const accountButtons = [...accountMain.querySelectorAll('button')].map(btn => btn.textContent?.trim());
    expect(accountButtons).not.toContain('Model settings');
    expect(accountButtons).not.toContain('Model providers');
    expect(accountMain.textContent).not.toContain('Your models, your choice');
    expect(accountMain.textContent).not.toContain('API keys');
    expect(accountMain.textContent).not.toContain('your own providers');
  });

  it('aligns MCP providerSettingsPreview handoff with the gated Default models surface in Cloud P1', async () => {
    const gated = providerSettingsPreview(location.origin, {
      entry: 'agent_media_upgrade_free',
      modelProvidersEnabled: CLOUD_P1_FEATURES.modelProviders,
    });
    const gatedUrl = new URL(gated.previewUrl);
    expect(gatedUrl.pathname).toBe('/settings/models');
    expect(gatedUrl.searchParams.get('entry_from')).toBe('agent_media_upgrade_free');
    expect(gatedUrl.searchParams.get('embed')).toBe('1');
    expect(gatedUrl.searchParams.get('provider')).toBeNull();
    expect(gated.previewHandoff.instructions).toContain('Verify that Default models is visible');
    expect(gated.previewHandoff.instructions).toContain('Settings > Account');
    expect(gated.previewHandoff.instructions).toContain('Settings > Subscription & usage > Manage subscription');
    expect(gated.previewHandoff.instructions).not.toContain('Model providers is visible');

    const historyLengthBefore = history.length;
    await mountApp(gatedUrl.pathname + gatedUrl.search);
    expect(location.pathname).toBe('/settings/models');
    expect(location.search).toContain('entry_from=agent_media_upgrade_free');
    expect(history.length).toBe(historyLengthBefore);
    expect(container.querySelector('.om-settings-main h1')?.textContent).toBe('Default models');
    expect(container.querySelector('[data-empty-models="true"]')?.textContent).toContain('Check account & plan');

    // Ungated handoff preserves the original /settings/providers contract when modelProviders is enabled.
    const ungated = providerSettingsPreview(location.origin, {
      entry: 'agent_media_upgrade_free',
      modelProvidersEnabled: true,
    });
    const ungatedUrl = new URL(ungated.previewUrl);
    expect(ungatedUrl.pathname).toBe('/settings/providers');
    expect(ungatedUrl.searchParams.get('provider')).toBe('account');
    expect(ungated.previewHandoff.instructions).toContain('Verify that Model providers is visible');
  });

  it.each([
    '/design/deck',
    '/studios/game',
    '/brand-kit',
  ])('redirects direct cloud navigation from %s to /explore without hitting deferred endpoints', async blockedPath => {
    const historyLengthBefore = history.length;
    await mountApp(blockedPath);

    expect(location.pathname).toBe('/explore');
    expect(history.length).toBe(historyLengthBefore);
    const urls = calledUrls();
    expect(urls.some(u => u.includes('/design/'))).toBe(false);
    expect(urls.some(u => u.includes('/games'))).toBe(false);
    expect(urls.some(u => u.includes('/brand-kits'))).toBe(false);
  });

  it('opens /scenarios and /scenarios/black-friday directly on Cloud when workflows are enabled', async () => {
    await mountApp('/scenarios/black-friday');
    await act(() => vi.dynamicImportSettled());
    expect(location.pathname).toBe('/scenarios/black-friday');
  });

  it('filters deferred Design Studio and Review Comments examples on /mcp-setup while keeping Workflows enabled', async () => {
    await mountApp('/mcp-setup');

    const scenarioIds = [...container.querySelectorAll('[data-mcp-scenario]')].map(el => el.getAttribute('data-mcp-scenario'));
    expect(scenarioIds).toContain('motion-components');
    expect(scenarioIds).toContain('media');
    expect(scenarioIds).toContain('export');
    expect(scenarioIds.some(id => id?.startsWith('design-'))).toBe(false);
    expect(scenarioIds.some(id => id?.startsWith('scenario-'))).toBe(true);
    expect(scenarioIds).not.toContain('review-comments');

    const faqText = container.querySelector('#mcp-faq')?.textContent ?? '';
    expect(faqText).toContain('Can I transcribe recordings and make multilingual platform videos?');
    expect(faqText).not.toContain('How is a Brand Kit different from a Template?');
    expect(faqText).not.toContain('How does Design Studio work in Cloud Phase 1?');
  });

  it('hides the Games tab and makes zero /games API calls in AssetsPage', async () => {
    await act(async () => root.render(<I18nProvider initialLocale="en"><AssetsPage active /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    const tabLabels = [...container.querySelectorAll('.om-asset-tabs button')].map(el => el.textContent?.trim());
    expect(tabLabels).toContain('All');
    expect(tabLabels).not.toContain('Games');
    expect(calledUrls().some(u => u.includes('/games'))).toBe(false);
    expect(calledUrls().some(u => u.includes('/assets/conversations'))).toBe(false);
  });

  it('hides Auto captions and Open transcript while keeping manual captions and SRT/VTT import', async () => {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <CaptionsPanel />
        <TimelineCaptionActions onAddToTimeline={vi.fn(async () => true)} />
        <TimelineCaptionsMenu />
      </I18nProvider>,
    ));

    const tabs = [...container.querySelectorAll('[role="tab"]')].map(el => el.textContent?.trim());
    expect(tabs).toEqual(['Add captions', 'Style']);
    expect(container.querySelector('button[aria-label="Open transcript"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Manual captions"]')).not.toBeNull();
    const buttons = [...container.querySelectorAll('button')].map(el => el.textContent?.trim());
    expect(buttons).toContain('Import SRT / VTT');
    expect(studioMocks.transcriptCalls.some((c: any) => c.command === 'list' || c.command === 'models')).toBe(false);

    const captionMenuTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Caption visibility"]')!;
    await act(async () => captionMenuTrigger.click());
    const popoverButtons = [...document.querySelectorAll('button')].map(el => el.textContent?.trim());
    expect(popoverButtons).toContain('Add captions');
    expect(popoverButtons).not.toContain('Auto captions');
  });

  it('renders ReviewPlayerControls and ReviewCommentsPanel as null without calling comment APIs', async () => {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ReviewPlayerControls projectId="project-1" disabled={false} />
        <ReviewCommentsPanel />
      </I18nProvider>,
    ));

    expect(container.innerHTML).toBe('');
    expect(calledUrls().some(u => u.includes('/phase1/call'))).toBe(false);
  });

  it('opens OpenAds directly on Cloud without calling deferred /scenarios APIs when workflows stay disabled', async () => {
    await mountApp('/studios/ads');
    await act(() => vi.dynamicImportSettled());

    expect(location.pathname).toBe('/studios/ads');
    expect(container.querySelector('[data-scenario-hub]')).not.toBeNull();
    expect(calledUrls().some(u => u.includes('/scenarios'))).toBe(false);
  });

  it('shows Custom voice ID in SoundParameters for Cloud speech models by default and hides it when disabled', async () => {
    const speechModelBase: Model = {
      id: 'opendesign:elevenlabs-v3',
      provider: 'opendesign',
      modelId: 'elevenlabs-v3',
      label: 'Eleven v3',
      modality: 'audio',
      mode: 'text-to-speech',
      source: 'live',
    };
    const speechModel: Model = { ...speechModelBase, generationOptions: generationOptions(speechModelBase) };

    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SoundParameters
          tabId="speech"
          model={speechModel}
          draft={emptyParameters}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    ));

    expect(container.querySelectorAll('.om-sound-voice-select').length).toBeGreaterThan(0);
    expect(container.querySelector('.om-sound-custom-voice-toggle')).not.toBeNull();
    expect(container.textContent).toContain('Custom voice ID');

    setCloudFeatureOverridesForTest({ customVoiceId: false });
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SoundParameters
          tabId="speech"
          model={speechModel}
          draft={emptyParameters}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    ));
    expect(container.querySelector('.om-sound-custom-voice-toggle')).toBeNull();
    expect(container.querySelector('.om-sound-custom-voice-box')).toBeNull();
    expect(container.querySelector('input[aria-label="Custom voice ID"]')).toBeNull();
  });

  it('exposes the Sound effects tab, type filter, and landing SFX templates on Cloud by default', async () => {
    await mountApp('/audio/music');

    const soundTabs = [...container.querySelectorAll<HTMLButtonElement>('button[data-sound-tab]')].map(
      el => el.dataset.soundTab,
    );
    expect(soundTabs).toContain('music');
    expect(soundTabs).toContain('speech');
    expect(soundTabs).toContain('sfx');

    const filterGroup = container.querySelector('[role="group"][aria-label="Audio type"]');
    expect(filterGroup).not.toBeNull();
    const filterLabels = [...filterGroup!.querySelectorAll<HTMLButtonElement>('button')].map(el => el.textContent?.trim());
    expect(filterLabels).toEqual(['All', 'Music', 'Sound effects', 'Speech']);

    await mountApp('/sound', 1);
    expect(location.pathname).toBe('/audio');
    const redirectedTabs = [...container.querySelectorAll<HTMLButtonElement>('button[data-sound-tab]')].map(
      el => el.dataset.soundTab,
    );
    expect(redirectedTabs).toContain('music');
    expect(redirectedTabs).toContain('sfx');
  });

  it.each([
    ['/audio/sfx', '/audio/music'],
    ['/sound/sfx', '/audio/music'],
  ])('redirects direct navigation from %s to %s via replace when soundEffects is overridden off', async (blockedPath, expectedPath) => {
    setCloudFeatureOverridesForTest({ soundEffects: false });
    const historyLengthBefore = history.length;
    await mountApp(blockedPath);

    expect(location.pathname).toBe(expectedPath);
    expect(history.length).toBe(historyLengthBefore);
    expect(container.querySelector('button[data-sound-tab="sfx"]')).toBeNull();
    expect(container.querySelector('.om-sound-tab[aria-current="page"]')?.getAttribute('data-sound-tab')).toBe('music');
  });

  it('hides Model providers and Manage providers across /explore footer, story cards, /mcp-setup footer, and /models overview when modelProviders is disabled, and restores them when enabled (OPEND-6658)', async () => {
    // 1. /explore unified SiteFooter Workspace column (OPEND-6658 GAP-1.3)
    await mountApp('/explore');
    await act(() => vi.dynamicImportSettled());
    const gatedFooter = container.querySelector('.om-capability-index')!;
    const gatedFooterButtons = [...gatedFooter.querySelectorAll('button')].map(btn => btn.textContent?.trim());
    expect(gatedFooterButtons).toContain('Template library');
    expect(gatedFooterButtons).toContain('Workspace assets');
    expect(gatedFooterButtons).not.toContain('Model providers');

    // 2. /explore?medium=video ModelCollection empty fallback hides Manage providers
    await mountApp('/explore?medium=video', 1);
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('.om-model-feature')?.textContent).not.toContain('Manage providers');

    // 3. /mcp-setup unified SiteFooter hides Model providers
    await mountApp('/mcp-setup', 2);
    await act(() => vi.dynamicImportSettled());
    const gatedMcpFooter = container.querySelector('.om-capability-index')!;
    expect(gatedMcpFooter).not.toBeNull();
    expect(gatedMcpFooter.textContent).not.toContain('Model providers');

    // 4. /models/:id ModelOverview hides Manage providers (unavailable) and Model providers (available)
    await mountApp('/models/opendesign:seedream-5.5', 3);
    await act(() => vi.dynamicImportSettled());
    expect(container.textContent).toContain('Model unavailable');
    expect(container.textContent).not.toContain('Manage providers');

    const fallback = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const path = new URL(input, location.origin).pathname;
      if (path.endsWith('/models/catalog')) {
        return Response.json({
          provider: 'opendesign',
          mode: 'opendesign',
          models: [{
            id: 'opendesign:seedream-5.5',
            modelId: 'seedream-5.5',
            label: 'Seedream 5.5',
            provider: 'opendesign',
            modality: 'image',
            mode: 'text-to-image',
            source: 'live',
          }],
          defaults: {},
        });
      }
      return fallback(input, init);
    });
    await mountApp('/models/opendesign:seedream-5.5', 4);
    await act(() => vi.dynamicImportSettled());
    expect(container.textContent).toContain('Seedream 5.5');
    expect(container.textContent).not.toContain('Model providers');
    expect(container.textContent).not.toContain('Setup required');

    // 5. Re-enabling modelProviders restores every gated entry
    setCloudFeatureOverridesForTest({ modelProviders: true });

    await mountApp('/explore', 5);
    await act(() => vi.dynamicImportSettled());
    const enabledFooter = container.querySelector('.om-capability-index')!;
    const enabledFooterButtons = [...enabledFooter.querySelectorAll('button')].map(btn => btn.textContent?.trim());
    expect(enabledFooterButtons).toContain('Model providers');

    await mountApp('/explore?medium=video', 6);
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('.om-model-feature')?.textContent).toContain('Manage providers');

    await mountApp('/mcp-setup', 7);
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('.om-capability-index')?.textContent).toContain('Model providers');

    await mountApp('/models/opendesign:seedream-5.5', 8);
    await act(() => vi.dynamicImportSettled());
    expect(container.textContent).toContain('Model providers');
  });

  it('hides Manage providers in ModeComposerTopBar and provider setup buttons in MediaGenerator when modelProviders is disabled (OPEND-6658)', async () => {
    const fallback = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const url = new URL(input, location.origin);
      if (url.pathname.endsWith('/models/capabilities') || url.pathname.endsWith('/models/status')) {
        return Response.json({ providers: [], routes: {}, agents: [], capabilities: [] });
      }
      if (url.pathname.endsWith('/models') || url.pathname.endsWith('/models/catalog')) {
        return Response.json({ models: [], nextOffset: null, defaults: {} });
      }
      return fallback(input, init);
    });

    const renderControls = async () => {
      await act(async () => root.render(
        <I18nProvider initialLocale="en">
          <ModeComposerTopBar
            active
            modeId="image"
            options={DEFAULT_MODE_COMPOSER_OPTIONS}
            onChange={vi.fn()}
            onOpenResourcePicker={vi.fn()}
            onOpenModelSettings={vi.fn()}
          />
          <MediaGenerator
            request={{ id: 'req-1', modality: 'image' }}
            onClose={vi.fn()}
            onSettings={vi.fn()}
          />
        </I18nProvider>,
      ));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    };

    // Disabled in Cloud P1
    await renderControls();
    const modelPill = container.querySelector<HTMLButtonElement>('.om-sa-composer-top-pill')!;
    await act(async () => modelPill.click());
    const gatedMenuText = document.querySelector('.om-sa-mode-model-popover')?.textContent ?? '';
    expect(gatedMenuText).not.toContain('Manage providers');
    expect(gatedMenuText).not.toContain('Connect a provider');
    expect(container.querySelector('.motion-generator')?.textContent).not.toContain('Model settings');
    expect(container.querySelector('.motion-generator')?.textContent).not.toContain('Connect a provider to generate this media');

    // Enabled when modelProviders is on
    setCloudFeatureOverridesForTest({ modelProviders: true });
    await act(async () => modelPill.click());
    await renderControls();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-composer-top-pill')!.click());
    const enabledMenuText = document.querySelector('.om-sa-mode-model-popover')?.textContent ?? '';
    expect(enabledMenuText).toContain('Manage providers');
    expect(container.querySelector('.motion-generator')?.textContent).toContain('Model settings');
    expect(container.querySelector('.motion-generator')?.textContent).toContain('Connect a provider to generate this media');
  });

  it('skips GET /motion-api/brand-kits in Design Studio BrandKitPicker when brandKit feature is disabled in Cloud P1 (OPEND-6836)', async () => {
    const { BrandKitPicker } = await import('../design/BrandKitPicker');
    setCloudFeatureOverridesForTest({ brandKit: false });
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (url.endsWith('/motion-api/brand-kits/catalog')) {
        return Response.json({
          schemaVersion: 1,
          entries: [{ id: 'acme', name: 'Acme', category: 'Tech', description: 'Official brand', tags: [] }],
        });
      }
      return new Response(JSON.stringify({ error: 'deferred' }), { status: 501 });
    });

    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <BrandKitPicker selected={null} onSelect={vi.fn()} />
      </I18nProvider>,
    ));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    expect(urls.some(u => /\/motion-api\/brand-kits(?:$|\?)/.test(u))).toBe(false);
    expect(urls.some(u => u.endsWith('/motion-api/brand-kits/catalog'))).toBe(true);
  });
});
