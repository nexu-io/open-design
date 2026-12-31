import { checkStarterSettings, checkSweepDismissal } from './motionNavigation.test-utils';
import { mockDraftUpload, uploadDraftAttachment } from './workspaceDraftTestHelpers';
import { typeInComposer } from '../super-agent/motionComposer.test-utils';
import { getNearestEditorFromDOMNode, UNDO_COMMAND } from 'lexical';
import { HOST_CAPABILITIES, hostOk, type UniversalHostBridge } from '../../../shared/desktop-contract';
import { registerWorkspaceHeaderCases } from './workspaceHeaderCases';
import { registerStudioRoutingConvergenceCases } from './studioRoutingConvergenceCases';
import { loadWorkspaceSearchResults, workspaceMenuImports } from './workspaceFeatureImports';
// @vitest-environment happy-dom
import { skillCategories } from './skillCategories';
import { skillSubmissionUrl } from './SkillSubmissionLink';
import { act, useEffect } from 'react';
import { gemini4Videos } from './gemini4Videos';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { StudioCreation } from './CreativeWorkspace';
import { MotionApp } from './MotionApp';
import { I18nProvider } from '../i18n/I18n';
import { HOME_PLACEHOLDER_PROMPTS } from '../../../shared/home-placeholder-prompts';
import { preloadAllWorkspaceSurfaces, useWorkspaceChrome } from './WorkspaceFrame';
import { readWorkspacePage, settingsSections, workspacePageHref } from './workspacePageRouting';
import { editorProjectIdFromPath } from '../../../shared/spa-routes';
import { apiUrl } from '../../../shared/api-paths';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setPrivateSwrIdentity } from './swrCache';
import { navigateWorkspaceHistory, workspaceHistoryIndex, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { observeStudioSavedAt } from '../utils/studioSaveState';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { resetBannerDismissal } from './campaignAttribution';
import { CAMPAIGN_BANNER_HEIGHT_VAR, resetBlackFridayImpression } from './BlackFridayTopBanner';
import { clearAdsStudioSeed, peekAdsStudioSeed, readRunVisualSeed, saveRunVisualSeed, setAdsStudioSeed } from '../scenario/adsStudioSeed';
import { communityGames, coverUrl, isMarketGame } from './game/gameCatalog';
import { LEADERBOARD_IP_EXCLUDED } from './game/gameLeaderboardData';

const editor = vi.hoisted(() => ({ mounts: 0, fail: false, wait: async () => {} }));
vi.mock('./AssetsPage', () => ({
  AssetsPage: ({
    studio, backLabel, onBackToSource, onKeepAliveStateChange,
  }: { studio?: StudioCreation; backLabel?: string; onBackToSource?: () => void; onKeepAliveStateChange?: (retained: boolean) => void }) => {
    useEffect(() => { if (!studio) onKeepAliveStateChange?.(true); }, [studio, onKeepAliveStateChange]);
    return (
    <>
      {studio?.setSceneTabsHost && <div className="om-video-panel-modes" ref={studio.setSceneTabsHost} />}
      {studio?.dockSceneSwitcher}
      {studio?.initialTab === 'community' && <button type="button"
        onClick={() => studio.onSelectStudioTab?.('community', null, true)}>All models</button>}
      <input aria-label="Asset draft" defaultValue={studio?.initialDraft?.prompt ?? 'Asset prompt'} data-studio-tab={studio?.initialTab ?? undefined} data-community-hub={studio?.communityHub ?? undefined} />
      {onBackToSource && <button type="button" onClick={onBackToSource}>{backLabel ?? 'Back'}</button>}
    </>
  ); },
}));
vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: ({ artifact }: { artifact: { projectId: string } }) => {
  const { registerEditor } = useWorkspaceChrome();
  useEffect(() => {
    editor.mounts++;
    registerEditor({ blocked: false, saveState: '', message: '', waitForSaves: async () => {
      await editor.wait(); if (editor.fail) throw new Error('Unsaved edit');
    } });
    return () => registerEditor(null);
  }, [registerEditor]);
  return <input aria-label="Editor draft" data-project={artifact.projectId} defaultValue="Uncommitted text" />;
} }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadAllWorkspacePages(), 30_000);
const first = '11111111-1111-1111-1111-111111111111', second = '22222222-2222-2222-2222-222222222222';
const firstUrl = `/?session=${first}&project=${first}&embed=1#project/${first}?v=1&t=12&tab=design&rc=0`;
const artifacts = [first, second].map(projectId => ({ id: projectId, projectId, kind: 'motion-project', title: projectId === first ? 'First project' : 'Second project' }));
const catalog = { activeId: first, projects: artifacts.map(item => ({ id: item.projectId, title: item.title })), sessions: artifacts.map(item => ({ id: item.id, artifacts: [item] })) };
const provider = { id: 'account', label: 'OpenDesign', protocol: 'account', category: 'account', kinds: ['text'], configured: false, enabled: false, available: false };
const info = { name: 'OpenMotion', version: '1.2.3', previewUrl: 'http://localhost', dataDirectory: '/fixture', templateSource: 'repository', tools: [], transport: { type: 'stdio', command: 'node', args: ['/fixture/mcp.ts'], env: { APP_DATA_DIR: '/fixture' } } };
let root: Root, container: HTMLDivElement, fetcher: ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>>;
const page = () => readWorkspacePage(location.search, location.hash, location.pathname);
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.getAttribute('aria-label') === label || node.textContent?.trim() === label || node.querySelector('.om-app-sidebar-item-label')?.textContent?.trim() === label)!;
const visitExplore = async () => {
  await act(async () => writeWorkspaceHistory(workspacePageHref(location.href, { explore: true, workspaceRail: false, templates: false, community: null, medium: null })));
};
const click = async (label: string) => { expect(button(label), label).toBeTruthy(); await act(async () => button(label).click()); };
// `React.lazy` chunks commit in a later render pass, and React only flushes work when an `act` scope ends,
// so poll in short `act` scopes instead of waiting inside one scope or sleeping for a fixed delay.
async function waitForMount(query: () => unknown, message: string, attempts = 150) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (query()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
  throw new Error(`Missing mounted element: ${message}`);
}
const sidebarInput = () => container.querySelector<HTMLInputElement>('.om-app-sidebar-head input[type="search"]');
async function typeWorkspaceQuery(input: HTMLInputElement, query: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const clickSearchWorkspace = async (label: string) => {
  await click('Search workspace');
  if (sidebarInput()) {
    await typeWorkspaceQuery(sidebarInput()!, label);
    const result = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sidebar-search-results button')]
      .find(row => row.getAttribute('aria-label') === label);
    await waitForMount(result, label);
    await act(async () => result()!.click());
    expect(sidebarInput()).toBeNull();
    return;
  }
  await waitForMount(() => button(label), label);
  await click(label);
};
async function accountAction(label: string) {
  await click('Account menu');
  const item = [...document.querySelectorAll<HTMLElement>('.om-account-menu [role="menuitem"]')].find(node => node.querySelector('.om-menu-label')?.textContent === label);
  expect(item, label).toBeTruthy();
  await act(async () => item!.click());
}
async function openMcp() {
  if (button('MCP')) {
    await click('MCP');
    return;
  }
  await click('Search workspace');
  const searchInput = () => sidebarInput() ?? document.querySelector<HTMLInputElement>('[role="dialog"] input');
  await waitForMount(searchInput, 'workspace search input');
  await typeWorkspaceQuery(searchInput()!, 'MCP');
  const findMcpAction = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="option"], [role="dialog"] button')]
    .find(node => node.textContent?.includes('Connect MCP Agent'));
  await waitForMount(findMcpAction, 'Connect MCP Agent');
  await act(async () => findMcpAction()!.click());
}
async function clickWorkspaceBack() {
  await act(async () => { button('Back').click(); await new Promise(resolve => setTimeout(resolve, 0)); });
}
const traverse = async (delta: number) => { await act(async () => { history.go(delta); await new Promise(resolve => setTimeout(resolve, 0)); }); };
const settingsBack = () => container.querySelector<HTMLButtonElement>('.om-settings-heading > button.om-nav-item');
const leaveSettings = async () => {
  expect(settingsBack()?.textContent).toBe('Go back');
  await act(async () => { settingsBack()!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
};
const breadcrumb = () => container.querySelector<HTMLAnchorElement>('.om-workspace-breadcrumb a');
const returnThroughBreadcrumb = async (label: string) => {
  const link = breadcrumb();
  expect(link?.textContent).toBe(label);
  await act(async () => { link!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
};
async function mount(key = 0) { await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp key={key} /></I18nProvider>)); }
beforeAll(async () => {
  await Promise.all([preloadAllWorkspaceSurfaces(), loadWorkspaceSearchResults(), ...Object.values(workspaceMenuImports).map(load => load())]);
});

beforeEach(() => {
  // These tests cover the regular Explore layout; the legacy Explore hero runs until 2026-12-12 and the
  // Year-End arcade hero runs until 2027-01-01 00:00 (UTC+8), while the Year-End campaign runs through
  // 2027-01-01 23:59:59, so pin a clock inside the campaign after both Explore hero takeovers.
  vi.stubEnv('HTML_COMMUNITY_ENABLED', 'true');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-01T12:00:00+08:00') });
  localStorage.clear();
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '1');
  history.replaceState(null, '', firstUrl);
  editor.mounts = 0; editor.fail = false; editor.wait = async () => {};
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  fetcher = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, location.origin), projectId = url.searchParams.get('projectId') ?? first;
    if (url.pathname.endsWith('/projects') && !init?.method) return Response.json(catalog);
    if (url.pathname.includes('/sessions/')) return Response.json(catalog.sessions.find(item => url.pathname.endsWith(item.id)));
    if (url.pathname.includes('/projects/') && url.pathname.endsWith('/open')) return Response.json({ projectId: url.pathname.split('/').at(-2), revision: 'r' });
    // The OpenAI preset carries media kinds, so it stays visible in the provider list.
    if (url.pathname.endsWith('/settings/providers')) return Response.json({ providers: [provider, { ...provider, id: 'openai', label: 'OpenAI', protocol: 'openai', category: 'multimodal', kinds: ['text', 'image', 'audio'] }], models: [], defaults: {} });
    if (url.pathname.endsWith('/integration')) return Response.json(info);
    if (url.pathname.endsWith('/brand-kits')) return Response.json({ kits: [] });
    if (url.pathname.endsWith('/brand-kits/catalog')) return Response.json({ schemaVersion: 1, entries: [] });
    if (url.pathname.endsWith('/design/catalog/templates')) {
      const scenario = url.searchParams.get('scenario') ?? 'prototype';
      return Response.json({ items: [{ id: `fixture-${scenario}`, title: `Design ${scenario} fixture`, description: 'Starter design.', scenario, category: scenario, tags: [], previewUrl: 'data:text/html,Design%20template' }], nextCursor: null });
    }
    if (url.pathname.endsWith('/template-catalog')) return Response.json({ items: [{ id: 'product-promo', title: 'Product Promo', description: 'A slow product reveal.', kind: 'builtin', tags: [] }], next: null, catalogVersion: 'test' });
    // Signed in, so the header shows the account menu these navigation tests open; signed out shows Sign in instead.
    if (url.pathname.endsWith('/settings/account') && (init?.method ?? 'GET') === 'GET') return Response.json({ state: 'signed-in', plan: 'free', user: { name: 'Ada', email: 'ada@example.com' } });
    return Response.json({ projectId, revision: 'r', version: '1.2.3', agents: [], defaults: {}, state: 'signed-out' });
  });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { act(() => root.unmount()); container.remove(); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); setCloudFeatureOverridesForTest(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); history.replaceState(null, '', '/'); });

it.each(['/settings/account', '/settings/account?utm_source=campaign'])('returns to /agent from a direct account entry at %s', async url => {
  history.replaceState(null, '', url);
  await mount();

  const home = container.querySelector<HTMLButtonElement>('.om-settings-main header button');
  expect(home?.textContent).toBe('Back to home');
  await act(async () => home!.click());

  expect(location.pathname).toBe('/agent');
  expect(page()).toMatchObject({ superAgent: true, settings: null });
});

it('returns to /agent when clicking Settings Back without an in-app source page', async () => {
  history.replaceState(null, '', '/settings/subscription');
  await mount();

  await leaveSettings();

  expect(location.pathname).toBe('/agent');
  expect(page()).toMatchObject({ superAgent: true, settings: null });
});

it('cold-loads whitelisted semantic SPA path URLs directly into the requested surface', async () => {
  history.replaceState(null, '', '/settings/providers');
  await mount(0);
  expect(container.querySelector('.om-provider-settings')).not.toBeNull();
  expect(container.querySelector('.om-settings-sections [aria-current=page]')?.textContent).toContain('Model providers');
  expect(container.querySelector('.om-explore-host')).toBeNull();

  history.replaceState(null, '', '/assets');
  await mount(1);
  expect(container.querySelector<HTMLElement>('.om-assets-host')?.hidden).toBe(false);
  expect(container.querySelector('[aria-label="Asset draft"]')).not.toBeNull();

  history.replaceState(null, '', '/motion');
  await mount(2);
  expect(location.pathname).toBe('/studios/motion');
  expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();

  history.replaceState(null, '', '/mcp-setup/claude');
  await mount(3);
  expect(container.querySelector('#mcp-title')?.textContent).toContain('Claude Code');

  history.replaceState(null, '', `/editor/${second}`);
  await mount(4);
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(second);
});

it('redirects legacy Phase 4a, 4b, and 4c query bookmarks to canonical semantic paths via replace while preserving orthogonal params', async () => {
  const cases = [
    ['/?page=brand-kit&kit=mine&embed=1#project/' + first, '/brand-kit/mine', 'embed=1'],
    ['/?page=mcp&host=claude&setup=manual&embed=1#project/' + first, '/mcp-setup', 'host=claude'],
    ['/?page=model-hub&hub=gemini-4&embed=1', '/model-hub/gemini-4', 'embed=1'],
    ['/?page=skills&skillCategory=Motion+techniques&embed=1', '/skills', 'category=Motion+techniques'],
    ['/?page=assets&asset=a1&version=v1&embed=1#project/' + first, '/assets/a1', 'version=v1'],
    ['/?page=scenarios&category=campaign&embed=1', '/studios/ads', 'category=campaign'],
    ['/?page=scenario&scenario=black-friday&mode=agent&embed=1', '/scenarios/black-friday', 'mode=agent'],
    ['/?page=design&scene=deck&embed=1', '/studios/design', 'scene=deck'],
    ['/?page=cinema&scene=text-to-video&embed=1', '/create/text-to-video', 'embed=1'],
    ['/?page=sound&home=1&embed=1', '/audio', 'embed=1'],
    ['/?page=audio&scene=sfx&embed=1', '/audio/sfx', 'embed=1'],
    ['/?page=3d&skill=three-js&embed=1', '/skills/three-js', 'embed=1'],
    ['/?page=explore&community=product-films&embed=1', '/explore', 'community=product-films'],
    ['/?page=motion&embed=1', '/studios/motion', 'embed=1'],
    ['/?page=settings&section=providers&entry_from=agent_providers&embed=1', '/settings/providers', 'entry_from=agent_providers'],
    ['/?page=settings&section=mcp&host=claude&embed=1', '/settings/mcp', 'host=claude'],
    [`/?project=${first}&session=${first}&embed=1#project/${first}`, `/editor/${first}`, 'embed=1'],
  ] as const;
  for (const [index, [legacyHref, expectedPath, expectedQueryPart]] of cases.entries()) {
    history.replaceState(null, '', legacyHref);
    const beforeLength = history.length;
    await mount(index);
    expect(location.pathname).toBe(expectedPath);
    expect(location.search).toContain(expectedQueryPart);
    expect(history.length).toBe(beforeLength);
  }
}, 20_000);

it.each(settingsSections)('restores a copied %s page on a fresh mount', async section => {
  const query = section === 'mcp' ? 'page=mcp&host=claude&setup=manual' : `page=settings&section=${section}`;
  history.replaceState(null, '', firstUrl.replace('#', `&${query}#`));
  for (const key of [0, 1]) {
    await mount(key);
    expect(page().settings).toBe(section);
    expect(container.querySelector<HTMLElement>('.motion-workspace-content')?.hidden).toBe(true);
    if (section === 'mcp') {
      expect(breadcrumb()).toBeNull();
      expect(container.querySelector('#mcp-title')?.textContent).toContain('Claude Code');
      expect(container.querySelector('[role=tab][data-state=active]') || container.querySelector('a[download]')).toBeTruthy();
      expect(container.querySelector('a[download]')?.getAttribute('href')).toBe('/connect/config?host=claude');
    } else if (section === 'brand-kit') expect(document.querySelector('.om-gallery-collection-tabs [aria-current=page]')?.textContent).toContain('Official collection');
    else expect(container.querySelector('.om-settings-sections [aria-current=page]')?.textContent).toBeTruthy();
    expect(location.hash).toContain('t=12');
  }
});

it('keeps the Brand Kit collection in browser history and copied URLs', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=brand-kit#'));
  const activeTab = () => document.querySelector('.om-gallery-collection-tabs [aria-current=page]')?.textContent;
  await mount();
  expect(activeTab()).toBe('Official collection');
  await click('My brand kits');
  expect(page().brandKit).toBe('mine');
  expect(activeTab()).toBe('My brand kits');
  await traverse(-1);
  expect(activeTab()).toBe('Official collection');
  await traverse(1);
  expect(activeTab()).toBe('My brand kits');
  await mount(1);
  expect(activeTab()).toBe('My brand kits');
});

it('highlights only MCP in the workspace sidebar on the standalone guide', async () => {
  history.replaceState(null, '', '/mcp-setup?entry=workspace&host=codex');
  await mount();
  const selected = container.querySelectorAll('.om-app-sidebar-nav button[data-active="true"] .om-app-sidebar-item-label');
  expect([...selected].map(item => item.textContent)).toEqual(['MCP']);
  const icon = button('MCP').querySelector('.om-app-sidebar-item-icon');
  expect(icon?.getAttribute('data-filled')).toBe('true');
  expect(icon?.querySelector('[data-sidebar-icon="plug-line"]')).not.toBeNull();
});

it('navigates settings, MCP tabs and history without remounting or flushing the editor', async () => {
  await mount(); const draft = container.querySelector<HTMLInputElement>('[aria-label="Editor draft"]')!;
  draft.value = 'Keep this edit'; const wait = vi.fn(async () => {}); editor.wait = wait;
  await accountAction('Settings'); expect(page().settings).toBe('general');
  expect(settingsBack()).not.toBeNull();
  expect(button('Close settings')).toBeUndefined();
  await click('Appearance'); expect(page().settings).toBe('appearance');
  await openMcp(); expect(page().settings).toBe('mcp');
  expect(breadcrumb()).toBeNull();
  await click('Claude Code'); await click('Manual setup');
  expect(page()).toMatchObject({ client: 'claude', setup: 'manual' });
  await traverse(-1); expect(page().setup).toBe('agent');
  expect(container.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Claude Code');
  await traverse(-1); expect(page().client).toBe('codex');
  await traverse(-1); expect(page().settings).toBe('appearance');
  await traverse(1); expect(page().settings).toBe('mcp');
  expect(settingsBack()).toBeNull();
  expect(button('Close settings')).toBeUndefined();
  await visitExplore(); expect(page()).toMatchObject({ explore: true, settings: null });
  expect(container.querySelector('input[aria-label="Editor draft"]')).toBe(draft);
  expect(draft.value).toBe('Keep this edit'); expect(editor.mounts).toBe(1); expect(wait).not.toHaveBeenCalled();
  expect(location.search).toContain('embed=1'); expect(location.hash).toContain('t=12');
});

it('keeps one history entry per page and returns to the resolved editor after a reload', async () => {
  history.replaceState(null, '', '/?page=editor');
  const initialLength = history.length;
  await mount();
  const home = location.href;
  expect(editorProjectIdFromPath(new URL(home).pathname)).toBe(first);
  expect(history.length).toBe(initialLength);

  await openMcp();
  await accountAction('Settings');
  await click('Appearance');
  expect(history.length).toBe(initialLength + 3);
  const entry = workspaceHistoryIndex();
  await click('Appearance');
  // The editor can update its playhead while hidden. This must update only the
  // current entry, preserving the page stack and its position through a reload.
  await act(async () => writeWorkspaceHistory(`#project/${first}?v=1&t=42`, true));
  expect(history.length).toBe(initialLength + 3);
  expect(workspaceHistoryIndex()).toBe(entry);
  await mount(1);
  expect(page().settings).toBe('appearance');

  await traverse(-1); expect(page().settings).toBe('general');
  await traverse(-1); expect(page().settings).toBe('mcp');
  await traverse(-1);
  expect(location.href).toBe(home);
  expect(page().settings).toBeNull();
  expect(container.querySelector<HTMLElement>('.motion-workspace-content')?.hidden).toBe(false);
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(first);
  await traverse(1); expect(page().settings).toBe('mcp');
  await traverse(1); expect(page().settings).toBe('general');
  await traverse(1); expect(page().settings).toBe('appearance');
  expect(location.hash).toContain('t=42');
  expect(history.length).toBe(initialLength + 3);
});

it('restores provider details and returns to the providers list through history', async () => {
  await mount(); await click('Model providers');
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-provider-item')].find(node => node.textContent?.includes('OpenAI'))!.click());
  expect(page().provider).toBe('openai');
  await mount(1); expect(container.querySelector('.om-provider-items [aria-current=page]')?.textContent).toContain('OpenAI');
  expect(container.querySelector('.om-provider-settings')?.getAttribute('data-detail')).toBe('true');
  await traverse(-1); expect(page().provider).toBeNull();
  expect(container.querySelector('.om-provider-settings')?.getAttribute('data-detail')).toBe('false');
});

it('uses browser history across settings, reloads and new navigation branches', async () => {
  await mount();
  const sidebar = container.querySelector('.om-app-sidebar')!;
  expect(sidebar.querySelector('button[aria-label="Back"], button[aria-label="Forward"]')).toBeNull();
  await openMcp(); await accountAction('Settings');
  await traverse(-1); expect(page().settings).toBe('mcp');
  await mount(1);
  await traverse(1); expect(page().settings).toBe('general');
  await traverse(-1); await traverse(-1);
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(first);
  await traverse(1); expect(page().settings).toBe('mcp');
  await click('Account menu');
  const helpLink = document.querySelector<HTMLAnchorElement>('.om-account-menu a[href="https://open-design.ai/help/"]');
  expect(helpLink?.target).toBe('_blank');
});

it('uses browser history between the template gallery, its preview and the originating page', async () => {
  const detail = 'dialog[aria-label="Template preview"]';
  await mount(); await openMcp(); await click('All 30+ templates');
  const header = container.querySelector('dialog[aria-label="Template library"] header')!;
  expect(header.querySelector('button[aria-label="Back"], button[aria-label="Forward"]')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('[data-template-id="product-promo"] button')!.click());
  expect(container.querySelector(`${detail} > header`)).toBeNull();
  expect(container.querySelector(`${detail} button[aria-label="Close template preview"]`)).not.toBeNull();
  expect(container.querySelector(`${detail} button[aria-label="Previous template"]`)).not.toBeNull();
  expect(container.querySelector(`${detail} button[aria-label="Next template"]`)).not.toBeNull();
  await traverse(-1); expect(page().template).toBeNull();
  await traverse(1); expect(page().template).toBe('product-promo');
  await traverse(-1); await traverse(-1);
  expect(page()).toMatchObject({ settings: 'mcp', templates: false });
});

it('restores template details from a copied link and closes back to the originating MCP page', async () => {
  await mount(); await openMcp(); await click('Claude Code'); await click('All 30+ templates');
  expect(page()).toMatchObject({ templates: true, settings: 'mcp' });
  await act(async () => container.querySelector<HTMLButtonElement>('[data-template-id="product-promo"] button')!.click());
  expect(page().template).toBe('product-promo');
  await mount(1);
  expect(container.querySelector('dialog[aria-label="Template preview"] h2')?.textContent).toBe('Product Promo');
  await traverse(-1); expect(page().template).toBeNull();
  expect(container.querySelector<HTMLDialogElement>('dialog[aria-label="Template preview"]')?.open).toBe(false);
  await traverse(1); expect(container.querySelector<HTMLDialogElement>('dialog[aria-label="Template preview"]')?.open).toBe(true);
  await click('Close template preview'); await click('Close template library');
  expect(page()).toMatchObject({ templates: false, template: null, settings: 'mcp', client: 'claude' });
  expect(container.querySelector('#mcp-title')?.textContent).toContain('Claude Code');
});

it('restores an MCP template deep link through history and reloads', async () => {
  await mount(); await openMcp(); await click('Claude Code');
  const draft = container.querySelector<HTMLInputElement>('[aria-label="Editor draft"]');
  const link = workspacePageHref(location.href, { template: 'product-promo' });
  await act(async () => writeWorkspaceHistory(link));
  expect(page()).toMatchObject({ templates: false, template: 'product-promo', settings: 'mcp', client: 'claude' });
  expect(container.querySelector('dialog[aria-label="Template preview"] h2')?.textContent).toBe('Product Promo');
  await traverse(-1);
  expect(page()).toMatchObject({ templates: false, template: null, settings: 'mcp', client: 'claude' });
  expect(container.querySelector('dialog[aria-label="Template library"]')).toBeNull();
  expect(container.querySelector('[aria-label="Editor draft"]')).toBe(draft);
  expect(editor.mounts).toBe(1);
  await traverse(1);
  expect(container.querySelector('dialog[aria-label="Template preview"] h2')?.textContent).toBe('Product Promo');
  await mount(1);
  expect(container.querySelector('dialog[aria-label="Template preview"] h2')?.textContent).toBe('Product Promo');
  await click('Close template preview');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(container.querySelector('[data-motion-template-library]')).toBeNull();
  expect(page()).toMatchObject({ templates: false, template: null, settings: 'mcp', client: 'claude' });
});

it('opens a card over Explore video templates while the full catalogue is pending and restores the trigger', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&medium=video#'));
  const fallback = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input: string, options?: RequestInit) => {
    if (!input.includes('limit=60')) return fallback(input, options);
    return new Promise<Response>(() => {});
  });
  await mount();
  const shelf = container.querySelector('.om-explore-shelf[aria-label="Templates"]')!;
  const card = shelf.querySelector<HTMLButtonElement>('[data-template-id="product-promo"] button')!;
  await act(async () => card.click());
  const detail = container.querySelector<HTMLDialogElement>('dialog[aria-label="Template preview"]')!;
  expect(detail.open).toBe(true);
  expect(detail.querySelector('h2')?.textContent).toBe('Product Promo');
  expect(container.querySelector('[data-motion-template-library]')).toBeNull();
  expect(shelf.isConnected).toBe(true);
  await act(async () => {
    detail.dispatchEvent(new Event('cancel', { cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(page().template).toBeNull();
  expect(document.activeElement).toBe(card);
  expect(location.pathname).toBe('/explore');
  expect(location.hash).toContain('t=12');
});

it('keeps loading, retry and missing-link recovery inside a standalone preview', async () => {
  history.replaceState(null, '', '/?page=motion&template=missing');
  const fallback = fetcher.getMockImplementation()!;
  const pending: Array<(response: Response) => void> = [];
  const resolvePending = (body: unknown, init?: ResponseInit) => {
    for (const resolve of pending.splice(0)) resolve(Response.json(body, init));
  };
  fetcher.mockImplementation((input: string, options?: RequestInit) =>
    input.includes('limit=60') ? new Promise<Response>(resolve => { pending.push(resolve); }) : fallback(input, options));
  await mount();
  expect(location.pathname).toBe('/studios/motion');
  const detail = container.querySelector<HTMLDialogElement>('dialog[aria-label="Template preview"]')!;
  expect(detail.open).toBe(true);
  expect(detail.querySelector('[role=status]')?.textContent).toBe('Loading preview…');
  expect(container.querySelector('[data-motion-template-library]')).toBeNull();
  await act(async () => resolvePending({ error: 'Offline' }, { status: 503 }));
  expect(detail.querySelector('[role=alert]')?.textContent).toContain('Offline');
  await act(async () => [...detail.querySelectorAll('button')].find(button => button.textContent === 'Retry')!.click());
  await act(async () => resolvePending({ items: [], next: null }));
  expect(detail.querySelector('[role=alert]')?.textContent).toBe('This template is no longer available.');
  await click('Close template preview');
  expect(location.pathname).toBe('/studios/motion');
  expect(location.search).toBe('');
  expect(container.querySelector('[data-motion-template-library]')).toBeNull();
});

it('keeps project rows in place while switching, updating selection and reloading', async () => {
  const original = fetcher.getMockImplementation()!;
  const opened: Record<string, number> = { [first]: 20, [second]: 10 };
  let activeId = first, clock = 20;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const url = new URL(input, location.origin);
    if (url.pathname.endsWith('/projects') && !init?.method) return Response.json({
      ...catalog, activeId,
      projects: catalog.projects.map(project => ({ ...project, openedAt: opened[project.id] })),
      sessions: catalog.sessions.map(session => ({ ...session, openedAt: opened[session.id] })),
    });
    if (url.pathname.includes('/projects/') && url.pathname.endsWith('/open') && init?.method === 'POST') {
      activeId = url.pathname.split('/').at(-2)!;
      opened[activeId] = ++clock;
      return Response.json({ projectId: activeId, revision: 'r' });
    }
    return original(input, init);
  });
  const rows = () => [...container.querySelectorAll('.motion-session-list button strong')].map(node => node.textContent);
  const selected = () => container.querySelector('.motion-session-list button[aria-current="page"] strong')?.textContent;
  await mount();
  const initialOrder = rows();
  expect(initialOrder).toEqual(['First project', 'Second project']);
  expect(selected()).toBe('First project');
  for (const [title, projectId] of [['Second project', second], ['First project', first]]) {
    await click(title);
    expect(rows()).toEqual(initialOrder);
    expect(selected()).toBe(title);
    expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(projectId);
  }
  const switches = () => fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
  const completedSwitches = switches().length;
  await click('First project');
  expect(switches()).toHaveLength(completedSwitches);
  expect(rows()).toEqual(initialOrder);
  await mount(1);
  expect(rows()).toEqual(initialOrder);
  expect(selected()).toBe('First project');
});

it('restores a rejected project history entry without losing the later Forward destination', async () => {
  await mount(); await openMcp(); await click('Motion Studio'); await click('Continue editing “First project”');
  await click('Second project');
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(second);
  editor.fail = true;
  await traverse(-1); await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(editorProjectIdFromPath(location.pathname)).toBe(second);
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(second);
  expect(document.querySelector('[data-feedback-layer] [role=alert]')).not.toBeNull();
  editor.fail = false;
  await traverse(-1); expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(first);
  await traverse(-1); expect(page()).toMatchObject({ superAgent: true, superAgentMode: 'motion' });
  await traverse(2); expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(second);
});

it('opens settings without starting the retained project and resolves it only on entering the editor', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=mcp#'));
  await mount();
  expect(container.querySelector('#mcp-title')).not.toBeNull();
  expect(container.querySelector('[data-project]')).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => url.includes('/preview/open'))).toBe(false);
  await visitExplore();
  expect(page().explore).toBe(true);
  // Home trades the left sidebar for the top bar; its wordmark carries the brand.
  await waitForMount(() => container.querySelector('.om-home-topnav-brand'), 'home top bar');
  expect(container.querySelector('.om-home-topnav-brand')?.getAttribute('aria-label')).toBe('OpenDesign (Beta)');
  expect(container.querySelector('.om-home-topnav-brand .om-beta-badge')?.textContent).toBe('Beta');
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  expect(container.querySelector('.om-app-rail, [data-project]')).toBeNull();
  await click('Motion Studio'); await click('Continue editing “First project”');
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(first);
  expect(fetcher.mock.calls.some(([url]) => url.includes('/preview/open'))).toBe(true);
});

it('ignores an older pending history navigation after the user returns to the current project', async () => {
  await mount(); await click('Second project'); await openMcp(); await traverse(-1);
  let finish!: () => void;
  editor.wait = () => new Promise(resolve => { finish = resolve; });
  await traverse(-1);
  expect(editorProjectIdFromPath(location.pathname)).toBe(second);
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(second);
  // While the blocked Back save flush is pending, navigating to another page on the
  // current project and returning supersedes the older pending navigation.
  await traverse(1);
  await traverse(-1);
  await act(async () => finish());
  expect(editorProjectIdFromPath(location.pathname)).toBe(second);
  expect(container.querySelector('[data-project]')?.getAttribute('data-project')).toBe(second);
});

it('reports a missing bookmarked template and recovers without changing the retained page', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=mcp&templates=1&template=missing#'));
  await mount();
  expect(container.textContent).toContain('This template is no longer available.');
  await act(async () => container.querySelector<HTMLButtonElement>('dialog[aria-label="Template library"] [role=alert] button')!.click());
  expect(page()).toMatchObject({ settings: 'mcp', templates: true, template: null });
  expect(container.textContent).not.toContain('This template is no longer available.');
});


it('keeps Assets and editor drafts mounted across page history and restores the Assets deep link', async () => {
  await mount();
  const draft = container.querySelector<HTMLInputElement>('[aria-label="Editor draft"]')!;
  draft.value = 'Keep editor draft';
  const folder = button('Library');
  expect(container.querySelector('.om-app-rail :is([aria-label="Brand Kit"], [aria-label="Skills"], [aria-label="Template library"])')).toBeNull();
  expect(container.querySelector('.om-app-rail :is([aria-label="Workspace assets"], [aria-label="MCP · Connect Agent"])')).toBeNull();
  await act(async () => folder.click());
  expect(folder.getAttribute('aria-current')).toBe('page');
  expect(page().assets).toBe(true);
  const assetDraft = container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')!;
  assetDraft.value = 'Keep asset prompt';
  await accountAction('Brand Kit');
  expect(page()).toMatchObject({ assets: false, settings: 'brand-kit' });
  expect(container.querySelector<HTMLElement>('.om-assets-host')?.hidden).toBe(true);
  await click('New Brand Kit');
  expect(page().brandKit).toBe('new');
  await click('All brand kits'); await click('Close Brand Kit');
  // Closing lands on default home (/agent).
  expect(page().superAgent).toBe(true);
  expect(location.pathname).toBe('/agent');
  await waitForMount(() => button('Motion Studio'), 'Motion Studio');
  await click('Motion Studio'); await click('Library');
  expect(page()).toMatchObject({ assets: true, settings: null, brandKit: null });
  expect(container.querySelector('[aria-label="Asset draft"]')).toBe(assetDraft);
  expect(assetDraft.value).toBe('Keep asset prompt');
  await accountAction('Settings');
  expect(page().assets).toBe(false);
  expect(container.querySelector<HTMLElement>('.om-assets-host')?.hidden).toBe(true);
  await traverse(-1);
  expect(page().assets).toBe(true);
  expect(container.querySelector('[aria-label="Asset draft"]')).toBe(assetDraft);
  expect(assetDraft.value).toBe('Keep asset prompt');
  await visitExplore();
  expect(page().assets).toBe(false);
  expect(container.querySelector('[aria-label="Editor draft"]')).toBe(draft);
  expect(draft.value).toBe('Keep editor draft');
  expect(editor.mounts).toBe(1);
  history.replaceState(null, '', firstUrl.replace('#', '&page=assets#'));
  await mount(1);
  expect(page().assets).toBe(true);
  expect(container.querySelector<HTMLElement>('.om-assets-host')?.hidden).toBe(false);
});

it('switches studios and restores a scene through history while retaining the editor', async () => {
  await mount();
  const draft = container.querySelector<HTMLInputElement>('[aria-label="Editor draft"]')!;
  // Design Studio is no longer listed in the sidebar; its route stays reachable through history.
  await act(async () => {
    history.pushState(null, '', firstUrl.replace('#', '&page=design#'));
    window.dispatchEvent(new PopStateEvent('popstate'));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(page().designScene).toBe('prototype');
  const designPage = container.querySelector('.om-design-template-page')!;
  expect(designPage.querySelector('.om-studio-landing-hero + section h2')?.textContent).toBe('Design templates');
  const categories = [...designPage.querySelectorAll('nav button')].map(node => node.textContent);
  expect(categories).toEqual(['Prototype', 'Mobile App', 'Slide deck', 'Document', 'Poster', 'Website clone', 'Live artifact', 'WebGL']);
  await click('Design prototype fixture');
  expect(document.querySelector('[role="dialog"][aria-label="Design prototype fixture"]')?.classList.contains('om-design-tpl-detail-popup')).toBe(true);
  await click('Close');
  expect(document.querySelector('.om-design-tpl-detail-popup')).toBeNull();
  await click('Slide deck');
  expect(page().designScene).toBe('deck');
  expect(button('Design deck fixture')).toBeTruthy();
  await clickSearchWorkspace('Sound Studio');
  expect(page().studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'music' } });
  await traverse(-1);
  expect(page().designScene).toBe('deck');
  await click('Motion Studio');
  expect(page()).toMatchObject({ superAgent: true, superAgentMode: 'motion' });
  expect(container.querySelector('.om-sa-motion-tabs')).toBeTruthy();
  expect(container.querySelector('.motion-sidebar')).toBeNull();
  expect(container.querySelector('.motion-session-list [aria-current="page"]')).toBeNull();
  expect(container.querySelector<HTMLElement>('.motion-workspace-content')?.hidden).toBe(true);
  await click('Continue editing “First project”');
  expect(page().superAgent).toBe(false);
  expect(container.querySelector('[aria-label="Editor draft"]')).toBe(draft);
  expect(location.hash).toContain('t=12');
});

it('opens the Template library directly from sidebar Motion templates and returns to the retained editor', async () => {
  await mount();
  const draft = container.querySelector<HTMLInputElement>('[aria-label="Editor draft"]')!;
  draft.value = 'Keep this edit';
  await click('Motion templates');
  expect(page()).toMatchObject({ motion: false, templates: true, templateCollection: null });
  expect(container.querySelector('#om-project-navigation')).toBeNull();
  expect(button('Open project list')).toBeUndefined();
  expect(container.querySelector('main[aria-label="Motion templates"] .om-discovery-hero')).toBeNull();
  expect(container.querySelector('[data-workspace-gallery] .om-gallery-page-label')?.textContent).toBe('Template library');
  const template = container.querySelector<HTMLButtonElement>('[data-workspace-gallery] [data-template-id="product-promo"] button')!;
  await act(async () => template.click());
  expect(page()).toMatchObject({ motion: false, templates: true, template: 'product-promo' });
  await click('Close template preview');
  await click('Close template library');
  expect(page()).toMatchObject({ motion: false, templates: false, template: null });
  expect(container.querySelector<HTMLElement>('.motion-workspace-content')?.hidden).toBe(false);
  expect(container.querySelector('#om-project-navigation')?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('[aria-label="Editor draft"]')).toBe(draft);
  expect(draft.value).toBe('Keep this edit');
  expect(location.hash).toContain('t=12');
});

it('opens Motion Studio directly in Super Agent motion mode and returns to the retained editor', async () => {
  await mount();
  const draft = container.querySelector<HTMLInputElement>('[aria-label="Editor draft"]')!;
  draft.value = 'Keep this edit';
  await click('Motion Studio');
  expect(page()).toMatchObject({ superAgent: true, superAgentMode: 'motion', templates: false });
  expect(container.querySelector('#om-project-navigation')).toBeNull();
  expect(button('Open project list')).toBeUndefined();
  expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('Direct an editable Motion film');
  expect(container.querySelector('.om-sa-motion-tabs + .om-sa-dock-slot')).not.toBeNull();
  expect(container.querySelectorAll('.om-sa-motion-tab')).toHaveLength(5);
  expect(container.querySelector('.om-sa-motion-tab[aria-pressed="true"]')).toBeNull();
  expect(container.querySelector('.om-sa-composer .om-sa-motion-tabs')).toBeNull();
  expect(container.querySelector('.om-sa-mode-composer-group .om-sa-design-module-strip')).toBeNull();
  expect(container.querySelector('.om-app-shell')?.getAttribute('data-agent-landing')).toBe('motion');
  expect(container.querySelector('.om-sa-motion-landing-actions')?.textContent).toBe('Continue editing “First project”');
  // Entering Motion Studio switches to Studio Mode: hides top nav and docks the workspace sidebar.
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(container.querySelector('.om-app-sidebar-head [data-brand="editor"]')?.getAttribute('aria-label')).toBe('OpenDesign');
  await click('Continue editing “First project”');
  expect(container.querySelector('.om-app-shell')?.hasAttribute('data-agent-landing')).toBe(false);
  expect(container.querySelector<HTMLElement>('.motion-workspace-content')?.hidden).toBe(false);
  expect(container.querySelector('#om-project-navigation')?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('[aria-label="Editor draft"]')).toBe(draft);
  expect(draft.value).toBe('Keep this edit');
  expect(location.hash).toContain('t=12');
});

it('applies Motion starter settings to the composer alongside their prompts', async () => {
  await mount();
  await click('Motion Studio');
  await checkStarterSettings(container, click, button);
});

it('tracks active and expanded state on the sidebar All projects action while the dialog is open', async () => {
  await mount();
  const allProjects = button('All projects');
  expect(allProjects.getAttribute('aria-expanded')).toBe('false');
  expect(allProjects.getAttribute('data-active')).toBeNull();
  await click('All projects');
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('All projects');
  expect(allProjects.getAttribute('aria-expanded')).toBe('true');
  expect(allProjects.getAttribute('data-active')).toBe('true');
  await act(async () => document.querySelector<HTMLButtonElement>('[role=dialog] button[aria-label="Close"]')!.click());
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(allProjects.getAttribute('aria-expanded')).toBe('false');
  expect(allProjects.getAttribute('data-active')).toBeNull();
});

it('redirects legacy /?page=motion bookmarks to canonical /studios/motion and opens the editor on narrow viewports', async () => {
  vi.stubGlobal('innerWidth', 700);
  history.replaceState(null, '', firstUrl.replace('#', '&page=motion#'));
  await mount();
  expect(location.pathname).toBe('/studios/motion');
  expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Editor draft"]')).toBeNull();
  expect(button('Open project list')).toBeUndefined();
  expect(document.querySelector('.motion-sidebar-drawer')).toBeNull();
  await click('Continue editing “First project”');
  expect(page().superAgent).toBe(false);
  expect(container.querySelector('[aria-label="Editor draft"]')).not.toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('keeps an applied industry accessible on filtered Explore until it is cleared', async () => {
  // Home carries its own Motion shelf now; the industry filter lives on the filtered Explore Templates shelf.
  const fallback = fetcher.getMockImplementation()!;
  const items = [
    { id: 'business', title: 'Product reveal', industries: ['Business software'] },
    { id: 'design', title: 'Design showcase', industries: ['Design & creative tools'] },
  ].map(item => ({ ...item, kind: 'builtin', tags: [], posterUrl: '/fixture-cover.webp' }));
  fetcher.mockImplementation((input: string, init?: RequestInit) =>
    new URL(input, location.origin).pathname.endsWith('/template-catalog')
      ? Promise.resolve(Response.json({ items, next: null }))
      : fallback(input, init),
  );
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const shelf = () => container.querySelector('.om-explore-shelf[aria-label="Templates"]')!;
  const templateIds = () => [...shelf().querySelectorAll<HTMLElement>('[data-template-id]')].map(card => card.dataset.templateId);
  await click('By industry');
  const industry = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    .find(item => item.textContent === 'Business software')!;
  await act(async () => industry.click());
  expect(templateIds()).toEqual(['business']);
  expect(page().medium).toBe('video');

  await click('Business software');
  const clearIndustry = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    .find(item => item.textContent === 'All industries')!;
  await act(async () => clearIndustry.click());
  expect(templateIds()).toEqual(['business', 'design']);
  expect(shelf().querySelector('[aria-pressed="true"]')?.textContent).toBe('All');
});

it('opens Audio from the persistent top bar and switches to Text to speech without mutating defaults', async () => {
  const speech = { id: 'voice:read/v2', provider: 'voice', modelId: 'read/v2', label: 'Narrator', modality: 'audio', mode: 'text-to-speech' };
  const fallback = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path === '/motion-api/models') return Response.json({ models: [speech], nextOffset: null });
    if (path === '/motion-api/models/capabilities') return Response.json({ providers: [{ id: 'voice', available: true }], routes: {} });
    return fallback(input, init);
  });
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore#'));
  await mount();
  await click('Audio');
  expect(button('Audio').getAttribute('aria-current')).toBe('page');
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => String(path).includes('default-model'))).toBe(false);
});

it('opens a Video feature scene via Video tabs while keeping the persistent top bar full-width', async () => {
  await mount();
  await visitExplore();
  await click('Video');
  await click('Multi-shot');
  expect(page().studio).toMatchObject({ studio: { id: 'cinema' }, scene: { id: 'video-multi-shot', modality: 'video' }, landing: true });
  expect(container.querySelector('.om-studio-bar h1')?.textContent).toBe('Multi-shot');
  await waitForMount(() => container.querySelector('.om-home-topnav'), 'home top bar');
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  expect(button('Video').getAttribute('aria-current')).toBe('page');
  expect(button('Image').getAttribute('aria-current')).toBeNull();
  expect(container.querySelector('.om-home-topnav button[data-studio="cinema"]')).toBeNull();
  expect(location.pathname).toBe('/create/video-multi-shot');
  expect(container.querySelector('.om-studio-bar')?.textContent).not.toContain('Open in');
  await traverse(-3);
  expect(editorProjectIdFromPath(location.pathname)).toBe(first);
  await openMcp();
  expect(page()).toMatchObject({ explore: false, settings: 'mcp' });
});

it('reports Explore once per arrival and its home blocks, index links and top navigation as catalogue ids', async () => {
  const { trackMotion } = await import('./tracking') as unknown as { trackMotion: ReturnType<typeof vi.fn> };
  // Load the (mocked) transport first so every report below is delivered before it is read.
  await (await import('./reporting')).loadReportingTransport();
  trackMotion.mockClear();
  const rows = () => trackMotion.mock.calls.map(([event, properties]) => ({ event: event as string, properties: properties as Record<string, unknown> }));
  const clicks = () => rows().filter(row => row.event === 'ui_click').map(row => row.properties);
  const exploreViews = () => rows().filter(row => row.event === 'page_view' && row.properties.page_name === 'explore');
  const inside = (selector: string, label: string) => [...container.querySelectorAll<HTMLButtonElement>(selector + ' button')]
    .find(node => node.getAttribute('aria-label') === label || node.textContent?.trim() === label)!;
  await mount(); await visitExplore();
  expect(exploreViews()).toHaveLength(1);
  expect(exploreViews()[0].properties).toMatchObject({ medium: 'all', has_project: true, nav_layout: 'top' });
  // The game shelf reports its genre filter and its library action as Explore catalogue ids.
  const gameShelf = '.om-explore-shelf[aria-label="Game templates"]';
  await waitForMount(() => container.querySelectorAll(gameShelf + ' .om-filter-pill').length > 1, 'game genres');
  const genre = container.querySelectorAll<HTMLButtonElement>(gameShelf + ' .om-filter-pill')[1];
  await act(async () => genre.click());
  expect(clicks().at(-1)).toMatchObject({ page_name: 'explore', area: 'explore_featured', element: 'category_select', filter_group: 'uses' });
  expect(genre.getAttribute('aria-pressed')).toBe('true');
  expect(exploreViews()).toHaveLength(1);
  // A model card on Explore routes media model hubs directly into the studio Community showcase.
  await waitForMount(() => container.querySelector('.om-home-model[data-hub="seedance-2-5"]'), 'model hub card');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-home-model[data-hub="seedance-2-5"]')!.click());
  expect(clicks().at(-1)).toMatchObject({ page_name: 'explore', area: 'explore_featured', element: 'open_studio', hub_id: 'seedance-2-5', nav_target: 'model-hub' });
  expect(location.pathname).toBe('/create/text-to-video');
  expect(new URLSearchParams(location.search).get('tab')).toBe('community');
  expect(new URLSearchParams(location.search).get('hub')).toBe('seedance-2-5');
  await traverse(-1);
  expect(page().explore).toBe(true);
  await waitForMount(() => inside('.om-capability-index', 'Game Studio'), 'capability index');
  await act(async () => inside('.om-capability-index', 'Game Studio').click());
  expect(clicks().at(-1)).toMatchObject({ page_name: 'explore', area: 'capability_index', element: 'open_studio', studio_id: 'game' });
  await traverse(-1);
  await waitForMount(() => inside('.om-capability-index', 'Create video'), 'capability index generation');
  await act(async () => inside('.om-capability-index', 'Create video').click());
  expect(location.pathname).toBe('/create/text-to-video');
  await waitForMount(() => container.querySelector('.om-home-topnav'), 'home top bar');
  await click('Design Studio');
  expect(clicks().at(-1)).toMatchObject({ area: 'creative_nav', element: 'nav_studio', studio_id: 'design', nav_target: 'design', nav_layout: 'top' });
  const { validProperties } = await import('../../../tracking/core.ts');
  const { studioEvents } = await import('../../../tracking/events.ts');
  for (const row of rows()) expect(validProperties(studioEvents, row.event as keyof typeof studioEvents, row.properties), JSON.stringify(row)).toBe(true);
});

it('shows the landscape home blocks in order and keeps media examples and the Skills shelf on filtered Explore', async () => {
  await mount(); await visitExplore();
  const explore = container.querySelector('.om-explore')!;
  await waitForMount(() => explore.querySelector('.om-home-landing'), 'home landing');
  // Home: campaign + Agent, model hubs, game banners; then the game, Motion and design shelves and the news.
  expect(explore.getAttribute('data-home-landing')).toBe('true');
  expect(explore.querySelector('.om-home-agent')).not.toBeNull();
  const { modelHubs } = await import('./modelHubs');
  expect([...explore.querySelectorAll<HTMLElement>('.om-home-model')].map(card => card.dataset.hub)).toEqual(modelHubs.map(hub => hub.id));
  expect([...explore.querySelector('.om-home-templates')!.children].map(node => node.getAttribute('aria-label') ?? node.getAttribute('aria-labelledby')))
    .toEqual(['explore-claude', 'Game templates', 'explore-seedance-banner', 'Motion templates', 'Design templates', 'Skills', 'om-home-news-title']);
  expect(explore.querySelector('.om-capability-index')).not.toBeNull();
  // The previous home blocks are gone from home.
  expect(explore.querySelector('.om-feature-carousel, .om-explore-sections, [aria-labelledby="explore-featured-studios"]')).toBeNull();
  expect(explore.querySelector('nav[aria-label="Communities"], [aria-label="Media type"]')).toBeNull();

  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&medium=image#'));
  await mount(1);
  const image = container.querySelector('.om-explore')!;
  expect(image.querySelector('[aria-labelledby="explore-gpt-image"] header p')?.textContent).toBe('Create and edit images.');
  const scenes = [...image.querySelectorAll<HTMLElement>('.om-explore-feed .om-feed-group [data-scene]')];
  expect(scenes.map(card => card.dataset.scene)).toEqual(expect.arrayContaining(['image-edit', 'remove-background']));
  // The full feed spells out its action; the compact cover arrow belonged to the old home preview.
  expect(scenes.every(card => card.textContent?.includes('Use this prompt') && !card.querySelector('.om-gallery-card-arrow'))).toBe(true);

  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&medium=video#'));
  await mount(2);
  const video = container.querySelector('.om-explore')!;
  expect(video.querySelector('[aria-labelledby="explore-seedance"] header p')?.textContent).toBe('Create cinematic video.');
  await click('Preview template Product Promo');
  expect(page()).toMatchObject({ explore: true, templates: false, template: 'product-promo' });
  await traverse(-1);
  const feed = video.querySelector('.om-explore-feed .om-feed-group')!;
  expect(feed.querySelector('[data-skill-id]')).toBeNull();
  const preset = video.querySelector<HTMLButtonElement>('.om-explore-shelf[aria-label="Skills"] [data-skill-id]')!;
  expect(preset.dataset.skillId).toBeTruthy();
  await act(async () => preset.click());
  expect(page().skill).toBe(preset.dataset.skillId);
});

it('opens a collection with its filters and opens individual Explore cards directly', async () => {
  const fallback = fetcher.getMockImplementation()!;
  const item = (id: string, brand?: string) => ({ id, title: id, brand, author: 'Studio', tags: [], kind: 'reference' });
  const entries = [
    item('Unbranded'), { ...item('First launch', 'Figma'), uses: ['Product launch'] },
    { ...item('Second launch', 'Figma'), uses: ['Partnership announcement'] },
    { ...item('AI release', 'OpenAI'), uses: ['Community stories'] },
  ];
  fetcher.mockImplementation((input: string, options?: RequestInit) => {
    const url = new URL(input, location.origin);
    if (!url.pathname.endsWith('/template-catalog')) return fallback(input, options);
    const firstPage = url.searchParams.get('offset') === '0';
    return Promise.resolve(Response.json({ items: firstPage ? entries.slice(0, 2) : entries.slice(2), next: firstPage ? 2 : null, catalogVersion: 'test' }));
  });
  // Home has its own game and Motion shelves; the Templates and Skills shelves live on filtered Explore.
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const shelf = container.querySelector<HTMLElement>('.om-explore-shelf[aria-label="Templates"]')!;
  const pick = async (label: string) => {
    const target = [...shelf.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === label || node.textContent === label)!;
    await act(async () => target.click());
  };
  const works = (root: Element) => [...root.querySelectorAll<HTMLElement>('[data-template-id]')].map(work => work.dataset.templateId);
  const library = () => container.querySelector<HTMLElement>('[data-motion-template-library]')!;
  await pick('Partnership announcements');
  expect(works(shelf)).toEqual(['Second launch']);
  await pick('View all');
  expect(page().templateCollection).toBe('purpose:Partnership announcements');
  expect(library().querySelector('[aria-label="Video purpose"] [aria-pressed="true"]')?.textContent).toBe('Partnership announcements');
  expect(works(library())).toEqual(['Second launch']);
  await traverse(-1);
  await pick('Community stories');
  expect(works(shelf)).toEqual(['AI release']);
  await pick('TOP 100 brands');
  expect(works(shelf)).toEqual(['First launch', 'AI release']);
  await pick('View all');
  expect(page().templateCollection).toBe('top-100-brands');
  expect(library().querySelector('[aria-label="TOP 100 brands"]')?.getAttribute('aria-pressed')).toBe('true');
  expect([...library().querySelectorAll('[data-brand-series]')].map(card => card.getAttribute('data-brand-series'))).toEqual(['Figma', 'OpenAI']);
  const all = library().querySelector<HTMLButtonElement>('[aria-label="Video purpose"] button')!;
  await act(async () => all.click());
  expect(page().templateCollection).toBeNull();
  expect(works(library())).toContain('Unbranded');
  await traverse(-1);
  expect(shelf.querySelector('[aria-label="TOP 100 brands"]')?.getAttribute('aria-pressed')).toBe('true');
  await pick('AI & technology');
  expect(works(shelf)).toEqual(['AI release']);
  await pick('Preview template AI release');
  expect(page()).toMatchObject({ explore: true, templates: false, template: 'AI release' });
  await mount(1);
  expect(library()).toBeNull();
  expect(container.querySelector('dialog[open] h2')?.textContent).toContain('AI release');
  await traverse(-1);
  expect(page()).toMatchObject({ explore: true, templates: false, template: null });
  expect(container.querySelector('.om-explore-shelf [aria-label="Black Friday collection"]')).toBeNull();
});

it('previews a Design template from filtered Image Explore and creates a project with Use', async () => {
  const fallback = fetcher.getMockImplementation()!;
  const createDesign = vi.fn<(body: RequestInit['body']) => Response>(() => Response.json({ project: { id: 'my-design' } }));
  fetcher.mockImplementation((input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, location.origin);
    if (pathname.endsWith('/design/projects') && init?.method === 'POST') return Promise.resolve(createDesign(init.body));
    if (pathname.endsWith('/design/projects/my-design')) return Promise.resolve(new Response(null, { status: 404 }));
    return fallback(input, init);
  });
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&medium=image#'));
  await mount();
  const card = container.querySelector<HTMLElement>('[data-design-explore-section] [data-design-template="fixture-prototype"]')!;
  const cover = card.querySelector<HTMLElement>('.om-design-card-thumb')!;
  const title = card.querySelector<HTMLButtonElement>('.om-design-card-open')!;
  const use = card.querySelector<HTMLButtonElement>('button.om-design-explore-use')!;
  const details = () => document.querySelector('[role="dialog"].om-design-tpl-detail-popup');
  expect([...card.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Use', 'Design prototype fixture']);
  await act(async () => cover.click());
  expect(page().explore).toBe(true);
  expect(page().designScene).toBeUndefined();
  expect(details()?.getAttribute('aria-label')).toBe('Design prototype fixture');
  const close = details()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!;
  await act(async () => { close.click(); });
  expect(details()).toBeNull();
  await act(async () => title.click());
  expect(page().explore).toBe(true);
  expect(page().designScene).toBeUndefined();
  expect(details()?.getAttribute('aria-label')).toBe('Design prototype fixture');
  expect(createDesign).not.toHaveBeenCalled();
  await act(async () => details()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  await act(async () => use.click());
  expect(createDesign).toHaveBeenCalledOnce();
  expect(JSON.parse(String(createDesign.mock.calls[0][0]))).toMatchObject({ scenario: 'prototype', templateId: 'fixture-prototype' });
  expect(page()).toMatchObject({ designScene: 'projects', designProject: 'my-design' });
  expect(details()).toBeNull();
});

it('browses both Explore shelves, opens exact details and restores the selected categories', async () => {
  const fallback = fetcher.getMockImplementation()!;
  let finish!: (value: Response) => void;
  fetcher.mockImplementation((input: string, options?: RequestInit) => {
    const url = new URL(input, location.origin);
    if (url.pathname.endsWith('/template-catalog') && url.searchParams.get('category') === 'ads') {
      return new Promise<Response>(resolve => { finish = resolve; });
    }
    return fallback(input, options);
  });
  // Home has its own game and Motion shelves; the Templates and Skills shelves live on filtered Explore.
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const shelf = (name: string) => container.querySelector<HTMLElement>(`.om-explore-shelf[aria-label="${name}"]`)!;
  const choose = async (section: HTMLElement, label: string) => {
    const trigger = [...section.querySelectorAll('button')].find(node => node.textContent?.trim() === label)!;
    await act(async () => trigger.click());
  };
  const templates = shelf('Templates'), skills = shelf('Skills');
  // Off home, the Templates shelf carries the same contribution link as Skills, and still no dropdown.
  expect(templates.querySelector('.om-gallery-dropdown')).toBeNull();
  expect(templates.querySelector('header a')?.getAttribute('href')).toContain('CONTRIBUTING.md#submit-a-template');
  expect(skills.querySelector('header a')?.getAttribute('href')).toBe(skillSubmissionUrl);
  expect(skills.querySelector('.om-feed-skill-badge, .om-feed-card-detail')).toBeNull();
  expect([...skills.querySelectorAll('[aria-label="Skill category"] button')].map(button => button.textContent)).toEqual(['All', ...skillCategories]);
  await choose(templates, 'Product promos');
  expect(templates.querySelector('[aria-busy="true"]')).not.toBeNull();
  await choose(templates, 'Editable templates');
  await act(async () => finish(Response.json({ items: [{ id: 'late-result' }] })));
  expect(templates.querySelector('[data-template-id="late-result"]')).toBeNull();
  await act(async () => templates.querySelector<HTMLButtonElement>('[data-template-id="product-promo"] button')!.click());
  expect(page()).toMatchObject({ explore: true, templates: false, template: 'product-promo' });
  await traverse(-1);
  expect(templates.querySelector('[aria-pressed="true"]')?.textContent).toBe('Editable templates');
  await choose(skills, 'Motion techniques');
  const card = skills.querySelector<HTMLButtonElement>('[data-skill-id]')!;
  await act(async () => card.click());
  expect(page().skill).toBe(card.dataset.skillId);
  await traverse(-1);
  expect(shelf('Skills').querySelector('[aria-pressed="true"]')?.textContent).toBe('Motion techniques');
  await choose(shelf('Skills'), 'View all');
  expect(page()).toMatchObject({ skills: true, skill: null, skillCategory: 'Motion techniques' });
  expect(container.querySelector('.om-skills-library [aria-label="Skill category"] [aria-pressed="true"]')?.textContent).toBe('Motion techniques');
  await traverse(-1);
  await choose(shelf('Templates'), 'View all');
  expect(page()).toMatchObject({ explore: true, templates: true, template: null, templateCollection: 'builtin' });
});

it.each([
  ['fable-5-2', 'model-hub'],
  ['text-to-image', 'create'],
])('uses the same Back to Explore control for the %s home destination', async (target, destination) => {
  // Home's model cards and its capability index replace the old spotlight slides as the ways out of Explore.
  await mount();
  await visitExplore();
  const origin = location.href;
  const feed = container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  await waitForMount(() => feed.querySelector('.om-home-model') && feed.querySelector('.om-capability-index'), 'home blocks');
  feed.scrollTop = 56;
  const trigger = destination === 'model-hub'
    ? feed.querySelector<HTMLButtonElement>(`.om-home-model[data-hub="${target}"]`)!
    : [...feed.querySelectorAll<HTMLButtonElement>('.om-capability-index button')].find(node => node.textContent === 'Create image')!;
  await act(async () => trigger.click());
  if (destination === 'model-hub') expect(location.pathname).toBe(`/model-hub/${target}`);
  else expect(location.pathname).toBe('/create/text-to-image');
  expect(breadcrumb()).toBeNull();
  await waitForMount(() => container.querySelector('.om-back-to-explore'), 'Back to Explore');
  const returnControl = container.querySelector<HTMLButtonElement>('.om-back-to-explore');
  expect(returnControl?.textContent).toBe('Back to Explore');
  if (target === 'text-to-image') {
    const header = container.querySelector('.om-studio-bar')!;
    const sceneNav = container.querySelector('.om-dock-scene-tabs')!;
    expect(returnControl?.nextElementSibling).toBe(header.querySelector('h1'));
    expect(header.querySelector('h1')?.textContent).toBe('Create image');
    expect([...sceneNav.querySelectorAll('button')].map(tab => tab.textContent)).toEqual(['Create image', 'Edit image', 'Remove background', 'Image blend', 'Relight']);
    expect(sceneNav.querySelector('[aria-current="page"]')?.textContent).toBe('Create image');
    expect(button('Image').getAttribute('aria-current')).toBe('page');
    expect(button('Design Studio').getAttribute('aria-current')).toBeNull();
    // The index opens the plain generator; the example brief is carried only by example cards (see the Explore image example test).
    expect(container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')).not.toBeNull();
    const editTab = [...sceneNav.querySelectorAll<HTMLButtonElement>('button')].find(tab => tab.textContent === 'Edit image')!;
    await act(async () => editTab.click());
    expect(location.pathname).toBe('/create/image-edit');
    expect(button('Image').getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('.om-studio-bar h1')?.textContent).toBe('Edit image');
    expect(container.querySelector('.om-dock-scene-tabs [aria-current="page"]')?.textContent).toBe('Edit image');
    await traverse(-1);
  }
  await act(async () => { returnControl!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(location.href).toBe(origin);
  const restoredFeed = container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  expect(restoredFeed).not.toBe(feed); expect(restoredFeed.scrollTop).toBe(56);
  expect(restoredFeed.querySelector(`.om-home-model[data-hub="${destination === 'model-hub' ? target : 'gemini-4'}"]`)).not.toBeNull();
});

it.each([
  ['Idea to Motion Film', 'motion-full-chain'],
  ['E-commerce Promo Kit', 'black-friday'],
  ['Interactive Code Animation', 'gemini-4-neon'],
  ['Landing Page & Launch Kit', 'design-full-chain'],
  ['Virtual Creator Episode', 'ai-influencer'],
] as const)('launches the %s workflow from the home capability index and returns to Explore', async (title, scenarioId) => {
  // Every workflow the spotlight used to start is listed in the home capability index.
  await mount();
  await visitExplore();
  const origin = location.href;
  const feed = container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  await waitForMount(() => feed.querySelector('.om-capability-index'), 'capability index');
  feed.scrollTop = 64;
  const entry = [...feed.querySelectorAll<HTMLButtonElement>('.om-capability-index button')].find(node => node.textContent === title)!;
  expect(entry).toBeTruthy();
  await act(async () => entry.click());
  expect(location.pathname).toBe(`/scenarios/${scenarioId}`);
  expect(container.querySelector(`[data-scenario-workspace="${scenarioId}"]`)).not.toBeNull();
  const returnControl = container.querySelector<HTMLButtonElement>('.om-back-to-explore');
  if (returnControl) {
    await act(async () => { returnControl.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  } else {
    await traverse(-1);
  }
  expect(location.href).toBe(origin);
  const restoredFeed = container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  expect(restoredFeed).not.toBe(feed); expect(restoredFeed.scrollTop).toBe(64);
  expect(restoredFeed.querySelector('.om-capability-index')).not.toBeNull();
});

it('opens the design workflow directly while preserving the OpenAds game context', async () => {
  history.replaceState(null, '', '/design/prototype');
  const gameContext = { isGameSeed: true, brand: 'PALE MERIDIAN' };
  saveRunVisualSeed('design-full-chain', gameContext);
  setAdsStudioSeed({ ...gameContext, targetScenarioId: 'design-full-chain' });
  try {
    await mount();
    await click('Start workflow');
    await waitForMount(() => container.querySelector('[data-studio-view="design-full-chain"]'), 'design workflow');

    expect(page()).toMatchObject({ scenario: 'design-full-chain', scenarioEntry: 'design', scenarioRun: null });
    // Design Studio stays highlighted while Marketing Studio does not double-highlight.
    expect(button('Design Studio').getAttribute('aria-current')).toBe('page');
    expect(button('Marketing Studio').getAttribute('aria-current')).toBeNull();
    expect(container.querySelector('.om-scenario-host')?.classList.contains('om-route-surface')).toBe(false);
    expect(container.querySelector('.om-ads-cat-bar')).toBeNull();
    const setupCard = container.querySelector('.om-ads-workspace[data-layout="focus"] .om-ads-inspector--clean');
    expect(setupCard).not.toBeNull();
    expect(setupCard?.textContent).not.toMatch(/Steam|TapTap|PALE MERIDIAN/);
    expect(button('Games')).toBeUndefined();
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/phase1/call'))).toBe(false);
    expect(readRunVisualSeed('design-full-chain')).toEqual(gameContext);
    expect(peekAdsStudioSeed('design-full-chain')).toMatchObject(gameContext);
  } finally {
    clearAdsStudioSeed();
    saveRunVisualSeed('design-full-chain', null);
  }
});

it('opens Gemini 4 Community from its home model card and preserves the legacy /model-hub/gemini-4 video wall', async () => {
  await mount();
  await visitExplore();
  const card = () => container.querySelector<HTMLButtonElement>('.om-explore-host:not([hidden]) .om-home-model[data-hub="gemini-4"]');
  await waitForMount(card, 'Gemini 4 card');
  await act(async () => card()!.click());
  expect(page()).toMatchObject({ explore: false, modelHub: null, studioTab: 'community', communityHub: 'gemini-4' });
  expect(location.pathname).toBe('/create/text-to-video');
  expect(new URLSearchParams(location.search).get('tab')).toBe('community');
  expect(new URLSearchParams(location.search).get('hub')).toBe('gemini-4');
  await traverse(-1);
  expect(page().explore).toBe(true);

  // Direct visits to the legacy /model-hub/gemini-4 URL still render the full HubVideoWall.
  await visitPath('/model-hub/gemini-4');
  expect(page()).toMatchObject({ explore: false, modelHub: 'gemini-4' });
  await waitForMount(() => container.querySelector('.om-model-hub-hero h1'), 'Gemini 4 hub');
  expect(container.querySelector('.om-model-hub-hero h1')?.textContent).toBe('Gemini 4 Neon');
  const wall = () => [...container.querySelectorAll<HTMLButtonElement>('.om-hub-video .om-gallery-cover')];
  expect(wall()).toHaveLength(gemini4Videos.length);
  await act(async () => wall()[0].click());
  const detail = () => document.querySelector<HTMLDialogElement>('dialog.om-hub-video-detail')!;
  const count = () => detail().textContent?.match(/(\d+) \/ \d+/)?.[1];
  expect(count()).toBe('1');
  expect(detail().querySelector<HTMLAnchorElement>('a[aria-label="Source"]')?.href).toMatch(/^https:\/\/x\.com\//);
  const firstTitle = detail().querySelector('.om-media-detail-title')?.textContent;
  await act(async () => detail().querySelector<HTMLButtonElement>('button[aria-label="Next template"]')!.click());
  expect(count()).toBe('2');
  expect(detail().querySelector('.om-media-detail-title')?.textContent).not.toBe(firstTitle);
  expect(detail().querySelector('button[aria-label="Copy contribution brief"]')).toBeTruthy();
  await act(async () => detail().querySelector<HTMLButtonElement>('button[aria-label="Close template preview"]')!.click());
  expect(document.querySelector('dialog.om-hub-video-detail')).toBeNull();
  expect(page().modelHub).toBe('gemini-4');
  const tab = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.om-hub-videos nav button')].find(node => node.textContent === label)!;
  expect(tab('Made in code')).toBeUndefined();
  expect(tab('Gemini 4 Neon')).toBeUndefined();
  await act(async () => tab('3D scene').click());
  expect(wall().length).toBeGreaterThan(0);
  expect(wall().length).toBeLessThan(gemini4Videos.length);
  expect(wall().every(card => card.querySelector('.om-gallery-avatar'))).toBe(true);
  await act(async () => tab('All').click());
  expect(wall()).toHaveLength(gemini4Videos.length);
  await click('Back to Explore');
  expect(page()).toMatchObject({ explore: true, modelHub: null });
});

it('resumes the current project from Motion Studio when edit timestamps are missing', async () => {
  history.replaceState(null, '', firstUrl.replaceAll(first, second));
  await mount();
  expect(container.querySelector('[aria-label="Editor draft"]')?.getAttribute('data-project')).toBe(second);
  await click('Motion Studio');
  await click('Continue editing “Second project”');
  expect(page()).toMatchObject({ explore: false, motion: false, templates: false });
  expect(container.querySelector('[aria-label="Editor draft"]')?.getAttribute('data-project')).toBe(second);
  expect(container.querySelector('.motion-session-list [aria-current="page"]')?.getAttribute('aria-label')).toBe('Second project');
});

it('resumes the open project from Explore with browser Back without remounting its editor', async () => {
  // Home no longer has a resume button (see the report); Back is the way to the project left open.
  history.replaceState(null, '', firstUrl.replaceAll(first, second));
  await mount();
  const draft = container.querySelector('[aria-label="Editor draft"]');
  expect(draft?.getAttribute('data-project')).toBe(second);
  await visitExplore();
  expect(page().explore).toBe(true);
  await waitForMount(() => container.querySelector('.om-home-landing'), 'home');
  await traverse(-1);
  expect(page()).toMatchObject({ explore: false, motion: false });
  expect(container.querySelector<HTMLElement>('.motion-workspace-content')?.hidden).toBe(false);
  expect(container.querySelector('[aria-label="Editor draft"]')).toBe(draft);
  expect(container.querySelector('[aria-label="Editor draft"]')?.getAttribute('data-project')).toBe(second);
  await traverse(1);
  expect(page().explore).toBe(true);
});

it.each([
  { name: 'sample only', projects: [{ id: 'project', title: 'Sample', titleKey: 'OpenMotion Sample Video' }], label: 'Edit sample', target: 'project' },
  { name: 'recent personal project before the sample', projects: [
    { id: 'project', title: 'Sample', titleKey: 'OpenMotion Sample Video', openedAt: 300 },
    { id: first, title: 'First project', openedAt: 100 },
    { id: second, title: 'Second project', openedAt: 200 },
  ], label: 'Continue editing “Second project”', target: second },
  { name: 'user-renamed sample', projects: [{ id: 'project', title: 'My film', titleKey: null }], label: 'Continue editing “My film”', target: 'project' },
])('uses the same Motion editor label and destination for $name', async ({ projects, label, target }) => {
  history.replaceState(null, '', '/agent?mode=motion');
  const sessions = projects.map(({ id, title }) => ({
    id, artifacts: [{ id, projectId: id, kind: 'motion-project', title }],
  }));
  const fallback = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path.endsWith('/projects') && !init?.method) return Promise.resolve(Response.json({ projects, sessions, activeId: projects[0].id }));
    if (path.includes('/sessions/')) return Promise.resolve(Response.json(sessions.find(session => path.endsWith(session.id))));
    return fallback(input, init);
  });
  await mount();
  await click(label);
  expect(editorProjectIdFromPath(location.pathname)).toBe(target);
  expect(container.querySelector('[aria-label="Editor draft"]')?.getAttribute('data-project')).toBe(target);
});

it('omits the Motion editor action without an available project', async () => {
  history.replaceState(null, '', '/agent?mode=motion');
  const fallback = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input: string, init?: RequestInit) =>
    new URL(input, location.origin).pathname.endsWith('/projects') && !init?.method
      ? Promise.resolve(Response.json({ projects: [], activeId: null }))
      : fallback(input, init));
  await mount();
  expect(container.querySelector('.om-sa-motion-tabs')).not.toBeNull();
  expect(container.querySelector('.om-sa-motion-landing-actions')).toBeNull();
});

it('resumes a confirmed Motion edit ahead of a more recently opened project', async () => {
  const edited = '33333333-3333-3333-3333-333333333333';
  const fallback = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input: string, init?: RequestInit) =>
    new URL(input, location.origin).pathname.endsWith('/projects') && !init?.method
      ? Promise.resolve(Response.json({ ...catalog, projects: [
          { id: first, title: 'First project', openedAt: 300 },
          { id: edited, title: 'Edited film', openedAt: 100 },
        ] }))
      : fallback(input, init));
  history.replaceState(null, '', '/agent?mode=motion');
  await mount();
  expect(button('Continue editing “First project”')).toBeTruthy();
  await act(async () => {
    observeStudioSavedAt(edited, 200);
    observeStudioSavedAt(first, 150);
  });
  await click('Continue editing “Edited film”');
  expect(editorProjectIdFromPath(location.pathname)).toBe(edited);
});

it('opens each home example and the image creation entry', async () => {
  // Home's Featured studios tabs and Image creation preview became the game shelf, the Motion shelf and the top bar.
  await mount(); await visitExplore();
  const home = () => container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  await waitForMount(() => home().querySelector('.om-home-templates'), 'home shelves');
  expect(home().querySelectorAll('.om-studio-collection, [aria-labelledby="explore-featured-studios"]')).toHaveLength(0);
  const gameCard = () => home().querySelector<HTMLButtonElement>('.om-explore-shelf[aria-label="Game templates"] .om-gallery-cover');
  await waitForMount(gameCard, 'game card');
  await act(async () => gameCard()!.click());
  expect(page()).toMatchObject({ specialty: { id: 'game' } });
  expect(page().gameId).toBeTruthy();
  await traverse(-1);
  expect(page().explore).toBe(true);
  const motionCard = () => home().querySelector<HTMLElement>('.om-explore-shelf[aria-label="Motion templates"] [data-template-id]');
  await waitForMount(motionCard, 'Motion card');
  const templateId = motionCard()!.dataset.templateId;
  await act(async () => motionCard()!.querySelector('button')!.click());
  expect(page()).toMatchObject({ explore: true, templates: false, template: templateId });
  await traverse(-1);
  await click('Video');
  expect(page().studio).toMatchObject({ scene: { id: 'text-to-video' } });
  expect(button('Video').getAttribute('aria-current')).toBe('page');
  await traverse(-1);
  await click('Image');
  expect(location.pathname).toBe('/create/text-to-image');
  expect(page().studio).toMatchObject({ landing: true, scene: { id: 'text-to-image' } });
  expect(button('Image').getAttribute('aria-current')).toBe('page');
  await traverse(-1);
  // Image examples keep their brief on the filtered Image page.
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&medium=image#'));
  await mount(1);
  const imageExample = container.querySelector<HTMLButtonElement>('.om-explore-feed .om-feed-group [data-scene="text-to-image"]')!;
  await act(async () => imageExample.click());
  expect(page().studio).toMatchObject({ landing: true, scene: { id: 'text-to-image' } });
  expect(button('Image').getAttribute('aria-current')).toBe('page');
  expect(container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')?.value).toContain('amber glass bottle');
  await traverse(-1);
  await click('Design Studio');
  // Design Studio opens Super Agent in its design mode, on the interactive prototype module.
  expect(page()).toMatchObject({ superAgent: true, superAgentMode: 'design', superAgentDesignModule: 'prototype', studio: null });
  await traverse(-1);
});

it('opens a saved media collection and returns to home from the global Explore entry', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&medium=audio#'));
  await mount();
  expect(container.querySelector('.om-explore h1')?.textContent).toBe('Audio');
  expect([...container.querySelectorAll<HTMLElement>('.om-studio-collection')].map(section => section.dataset.studio)).toEqual(['sound']);
  await visitExplore();
  expect(page()).toMatchObject({ explore: true, community: null, medium: null });
  await waitForMount(() => container.querySelector('.om-home-landing'), 'home');
  expect(container.querySelectorAll('.om-explore-host:not([hidden]) .om-studio-collection')).toHaveLength(0);
  expect(container.querySelector('.om-explore-host:not([hidden]) .om-explore-shelf[aria-label="Game templates"]')).not.toBeNull();
});

it('plays Explore model previews only for visible cards in an active tab with motion enabled', async () => {
  const observed = new Map<Element, (visible: boolean) => void>();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) {
      observed.set(target, visible => this.callback([{ target, isIntersecting: visible, intersectionRatio: Number(visible) }]));
    }
    unobserve() {}
    disconnect() {}
  });
  const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
  const motion = Object.assign(new EventTarget(), { matches: false, media: reducedMotionQuery, onchange: null, addListener: () => {}, removeListener: () => {} });
  const originalMatchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation(query => query === reducedMotionQuery ? motion : originalMatchMedia(query));
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  history.replaceState(null, '', '/explore');
  await mount();

  const featuredCards = () => [...container.querySelectorAll<HTMLElement>('.om-home-row-studios [data-hub]')].slice(0, 4);
  await waitForMount(() => {
    const cards = featuredCards();
    return cards.length === 4 && cards.every(card => observed.has(card.querySelector('img')!));
  }, 'featured model previews');
  const cards = featuredCards();
  expect(cards.map(card => card.dataset.hub)).toEqual(['seedance-2-6', 'nano-banana-3', 'happywan', 'seedance-2-5']);
  const posters = cards.map(card => card.querySelector('img')!);
  const playing = () => cards.map(card => Boolean(card.querySelector('video[src]')));
  expect(playing()).toEqual([false, false, false, false]);
  await act(async () => observed.get(posters[0])!(true));
  expect(playing()).toEqual([true, false, false, false]);
  const firstPlayer = cards[0].querySelector('video')!;
  await act(async () => {
    observed.get(posters[0])!(false);
    observed.get(posters[1])!(true);
  });
  expect(firstPlayer.hasAttribute('src')).toBe(false);
  expect(playing()).toEqual([false, true, false, false]);

  hidden.mockReturnValue(true);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(playing()).toEqual([false, false, false, false]);
  hidden.mockReturnValue(false);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(playing()).toEqual([false, true, false, false]);

  motion.matches = true;
  await act(async () => motion.dispatchEvent(new Event('change')));
  expect(playing()).toEqual([false, false, false, false]);
});

it('rotates the home Agent hint while keeping home content cards still', async () => {
  const observed = new Map<Element, (visible: boolean) => void>();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) {
      observed.set(target, visible => this.callback([{ target, isIntersecting: visible, intersectionRatio: Number(visible) }]));
    }
    unobserve() {}
    disconnect() {}
  });
  // Only Date + intervals are faked (pinned before Year-End Hero takeover) so mounting still uses real timeouts.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(Date.parse('2026-12-09T12:00:00+08:00'));
  try {
  await mount(); await visitExplore();
  const home = container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  const cardSelectors = ['.om-home-model[data-hub="gpt-image-2-6"]', '.om-explore-shelf[aria-label="Game templates"] .om-gallery-cover', '.om-explore-shelf[aria-label="Motion templates"] [data-template-id]'];
  const homeInput = () => home.querySelector<HTMLTextAreaElement>('textarea[aria-label="Create anything"]');
  await waitForMount(() => homeInput() && cardSelectors.every(selector => home.querySelector(selector)), 'home Agent input and cards');
  const input = homeInput()!;
  const cards = cardSelectors.map(selector => home.querySelector<HTMLElement>(selector)!);
    await act(async () => { cards.forEach(card => observed.get(card)?.(true)); });
    const first = input.placeholder;
    expect(first).toBe(HOME_PLACEHOLDER_PROMPTS[0]);
    for (const card of cards) expect(card.querySelector('video[src]')).toBeNull();
    for (const next of HOME_PLACEHOLDER_PROMPTS.slice(1)) {
      await act(async () => { vi.advanceTimersByTime(2800); });
      expect(input.placeholder).toBe(next);
    }
    await act(async () => { vi.advanceTimersByTime(2800); });
    expect(input.placeholder).toBe(first);
    for (const card of cards) expect(card.querySelector('video[src]')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('hides the retired Black Friday collection on Explore and falls back to the standard template library', async () => {
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const shelf = container.querySelector<HTMLElement>('.om-explore-shelf[aria-label="Templates"]')!;
  const shelfButton = (label: string) => [...shelf.querySelectorAll<HTMLButtonElement>('button')].find(node => node.getAttribute('aria-label') === label || node.textContent === label);
  expect(shelfButton('Black Friday collection')).toBeUndefined();

  // Direct links to the legacy collection query fall back to the standard template library.
  history.replaceState(null, '', '/explore?medium=video&templates=1&collection=black-friday');
  await mount(1);
  expect(page()).toMatchObject({ explore: true, templates: true, templateCollection: null });
  expect(container.querySelector('[data-black-friday]')).toBeNull();
  expect(container.querySelector('[aria-label="Video purpose"]')).toBeTruthy();
  expect(container.querySelector('[aria-label="Video purpose"] [aria-label="Black Friday collection"]')).toBeNull();
});

it('redirects legacy /cinema routes to /create and keeps cinemaTemplate drafts editable without submitting', async () => {
  history.replaceState(null, '', '/cinema');
  await mount();
  expect(location.pathname).toBe('/create/text-to-video');
  expect(page().cinemaLanding).toBeUndefined();
  expect(page()).toMatchObject({ studio: { landing: true, scene: { id: 'text-to-video' } } });
  expect(button('Video').getAttribute('aria-current')).toBe('page');
  expect(button('Cinema Studio')).toBeUndefined();

  // Cinema template links still preload editable drafts without auto-submitting generation.
  history.replaceState(null, '', '/cinema/image-to-video?cinemaTemplate=sd-4k-night-rainstorm-dramatic-cinema');
  await mount(1);
  expect(location.pathname).toBe('/create/image-to-video');
  expect(page()).toMatchObject({ cinemaTemplate: 'sd-4k-night-rainstorm-dramatic-cinema', studio: { scene: { id: 'image-to-video' } } });
  expect(container.querySelector<HTMLInputElement>('.om-creative-workspace input')?.value).toContain('starting frame');

  history.replaceState(null, '', '/create/text-to-video?cinemaTemplate=sd-4k-interstellar-planetary-rings-horizon');
  await mount(2);
  expect(location.pathname).toBe('/create/text-to-video');
  expect(container.querySelector<HTMLInputElement>('.om-creative-workspace input')?.value).toContain('ringed gas-giant planet');
  expect(fetcher.mock.calls.some(([, options]) => options?.body && String(options.body).includes('"action":"generate"'))).toBe(false);
});

it('carries a Community template brief and an Explore image example without submitting generation', async () => {
  await mount(); await clickSearchWorkspace('Product films');
  expect(page().community).toBe('product-films');
  const collectionUrl = location.href;
  await click('Use this prompt');
  expect(page().studio).toMatchObject({ landing: true, scene: { id: 'text-to-video' } });
  expect(location.pathname).toBe('/create/text-to-video');
  expect(container.querySelector<HTMLInputElement>('.om-creative-workspace input')?.value).toBe('A slow product reveal.');
  await traverse(-1);
  expect(location.href).toBe(collectionUrl);
  // Image examples left home; the filtered Image page carries them.
  await visitExplore();
  expect(page().explore).toBe(true);
  history.replaceState(null, '', '/explore?medium=image');
  await mount(1);
  const exploreUrl = location.href;
  const imageCard = container.querySelector<HTMLButtonElement>('.om-explore-feed .om-feed-group [data-scene="image-edit"]')!;
  await act(async () => imageCard.click());
  expect(page().studio).toMatchObject({ scene: { id: 'image-edit' }, landing: true });
  expect(location.pathname).toBe('/create/image-edit');
  expect(container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')?.value).toContain('Keep the speaker in place');
  await traverse(-1);
  expect(location.href).toBe(exploreUrl);
  expect(fetcher.mock.calls.some(([, options]) => options?.body && String(options.body).includes('"action":"generate"'))).toBe(false);
});

it('recovers community templates and opens the library from the filtered Explore feed', async () => {
  // The Community preview left home with the old blocks; the filtered Video page keeps the feed, its retry and the model features.
  const fallback = fetcher.getMockImplementation()!;
  const template = (id: string) => ({ id, title: id, description: 'A product reveal.', kind: 'builtin', tags: [] });
  let failures = 0;
  fetcher.mockImplementation(async (input: string, options?: RequestInit) => {
    const url = new URL(input, location.origin);
    if (!url.pathname.endsWith('/template-catalog')) return fallback(input, options);
    if (url.searchParams.get('limit') === '60') return fallback(input, options);
    if (failures++ === 0) return new Response(null, { status: 503 });
    return Response.json({ offset: 0, items: ['first', 'second', 'second'].map(template), next: 2 });
  });
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const feed = container.querySelector('.om-explore-feed')!;
  expect(feed.textContent).toContain('Templates could not be loaded.');
  await click('Retry');
  const modelHeaders = container.querySelectorAll('.om-model-feature-copy');
  expect(Array.from(modelHeaders, header => Array.from(header.children, item => item.tagName))).toEqual([['H2', 'P', 'BUTTON']]);
  const feature = container.querySelector('#explore-seedance')!.closest('section')!;
  expect(container.querySelector('#explore-seedance')!.previousElementSibling).toBeNull();
  expect(feature.querySelector('.om-feed-card-label, .om-feed-card-description')).toBeNull();
  expect(feature.querySelectorAll('.om-story-card')).toHaveLength(4);
  for (const card of feature.querySelectorAll('.om-story-card')) {
    expect(card.parentElement?.querySelector('.om-story-cover-caption > strong')?.textContent).toBeTruthy();
    expect(card.querySelector(':scope > strong')).toBeNull();
  }
  expect([...feature.querySelectorAll('.om-story-cover-action')].map(action => action.textContent))
    .toEqual(['Use prompt', 'Use prompt', 'Use prompt', 'Use prompt']);
  const lunarCredit = feature.querySelector<HTMLAnchorElement>('.om-explore-credit a[href^="https://images.nasa.gov/"]')!;
  expect(lunarCredit.textContent).toBe('NASA · AS11-40-5903');
  expect(lunarCredit.closest('button')).toBeNull();
  const lunarTitle = lunarCredit.parentElement?.nextElementSibling;
  expect(lunarTitle?.textContent).toBe('Three-shot lunar story');
  expect(lunarCredit.closest('.om-story-item')?.querySelector('button')?.getAttribute('aria-labelledby')).toBe(lunarTitle?.id);
  // Duplicate catalog ids are shown once.
  expect([...feed.querySelectorAll('[data-template-id]')].map(node => node.getAttribute('data-template-id'))).toEqual(['first', 'second']);
  await click('View all templates');
  expect(page()).toMatchObject({ explore: true, templates: true, creators: false });
  await traverse(-1);
  history.replaceState(null, '', '/explore?medium=image');
  await mount(1);
  const image = container.querySelector('#explore-gpt-image')!.closest('section')!;
  expect(image.querySelectorAll('.om-story-card')).toHaveLength(4);
  expect([...image.querySelectorAll('.om-story-cover-action')].map(action => action.textContent))
    .toEqual(['Use prompt', 'Use prompt', 'Use prompt', 'Use prompt']);
});

it('opens 3D motion technique tiles directly on /skills without looping through deprecated /studios/3d', async () => {
  await mount(); await clickSearchWorkspace('3D motion');
  const feed = container.querySelector<HTMLElement>('.om-explore')!;
  feed.scrollTop = 326;
  await act(async () => feed.querySelector<HTMLButtonElement>('.om-scene-tile')!.click());
  expect(location.pathname).toBe('/skills/three-js');
  expect(page()).toMatchObject({ skills: true, specialty: null, skill: 'three-js', community: '3d-motion' });
  expect(container.querySelector('.om-studio-coming-soon')).toBeNull();
  await waitForMount(() => button('Copy for Agent'), '3D skill detail');
  expect(button('Copy for Agent')).toBeDefined();
  expect(button('Create a shot from this brief')).toBeUndefined();
  await traverse(-1);
  expect(page()).toMatchObject({ explore: true, community: '3d-motion', specialty: null, skill: null });
  const restoredFeed = container.querySelector<HTMLElement>('.om-explore')!;
  expect(restoredFeed).not.toBe(feed);
  expect(restoredFeed.scrollTop).toBe(326);
});

const visitPath = (path: string) => act(async () => { history.pushState(null, '', path); window.dispatchEvent(new PopStateEvent('popstate')); });

it('lists primary destinations in the browse top bar and switches to the Super Agent studio sidebar in studios', async () => {
  history.replaceState(null, '', '/explore');
  await mount();
  const topNav = container.querySelector('.om-home-topnav nav.om-home-topnav-links')!;
  const topDestinations = [...topNav.querySelectorAll('button')].map(node => node.textContent?.trim());
  expect(topNav.querySelector('[data-studio="game"]')?.getAttribute('data-badge')).toBeNull();
  expect(topDestinations).toEqual(['Explore', 'Game Studio', 'Marketing Studio', 'Motion Studio', 'Design Studio', 'Short Drama Studio', 'Image', 'Video', 'Audio', 'HTML Hub', 'Community', 'MCP', 'Plugins']);
  expect(topNav.querySelector('a[data-external-product]')).toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();

  // Entering a studio replaces the browse top bar with the workspace sidebar.
  await click('Game Studio');
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(container.querySelector('.om-app-sidebar-head [data-brand="editor"]')?.getAttribute('aria-label')).toBe('OpenDesign');
  const logo = container.querySelector<HTMLElement>('.om-app-sidebar-head [data-brand="editor"]')!;
  expect(logo.closest('button')).not.toBeNull();
  await act(async () => logo.click());
  expect(page().superAgent).toBe(true);
  expect(page().superAgentChat).toBeNull();
  expect(container.querySelector('.om-app-sidebar-new-task')?.getAttribute('aria-current')).toBe('page');
  const railNav = container.querySelector('.om-app-sidebar nav.om-app-sidebar-nav')!;
  const railDestinations = [...railNav.querySelectorAll('button')].map(node => node.querySelector('.om-app-sidebar-item-label')?.textContent?.trim());
  expect(railDestinations).toEqual(['Explore', 'HTML Community', 'Library', 'MCP', 'Marketing & Ads', 'Film & Drama', 'Motion Studio', 'Design Studio', 'Game Studio']);
  expect([...railNav.querySelectorAll('[data-badge]')].map(node => [node.getAttribute('data-studio'), node.getAttribute('data-badge')])).toEqual([['tv', 'NEW']]);
  expect(railNav.querySelector('[data-studio="ads"] [data-sidebar-icon]')?.getAttribute('data-sidebar-icon')).toBe('ads-studio-line');
  const tvIcon = railNav.querySelector('[data-studio="tv"] svg.om-sidebar-anim-icon.om-ic-drama');
  expect(tvIcon?.getAttribute('data-sidebar-icon')).toBe('drama-slate-line');
  expect(tvIcon?.querySelector('.om-ic-clap-top')).not.toBeNull();
  const animatedRailLabels = new Set(['Explore', 'Library', 'MCP', 'Marketing & Ads', 'Film & Drama', 'Motion Studio', 'Design Studio', 'Game Studio']);
  const animatedButtons = [...railNav.querySelectorAll('button')].filter(buttonEl =>
    buttonEl.hasAttribute('data-studio') || animatedRailLabels.has(buttonEl.querySelector('.om-app-sidebar-item-label')?.textContent?.trim() ?? ''),
  );
  expect(animatedButtons).toHaveLength(animatedRailLabels.size);
  for (const buttonEl of animatedButtons) {
    expect(buttonEl.querySelector('svg.om-sidebar-anim-icon')).not.toBeNull();
  }
  const createAction = container.querySelector('.om-app-sidebar .om-app-sidebar-new-task')!;
  expect(createAction.querySelector('.om-app-sidebar-item-label')?.textContent?.trim()).toBe('Create');
  expect(createAction.querySelector('[data-sidebar-icon]')?.getAttribute('data-sidebar-icon')).toBe('sparkling-square-line');

  // Switching to Marketing & Ads from the workspace sidebar opens /studios/ads while keeping the sidebar docked.
  await click('Marketing & Ads');
  expect(location.pathname).toBe('/studios/ads');
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(button('Marketing & Ads').getAttribute('aria-current')).toBe('page');
  expect(button('Marketing & Ads').querySelector('[data-filled="true"] [data-sidebar-icon]')?.getAttribute('data-sidebar-icon')).toBe('ads-studio-line');
  expect(button('Game Studio').getAttribute('aria-current')).toBeNull();
  expect(button('Game Studio').querySelector('[data-filled="true"]')).toBeNull();

  // Returning to Explore restores the top bar; opening Image keeps the top bar full-width without the studio workspace rail.
  await visitExplore();
  await click('Image');
  expect(page().studio).toMatchObject({ studio: { id: 'design' }, scene: { id: 'text-to-image' }, landing: true, model: null });
  expect(button('Image').getAttribute('aria-current')).toBe('page');
  expect(button('Design Studio').getAttribute('aria-current')).toBeNull();
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();

  // Image scene tabs switch between Remove background, Image blend, and Relight cleanly.
  await click('Remove background');
  expect(page().studio).toMatchObject({ scene: { id: 'remove-background' }, landing: true, model: null });
  expect(container.querySelector('.om-studio-bar h1')?.textContent).toBe('Remove background');
  expect(container.querySelector('.om-dock-scene-tabs button[aria-current="page"]')?.textContent).toBe('Remove background');
  for (const [label, scene] of [['Image blend', 'image-blend'], ['Relight', 'relight']]) {
    await click(label);
    expect(page().studio, label).toMatchObject({ scene: { id: scene }, landing: true, model: null });
    const header = container.querySelector('.om-studio-bar')!;
    expect(header.getAttribute('data-image-bar')).toBe('true');
    expect(header.querySelector('h1.sr-only')?.textContent).toBe(label);
    expect(header.querySelector('.om-studio-heading-icon')).toBeNull();
    expect(container.querySelector('.om-dock-scene-tabs button[aria-current="page"]')?.textContent).toBe(label);
    expect(container.querySelectorAll('.om-dock-scene-tab > svg')).toHaveLength(5);
  }

  // All three video scenes keep their text-only tabs in the parameter panel.
  await click('Video');
  for (const [label, scene] of [['Camera control', 'video-camera-control'], ['Multi-shot', 'video-multi-shot'], ['Create video', 'text-to-video']]) {
    await click(label);
    expect(page().studio).toMatchObject({ studio: { id: 'cinema' }, scene: { id: scene }, landing: true });
    const modes = container.querySelector('.om-video-panel-modes nav')!;
    expect(modes.querySelector('[aria-current="page"]')?.textContent).toBe(label);
    expect(modes.querySelectorAll('button')).toHaveLength(3);
    expect(modes.querySelector('svg')).toBeNull();
    expect(container.querySelector('.om-studio-bar h1.sr-only')?.textContent).toBe(label);
  }
});

it('keeps Explore in the workspace from the inspiration shortcut and full-width from a direct link', async () => {
  history.replaceState(null, '', '/studios/game');
  await mount();
  const rail = container.querySelector('.om-app-sidebar')!;
  const expectInspiration = () => {
    expect(location.pathname).toBe('/explore');
    expect(page()).toMatchObject({ explore: true, workspaceRail: true });
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    expect([...container.querySelectorAll('.om-app-sidebar button[aria-current="page"]')]).toEqual([button('Explore')]);
  };

  const { trackMotion } = await (await import('./reporting')).loadReportingTransport();
  await click('Explore');
  expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({
    area: 'creative_nav', element: 'nav_explore', nav_target: 'explore', nav_layout: 'sidebar',
  }));
  expectInspiration();
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  await waitForMount(() => container.querySelector('.om-explore-host:not([hidden]) .om-home-landing'), 'embedded Explore');
  await click('Library');
  expect(new URLSearchParams(location.search).has('entry')).toBe(false);
  await traverse(-1);
  expectInspiration();
  await mount(1);
  expectInspiration();

  await visitExplore();
  expect(location.pathname).toBe('/explore');
  expect(new URLSearchParams(location.search).has('entry')).toBe(false);
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
});

it.each(['/agent', '/explore'])('shows mobile media shortcuts only on standalone browse pages (%s)', async path => {
  vi.stubGlobal('innerWidth', 390);
  history.replaceState(null, '', path);
  await mount();
  await click('Open sidebar');
  const drawer = document.querySelector('.om-app-sidebar-drawer')!;
  expect(drawer.querySelector('.om-app-sidebar-tasks')).not.toBeNull();
  const shortcuts = drawer.querySelector('[role="group"][aria-label="Assets"]');
  if (path === '/agent') expect(shortcuts).toBeNull();
  else expect(shortcuts?.querySelectorAll('button')).toHaveLength(3);
});

it('keeps Community next to inspiration in the workspace and selects just the current destination', async () => {
  history.replaceState(null, '', '/studios/game');
  await mount();
  const sidebar = container.querySelector('.om-app-sidebar')!;
  const communityIcon = button('HTML Community').querySelector('.om-app-sidebar-hover-icon')!;
  for (const variant of ['line', 'fill']) {
    const svg = communityIcon.querySelector(`[data-variant="${variant}"]`);
    expect(svg?.getAttribute('data-odui-icon')).toBe(`code-box-${variant}`);
  }
  const expectCommunity = () => {
    expect(location.pathname).toBe('/html-explore');
    expect(page()).toMatchObject({ htmlCommunity: true, workspaceRail: true });
    expect(container.querySelector('.om-app-sidebar')).toBe(sidebar);
    expect([...sidebar.querySelectorAll('[aria-current="page"]')]).toEqual([button('HTML Community')]);
    expect(communityIcon.getAttribute('data-filled')).toBe('true');
    expect(container.querySelector('.om-app-stage-body[data-workspace-explore]')).not.toBeNull();
    expect(container.querySelector('.om-explore-module-tabs-bar')).toBeNull();
  };
  expect(communityIcon.hasAttribute('data-filled')).toBe(false);
  await click('HTML Community');
  expectCommunity();
  await click('Explore');
  expect(page()).toMatchObject({ explore: true, workspaceRail: true });
  expect([...sidebar.querySelectorAll('[aria-current="page"]')]).toEqual([button('Explore')]);
  expect(communityIcon.hasAttribute('data-filled')).toBe(false);
  await traverse(-1);
  expectCommunity();
  await visitPath('/html-explore');
  expect(location.search).toBe('');
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
});

it('hides the Community shortcut when HTML hosting is disabled', async () => {
  const runtime = document.createElement('meta');
  runtime.content = 'cloud-diskless';
  runtime.dataset.htmlCommunityDisabled = '1';
  document.head.append(runtime);
  try {
    history.replaceState(null, '', '/explore?entry=workspace');
    await mount();
    expect(button('Explore')).toBeTruthy();
    expect(button('HTML Community')).toBeUndefined();
  } finally {
    runtime.remove();
  }
});

it('preserves workspace generation links and history without a separate Generate group', async () => {
  history.replaceState(null, '', '/create/text-to-image?entry=workspace');
  await mount();
  const rail = container.querySelector('.om-app-sidebar')!;
  const expectGenerator = (scene: string) => {
    expect(location.pathname).toBe(`/create/${scene}`);
    expect(page().studio).toMatchObject({ scene: { id: scene }, landing: true, workspaceRail: true });
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
    expect(container.querySelector('.om-app-sidebar [role="group"][aria-label="Generate"]')).toBeNull();
  };

  expectGenerator('text-to-image');
  await click('Remove background');
  expectGenerator('remove-background');
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  await traverse(-1);
  expectGenerator('text-to-image');
  await traverse(1);
  expectGenerator('remove-background');
  await mount(1);
  expectGenerator('remove-background');

  await visitExplore();
  expect(new URLSearchParams(location.search).has('entry')).toBe(false);
  await click('Image');
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
});

it('localizes every top navigation destination and workspace rail label in Chinese', async () => {
  history.replaceState(null, '', '/explore');
  await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
  const topNav = container.querySelector('.om-home-topnav nav.om-home-topnav-links')!;
  const topDestinations = [...topNav.querySelectorAll('button')].map(node => node.textContent?.trim());
  expect(topDestinations).toEqual(['探索', '游戏工作室', '营销工作室', 'Motion 工作室', '设计工作室', '短剧工作室', '图片', '视频', '音频', 'HTML 广场', '社区', 'MCP', '插件']);
  expect(topNav.querySelector('a[data-external-product]')).toBeNull();
  await click('游戏工作室');
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  const railNav = container.querySelector('.om-app-sidebar nav.om-app-sidebar-nav')!;
  const railDestinations = [...railNav.querySelectorAll('button')].map(node => node.querySelector('.om-app-sidebar-item-label')?.textContent?.trim());
  expect(railNav.querySelector('[role="group"][aria-label="快速生成"]')).toBeNull();
  expect(railDestinations).toEqual(['探索', 'HTML 社区', '资产库', 'MCP', '营销广告', '影视漫剧', '视频工作室', '设计工作室', '游戏工作室']);
  expect(container.querySelector('.om-app-sidebar-tasks .om-sa-chat-empty')?.textContent).toBe('创作任务会记录在这里');
  expect(container.querySelector('.om-app-sidebar .om-app-sidebar-new-task .om-app-sidebar-item-label')?.textContent?.trim()).toBe('创作');
});

it.each([
  ['Image', 'design', 'Design Studio', 'text-to-image'],
  ['Video', 'cinema', 'Cinema Studio', 'text-to-video'],
  ['Audio', 'sound', null, 'music'],
])('opens the %s focused generator without double-highlighting its Studio and restores history', async (label, studio, studioTitle, scene) => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore#'));
  await mount();
  const origin = location.href;
  await click(label);
  expect(page().studio).toMatchObject({
    studio: { id: studio },
    scene: { id: scene },
    ...(studio === 'sound' ? { mediaTab: true } : { landing: true }),
  });
  expect(breadcrumb()).toBeNull();
  expect(container.querySelector('.om-studio-bar [aria-label="Back to Explore"]')).toBeNull();
  expect(document.querySelector('.om-creative-menu')).toBeNull();
  expect(button(label).getAttribute('aria-current')).toBe('page');
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  if (studio === 'cinema') expect(container.querySelector('.om-home-topnav button[data-studio="cinema"]')).toBeNull();
  const studioEntry = studioTitle && studio !== 'cinema' ? button(studioTitle) : undefined;
  if (studioEntry) {
    expect(studioEntry.getAttribute('aria-current')).toBeNull();
    await click(studioTitle!);
    expect(page()).toMatchObject({ superAgent: true, superAgentMode: 'design', studio: null });
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    expect(button(studioTitle!).getAttribute('aria-current')).toBe('page');
    await traverse(-2);
  } else {
    await traverse(-1);
  }
  expect(location.href).toBe(origin);
});

it.each([
  ['Video', 'text-to-video'],
  ['Audio', 'music'],
])('opens the %s destination from the top bar without a breadcrumb', async (label, scene) => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore#'));
  await mount();
  await click(label);
  expect(page().studio).toMatchObject({
    ...(label === 'Audio' ? { mediaTab: true } : { landing: true }),
    scene: { id: scene },
  });
  expect(button('Back to Explore')).toBeUndefined();
  expect(breadcrumb()).toBeNull();
});

it('uses browser history and the sidebar to leave standalone MCP', async () => {
  await mount(); await visitExplore();
  const exploreUrl = location.href;
  await click('MCP · Connect Agent');
  expect(page().settings).toBe('mcp');
  expect(button('Close settings')).toBeUndefined();
  await click('Claude Code'); await click('Manual setup');
  expect(breadcrumb()).toBeNull();
  const selectedClient = container.querySelector('[role="tablist"][aria-label="Agent client"] [role="tab"][aria-selected="true"]');
  expect(selectedClient?.textContent).toBe('Claude Code');
  expect(button('Manual setup').getAttribute('aria-expanded')).toBe('true');
  const handbookUrl = location.href;
  await mount(1);
  await traverse(-3);
  expect(location.href).toBe(exploreUrl);
  await traverse(3);
  expect(location.href).toBe(handbookUrl);
  const entries = history.length;
  await openMcp();
  expect(location.href).toBe(handbookUrl);
  expect(history.length).toBe(entries);
  expect(breadcrumb()).toBeNull();
  await visitExplore();
  expect(page().explore).toBe(true);
});

it('returns from the settings connection action to the originating section', async () => {
  await mount(); await accountAction('Settings');
  const settingsUrl = location.href;
  await click('Set up connection');
  expect(page()).toMatchObject({ settings: 'mcp', mcpInSettings: true });
  expect(container.querySelector('.om-settings-main .om-mcp-page')).not.toBeNull();
  expect(breadcrumb()?.href).toBe(settingsUrl);
  await returnThroughBreadcrumb('General');
  expect(page().settings).toBe('general');
});

it('returns from the settings header to the exact source after changing sections and reloading', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore&community=product-films#'));
  await mount();
  const exploreUrl = location.href;
  await accountAction('Settings');
  const generalUrl = location.href;
  await click('Set up connection');
  await click('Claude Code'); await click('Manual setup');
  await mount(1);
  expect(breadcrumb()?.href).toBe(generalUrl);
  await leaveSettings();
  expect(location.href).toBe(exploreUrl);
  expect(page()).toMatchObject({ explore: true, community: 'product-films' });
});

it('keeps the settings sidebar mounted across MCP, agent and provider sections', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=settings&section=local#'));
  await mount();
  const sidebar = container.querySelector('.om-settings-sections');
  await click('MCP · Connect Agent');
  expect(page()).toMatchObject({ settings: 'mcp', mcpInSettings: true });
  expect(container.querySelector('.om-settings-sections')).toBe(sidebar);
  expect(sidebar?.querySelector('[aria-current=page]')?.textContent).toBe('MCP · Connect Agent');
  expect(container.querySelector('.om-settings-main .om-mcp-page')).not.toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(settingsBack()).not.toBeNull();
  expect(button('Close settings')).toBeUndefined();
  expect(breadcrumb()).toBeNull();
  await click('Claude Code'); await click('Manual setup');
  const setupUrl = location.href;
  expect(new URL(setupUrl).pathname).toBe('/settings/mcp');
  const providers = [...sidebar!.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'Model providers')!;
  await act(async () => providers.click());
  expect(page().settings).toBe('providers');
  expect(container.querySelector('.om-settings-sections')).toBe(sidebar);
  await traverse(-1);
  expect(location.href).toBe(setupUrl);
  expect(page()).toMatchObject({ client: 'claude', setup: 'manual', mcpInSettings: true });
  await mount(1);
  expect(container.querySelector('.om-settings-main a[download]')?.getAttribute('href')).toBe('/connect/config?host=claude');
  await leaveSettings();
  expect(page()).toMatchObject({ superAgent: true, explore: false, settings: null });
  expect(location.pathname).toBe('/agent');
  await traverse(-1);
  expect(location.href).toBe(setupUrl);
  await openMcp();
  expect(page()).toMatchObject({ settings: 'mcp', mcpInSettings: false });
  expect(container.querySelector('.om-settings-sections')).toBeNull();
  expect(settingsBack()).toBeNull();
  expect(button('Close settings')).toBeUndefined();
  expect(breadcrumb()).toBeNull();
});

it('keeps the top-level Audio tab active for audio routes', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=explore#'));
  await mount();
  await click('Audio');
  expect(location.pathname).toBe('/audio/music');
  expect(button('Audio').getAttribute('aria-current')).toBe('page');
  expect(container.querySelector('.om-studio-bar h1')?.textContent).toBe('Audio');
  expect(container.querySelector('.om-studio-bar .om-workspace-back')).toBeNull();
});

it.each([
  ['?page=create&scene=text-to-image', 'Image', 'page', 'Design Studio'],
  ['?page=create&scene=text-to-video', 'Video', 'page', 'Image'],
  ['?page=audio&scene=music', 'Audio', 'page', 'Video'],
  ['?page=cinema', 'Video', 'page', 'Image'],
  ['?page=sound&home=1', 'Audio', 'page', 'Video'],
])('highlights only the matching top navigation entry for %s', async (search, current, kind, other) => {
  history.replaceState(null, '', '/' + search);
  await mount();
  expect(button(current).getAttribute('aria-current')).toBe(kind);
  expect(button(other).getAttribute('aria-current')).toBeNull();
});

it('rewrites a bookmarked Design Studio image link to the unified Image editor', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=design&scene=image-edit&model=p%3Am#'));
  await mount();
  expect(location.pathname).toBe('/create/image-edit');
  expect(Object.fromEntries(new URLSearchParams(location.search))).toMatchObject({ model: 'p:m' });
  expect(page().studio).toMatchObject({ landing: true, scene: { id: 'image-edit' }, model: 'p:m' });
  expect(button('Image').getAttribute('aria-current')).toBe('page');
  expect(button('Design Studio').getAttribute('aria-current')).toBeNull();
  expect(container.querySelector('.om-studio-bar h1')?.textContent).toBe('Edit image');
  expect(container.querySelector('[data-design-scene-tabs], .om-design-scene-tabs')).toBeNull();
});

it('retains the active model and scene on same-modality entry and switches modalities cleanly', async () => {
  history.replaceState(null, '', firstUrl.replace('#', '&page=create&scene=speech&model=voice%3Anarrator#'));
  await mount(); await click('Audio');
  expect(page().studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'speech' }, model: 'voice:narrator' });
  await click('Video');
  expect(page().studio).toMatchObject({ landing: true, scene: { id: 'text-to-video' } });
  await click('Multi-shot');
  expect(page().studio).toMatchObject({ studio: { id: 'cinema' }, scene: { id: 'video-multi-shot' } });
  await click('Video');
  expect(page().studio).toMatchObject({ studio: { id: 'cinema' }, scene: { id: 'video-multi-shot' }, model: null });
  await click('Image');
  expect(page().studio).toMatchObject({ studio: { id: 'design' }, scene: { id: 'text-to-image' }, model: null });
});

it('opens image editing from top-bar Image tabs and returns to the same Explore collection', async () => {
  history.replaceState(null, '', '/explore?community=product-films');
  await mount();
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  await click('Image');
  expect(page()).toMatchObject({ community: 'product-films', studio: { landing: true, scene: { id: 'text-to-image' } } });
  expect(breadcrumb()).toBeNull();
  expect(button('Back to Explore')).toBeUndefined();
  expect(container.querySelector('.om-studio-bar')?.textContent).not.toContain('Open in');
  await click('Edit image');
  expect(page()).toMatchObject({ community: 'product-films', studio: { landing: true, scene: { id: 'image-edit' } } });
  expect(container.querySelector('.om-studio-bar h1')?.textContent).toBe('Edit image');
  await traverse(-2);
  expect(page()).toMatchObject({ explore: true, community: 'product-films' });
  const collection = location.href;
  const feed = container.querySelector<HTMLElement>('.om-explore')!;
  feed.scrollTop = 320;
  const imageExample = feed.querySelector<HTMLButtonElement>('button[data-scene="text-to-image"]')!;
  await act(async () => imageExample.click());
  expect(breadcrumb()?.href).toBe(collection);
  await returnThroughBreadcrumb('Product films');
  expect(location.href).toBe(collection);
  const restoredFeed = container.querySelector<HTMLElement>('.om-explore')!;
  expect(restoredFeed).not.toBe(feed); expect(restoredFeed.scrollTop).toBe(320);
});

it('opens a technique from the Explore footer Skills link and returns through history', async () => {
  await mount(); await visitExplore();
  const skillsLink = container.querySelector<HTMLButtonElement>('.om-index-skills .om-subtitle button')!;
  await act(async () => skillsLink.click());
  expect(page()).toMatchObject({ skills: true, skillCategory: null, skill: null });
  await waitForMount(() => container.querySelector('.om-skills-page'), 'skills page');
  const category = [...container.querySelectorAll<HTMLButtonElement>('.om-skills-toolbar button')].find(node => node.textContent === 'Motion techniques')!;
  await act(async () => category.click());
  const { motionSkills } = await import('./skillCatalog');
  const techniques = motionSkills.filter(skill => skill.category === 'Motion techniques');
  const cards = [...container.querySelectorAll<HTMLButtonElement>('.om-skills-page [data-skill-id]')];
  expect(cards).toHaveLength(techniques.length);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-skills-page [data-skill-id="three-js"]')!.click());
  expect(page()).toMatchObject({ skills: true, skill: 'three-js' });
  await traverse(-1);
  expect(page()).toMatchObject({ skills: true, skill: null });
  await traverse(-1);
  expect(page().explore).toBe(true);
});

it.each([
  ['/studios/3d', '/explore/3d-motion'],
  ['/studios/shorts', '/studios/motion'],
  ['/studios/explainer', '/studios/motion'],
  ['/studios/marketing', '/studios/ads'],
  ['/cinema', '/create/text-to-video'],
  ['/scenarios', '/studios/ads'],
] as const)('redirects deprecated page %s to %s with zero 404 or redirect loop', async (deprecatedPath, expectedPath) => {
  history.replaceState(null, '', deprecatedPath);
  await mount();
  expect(location.pathname).toBe(expectedPath);
  expect(page().notFound).toBe(false);
});

it('keeps /scenarios/:slug detail pages accessible while redirecting the deprecated /scenarios directory', async () => {
  history.replaceState(null, '', '/scenarios/black-friday');
  await mount();
  expect(location.pathname).toBe('/scenarios/black-friday');
  expect(page().notFound).toBe(false);
  expect(page().scenario).toBe('black-friday');
});

it('excludes deprecated low-traffic studios from workspace search', async () => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/agent');
  await mount();
  await click('Search workspace');
  for (const deprecated of ['Cinema Studio', 'Shorts Studio', 'Explainer Studio', '3D Studio']) {
    await typeWorkspaceQuery(sidebarInput()!, deprecated);
    expect(document.querySelector(`.om-sidebar-search-results [aria-label="${deprecated}"]`)).toBeNull();
  }
});

it('keeps Skill brief drafts from different skills apart in the unified editor across Back and Forward', async () => {
  const firstSkill = 'openmotion-ad-script', secondSkill = 'openmotion-before-after';
  history.replaceState(null, '', `/studios/ads?skill=${firstSkill}`);
  await mount();
  const draft = () => container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')?.value;
  await waitForMount(() => button('Create a shot from this brief'), 'first skill brief button');
  await click('Create a shot from this brief');
  expect(location.pathname).toBe('/create/text-to-video');
  expect(Object.fromEntries(new URLSearchParams(location.search))).toMatchObject({ skill: firstSkill });
  const firstPrompt = draft();
  expect(firstPrompt).toBeTruthy();
  await visitPath(`/studios/ads?skill=${secondSkill}`);
  await waitForMount(() => button('Create a shot from this brief'), 'second skill brief button');
  await click('Create a shot from this brief');
  expect(page()).toMatchObject({ studio: { landing: true, scene: { id: 'text-to-video' } }, skill: secondSkill });
  const secondPrompt = draft();
  expect(secondPrompt).not.toBe(firstPrompt);
  await click('Video');
  expect(page()).toMatchObject({ studio: { scene: { id: 'text-to-video' } }, skill: null });
  expect(draft()).toBe('Asset prompt');
  await traverse(-1);
  expect(page().skill).toBe(secondSkill);
  expect(draft()).toBe(secondPrompt);
  await traverse(-2);
  expect(page()).toMatchObject({ studio: { landing: true, scene: { id: 'text-to-video' } }, skill: firstSkill });
  expect(draft()).toBe(firstPrompt);
  await traverse(2);
  expect(page().skill).toBe(secondSkill);
  expect(draft()).toBe(secondPrompt);
  await traverse(1);
  expect(page().skill).toBeNull();
  expect(draft()).toBe('Asset prompt');
});

it.each(['text-to-video', 'image-to-video'])('redirects legacy 3D %s links to canonical /create/%s', async scene => {
  history.replaceState(null, '', `/?page=3d&scene=${scene}`);
  await mount();
  expect(location.pathname).toBe(`/create/${scene}`);
  expect(page().studio).toMatchObject({ landing: true, scene: { id: scene } });
});

it('redirects legacy /?page=3d links to /explore/3d-motion without a redirect loop', async () => {
  history.replaceState(null, '', '/?page=3d');
  await mount();
  expect(location.pathname).toBe('/explore/3d-motion');
  expect(page()).toMatchObject({ explore: true, community: '3d-motion', specialty: null, notFound: false });
});

it.each(['three-js', 'babylon-js', 'lume', 'blender', 'openmotion-surreal-3d-poster', 'openmotion-isometric-card-flight'])('redirects /?page=3d&skill=%s to /skills/%s and keeps it usable through an Agent', async skill => {
  history.replaceState(null, '', `/?page=3d&skill=${skill}`);
  await mount();
  expect(location.pathname).toBe(`/skills/${skill}`);
  expect(page()).toMatchObject({ skills: true, skill, specialty: null });
  await waitForMount(() => button('Copy for Agent'), `${skill} copy action`);
  expect(button('Copy for Agent')).toBeDefined();
  expect(button('Connect Agent')).toBeDefined();
  expect(button('Create a shot from this brief')).toBeUndefined();
});

it.each([
  ['gpt-image-2.6-sunburst', 'image', 'text-to-image', 3],
  ['magi-2', 'video', 'text-to-video', 1],
] as const)('opens the editor with the account model picked from the home model grid tile %s', async (modelId, modality, mode, position) => {
  const baseFetch = fetcher.getMockImplementation()!;
  const account = (id: string, kind: 'image' | 'video', sceneMode: string) =>
    ({ id: 'account:' + id, provider: 'account', modelId: id, label: id, modality: kind, mode: sceneMode, source: 'live' });
  const image = account('gpt-image-2.6-sunburst', 'image', 'text-to-image');
  const video = account('magi-2', 'video', 'text-to-video');
  // The same model served by an API key must not win over the account-billed one.
  const keyed = { ...image, id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign' };
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path === '/motion-api/models') return Response.json({ models: [keyed, image, video], nextOffset: null });
    if (path === '/motion-api/models/capabilities') return Response.json({
      providers: [{ id: 'account', available: true, mediaEntitlement: 'included' }, { id: 'opendesign', available: true }], routes: {} });
    return baseFetch(input, init);
  });
  const { trackMotion } = await import('./tracking') as unknown as { trackMotion: ReturnType<typeof vi.fn> };
  await (await import('./reporting')).loadReportingTransport();
  trackMotion.mockClear();
  history.replaceState(null, '', '/explore');
  await mount();
  const tile = () => container.querySelector<HTMLButtonElement>(`.om-explore-host:not([hidden]) .om-home-model-tile[data-model="${modelId}"]`);
  await waitForMount(tile, 'model grid tile');
  // Every visitor sees all six tiles, whatever the catalogue serves.
  expect([...container.querySelectorAll<HTMLElement>('.om-explore-host:not([hidden]) .om-home-model-tile')].map(node => node.dataset.model))
    .toEqual(['magi-2', 'doubao-seedance-2-5-260628', 'gpt-image-2.6-sunburst', 'doubao-seedance-2-5-flash-261115', 'seedream-5.5', 'nano-banana-2']);
  await act(async () => tile()!.click());
  expect(location.pathname).toBe('/create/' + mode);
  expect(page().studio).toMatchObject({ model: 'account:' + modelId, scene: { id: mode } });
  const clicks = trackMotion.mock.calls.filter(([event]) => event === 'ui_click').map(([, properties]) => properties);
  expect(clicks.at(-1)).toMatchObject({ page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
    medium: modality, position, model_provider: 'account', model_id: modelId });
  expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith('/generations') && init?.method === 'POST')).toBe(false);
});

it.each([
  ['gpt-image-2.6-sunburst', 'text-to-image', 'account:gpt-image-2.6-sunburst'],
  // Excluded from the signed-out placeholders, so the editor opens unpinned and picks its own default.
  ['magi-2', 'text-to-video', null],
  ['nano-banana-2', 'text-to-image', null],
] as const)('shows every home model tile to a guest and opens %s where the editor can resolve it', async (modelId, mode, model) => {
  const baseFetch = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path === '/motion-api/models') return Response.json({ models: [], nextOffset: null });
    if (path === '/motion-api/models/capabilities') return Response.json({ providers: [{ id: 'account', available: false }], routes: {} });
    return baseFetch(input, init);
  });
  history.replaceState(null, '', '/explore');
  await mount();
  const tile = () => container.querySelector<HTMLButtonElement>(`.om-explore-host:not([hidden]) .om-home-model-tile[data-model="${modelId}"]`);
  await waitForMount(tile, 'model grid tile');
  expect(container.querySelectorAll('.om-explore-host:not([hidden]) .om-home-model-tile')).toHaveLength(6);
  await act(async () => tile()!.click());
  expect(location.pathname).toBe('/create/' + mode);
  expect(page().studio).toMatchObject({ model, scene: { id: mode } });
});

it('opens model cases with a compatible provider and the same prompt from both discovery entries', async () => {
  const baseFetch = fetcher.getMockImplementation()!;
  const image = { id: 'cloud:gpt-image-2.6-flare', provider: 'cloud', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6', modality: 'image', mode: 'text-to-image', source: 'live' };
  const edit = { ...image, id: 'cloud:gpt-image-2.6/edit', modelId: 'gpt-image-2.6/edit', supportsImageReference: true, mode: 'image-to-image' };
  const other = { ...image, id: 'other:gpt-image-2.6-flare', provider: 'other' };
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path === '/motion-api/models') return Response.json({ models: [other, edit, image], nextOffset: null });
    if (path === '/motion-api/models/capabilities') return Response.json({ providers: [{ id: 'cloud', available: true }], routes: {} });
    return baseFetch(input, init);
  });
  // The GPT Image section lives on the filtered Image page.
  history.replaceState(null, '', '/explore?medium=image');
  await mount();
  const section = () => container.querySelector('section[aria-labelledby="explore-gpt-image"]')!;
  const choose = async (scope: Element, selector: string) => {
    const target = scope.querySelector<HTMLButtonElement>(selector)!;
    expect(target).toBeTruthy();
    await act(async () => target.click());
  };
  await choose(section(), '.om-story-card');
  expect(page().studio).toMatchObject({ model: image.id, landing: true, scene: { id: 'text-to-image' } });
  expect(location.pathname).toBe('/create/text-to-image');
  const draft = () => container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')?.value;
  const prompt = draft();
  expect(prompt).toContain('young witch');
  await traverse(-1);
  const editCase = [...section().querySelectorAll<HTMLButtonElement>('.om-story-card')]
    .find(card => card.querySelector('strong')?.textContent === 'From studio to living room')!;
  await act(async () => editCase.click());
  expect(page().studio).toMatchObject({ model: edit.id, landing: true, scene: { id: 'image-edit' } });
  await traverse(-1);
  await choose(section(), 'header button');
  expect(page().modelOverview).toBe(image.id);
  expect(breadcrumb()?.textContent).toBe('Explore');
  const overview = container.querySelectorAll('.om-explore-host:not([hidden]) .om-story-gallery .om-story-card');
  expect(overview).toHaveLength(2);
  await act(async () => (overview[0] as HTMLButtonElement).click());
  expect(page().studio?.model).toBe(image.id);
  expect(draft()).toBe(prompt);
  await returnThroughBreadcrumb('Model details');
  expect(page().modelOverview).toBe(image.id);
  await returnThroughBreadcrumb('Explore');
  expect(page().explore).toBe(true);
  expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith('/generations') && init?.method === 'POST')).toBe(false);
});

it.each([
  ['image', 'gpt-image-2.6', 'image-to-image', 'Edit image'],
  ['video', 'seedance-2.5', 'image-to-video', 'Image to video'],
])('offers the same reference-only %s scene in the model overview and its cases', async (modality, family, mode, label) => {
  const model = { id: 'cloud:' + family, provider: 'cloud', modelId: family, label: family, modality, mode, supportsImageReference: true, maxInputImages: 1, source: 'live' };
  const baseFetch = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path === '/motion-api/models') return Response.json({ models: [model], nextOffset: null });
    if (path === '/motion-api/models/capabilities') return Response.json({ providers: [{ id: 'cloud', available: true }], routes: {} });
    return baseFetch(input, init);
  });
  history.replaceState(null, '', firstUrl.replace('#', '&page=model&model=' + encodeURIComponent(model.id) + '#'));
  await mount();
  const overview = container.querySelector('.om-explore-host:not([hidden])')!;
  expect([...overview.querySelectorAll('.om-studio-collection-cards strong')].map(node => node.textContent)).toEqual([label]);
  const cases = overview.querySelectorAll<HTMLButtonElement>('.om-story-card');
  expect(cases).toHaveLength(1);
  expect(cases[0].textContent).toContain(label);
  await act(async () => cases[0].click());
  expect(page().studio?.model).toBe(model.id);
  expect(page().studio?.scene.label).toBe(label);
  await returnThroughBreadcrumb('Model details');
  expect(page().modelOverview).toBe(model.id);
  expect(breadcrumb()).toBeNull();
});

it.each([
  ['fal:fal-ai/elevenlabs/sound-effects/v2', 'ElevenLabs Sound Effects v2', 'sfx'],
  ['fal:fal-ai/suno/v4', 'Suno v4', null],
] as const)('opens the Audio tab for %s from its model overview scene', async (id, label, soundTab) => {
  const model = { id, provider: 'fal', modelId: id.slice(4), label, modality: 'audio', mode: 'text-to-audio', source: 'live' };
  const baseFetch = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path === '/motion-api/models') return Response.json({ models: [model], nextOffset: null });
    if (path === '/motion-api/models/capabilities') return Response.json({ providers: [{ id: 'fal', available: true }], routes: {} });
    return baseFetch(input, init);
  });
  history.replaceState(null, '', firstUrl.replace('#', '&page=model&model=' + encodeURIComponent(id) + '#'));
  await mount();
  const overview = container.querySelector('.om-explore-host:not([hidden])')!;
  const tile = [...overview.querySelectorAll<HTMLButtonElement>('.om-studio-collection-cards .om-scene-tile')].find(node => node.querySelector('strong')?.textContent === 'Music & sound')!;
  await act(async () => tile.click());
  expect(page()).toMatchObject({ studio: { studio: { id: 'sound' }, scene: { id: 'music' }, model: id, mediaTab: true } });
  expect(page().soundTab ?? null).toBe(soundTab);
  expect(location.pathname).toBe(`/audio/${soundTab ?? 'music'}`);
  expect(Object.fromEntries(new URLSearchParams(location.search))).toMatchObject({ model: id });
  expect(button('Audio').getAttribute('aria-current')).toBe('page');
  await returnThroughBreadcrumb('Model details');
  expect(page().modelOverview).toBe(id);
});

it('opens prompt drafts from Explore image and video model examples', async () => {
  // The model example sections moved from home to the filtered Video and Image pages.
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const fallback = container.querySelector<HTMLButtonElement>('[aria-labelledby="explore-seedance"] .om-story-card')!;
  expect(fallback.querySelector('.om-feed-card-label')).toBeNull();
  await act(async () => fallback.click());
  expect(page().studio).toMatchObject({ model: null, studio: { id: 'cinema' }, scene: { id: 'text-to-video' } });
  expect(container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')?.value).toContain('floating city');
  await traverse(-1);
  for (const [medium, panel, scene, prompt] of [
    ['video', 'explore-seedance', 'video-multi-shot', 'silver lunar ridge'],
    ['image', 'explore-gpt-image', 'text-to-image', 'sculptural glossy forms'],
  ] as const) {
    if (medium === 'image') { history.replaceState(null, '', '/explore?medium=image'); await mount(1); }
    const card = container.querySelector<HTMLButtonElement>(`[aria-labelledby="${panel}"] .om-story-item:nth-child(4) .om-story-card`)!;
    await act(async () => card.click());
    expect(page().studio?.scene.id).toBe(scene);
    expect(container.querySelector<HTMLInputElement>('[aria-label="Asset draft"]')?.value).toContain(prompt);
    await traverse(-1);
  }
});

it('opens the Fable collection and games from home without a Game Studio banner', async () => {
  await mount();
  await visitExplore();
  const home = () => container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  await waitForMount(() => home().querySelector('.om-home-model[data-hub="fable-5-2"]'), 'Fable card');
  const fableBanner = home().querySelector<HTMLElement>('.om-home-templates > [aria-labelledby="explore-claude"]');
  expect(fableBanner).not.toBeNull();
  expect(fableBanner?.nextElementSibling?.getAttribute('aria-label')).toBe('Game templates');
  await act(async () => home().querySelector<HTMLButtonElement>('.om-home-model[data-hub="fable-5-2"]')!.click());
  expect(page().modelHub).toBe('fable-5-2');
  expect(location.pathname).toBe('/model-hub/fable-5-2');
  expect(page().workspaceRail).toBeFalsy();
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  await traverse(-1);
  expect(page().explore).toBe(true);
  await waitForMount(() => home().querySelector('.om-fable-marquee-cta'), 'Fable CTA');
  await act(async () => home().querySelector<HTMLButtonElement>('.om-fable-marquee-cta')!.click());
  expect(page().modelHub).toBe('fable-5-2');
  await traverse(-1);
  expect(page().explore).toBe(true);
  const game = () => home().querySelector<HTMLButtonElement>('.om-explore-shelf[aria-label="Game templates"] .om-gallery-cover');
  await waitForMount(game, 'game card');
  await act(async () => game()!.click());
  expect(page()).toMatchObject({ specialty: { id: 'game' } });
  expect(page().gameId).toBeTruthy();
  expect(container.querySelector('.om-sa-showcase-panel .om-fable-spotlight')).toBeNull();
  await traverse(-1);
  expect(page().explore).toBe(true);
});
it('opens the same libraries from the home capability index and filtered Explore shelves', async () => {
  // Home has no Explore header tabs and its top bar has no Skills entry: the capability index and the filtered shelves open the libraries.
  await mount(); await visitExplore();
  await waitForMount(() => container.querySelector('.om-home-topnav') && container.querySelector('.om-capability-index'), 'home');
  const index = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.om-explore-host:not([hidden]) .om-capability-index button')].find(node => node.textContent === label)!;

  await act(async () => index('Template library').click());
  expect(page()).toMatchObject({ explore: true, templates: true, templateCollection: null });
  expect(container.querySelector('[data-workspace-gallery] .om-gallery-page-label')?.textContent).toBe('Template library');
  const templatesUrl = location.href;
  await click('Close template library');

  expect(button('Plugins')).toBeTruthy();
  expect(container.querySelector('.om-home-topnav')?.textContent).not.toContain('Skills');
  const footerSkills = () => container.querySelector<HTMLButtonElement>('.om-explore-host:not([hidden]) .om-index-skills .om-subtitle button')!;
  const openAndClose = async (getTrigger: () => HTMLButtonElement) => {
    await act(async () => getTrigger().click());
    expect(page()).toMatchObject({ skills: true, skillCategory: null, skill: null });
    expect(container.querySelector('.om-skills-intro h1')?.textContent).toBe('Teach your Agent new moves.');
    const close = container.querySelector<HTMLButtonElement>('.om-skills-heading-actions button[aria-label="Close"]')!;
    await act(async () => close.click());
    expect(page()).toMatchObject({ explore: true, skills: false });
    await waitForMount(getTrigger, 'Explore skills trigger');
    expect(document.activeElement).toBe(getTrigger());
  };
  await openAndClose(footerSkills);
  // The Skills page keeps the top bar.
  await act(async () => footerSkills().click());
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-skills-heading-actions button[aria-label="Close"]')!.click());

  history.replaceState(null, '', '/explore?medium=video');
  await mount(1);
  const shelfAction = (name: string) => container.querySelector<HTMLButtonElement>(`.om-explore-shelf[aria-label="${name}"] .om-explore-grid-action`)!;
  await act(async () => shelfAction('Templates').click());
  expect(new URL(location.href).pathname).toBe(new URL(templatesUrl).pathname);
  expect(page()).toMatchObject({ explore: true, templates: true, templateCollection: null });
  await click('Close template library');
  await openAndClose(() => shelfAction('Skills'));
});

it('opens Creators through a Community template credit and keeps its search and history', async () => {
  const fallback = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    if (path.endsWith('/models')) return Response.json({ models: [], nextOffset: null });
    if (path.endsWith('/models/capabilities')) return Response.json({ providers: [], routes: {} });
    if (!path.endsWith('/template-catalog')) return fallback(input, init);
    return Response.json({ items: [
      { id: 'work-1', title: 'First work', authorName: 'Jane', kind: 'builtin', tags: [] },
      { id: 'work-2', title: 'Second work', authorName: 'Jules', kind: 'builtin', tags: [] },
    ], next: null, catalogVersion: 'test' });
  });
  // Community template credits are on the filtered Explore feed, which stays in browse mode with the top bar.
  history.replaceState(null, '', '/explore?medium=video');
  await mount();
  const topNav = container.querySelector('.om-home-topnav');
  const entry = container.querySelector<HTMLButtonElement>('.om-explore-feed [aria-label="Preview template First work"]')!;
  await act(async () => { entry.focus(); entry.click(); });
  await click('Jane');
  await click('← Creators');

  const directory = container.querySelector<HTMLElement>('[data-workspace-gallery][aria-label="Creators"]')!;
  expect(page()).toMatchObject({ explore: true, templates: true, creators: true });
  expect(container.querySelector('.om-home-topnav')).toBe(topNav);
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  expect(container.querySelector<HTMLElement>('.om-explore-host')?.hidden).toBe(true);
  expect(directory.querySelector('.om-gallery-wordmark')).toBeNull();
  expect(directory.querySelector('.om-gallery-page-intro h1')?.textContent).toBe('Creators');
  const search = directory.querySelector<HTMLInputElement>('input[aria-label="Search creators"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Jane');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const tiles = directory.querySelectorAll<HTMLButtonElement>('button.om-scene-tile');
  expect(tiles).toHaveLength(1);
  expect(tiles[0].textContent).toContain('Jane');
  await act(async () => tiles[0].click());
  expect(page().creator).toBe('credit/Jane');
  expect(directory.querySelector('.om-gallery-page-intro h1')?.textContent).toBe('Jane');
  await traverse(-1);
  expect(page().creator).toBeNull();
  await act(async () => {
    search.focus();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  expect(page()).toMatchObject({ explore: true, templates: false, creators: false });
  expect(document.activeElement).toBe(entry);
});

it('does not restore the Skills trigger when navigating home via the wordmark', async () => {
  await mount(); await visitExplore();
  await waitForMount(() => container.querySelector('.om-explore-host:not([hidden]) .om-index-skills .om-subtitle button'), 'Skills footer');
  const skills = container.querySelector<HTMLButtonElement>('.om-explore-host:not([hidden]) .om-index-skills .om-subtitle button')!;
  await act(async () => skills.click());
  expect(page().skills).toBe(true);

  const restoreFocus = vi.spyOn(skills, 'focus');
  // The Skills page shows the top bar, whose wordmark goes back to default home (/agent).
  const wordmark = container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!;
  await act(async () => wordmark.click());
  expect(page()).toMatchObject({ superAgent: true, explore: false, skills: false });
  expect(location.pathname).toBe('/agent');
  expect(restoreFocus).not.toHaveBeenCalled();
});

it('shows a separate Skills shelf on filtered Explore and a full-bleed footer on home', async () => {
  await mount(); await visitExplore();
  await waitForMount(() => container.querySelector('main.om-explore > footer.om-capability-index'), 'footer');
  // Home has no Explore title or header shortcuts; the top bar and the capability index take their place.
  expect(container.querySelector('.om-explore-host:not([hidden]) .om-explore-title, .om-explore-host:not([hidden]) .om-explore-nav')).toBeNull();
  const footer = container.querySelector('main.om-explore > footer.om-capability-index');
  expect(footer?.querySelector('h2')?.textContent).toBe('Open Design');
  expect(footer?.closest('.om-discovery-page')).toBeNull();
  history.replaceState(null, '', '/explore?medium=video');
  await mount(1);
  const skillsShelf = [...container.querySelectorAll('.om-explore-shelf')].find(section => section.querySelector('h2')?.textContent === 'Skills')!;
  const cards = [...skillsShelf.querySelectorAll<HTMLButtonElement>('[data-skill-id]')];
  expect(cards.length).toBeGreaterThan(0);
  expect(new Set(cards.map(card => card.dataset.skillId)).size).toBe(cards.length);
  expect(skillsShelf.closest('.om-explore-shelf[aria-label="Templates"]')).toBeNull();
  expect(container.querySelector('main.om-explore > footer.om-capability-index')).not.toBeNull();
});

it.each([
  '2027-01-01T12:00:00+08:00',
  '2026-12-10T18:00:00+08:00',
] as const)('shows the campaign banner at the very top across all tabs including Explore and Super Agent and honors dismissal at %s', async (now) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(now));
  localStorage.clear();
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '1');
  resetBannerDismissal();
  resetBlackFridayImpression();
  const { trackMotion } = await import('./tracking') as unknown as { trackMotion: ReturnType<typeof vi.fn> };
  trackMotion.mockClear();
  try {
    history.replaceState(null, '', '/?page=explore');
    await mount();
    const banner = () => container.querySelector<HTMLElement>('aside[aria-label="Year-End campaign banner"]');
    const hero = () => Boolean(container.querySelector('.om-explore-host:not([hidden]) [data-bf-hero]'));
    // Explore home shows the campaign banner at the very top of the app shell above HomeTopNav.
    expect(banner()).not.toBeNull();
    const host = banner()!.parentElement!;
    expect(host.classList.contains('om-app-shell')).toBe(true);
    expect(host.style.getPropertyValue(CAMPAIGN_BANNER_HEIGHT_VAR)).toBe(`${banner()!.offsetHeight}px`);
    expect(banner()!.previousElementSibling).toBeNull();
    expect(banner()!.nextElementSibling?.classList.contains('om-home-topnav')).toBe(true);
    expect(hero()).toBe(false);
    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).toBeNull();

    // Workspaces with an expanded desktop sidebar hide HomeTopNav and keep the banner at the very top of the app shell.
    await click('Motion Studio');
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    expect(banner()).not.toBeNull();
    expect(banner()!.parentElement).toBe(host);
    expect(banner()!.previousElementSibling).toBeNull();
    expect(banner()!.nextElementSibling?.classList.contains('om-app-shell-body')).toBe(true);

    await openNewTaskFromSidebar();
    await waitForMount(() => document.querySelector('[data-testid="magi2-launch-modal"]'), 'Create campaign modal');
    await act(async () => {
      history.pushState(null, '', '/agent/review-chat');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await Promise.resolve();
    });
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    expect(banner()).not.toBeNull();
    expect(banner()!.parentElement).toBe(host);
    expect(banner()!.previousElementSibling).toBeNull();
    expect(banner()!.nextElementSibling?.classList.contains('om-app-shell-body')).toBe(true);

    // Full-width creation tabs keep the banner at the very top and report impression once per page load.
    await visitExplore();
    await click('Image');
    expect(banner()).not.toBeNull();
    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).toBeNull();
    expect(banner()!.parentElement).toBe(host);
    expect(banner()!.previousElementSibling).toBeNull();
    expect(banner()!.nextElementSibling?.classList.contains('om-home-topnav')).toBe(true);
    expect(trackMotion.mock.calls.filter(([event, properties]) => event === 'surface_view' && (properties as { hook_id?: string }).hook_id === 'bf_banner'))
      .toEqual([['surface_view', expect.objectContaining({ area: 'campaign_banner', element: 'banner' })]]);

    await act(async () => banner()!.querySelector<HTMLButtonElement>('button[aria-label="Close campaign banner"]')!.click());
    expect(banner()).toBeNull();
    expect(host.style.getPropertyValue(CAMPAIGN_BANNER_HEIGHT_VAR)).toBe('');
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ area: 'campaign_banner', element: 'close_banner' }));

    await visitExplore();
    expect(banner()).toBeNull();
    expect(hero()).toBe(false);
    await click('Image');
    expect(banner()).toBeNull();
  } finally {
    vi.useRealTimers();
    localStorage.clear();
    resetBannerDismissal();
  }
});

it('shows neutral game cover placeholders until the catalog loads', async () => {
  const { bundledGames } = await import('./game/gameCatalog');
  const monetizedGame = bundledGames.find(game => game.id === 'screw-puzzle')!;
  const fallback = fetcher.getMockImplementation()!;
  let resolveCatalog!: (response: Response) => void;
  const catalog = new Promise<Response>(resolve => { resolveCatalog = resolve; });
  fetcher.mockImplementation((input: string, init?: RequestInit) =>
    new URL(input, location.origin).pathname === apiUrl('games') ? catalog : fallback(input, init),
  );

  await mount();
  await visitExplore();
  const shelf = () => container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore-shelf[aria-label="Game templates"]');
  await waitForMount(shelf, 'game shelf');
  // Home's game shelf: neutral placeholders and no covers until the catalog answers.
  expect(shelf()!.querySelectorAll('.om-studio-template-grid > [aria-hidden="true"]').length).toBeGreaterThan(0);
  expect(shelf()!.querySelector('.om-gallery-cover, img:not(.om-home-game-board-trophy)')).toBeNull();

  await act(async () => resolveCatalog(Response.json({ games: [{ ...monetizedGame, genre: 'platformer', cover: '/confirmed-cover.webp' }] })));
  await waitForMount(() => shelf()!.querySelector('.om-gallery-cover img'), 'covers');
  expect(shelf()!.querySelectorAll('.om-studio-template-grid > [aria-hidden="true"]')).toHaveLength(0);
  // The catalog's own cover is used: narrow to its fine-grained genre to verify it renders on the shelf.
  const { gameTag, gameTagLabel } = await import('../../../shared/game-tags');
  const { resolveGameGenreId } = await import('./HomeGameShelf');
  const expectedGenreLabel = gameTagLabel(gameTag(`genre-${resolveGameGenreId({ ...monetizedGame, genre: 'platformer' })}`)!, 'en');
  const genre = [...shelf()!.querySelectorAll<HTMLButtonElement>('.om-filter-pill')].find(node => node.textContent === expectedGenreLabel)!;
  await act(async () => genre.click());
  expect(shelf()!.querySelector('img[src="/confirmed-cover.webp"]')).not.toBeNull();
});

registerWorkspaceHeaderCases(() => ({
  container, fetcher, mount, click, waitForMount,
  focusWindow: async () => { await act(async () => window.dispatchEvent(new Event('focus'))); },
}));

it('surfaces Game Studio on home through the top bar, the deduplicated game shelf and the Agent box', async () => {
  vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'setInterval', 'clearInterval'] });
  const listedCommunityGames = communityGames.filter(game => isMarketGame(game) && coverUrl(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id));
  const [communityGame] = listedCommunityGames;
  const upstreamGame = { ...communityGame, id: 'upstream-game-fixture' };
  const defaultFetch = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input: string, init?: RequestInit) =>
    new URL(input, location.origin).pathname.endsWith('/games')
      ? Promise.resolve(Response.json({ templateSource: 'prism', games: [communityGame, upstreamGame, upstreamGame] }))
      : defaultFetch(input, init));
  await mount();
  await visitExplore();
  const feed = () => container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  await waitForMount(() => button('Game Studio'), 'Game Studio');
  await click('Game Studio');
  expect(page().specialty?.id).toBe('game');
  expect(location.pathname).toBe('/studios/game');
  const gameComposer = container.querySelector('.om-sa-stream[data-mode="game"] .om-sa-composer')!;
  expect(gameComposer.querySelector('.om-sa-game-footer-controls')).not.toBeNull();
  expect(gameComposer.querySelector('.om-sa-active-mode-pill')).toBeNull();

  await visitExplore();
  expect(page().explore).toBe(true);
  const gameShelf = () => feed().querySelector<HTMLElement>('.om-explore-shelf[aria-label="Game templates"]')!;
  await waitForMount(() => gameShelf()?.querySelector('.om-gallery-cover'), 'game cards');
  expect(gameShelf().querySelector('h2')?.textContent).toBe('Game templates');
  const genres = [...gameShelf().querySelectorAll<HTMLButtonElement>('.om-filter-pill')];
  expect(genres[0].getAttribute('aria-label')).toBe('All');
  const count = genres[0].querySelector('.om-filter-pill-count')?.textContent;
  expect(Number(count)).toBe(new Set([...listedCommunityGames, upstreamGame].map(game => game.id)).size);
  expect(gameShelf().querySelector('.sr-only[role=status]')?.textContent).toBe(`${count} games`);
  expect(genres.length).toBeGreaterThan(1);
  const pickedGenreLabel = genres[1].getAttribute('aria-label')!;
  await act(async () => genres[1].click()); expect(genres[1].getAttribute('aria-pressed')).toBe('true');
  const gameTemplate = gameShelf().querySelector<HTMLButtonElement>('.om-gallery-cover')!;
  expect(gameTemplate.querySelector('img')?.getAttribute('src')).toBeTruthy(); expect(gameTemplate.querySelector('.om-gallery-card-caption strong')?.textContent).toBeTruthy();
  await act(async () => gameTemplate.click());
  expect(page().specialty?.id).toBe('game'); expect(page().gameId).toBeTruthy(); expect(container.querySelector('.om-explore-host')).toBeNull();
  await traverse(-1);

  await waitForMount(() => gameShelf()?.querySelector('.om-gallery-cover'), 'restored game cards');
  expect([...gameShelf().querySelectorAll<HTMLButtonElement>('.om-filter-pill')].find(node => node.getAttribute('aria-label') === pickedGenreLabel)?.getAttribute('aria-pressed')).toBe('true');
  const allGames = [...gameShelf().querySelectorAll<HTMLButtonElement>('header button')].find(node => node.textContent === 'View all')!;
  await act(async () => allGames.click());
  expect(page().gameId).toBeUndefined(); expect(page().gameTemplates).toBe(true);
  expect(page().specialty?.id).toBe('game');
  expect(location.pathname).toBe('/studios/game'); expect(new URLSearchParams(location.search).get('view')).toBe('templates');
  await traverse(-1);

  // Rotate from the general hint to the game hint before opening an unsent draft.
  await waitForMount(() => feed().querySelector('textarea[aria-label="Create anything"]'), 'home input');
  const input = feed().querySelector<HTMLTextAreaElement>('textarea[aria-label="Create anything"]')!;
  expect(input.placeholder).toBe(HOME_PLACEHOLDER_PROMPTS[0]);
  await act(async () => { vi.advanceTimersByTime(2800); });
  expect(input.placeholder).toBe(HOME_PLACEHOLDER_PROMPTS[1]);
  await act(async () => feed().querySelector<HTMLButtonElement>('.om-home-agent button[aria-label="Send"]')!.click());
  expect(page().superAgent).toBe(true);
  expect(location.pathname).toBe('/agent');
  await waitForMount(() => container.querySelector('.om-sa-stream[data-mode="design"]'), 'Design mode');
  expect(container.querySelector('.om-sa-composer-editor')?.textContent).toBe(HOME_PLACEHOLDER_PROMPTS[1]);
  expect(fetcher.mock.calls.some(([url, init]) => /\/(runs|chat|messages)/.test(String(url)) && init?.method === 'POST')).toBe(false);
});

const creationBreadcrumb = () => container.querySelector('.om-sa-mode-hero .om-breadcrumb');
const creationExit = () => container.querySelector<HTMLButtonElement>('.om-sa-mode-hero button[aria-label="Back to home"]');
const selectedDesignModule = () => container.querySelector('.om-sa-design-deck-card[aria-pressed="true"]')?.textContent?.trim() ?? container.querySelector('.om-sa-showcase-tab[aria-selected="true"] > span:first-child')?.textContent?.trim();

const openNewTaskFromSidebar = async () => {
  expect(creationBreadcrumb()).toBeNull();
  expect(creationExit()).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-app-sidebar-new-task')!.click());
  expect(location.pathname + location.search).toBe('/agent');
  expect(container.querySelector('.om-sa-home')).not.toBeNull();
  expect(creationBreadcrumb()).toBeNull();
};

it.each(['/studios/motion', '/explore?medium=video', '/assets'])('preserves browser Back to %s after opening a creation mode and then Create', async source => {
  history.replaceState(null, '', source);
  await mount();
  const sourceIndex = workspaceHistoryIndex()!;
  // The unified rail no longer exposes the legacy feature flyout. Its mode selection is tested
  // separately in ScenarioNavigation; reproduce the same history transition with its explicit mode.
  await act(async () => writeWorkspaceHistory('/agent?mode=image', false, {
    page: null, settings: null, selectedAgentMode: 'image',
  }));
  await waitForMount(selectedDesignModule, 'selected design module');
  expect(location.pathname + location.search).toBe('/agent?mode=image');
  expect(selectedDesignModule()).toBe('Image design');
  const modeIndex = workspaceHistoryIndex();
  expect(modeIndex).toBe(sourceIndex + 1);

  await openNewTaskFromSidebar();
  expect(workspaceHistoryIndex()).toBe(modeIndex + 1);
  await traverse(-1);
  expect(location.pathname + location.search).toBe('/agent?mode=image');
  await traverse(-1);
  expect(location.pathname + location.search).toBe(source);
  await traverse(1);
  expect(location.pathname + location.search).toBe('/agent?mode=image');
  await traverse(1);
  expect(location.pathname + location.search).toBe('/agent');
  expect(container.querySelector('.om-sa-home')).not.toBeNull();
});

it('returns home from the audio route and preserves browser Back', async () => {
  history.replaceState(null, '', '/agent?mode=audio');
  await mount();
  const index = workspaceHistoryIndex()!;
  expect(container.querySelector('.om-sa-stream[data-mode="audio"]')).not.toBeNull();
  await openNewTaskFromSidebar();
  expect(workspaceHistoryIndex()).toBe(index + 1);
  await traverse(-1);
  expect(container.querySelector('.om-sa-stream[data-mode="audio"]')).not.toBeNull();
});

it.each(['video', 'game', 'design'])('keeps %s session controls inline with the workspace header', async intent => {
  const chat = {
    id: 'motion-chat', title: 'Launch film', intent, projectKind: intent === 'video' ? 'motion' : intent, engine: 'codex',
    state: 'idle', createdAt: 1000, updatedAt: 2000, artifacts: [], approvals: [],
    messages: [{ id: 'u1', role: 'user', text: 'Make a film', createdAt: 1000 }],
  };
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, location.origin);
    if (pathname.endsWith('/super-agent/chats/motion-chat')) return Response.json({ conversation: chat });
    if (pathname.endsWith('/super-agent/chats')) return Response.json({ conversations: [chat] });
    return baseFetcher(input, init);
  });
  history.replaceState(null, '', '/agent/motion-chat');
  localStorage.setItem('openmotion.app-sidebar.open', '0');
  await mount();
  const toggle = () => container.querySelector('.om-sa-stream-head-left button[aria-label="Open sidebar"]');
  await waitForMount(toggle, 'inline sidebar toggle');
  expect(container.querySelectorAll('.om-session-actions')).toHaveLength(1);
  expect(container.querySelector('.om-session-actions [data-layout="header"]')).not.toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();
  await click('Open sidebar');
  expect(container.querySelector('.om-stage-top-right-bar')).toBeNull();
  expect(container.querySelectorAll('.om-session-actions')).toHaveLength(1);
  expect(toggle()).toBeNull();
  expect(container.querySelector('.om-app-sidebar-slot')?.hasAttribute('inert')).toBe(false);
  await click('Collapse sidebar');
  expect(toggle()).not.toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();
});

it('returns from a refreshed Motion landing through the sidebar without a breadcrumb', async () => {
  history.replaceState(null, '', '/agent?mode=motion');
  localStorage.setItem('openmotion.app-sidebar.open', '0');
  await mount();
  expect(creationBreadcrumb()).toBeNull();
  await mount(1);
  expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();
  expect(creationBreadcrumb()).toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();
  expect(container.querySelector('.om-sa-stream > .om-sa-sidebar-trigger-host button')).not.toBeNull();
  await click('Open sidebar');
  await click('Create');
  expect(location.pathname + location.search).toBe('/agent');
  expect(container.querySelector('.om-sa-home')).not.toBeNull();
});

it('keeps the update check running without showing the notice on creation landings', async () => {
  const baseFetcher = fetcher.getMockImplementation()!;
  const statusUrl = '/motion-api/update/status?automatic=1';
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => input === statusUrl
    ? Response.json({ restartRequired: true, currentCommit: 'abc1234' })
    : baseFetcher(input, init));
  history.replaceState(null, '', '/agent?mode=motion');
  await mount();
  expect(container.querySelector('.om-header-update-notice')).toBeNull();
  await click('Create');
  expect(container.querySelector('.om-header-update-notice')).toBeNull();
  await click('Game Studio');
  expect(location.pathname).toBe('/studios/game');
  expect(container.querySelector('.om-header-update-notice')).toBeNull();
  await click('Library');
  expect(container.querySelector('.om-header-update-notice')?.textContent).toContain('Restart to apply');
  expect(fetcher.mock.calls.filter(([input]) => input === statusUrl)).toHaveLength(1);
});

it.each([
  ['image', 'Image design'],
  ['motion', null],
  ['audio', null],
  ['media', null],
  ['deck', 'Slide deck'],
  ['website', 'Prototype'],
  ['coding', null],
  ['research', null],
  ['visualization', null],
  ['document', 'Document'],
  ['design&scene=prototype', 'Prototype'],
  ['design&scene=mobile-app', 'Mobile App'],
  ['design&scene=web-clone', 'Website clone'],
  ['design&scene=live-artifact', 'Live artifact'],
  ['design&scene=poster', 'Poster'],
  ['design&scene=webgl', 'WebGL'],
])('omits the hero exit and breadcrumb on a direct and refreshed %s deep link with the sidebar collapsed', async (mode, designModule) => {
  history.replaceState(null, '', `/agent?mode=${mode}`);
  localStorage.setItem('openmotion.app-sidebar.open', '0');
  for (const revision of [0, 1]) {
    await mount(revision);
    expect(creationBreadcrumb()).toBeNull();
    expect(creationExit()).toBeNull();
    expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe(designModule ? 'design' : mode);
    if (designModule) expect(selectedDesignModule()).toBe(designModule);
  }
  await openNewTaskFromSidebar();
});

async function openCreationStarter(starter: string) {
  history.replaceState(null, '', '/agent');
  await mount();
  await act(async () => container.querySelector<HTMLButtonElement>(`.om-sa-home [data-starter="${starter}"]`)!.click());
}

it('returns home from Design Studio selected inside Create and reflects module changes', async () => {
  await openCreationStarter('design');
  const expectGeneralDesign = () => {
    expect(container.querySelector('.om-sa-design-footer-controls')?.textContent).toContain('Text to image');
    expect(selectedDesignModule()).toBe('Image design');
  };
  expectGeneralDesign();
  for (const label of ['Image design', 'Slide deck']) {
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')]
      .find(card => card.textContent?.trim() === label)!.click());
    expect(selectedDesignModule()).toBe(label);
  }
  const index = workspaceHistoryIndex()!;
  await openNewTaskFromSidebar();
  expect(workspaceHistoryIndex()).toBe(index + 1);
  // Picking a module changes local controls. Back restores the unselected Design Studio route opened from Create.
  await traverse(-1);
  expectGeneralDesign();
});

it.each(['happywan', 'seedance-2-6'])('keeps the workspace sidebar without a Video shortcut when opening %s from Create', async hub => {
  history.replaceState(null, '', '/agent');
  await mount();
  const rail = container.querySelector('.om-app-sidebar');
  await act(async () => container.querySelector<HTMLButtonElement>(`.om-sa-home [data-hub="${hub}"]`)!.click());
  expect(location.pathname).toBe('/create/text-to-video');
  expect(page()).toMatchObject({ studio: { workspaceRail: true }, studioTab: 'community', communityHub: hub });
  expect(container.querySelector('.om-workspace-breadcrumb')).toBeNull();
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  expect(rail!.querySelector('[data-modality="video"]')).toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
});

it.each([true, false])('searches inline in the sidebar and dismisses without navigating (cloud=%s)', async cloud => {
  setCachedCloudDisklessMode(cloud);
  history.replaceState(null, '', '/agent');
  await mount();
  await click('Search workspace');
  expect(document.activeElement).toBe(sidebarInput());
  expect(document.querySelector('.om-workspace-search')).toBeNull();
  const results = () => document.querySelector('.om-sidebar-search-results');
  expect(results()).toBeNull();
  await typeWorkspaceQuery(sidebarInput()!, 'Sound Studio');
  await waitForMount(() => results()?.querySelector('[aria-label="Sound Studio"]'), 'sound search result');
  expect(results()?.getAttribute('role')).toBe('dialog');
  expect(sidebarInput()?.getAttribute('aria-controls')).toBe(results()?.id);
  expect(results()?.querySelector('input')).toBeNull();
  await act(async () => sidebarInput()!.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  expect(sidebarInput()).not.toBeNull();
  expect(document.activeElement).toBe(sidebarInput());
  await typeWorkspaceQuery(sidebarInput()!, '  ');
  expect(results()).toBeNull();
  expect(document.activeElement).toBe(sidebarInput());
  await typeWorkspaceQuery(sidebarInput()!, 'Sound');
  await act(async () => sidebarInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(sidebarInput()).toBeNull();
  expect(results()).toBeNull();
  await click('Search workspace');
  expect(sidebarInput()?.value).toBe('');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sidebar-search button')!.click());
  expect(sidebarInput()).toBeNull();
  await click('Search workspace');
  await act(async () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  expect(sidebarInput()).toBeNull();
  expect(location.pathname).toBe('/agent');
});

async function chooseSidebarResult(query: string, group: string, title: string) {
  await click('Search workspace');
  await typeWorkspaceQuery(sidebarInput()!, query);
  const result = () => [...document.querySelectorAll<HTMLButtonElement>(`.om-sidebar-search-results section[aria-label="${group}"] button`)]
    .find(row => row.getAttribute('aria-label')?.startsWith(title));
  await waitForMount(result, title);
  await act(async () => result()!.click());
  expect(sidebarInput()).toBeNull();
  expect(document.querySelector('.om-sidebar-search-results')).toBeNull();
}

it.each([[true, '/agent'], [false, '/assets'], [true, '/studios/motion']] as const)('restores the sidebar search origin after closing a Skill (cloud=%s, source=%s)', async (cloud, origin) => {
  setCachedCloudDisklessMode(cloud);
  history.replaceState(null, '', origin);
  await mount();
  const rail = container.querySelector('.om-app-sidebar');
  expect(rail).not.toBeNull();
  await chooseSidebarResult('Design style', 'Skills', 'Design style library');
  expect(page()).toMatchObject({ skill: 'openmotion-design-styles', workspaceRail: true });
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  await waitForMount(() => button('Close skill'), 'skill details');
  await click('Close skill');
  expect(page()).toMatchObject({ skills: true, skill: null, workspaceRail: true });
  const close = container.querySelector<HTMLButtonElement>('.om-skills-page button[aria-label="Close"]')!;
  await act(async () => { close.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(location.pathname + location.search).toBe(origin);
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  expect(container.querySelector('.om-home-topnav')).toBeNull();
});

it.each([true, false])('preserves the Skills layout without history when closing a direct link (sidebar=%s)', async sidebar => {
  history.replaceState(null, '', sidebar ? '/skills?entry=workspace' : '/skills');
  await mount();
  const close = container.querySelector<HTMLButtonElement>('.om-skills-page button[aria-label="Close"]')!;
  await act(async () => close.click());
  expect(location.pathname).toBe('/explore');
  expect(Boolean(container.querySelector('.om-app-sidebar'))).toBe(sidebar);
  expect(Boolean(container.querySelector('.om-home-topnav'))).toBe(!sidebar);
});

it('opens a scene from asset search with the sidebar and preserves it through Back and Forward', async () => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/assets');
  await mount();
  const rail = container.querySelector('.om-app-sidebar');
  await chooseSidebarResult('text-to-video', 'Scenes', 'Create video');
  expect(location.pathname).toBe('/create/text-to-video');
  expect(page().workspaceRail).toBe(true);
  await traverse(-1);
  expect(location.pathname).toBe('/assets');
  await traverse(1);
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  expect(container.querySelector('.om-home-topnav')).toBeNull();
});

it('keeps local search actions in the workspace when leaving and returning to the editor', async () => {
  setCachedCloudDisklessMode(false);
  await mount();
  const rail = container.querySelector('.om-app-sidebar');
  const origin = location.href;
  await chooseSidebarResult('Browse Motion templates', 'Quick actions', 'Browse Motion templates');
  expect(page().templates).toBe(true);
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
  await click('Close template library');
  expect(location.href).toBe(origin);
  await chooseSidebarResult('MCP', 'Quick actions', 'Connect MCP Agent');
  expect(page()).toMatchObject({ settings: 'mcp', workspaceRail: true });
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  await traverse(-1);
  expect(location.href).toBe(origin);
  expect(container.querySelector('.om-app-sidebar')).toBe(rail);
});

it.each([true, false])('opens the matching existing conversation under Tasks in sidebar search (cloud=%s)', async cloud => {
  setCachedCloudDisklessMode(cloud);
  const chat = {
    id: 'launch-story', title: 'Orchid Launch', intent: 'video', engine: 'codex', state: 'idle',
    createdAt: 1000, updatedAt: 2000, artifacts: [], approvals: [], messageCount: 1,
    messages: [{ id: 'u1', role: 'user', text: 'Make the launch film', createdAt: 1000 }],
  };
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, location.origin);
    if (pathname.endsWith('/super-agent/chats/launch-story')) return Response.json({ conversation: chat });
    if (pathname.endsWith('/super-agent/chats')) return Response.json({ conversations: [chat] });
    return baseFetcher(input, init);
  });
  history.replaceState(null, '', '/assets');
  await mount();
  await chooseSidebarResult('orchid', 'Tasks', chat.title);
  expect(location.pathname).toBe('/agent/launch-story');
  expect(page().superAgentChat).toBe(chat.id);
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith('/super-agent/chats') && init?.method === 'POST')).toBe(false);
  await traverse(-1);
  expect(location.pathname).toBe('/assets');
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
});

it.each([['Motion Studio', '/studios/motion'], ['Sound Studio', '/audio/music']])('keeps the studio search result %s in the Create sidebar', async (label, path) => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/agent');
  await mount();
  await clickSearchWorkspace(label);
  expect(location.pathname).toBe(path);
  if (path === '/audio/music') expect(page().workspaceRail).toBe(true);
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  await traverse(-1);
  expect(location.pathname).toBe('/agent');
  await traverse(1);
  if (path === '/audio/music') expect(page().workspaceRail).toBe(true);
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
});

it('keeps the sidebar when opening a community from Create search and using its video prompt', async () => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/agent');
  await mount();
  await clickSearchWorkspace('Product films');
  expect(page()).toMatchObject({ workspaceRail: true, community: 'product-films' });
  await waitForMount(() => button('Use this prompt'), 'community prompt');
  await click('Use this prompt');
  expect(page().studio).toMatchObject({ workspaceRail: true, scene: { id: 'text-to-video' } });
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(container.querySelector<HTMLInputElement>('.om-creative-workspace input')?.value).toBe('A slow product reveal.');
});

it('opens the prototype editor directly from the creation home', async () => {
  await openCreationStarter('prototype');
  expect(location.pathname + location.search).toBe('/agent?mode=design&scene=prototype');
  expect(selectedDesignModule()).toBe('Prototype');
});

it('fills the video reproduction prompt on the creation home without switching modes', async () => {
  await openCreationStarter('video_reproduction');
  expect(location.pathname + location.search).toBe('/agent');
  expect(container.querySelector('.om-sa-home .om-sa-composer-editor')?.textContent).toBe('Recreate the pacing and transitions of my reference video as an editable Motion project.');
});

it('opens the Motion Studio starter with an empty draft', async () => {
  await openCreationStarter('motion');
  expect(location.pathname + location.search).toBe('/studios/motion');
  expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();
  expect(container.querySelector('.om-sa-composer-editor')?.textContent).toBe('');
});

it('stops the Motion tab sweep for the rest of the visit after the first prompt focus', async () => {
  history.replaceState(null, '', '/agent?mode=motion');
  await mount();
  await checkSweepDismissal(container);
});

it('keeps the Motion composer and navigation history stable when switching scenes', async () => {
  await openCreationStarter('motion');
  const index = workspaceHistoryIndex()!;
  expect(container.querySelector('.om-sa-composer-top-bar .om-sa-composer-top-pill')).toBeNull();
  expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();
  expect(creationBreadcrumb()).toBeNull();
  expect(container.querySelector('.om-sa-motion-covers, .om-sa-motion-wall')).toBeNull();
  expect(container.querySelector('.om-sa-layout-toggle')).toBeNull();
  const editor = container.querySelector('.om-sa-composer-editor');
  expect(editor).not.toBeNull();
  const tabs = container.querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab');
  expect(tabs).toHaveLength(5);
  expect(container.querySelector('.om-sa-motion-tab[aria-pressed="true"]')).toBeNull();
  for (const tab of tabs) {
    await act(async () => tab.click());
    expect(container.querySelector('.om-sa-motion-tab[aria-pressed="true"]')).toBe(tab);
    expect(container.querySelector('.om-sa-composer-editor')).toBe(editor);
  }
  expect(location.pathname + location.search).toBe('/studios/motion');
  expect(workspaceHistoryIndex()).toBe(index);
  await openNewTaskFromSidebar();
  expect(workspaceHistoryIndex()).toBe(index + 1);
});

it('keeps an attachment-only draft focused without a campaign modal after Clear mode', async () => {
  history.replaceState(null, '', '/agent?mode=audio');
  await mount();
  const { queueSuperAgentHandoff } = await import('./superAgentHandoff');
  await act(async () => queueSuperAgentHandoff({ prompt: '', mode: 'audio', attachments: [{ id: 'notes', kind: 'file', title: 'notes.txt' }] }));
  const tray = () => container.querySelector('.om-sa-composer-chips');
  await waitForMount(tray, 'attachment tray');
  await click('Clear mode');
  const input = container.querySelector('.om-sa-home [data-has-draft] .om-sa-composer-editor');
  expect(input?.textContent).toBe('');
  expect(tray()?.textContent).toContain('notes.txt');
  await waitForMount(() => document.activeElement === input, 'composer focus');
  expect(document.querySelector('[data-testid="magi2-launch-modal"]')).toBeNull();
});

it.each(['Create', 'Clear mode'])('handles the unsent draft and attachment when leaving a mode via %s', async action => {
  history.replaceState(null, '', '/agent?mode=audio');
  mockDraftUpload(fetcher);
  await mount();
  await click('Product launch soundtrack');
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  expect(editor().textContent).toContain('Compose an upbeat');
  await uploadDraftAttachment(container);
  await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
  const attachedDraft = editor().textContent;
  expect(attachedDraft).toContain('notes.txt');
  const index = workspaceHistoryIndex();
  if (action === 'Create') {
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    return;
  }
  await click('Clear mode');
  expect(location.pathname + location.search).toBe('/agent');
  expect(container.querySelector('.om-sa-home')).not.toBeNull();
  expect(workspaceHistoryIndex()).toBe(index);
  await waitForMount(() => document.activeElement === editor(), 'composer focus');
  expect(editor().textContent).toBe(attachedDraft);
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
});

it('preserves unsent audio prompt and uploaded attachment when returning Home via top-bar brand logo or Brand Kit close', async () => {
  history.replaceState(null, '', '/agent?mode=audio');
  mockDraftUpload(fetcher);
  await mount();
  await waitForMount(() => button('Product launch soundtrack'), 'audio starter');
  await click('Product launch soundtrack');
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  expect(editor().textContent).toContain('Compose an upbeat');
  await uploadDraftAttachment(container);
  await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
  const attachedDraft = editor().textContent;
  expect(attachedDraft).toContain('notes.txt');

  // Path 1: Visit standalone Explore, click the top-bar brand logo to return Home (/agent), then go Back to /agent?mode=audio.
  await act(async () => writeWorkspaceHistory('/explore'));
  expect(location.pathname).toBe('/explore');
  await waitForMount(
    () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'),
    'top-bar brand logo',
  );
  await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
  expect(location.pathname + location.search).toBe('/agent');
  expect(page().superAgent).toBe(true);
  await traverse(-1);
  expect(location.pathname).toBe('/explore');
  await traverse(-1);
  expect(location.pathname + location.search).toBe('/agent?mode=audio');
  expect(editor().textContent).toBe(attachedDraft);
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');

  // Path 2: Open Brand Kit, click Close Brand Kit to return Home (/agent), then go Back to /agent?mode=audio.
  await accountAction('Brand Kit');
  expect(page().settings).toBe('brand-kit');
  await click('Close Brand Kit');
  expect(location.pathname + location.search).toBe('/agent');
  expect(page().superAgent).toBe(true);
  await traverse(-1);
  expect(page().settings).toBe('brand-kit');
  await traverse(-1);
  expect(location.pathname + location.search).toBe('/agent?mode=audio');
  expect(editor().textContent).toBe(attachedDraft);
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
});

it.each([
  ['Home', '/agent'],
  ['Audio', '/agent?mode=audio'],
  ['Coding', '/agent?mode=coding'],
  ['Design', '/agent?mode=design'],
  ['Motion', '/studios/motion'],
] as const)('preserves unsent %s prompt and uploaded attachment across desktop File -> New Project', async (studioLabel, startUrl) => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    history.replaceState(null, '', startUrl);
    mockDraftUpload(fetcher);
    await mount();
    await waitForMount(
      () => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size,
      'desktop menu subscription',
    );
    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    await waitForMount(editor, `${studioLabel} composer`);
    const prompt = `${studioLabel} custom draft prompt`;
    await typeInComposer(editor(), prompt);
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
    const attachedDraft = editor().textContent!;
    expect(attachedDraft).toContain(prompt);
    expect(attachedDraft).toContain('notes.txt');

    const emitNewProject = async () => {
      await act(async () => {
        for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    };

    // File -> New Project opens a clean /agent composer.
    await emitNewProject();
    expect(location.pathname + location.search).toBe('/agent');
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    expect(container.querySelector('.om-sa-composer-chips')).toBeNull();

    if (studioLabel === 'Home') {
      // Undo restores the outgoing Home prompt and uploaded attachment.
      const lexicalEditor = getNearestEditorFromDOMNode(editor())!;
      await act(async () => { lexicalEditor.dispatchCommand(UNDO_COMMAND, undefined); });
      expect(editor().textContent).toBe(attachedDraft);
      expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');

      // A second New Project clears again, and Browser Back restores the original Home composer.
      await emitNewProject();
      expect(editor().textContent).toBe('');
      expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
      await traverse(-1);
      expect(location.pathname + location.search).toBe('/agent');
      expect(editor().textContent).toBe(attachedDraft);
      expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');

      // Revisiting /agent after leaving a New Project also restores the preserved Home draft.
      await emitNewProject();
      expect(editor().textContent).toBe('');
      await visitExplore();
      await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
      await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
      expect(location.pathname + location.search).toBe('/agent');
      expect(editor().textContent).toBe(attachedDraft);
      expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
      return;
    }

    // Back restores the outgoing mode/studio prompt and attachment.
    await traverse(-1);
    expect(location.pathname + location.search).toBe(startUrl);
    expect(editor().textContent).toBe(attachedDraft);
    expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');

    // Trigger New Project again and revisit the original route directly.
    await emitNewProject();
    expect(location.pathname + location.search).toBe('/agent');
    expect(editor().textContent).toBe('');
    await act(async () => writeWorkspaceHistory(startUrl));
    expect(location.pathname + location.search).toBe(startUrl);
    expect(editor().textContent).toBe(attachedDraft);
    expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it.each([
  ['single-character', 'a'],
  ['Unicode', '测试草稿 🎨 日本語'],
  ['12000-character', 'x'.repeat(12_000)],
] as const)('preserves %s follow-up prompt and pending upload while desktop File -> New Project opens its first conversation', async (_label, followUpPrompt) => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    let resolveChat!: (res: Response) => void;
    let resolveUpload!: (res: Response) => void;
    let uploadSignal: AbortSignal | undefined;
    const chatId = 'np-first-send-chat';
    const createdChat = {
      id: chatId,
      title: 'New project chat',
      engine: 'codex',
      model: 'default',
      intent: 'general',
      permissionMode: 'auto',
      createdAt: 1000,
      updatedAt: 1000,
      state: 'running',
      messages: [{ id: 'm1', role: 'user', text: 'First message', createdAt: 1000 }],
      artifacts: [],
      approvals: [],
    };
    const baseFetcher = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, location.origin);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (pathname.endsWith('/settings/agents')) {
        return Response.json({
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }],
        });
      }
      if (pathname.endsWith('/agent-runtimes')) {
        return Response.json({
          localDirectAvailable: true,
          runtimes: [{
            id: 'local-direct', kind: 'local-direct', name: 'This computer', status: 'online',
            agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
            runnableAgentIds: ['codex'],
          }],
        });
      }
      if (pathname.endsWith('/super-agent/chats') && method === 'POST') {
        return await new Promise<Response>(resolve => { resolveChat = resolve; });
      }
      if (pathname.endsWith(`/super-agent/chats/${chatId}`)) {
        return Response.json({ conversation: createdChat });
      }
      if (pathname.endsWith('/super-agent/chats')) {
        return Response.json({ conversations: [] });
      }
      if (pathname.endsWith('/super-agent/uploads') && method === 'POST') {
        uploadSignal = init?.signal ?? undefined;
        return await new Promise<Response>(resolve => { resolveUpload = resolve; });
      }
      return baseFetcher(input, init);
    });

    history.replaceState(null, '', '/agent');
    await mount();
    await waitForMount(() => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size, 'desktop menu subscription');

    await act(async () => {
      for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    await waitForMount(editor, 'New Project composer');
    await typeInComposer(editor(), 'First message');
    const sendButton = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    await waitForMount(() => !sendButton().disabled, 'enabled Send button');
    await act(async () => { sendButton().click(); });
    await waitForMount(() => typeof resolveChat === 'function', 'pending chat creation');

    // Type a follow-up prompt and start uploading notes.txt before the conversation opens.
    await typeInComposer(editor(), followUpPrompt);
    await uploadDraftAttachment(container);
    await waitForMount(() => typeof resolveUpload === 'function', 'pending notes.txt upload');
    expect(uploadSignal?.aborted).toBe(false);

    // Materialize the new conversation in-place, then let the upload complete.
    await act(async () => {
      resolveChat(Response.json({ conversation: createdChat, turnStarted: true }));
    });
    await waitForMount(() => location.pathname === `/agent/${chatId}`, 'materialized chat route');
    expect(uploadSignal?.aborted).toBe(false);

    await act(async () => {
      resolveUpload(Response.json({
        attachment: {
          id: 'draft-upload', kind: 'file', title: 'notes.txt', subtitle: 'Uploaded file',
          rootKey: 'upload', filePath: 'notes.txt', sizeBytes: 5, mimeType: 'text/plain',
        },
      }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'completed follow-up upload');
    expect(editor().textContent).toContain(followUpPrompt);
    expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it('keeps desktop New Project drafts recoverable after Back -> Explore -> Home without overwriting another draft', async () => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    history.replaceState(null, '', '/explore');
    mockDraftUpload(fetcher);
    await mount();
    await waitForMount(() => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size, 'desktop menu subscription');

    const emitNewProject = async () => {
      await act(async () => {
        for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    };
    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;

    // 1. Start a New Project from Explore, enter prompt + upload notes.txt, go Back, visit Explore, and reopen Home.
    await emitNewProject();
    expect(location.pathname).toBe('/agent');
    await waitForMount(editor, 'New Project composer');
    await typeInComposer(editor(), 'Orphaned new project draft');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded notes.txt');
    const firstDraft = editor().textContent!;
    expect(firstDraft).toContain('Orphaned new project draft');
    expect(firstDraft).toContain('notes.txt');

    await traverse(-1);
    expect(location.pathname).toBe('/explore');
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'recovered orphaned draft');
    expect(editor().textContent).toBe(firstDraft);

    // 2. With Home already holding a draft, a second New Project draft stays parked without overwriting Home.
    await emitNewProject();
    expect(editor().textContent).toBe('');
    await typeInComposer(editor(), 'Second project draft');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'second upload');
    const secondDraft = editor().textContent!;
    expect(secondDraft).toContain('Second project draft');
    expect(secondDraft).toContain('notes.txt');

    await traverse(-1);
    expect(location.pathname).toBe('/agent');
    expect(editor().textContent).toBe(firstDraft);
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    expect(editor().textContent).toBe(firstDraft);

    // 3. Once the Home draft is cleared, reopening Home recovers the parked second New Project draft.
    await typeInComposer(editor(), '', { clear: true });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')?.click();
    });
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'recovered second draft');
    expect(editor().textContent).toBe(secondDraft);

    await typeInComposer(editor(), '', { clear: true });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')?.click();
    });
    expect(editor().textContent).toBe('');

    // 4. Clicking sidebar Create / brand logo from an unsent New Project draft resets to a blank composer.
    await emitNewProject();
    expect(editor().textContent).toBe('');
    await typeInComposer(editor(), 'New project draft to clear');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'third upload');
    expect(editor().textContent).toContain('New project draft to clear');
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();

    await emitNewProject();
    await typeInComposer(editor(), 'Another new project draft to clear');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'fourth upload');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-app-brand')!.click());
    expect(location.pathname + location.search).toBe('/agent');
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();

    // 5. Pushes passing `sources` without `newProjectVisit` must not leak the visit into history.
    await emitNewProject();
    await typeInComposer(editor(), 'Sources-push orphaned draft');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'fifth upload');
    const sourcesDraft = editor().textContent!;
    const newProjectIndex = workspaceHistoryIndex()!;
    await act(async () => {
      await navigateWorkspaceHistory('/explore', false, { page: null, settings: null });
      for (let step = 0; step < 48; step++) {
        await navigateWorkspaceHistory(step === 47 ? '/explore?medium=image' : (step % 2 === 0 ? '/assets' : '/explore'));
      }
    });
    expect(location.pathname).toBe('/explore');
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    expect(workspaceHistoryIndex()).toBe(newProjectIndex + 50);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'recovered after sources push');
    expect(editor().textContent).toBe(sourcesDraft);
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it('keeps desktop New Project drafts recoverable after 50-entry browser history eviction without overwriting another Home draft', async () => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    history.replaceState(null, '', '/explore');
    mockDraftUpload(fetcher);
    await mount();
    await waitForMount(() => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size, 'desktop menu subscription');

    const emitNewProject = async () => {
      await act(async () => {
        for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    };
    const pushHistoryEntries = async (count: number) => {
      await act(async () => {
        for (let i = 0; i < count; i++) {
          await navigateWorkspaceHistory(i % 2 === 0 ? '/assets' : '/explore');
        }
      });
    };
    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;

    // 1. Start a New Project, enter prompt + upload notes.txt, navigate through 52 entries,
    // step back 49 entries to the oldest reachable entry and branch, then reopen Home.
    await emitNewProject();
    expect(location.pathname).toBe('/agent');
    await waitForMount(editor, 'New Project composer');
    await typeInComposer(editor(), 'Evicted new project draft');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded notes.txt');
    const firstDraft = editor().textContent!;
    expect(firstDraft).toContain('Evicted new project draft');
    expect(firstDraft).toContain('notes.txt');

    await pushHistoryEntries(52);
    await traverse(-49);
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'recovered evicted draft');
    expect(editor().textContent).toBe(firstDraft);

    // 2. With Home holding an existing draft, evicting a second New Project does not overwrite Home.
    await emitNewProject();
    expect(editor().textContent).toBe('');
    await typeInComposer(editor(), 'Second evicted draft');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'second upload');
    const secondDraft = editor().textContent!;
    expect(secondDraft).toContain('Second evicted draft');
    expect(secondDraft).toContain('notes.txt');

    await pushHistoryEntries(52);
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    expect(editor().textContent).toBe(firstDraft);

    // 3. Clearing the existing Home draft and reopening Home recovers the second evicted draft.
    await typeInComposer(editor(), '', { clear: true });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')?.click();
    });
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'recovered second evicted draft');
    expect(editor().textContent).toBe(secondDraft);

    // 4. An attachment-only New Project draft also stays recoverable after 65-entry eviction without overwriting Home.
    await emitNewProject();
    expect(editor().textContent).toBe('');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'attachment-only upload');
    const attachmentOnlyDraft = editor().textContent!;
    expect(attachmentOnlyDraft).toContain('notes.txt');

    await pushHistoryEntries(65);
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    expect(editor().textContent).toBe(secondDraft);

    await typeInComposer(editor(), '', { clear: true });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')?.click();
    });
    await visitExplore();
    await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'recovered evicted attachment-only draft');
    expect(editor().textContent).toBe(attachmentOnlyDraft);
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it('keeps the original Home draft recoverable via Back and reopening Home after sidebar Create or brand logo resets a desktop New Project', async () => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    history.replaceState(null, '', '/agent');
    mockDraftUpload(fetcher);
    await mount();
    await waitForMount(() => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size, 'desktop menu subscription');

    const emitNewProject = async () => {
      await act(async () => {
        for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    };
    const clickSidebarBrand = async () => {
      await act(async () => container.querySelector<HTMLButtonElement>('.om-app-brand')!.click());
    };
    const reopenHomeViaExplore = async () => {
      await visitExplore();
      await waitForMount(() => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand'), 'top-bar brand logo');
      await act(async () => container.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click());
      expect(location.pathname).toBe('/agent');
    };
    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    await waitForMount(editor, 'Home composer');

    // 1. Prompt + attachment Home draft survives New Project -> sidebar Create/brand reset across Back and reopening Home.
    await typeInComposer(editor(), 'Original Home draft with file');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded Home notes.txt');
    const homeWithFile = editor().textContent!;
    expect(homeWithFile).toContain('Original Home draft with file');
    expect(homeWithFile).toContain('notes.txt');

    await emitNewProject();
    expect(editor().textContent).toBe('');
    await typeInComposer(editor(), 'Discarded New Project draft');
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    await traverse(-1);
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'restored Home attachment on Back after Create');
    expect(editor().textContent).toBe(homeWithFile);

    await emitNewProject();
    await clickSidebarBrand();
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    await traverse(-1);
    expect(location.pathname).toBe('/agent');
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'restored Home attachment on Back after Brand');
    expect(editor().textContent).toBe(homeWithFile);

    await emitNewProject();
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    await reopenHomeViaExplore();
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'restored Home attachment after reopening Home');
    expect(editor().textContent).toBe(homeWithFile);

    // 2. Text-only Home draft survives New Project -> sidebar Create/brand reset across Back and reopening Home.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')?.click();
    });
    await typeInComposer(editor(), 'Text-only Home draft', { clear: true });
    expect(editor().textContent).toBe('Text-only Home draft');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();

    await emitNewProject();
    await clickSidebarBrand();
    expect(editor().textContent).toBe('');
    await traverse(-1);
    expect(editor().textContent).toBe('Text-only Home draft');

    await emitNewProject();
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    await reopenHomeViaExplore();
    expect(editor().textContent).toBe('Text-only Home draft');

    // 3. Attachment-only Home draft survives New Project -> sidebar Create/brand reset across Back and reopening Home.
    await typeInComposer(editor(), '', { clear: true });
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'attachment-only Home notes.txt');
    const attachmentOnlyHome = editor().textContent!;
    expect(attachmentOnlyHome).toContain('notes.txt');

    await emitNewProject();
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    await traverse(-1);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'restored attachment-only Home draft on Back');
    expect(editor().textContent).toBe(attachmentOnlyHome);

    await emitNewProject();
    await clickSidebarBrand();
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
    await reopenHomeViaExplore();
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'restored attachment-only Home draft on reopen');
    expect(editor().textContent).toBe(attachmentOnlyHome);
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it.each([
  ['Audio', '/agent?mode=audio', 'Audio prompt that fails with 500'],
  ['Coding', '/agent?mode=coding', 'Coding prompt that fails with 500'],
  ['Audio 12k', '/agent?mode=audio', 'a'.repeat(12_000)],
] as const)('recovers a failed %s submission on its originating draft after New Project before and after Back while preserving newer edits', async (_label, startUrl, promptText) => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    const pendingCreateResolvers: Array<() => void> = [];
    const baseFetcher = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, location.origin);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (pathname.endsWith('/settings/agents')) {
        return Response.json({
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }],
        });
      }
      if (pathname.endsWith('/agent-runtimes')) {
        return Response.json({
          localDirectAvailable: true,
          runtimes: [{
            id: 'local-direct', kind: 'local-direct', name: 'This computer', status: 'online',
            agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
            runnableAgentIds: ['codex'],
          }],
        });
      }
      if (pathname.endsWith('/super-agent/chats') && method === 'POST') {
        await new Promise<void>(resolve => { pendingCreateResolvers.push(resolve); });
        return new Response(JSON.stringify({ error: 'Upstream failure' }), {
          status: 500, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname.endsWith('/super-agent/chats')) {
        return Response.json({ conversations: [] });
      }
      return baseFetcher(input, init);
    });

    history.replaceState(null, '', startUrl);
    await mount();
    await waitForMount(() => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size, 'desktop menu subscription');

    const emitNewProject = async () => {
      await act(async () => {
        for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    };
    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    const sendButton = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;

    // 1. Failure BEFORE Back: fail HTTP 500 while on New Project; New Project stays clean and Back restores the prompt.
    await waitForMount(editor, 'originating mode composer');
    await typeInComposer(editor(), promptText);
    await waitForMount(() => !sendButton().disabled, 'enabled Send button');
    await act(async () => { sendButton().click(); });
    await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation (before Back)');

    await emitNewProject();
    expect(location.pathname).toBe('/agent');
    expect(editor().textContent).toBe('');

    await act(async () => {
      pendingCreateResolvers.shift()!();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(editor().textContent).toBe('');

    await traverse(-1);
    expect(location.pathname + location.search).toBe(startUrl);
    await waitForMount(() => editor().textContent === promptText, 'restored originating prompt on Back');
    expect(editor().textContent).toBe(promptText);

    // 2. Failure AFTER Back: return Back while pending, then fail HTTP 500 and verify live composer recovers.
    await act(async () => { sendButton().click(); });
    await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation (after Back)');

    await emitNewProject();
    await traverse(-1);
    expect(location.pathname + location.search).toBe(startUrl);
    expect(editor().textContent).toBe('');

    await act(async () => {
      pendingCreateResolvers.shift()!();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await waitForMount(() => editor().textContent === promptText, 'restored originating prompt after Back');
    expect(editor().textContent).toBe(promptText);

    // 3. Preserves newer edits if user started typing a replacement on the originating composer before HTTP 500 resolves.
    await act(async () => { sendButton().click(); });
    await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation (newer edit guard)');

    await emitNewProject();
    await traverse(-1);
    await typeInComposer(editor(), 'Newer edit in originating composer');

    await act(async () => {
      pendingCreateResolvers.shift()!();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(editor().textContent).toBe('Newer edit in originating composer');

    // 4. Plain-Home explicit New task reset stays blank even if an earlier plain-Home send fails late.
    await openNewTaskFromSidebar();
    expect(location.pathname + location.search).toBe('/agent');
    expect(editor().textContent).toBe('');
    await typeInComposer(editor(), 'Plain Home prompt before reset');
    await waitForMount(() => !sendButton().disabled, 'enabled Send button on plain Home');
    await act(async () => { sendButton().click(); });
    await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation on plain Home');
    await openNewTaskFromSidebar();
    expect(editor().textContent).toBe('');
    await act(async () => {
      pendingCreateResolvers.shift()!();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(editor().textContent).toBe('');
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it.each([
  ['Audio', '/agent?mode=audio', 'explore', 'a'],
  ['Audio', '/agent?mode=audio', 'brand-kit', 'a'.repeat(24_000)],
  ['Audio attachment-only', '/agent?mode=audio', 'explore', ''],
  ['Audio attachment-only', '/agent?mode=audio', 'brand-kit', ''],
  ['Coding', '/agent?mode=coding', 'explore', 'Coding prompt across explore'],
  ['Coding', '/agent?mode=coding', 'brand-kit', 'Coding prompt across brand kit'],
  ['Coding attachment-only', '/agent?mode=coding', 'explore', ''],
  ['Coding attachment-only', '/agent?mode=coding', 'brand-kit', ''],
] as const)('recovers failed %s submission across %s when returning Back', async (_label, startUrl, destination, promptText) => {
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ brandKit: true });
  mockDraftUpload(fetcher);
  const pendingCreateResolvers: Array<() => void> = [];
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, location.origin);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (pathname.endsWith('/account/summary')) {
      return Response.json({
        authenticated: true,
        authMode: 'oidc',
        user: { id: 'user-1', email: 'ada@example.com', displayName: 'Ada', appUserId: 'app-ada' },
        plan: 'free',
      });
    }
    if (pathname.endsWith('/agent-runtimes')) {
      return Response.json({
        deploymentMode: 'cloud',
        localDirectAvailable: false,
        runtimes: [{
          id: 'pilot', kind: 'cloud', name: 'Pilot', status: 'online',
          agents: [{ id: 'pilot', label: 'Pilot', icon: 'pilot', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['pilot'],
        }],
      });
    }
    if (pathname.endsWith('/super-agent/chats') && method === 'POST') {
      await new Promise<void>(resolve => { pendingCreateResolvers.push(resolve); });
      return new Response(JSON.stringify({ error: 'Upstream failure' }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.endsWith('/super-agent/chats')) {
      return Response.json({ conversations: [] });
    }
    return baseFetcher(input, init);
  });

  history.replaceState(null, '', startUrl);
  await mount();
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const sendButton = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;

  await waitForMount(editor, 'originating mode composer');
  if (promptText) await typeInComposer(editor(), promptText);
  await uploadDraftAttachment(container);
  await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
  const expectedText = editor().textContent!;
  await waitForMount(() => !sendButton().disabled, 'enabled Send button');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation');

  if (destination === 'explore') {
    await click('Explore inspiration');
    expect(location.pathname).toBe('/explore');
  } else {
    await waitForMount(() => button('Account menu'), 'account menu trigger');
    await accountAction('Brand Kit');
    expect(page().settings).toBe('brand-kit');
  }

  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  await traverse(-1);
  expect(location.pathname + location.search).toBe(startUrl);
  await waitForMount(() => editor().textContent === expectedText, 'restored prompt and attachment on Back');
  expect(editor().textContent).toBe(expectedText);
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
}, 20_000);

it.each([
  ['Audio', '/agent?mode=audio', 'audio'],
  ['Coding', '/agent?mode=coding', 'coding'],
] as const)('recovers failed %s submission even if workspace unmounts before HTTP 500 and preserves mode and newer edits on early return', async (_label, startUrl, expectedMode) => {
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ brandKit: true });
  mockDraftUpload(fetcher);
  const pendingCreateResolvers: Array<() => void> = [];
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, location.origin);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (pathname.endsWith('/account/summary')) {
      return Response.json({
        authenticated: true,
        authMode: 'oidc',
        user: { id: 'user-1', email: 'ada@example.com', displayName: 'Ada', appUserId: 'app-ada' },
        plan: 'free',
      });
    }
    if (pathname.endsWith('/agent-runtimes')) {
      return Response.json({
        deploymentMode: 'cloud',
        localDirectAvailable: false,
        runtimes: [{
          id: 'pilot', kind: 'cloud', name: 'Pilot', status: 'online',
          agents: [{ id: 'pilot', label: 'Pilot', icon: 'pilot', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['pilot'],
        }],
      });
    }
    if (pathname.endsWith('/super-agent/chats') && method === 'POST') {
      await new Promise<void>(resolve => { pendingCreateResolvers.push(resolve); });
      return new Response(JSON.stringify({ error: 'Upstream failure' }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.endsWith('/super-agent/chats')) {
      return Response.json({ conversations: [] });
    }
    return baseFetcher(input, init);
  });

  history.replaceState(null, '', startUrl);
  await mount(0);
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const sendButton = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;

  // 1. Unmount workspace before HTTP 500 resolves -> remounting on originating route still restores draft.
  await waitForMount(editor, 'originating mode composer');
  await typeInComposer(editor(), `Pending ${_label} prompt`);
  await uploadDraftAttachment(container);
  await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
  const expectedText = editor().textContent!;
  await waitForMount(() => !sendButton().disabled, 'enabled Send button');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation (unmount)');

  await click('Explore inspiration');
  expect(location.pathname).toBe('/explore');
  await act(async () => { root.unmount(); });
  root = createRoot(container);

  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  await traverse(-1);
  expect(location.pathname + location.search).toBe(startUrl);
  await mount(1);
  await waitForMount(() => editor().textContent === expectedText, 'restored draft after workspace unmount');
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
  expect(container.querySelector(`.om-sa-stream[data-mode="${expectedMode}"]`)).not.toBeNull();

  // 2. Return before HTTP 500 resolves -> mode is retained; newer replacement edit is preserved when 500 lands.
  await waitForMount(() => !sendButton().disabled, 're-enabled Send button');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending chat creation (early return)');
  await click('Explore inspiration');
  expect(location.pathname).toBe('/explore');
  await traverse(-1);
  expect(location.pathname + location.search).toBe(startUrl);
  await waitForMount(() => container.querySelector(`.om-sa-stream[data-mode="${expectedMode}"]`), 'retained mode on early return');
  await typeInComposer(editor(), 'Replacement edit');
  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(editor().textContent).toBe('Replacement edit');
  expect(container.querySelector(`.om-sa-stream[data-mode="${expectedMode}"]`)).not.toBeNull();
}, 20_000);

it.each([
  ['sign-out', null],
  ['workspace switch', { userId: 'user-1', workspaceId: 'ws-2' }],
] as const)('clears editor Undo history after desktop New Project on %s', async (_label, nextOwner) => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const bridge: UniversalHostBridge = {
    info: async () => ({
      hostKind: 'desktop', shellVersion: '1.0.0', contractVersion: '1.0.0',
      platform: 'darwin', arch: 'arm64', releaseChannel: 'stable', isPackaged: true,
    }),
    capabilities: async () => [{ name: HOST_CAPABILITIES.WINDOW, version: '1.0.0', status: 'available' }],
    invoke: async () => hostOk({}),
    subscribe: (capability, event, callback) => {
      const key = `${capability}:${event}`;
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(callback);
      return () => { set?.delete(callback); };
    },
  };
  window.__OPENMOTION_HOST__ = bridge;
  try {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-1', workspaceId: 'ws-1' });
    mockDraftUpload(fetcher);
    const baseFetcher = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, location.origin);
      if (pathname.endsWith('/account/summary')) {
        return Response.json({
          authenticated: true,
          authMode: 'oidc',
          user: { id: 'user-1', email: 'ada@example.com', displayName: 'Ada', appUserId: 'app-ada' },
          plan: 'free',
        });
      }
      return baseFetcher(input, init);
    });
    history.replaceState(null, '', '/agent');
    await mount();
    await waitForMount(() => listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`)?.size, 'desktop menu subscription');

    const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    await waitForMount(editor, 'Home composer');
    await typeInComposer(editor(), 'Confidential synthetic draft');
    await uploadDraftAttachment(container);
    await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
    expect(editor().textContent).toContain('Confidential synthetic draft');
    expect(editor().textContent).toContain('notes.txt');

    // File -> New Project opens a second New Project visit while preserving Undo for the same owner.
    await act(async () => {
      for (const cb of listeners.get(`${HOST_CAPABILITIES.WINDOW}:menuAction`) ?? []) cb('new-project');
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(editor().textContent).toBe('');

    // Changing owner (sign-out or workspace switch) while New Project is open must clear Lexical Undo history.
    await act(async () => {
      setPrivateSwrIdentity(nextOwner, nextOwner === null);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const lexicalEditor = getNearestEditorFromDOMNode(editor())!;
    await act(async () => { lexicalEditor.dispatchCommand(UNDO_COMMAND, undefined); });
    expect(editor().textContent).toBe('');
    expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
}, 20_000);

it('visibly restores a failed Audio draft after Clear mode and ignores stale unmount failures over newer in-flight submits', async () => {
  setCachedCloudDisklessMode(true);
  mockDraftUpload(fetcher);
  const pendingCreateResolvers: Array<() => void> = [];
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, location.origin);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (pathname.endsWith('/account/summary')) {
      return Response.json({
        authenticated: true,
        authMode: 'oidc',
        user: { id: 'user-1', email: 'ada@example.com', displayName: 'Ada', appUserId: 'app-ada' },
        plan: 'free',
      });
    }
    if (pathname.endsWith('/agent-runtimes')) {
      return Response.json({
        deploymentMode: 'cloud',
        localDirectAvailable: false,
        runtimes: [{
          id: 'pilot', kind: 'cloud', name: 'Pilot', status: 'online',
          agents: [{ id: 'pilot', label: 'Pilot', icon: 'pilot', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['pilot'],
        }],
      });
    }
    if (pathname.endsWith('/super-agent/chats') && method === 'POST') {
      await new Promise<void>(resolve => { pendingCreateResolvers.push(resolve); });
      return new Response(JSON.stringify({ error: 'Upstream failure' }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.endsWith('/super-agent/chats')) {
      return Response.json({ conversations: [] });
    }
    return baseFetcher(input, init);
  });

  history.replaceState(null, '', '/agent?mode=audio');
  await mount(0);
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const sendButton = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;

  // 1. Return from Explore while pending, click Clear mode, then fail 500 -> visible Home composer restores prompt & attachment.
  await waitForMount(editor, 'audio composer');
  await typeInComposer(editor(), 'Audio draft cleared mode');
  await uploadDraftAttachment(container);
  await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded attachment');
  const expectedClearedDraft = editor().textContent!;
  await waitForMount(() => !sendButton().disabled, 'enabled Send button');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending audio send');

  await click('Explore inspiration');
  await traverse(-1);
  expect(location.pathname + location.search).toBe('/agent?mode=audio');
  await waitForMount(() => button('Clear mode'), 'Clear mode button');
  await click('Clear mode');
  expect(location.pathname + location.search).toBe('/agent');
  expect(editor().textContent).toBe('');

  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await waitForMount(() => editor().textContent === expectedClearedDraft, 'visibly restored draft after Clear mode');
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');

  // 2. Unmount while old request is pending, remount and submit a newer prompt -> old 500 must not overwrite newer in-flight submit.
  await act(async () => writeWorkspaceHistory('/agent?mode=coding'));
  await waitForMount(() => container.querySelector('.om-sa-stream[data-mode="coding"]'), 'coding mode');
  await typeInComposer(editor(), 'Old unmounted coding prompt');
  await waitForMount(() => !sendButton().disabled, 'enabled Send button (old)');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending old coding send');

  await click('Explore inspiration');
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await traverse(-1);
  expect(location.pathname + location.search).toBe('/agent?mode=coding');
  await mount(1);
  await waitForMount(editor, 'remounted coding composer');
  await typeInComposer(editor(), 'Newer in-flight coding prompt');
  await waitForMount(() => !sendButton().disabled, 'enabled Send button (new)');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 2, 'pending new coding send');

  // Settle OLD request with 500 while NEW request is still in-flight: composer must stay clear, not overwritten by old prompt.
  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(editor().textContent).toBe('');

  // Settle NEW request with 500: restores the NEWER prompt, never the old one.
  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await waitForMount(() => editor().textContent === 'Newer in-flight coding prompt', 'restored newer prompt');
  expect(editor().textContent).toBe('Newer in-flight coding prompt');

  // 3. Submit Audio prompt + attachment -> Explore -> Coding before HTTP 500 -> switch directly back to Audio (modeSwitch) -> restores immediately.
  await act(async () => writeWorkspaceHistory('/agent?mode=audio'));
  await waitForMount(() => container.querySelector('.om-sa-stream[data-mode="audio"]'), 'audio mode');
  await typeInComposer(editor(), 'Direct mode-switch failed audio');
  await uploadDraftAttachment(container);
  await waitForMount(() => editor().querySelector('.om-sa-inline-mention'), 'uploaded audio attachment');
  const expectedModeSwitchDraft = editor().textContent!;
  await waitForMount(() => !sendButton().disabled, 'enabled Audio Send button');
  await act(async () => { sendButton().click(); });
  await waitForMount(() => pendingCreateResolvers.length >= 1, 'pending audio submit for modeSwitch');

  await click('Explore inspiration');
  await act(async () => writeWorkspaceHistory('/agent?mode=coding'));
  await waitForMount(() => container.querySelector('.om-sa-stream[data-mode="coding"]'), 'coding mode before 500');
  expect(editor().textContent).toBe('');

  await act(async () => {
    pendingCreateResolvers.shift()!();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(editor().textContent).toBe('');

  await act(async () => writeWorkspaceHistory('/agent?mode=audio'));
  await waitForMount(() => container.querySelector('.om-sa-stream[data-mode="audio"]'), 'returned directly to audio mode');
  await waitForMount(() => editor().textContent === expectedModeSwitchDraft, 'restored failed Audio draft after modeSwitch');
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
}, 20_000);

it('keeps separate drafts across workspace destinations and direct visits to OpenAds', async () => {
  history.replaceState(null, '', '/agent');
  await mount();
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const fill = async (index: number) => {
    expect(editor().textContent).toBe('');
    await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-sa-prompt-starter-card')[index].click());
    expect(editor().textContent).toBeTruthy();
    return editor().textContent;
  };
  const tabFill = async () => { await act(async () => { editor().focus(); editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); }); const v = editor().textContent; expect(v).toBeTruthy(); return v; };
  const home = await fill(1);
  await click('Game Studio'); expect(editor().textContent).toBe('');
  const game = await tabFill();
  await click('Motion Studio');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-motion-tab')!.click());
  const motion = await fill(0);
  await click('Design Studio'); expect(editor().textContent).toBe('');
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')].find(card => card.textContent?.trim() === 'Slide deck')!.click());
  const design = await tabFill();
  expect(new Set([home, game, motion, design]).size).toBe(4);
  await visitPath('/studios/ads');
  const brief = () => container.querySelector<HTMLTextAreaElement>('.om-fr-hero-command-bar textarea')!;
  await waitForMount(brief, 'OpenAds brief');
  expect(brief().value).toBe('');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(brief(), 'Campaign for winter');
    brief().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Design Studio');
  expect(selectedDesignModule()).toBe('Slide deck');
  expect(editor().textContent).toBe(design);
  await openNewTaskFromSidebar();
  expect(editor().textContent).toBe(home);
  await click('Game Studio');
  expect(editor().textContent).toBe(game);
  await visitPath('/studios/ads');
  expect(brief().value).toBe('Campaign for winter');
  await click('Motion Studio');
  expect(editor().textContent).toBe(motion);
  await openNewTaskFromSidebar();
  expect(editor().textContent).toBe(home);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith('/super-agent/chats') && init?.method === 'POST')).toBe(false);
});

it('does not put a creation breadcrumb on the Game Studio landing', async () => {
  history.replaceState(null, '', '/studios/game');
  await mount();
  expect(container.querySelector('.om-sa-stream[data-mode="game"]')).not.toBeNull();
  expect(creationBreadcrumb()).toBeNull();
  expect(creationExit()).toBeNull();
});

it('switches between the studios in the workspace sidebar and opens blank Super Agent from Create', async () => {
  history.replaceState(null, '', '/agent');
  await mount();
  expect(container.querySelector('.om-sa-home')).not.toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(container.querySelector('.om-app-sidebar-head [data-brand="editor"]')?.getAttribute('aria-label')).toBe('OpenDesign');

  // Clicking Design Studio card switches to Design Studio and highlights Design Studio in the workspace sidebar.
  await act(async () => ([...container.querySelectorAll<HTMLButtonElement>('.om-sa-starter-card')]
    .find(card => card.textContent?.includes('Design Studio'))!).click());
  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('design');
  expect(button('Design Studio').getAttribute('aria-current')).toBe('page');

  // Visiting Library highlights Library, and clicking Create opens the blank Super Agent landing page.
  await click('Library');
  expect(location.pathname).toBe('/assets');
  expect(button('Library').getAttribute('aria-current')).toBe('page');
  expect(button('Design Studio').getAttribute('aria-current')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-app-sidebar-new-task')!.click());
  expect(location.pathname + location.search).toBe('/agent');
  expect(container.querySelector('.om-sa-home')).not.toBeNull();
  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBeNull();

  // Returning to Explore restores the top bar and hides the docked workspace sidebar.
  await visitExplore();
  expect(container.querySelector('.om-app-sidebar')).toBeNull();
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
});

it('returns to the originating Super Agent conversation from Assets back action and top-nav Super Agent', async () => {
  const chatId = '33333333-3333-4333-8333-333333333333';
  const assetId = '44444444-4444-4444-8444-444444444444';
  const versionId = '55555555-5555-4555-8555-555555555555';
  const mockChat = {
    id: chatId,
    title: 'Swan Coin Pond',
    intent: 'game',
    engine: 'codex',
    model: 'default',
    reasoning: 'default',
    permissionMode: 'auto',
    state: 'idle',
    createdAt: 1000,
    updatedAt: 2000,
    messages: [
      { id: 'u1', role: 'user', text: 'Make a white swan game', createdAt: 1000 },
      { id: 'a1', role: 'assistant', text: 'Done.', createdAt: 2000 },
    ],
    artifacts: [
      {
        id: 'game:swan',
        kind: 'game-project',
        title: 'Swan Coin Pond',
        gameId: 'swan',
        createdAt: 1400,
        updatedAt: 1400,
      },
      {
        id: `asset:${assetId}:${versionId}`,
        kind: 'asset-image',
        title: 'Swan Reference',
        assetId,
        versionId,
        previewUrl: `/motion-api/assets/${assetId}/versions/${versionId}/file`,
        createdAt: 1500,
        updatedAt: 1500,
      },
    ],
    approvals: [],
  };
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const url = new URL(input, location.origin);
    if (url.pathname.endsWith(`/super-agent/chats/${chatId}`)) return Response.json({ conversation: mockChat });
    if (url.pathname.endsWith('/super-agent/chats')) return Response.json({ conversations: [mockChat] });
    return baseFetcher(input, init);
  });

  history.replaceState(null, '', `/agent/${chatId}`);
  await mount();
  // `ConversationStream` lazy-loads `ExecutionTimeline`, so wait for the rendered card instead of a fixed delay.
  await waitForMount(() => container.querySelector('button[aria-label="Open in Assets"]'), 'Open in Assets');
  expect(creationBreadcrumb()).toBeNull();

  // Open an asset directly from the supporting assets card in the Super Agent conversation.
  const openInAssetsBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Open in Assets"]');
  expect(openInAssetsBtn).toBeTruthy();
  await act(async () => { openInAssetsBtn!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(location.pathname).toBe(`/assets/${assetId}`);
  expect(new URLSearchParams(location.search).get('version')).toBe(versionId);

  // Clicking the in-page back button returns directly to the originating conversation.
  const backToAgentBtn = button('Back to Super Agent');
  expect(backToAgentBtn).toBeTruthy();
  await act(async () => { backToAgentBtn.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(location.pathname).toBe(`/agent/${chatId}`);

  // Navigating away to Assets and selecting the task from the global sidebar restores the conversation.
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Open in Assets"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(location.pathname).toBe(`/assets/${assetId}`);
  await click('Swan Coin Pond');
  expect(location.pathname).toBe(`/agent/${chatId}`);

  // Clicking Create while on a game-intent conversation opens neutral general Agent instead of looping into Game Studio.
  await click('Create');
  expect(location.pathname + location.search).toBe('/agent');
  expect(page().superAgent).toBe(true);
  expect(page().superAgentMode ?? null).toBeNull();
  expect(page().specialty).toBeNull();
});

it('preserves existing workspace Audio links without a sidebar shortcut', async () => {
  history.replaceState(null, '', '/audio/music?entry=workspace');
  await mount();
  expect(location.pathname).toBe('/audio/music');
  expect(page().workspaceRail).toBe(true);
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
  expect(container.querySelector('.om-app-sidebar [data-modality="audio"]')).toBeNull();
  expect(container.querySelector('.om-home-topnav')).toBeNull();
});

it('opens the community feed from News and returns to inspiration in the workspace', async () => {
  history.replaceState(null, '', '/explore?entry=workspace');
  await mount();
  const viewAll = () => container.querySelector<HTMLButtonElement>('.om-home-news .om-home-link');
  await waitForMount(viewAll, 'News link');
  await act(async () => viewAll()!.click());
  expect(location.pathname + location.search).toBe('/explore/community?entry=workspace');
  await waitForMount(() => container.querySelector('.om-home-community'), 'community feed');
  expect(container.querySelector('.om-home-topnav')).toBeNull();
  expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
  expect(container.querySelectorAll('.om-community-back')).toHaveLength(1);
  await act(async () => container.querySelector<HTMLButtonElement>('[data-media-tabs] .om-community-back')!.click());
  await waitForMount(() => location.pathname === '/explore', 'inspiration');
  expect(page().workspaceRail).toBe(true);
  expect(viewAll()?.closest('main')?.hidden).toBe(false);
});

it('opens the Community tab from the Explore News shelf', async () => {
  history.replaceState(null, '', '/explore');
  await mount();
  const news = () => container.querySelector('.om-home-news');
  await waitForMount(() => news()?.querySelector('.om-home-news-item'), 'Explore News items');
  const post = news()!.querySelector<HTMLButtonElement>('.om-home-news-item')!;
  const postTitle = post.querySelector('strong')?.textContent;
  await act(async () => post.click());
  expect(location.pathname + location.search).toBe('/studios/game?view=news');
  const selected = () => container.querySelector('.om-sa-game-showcase-tabs [aria-selected="true"]')?.textContent;
  await waitForMount(() => selected() === 'Community', 'selected Community tab');
  expect(selected()).toBe('Community');
  await waitForMount(
    () => container.querySelector('[data-community-detail] .om-game-community-post-title'),
    'community post detail',
  );
  expect(container.querySelector('[data-community-detail] .om-game-community-post-title')?.textContent).toBe(postTitle);
});

it.each(['/settings/privacy', '/?page=settings&section=privacy', '/settings?section=privacy'])('opens General for unavailable cloud settings at %s', async url => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', url);
  await mount();
  await waitForMount(() => location.pathname === '/settings/general', 'General redirect');
  expect(container.querySelector('.om-settings-main h1')?.textContent).toBe('General');
  expect(container.querySelector('.om-settings-sections')?.textContent).not.toContain('Privacy & data');
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/tracking/preferences'))).toBe(false);
});

it('omits both open-source labels and the license separator from the cloud Explore footer', async () => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/explore');
  await mount();
  await waitForMount(() => container.querySelector('.om-capability-copyright'), 'cloud Explore footer');
  expect(container.querySelector('.om-capability-index')?.textContent).not.toMatch(/apache-2\.0|open[ -]source/i);
  expect(container.querySelector('.om-capability-copyright')?.textContent).toBe('© 2026 Powerformer, Inc.');
});

it('omits Nano Banana 3 and HappyWan external links from Explore top bar', async () => {
  localStorage.setItem('motion.studio.locale', 'en');
  await mount();
  await visitExplore();
  const topNav = container.querySelector('.om-home-topnav nav.om-home-topnav-links')!;
  expect(topNav.querySelector('a[data-external-product]')).toBeNull();
});

it.each([
  ['nano-banana-3', '/create/text-to-image'],
  ['gpt-image-2-6', '/create/text-to-image'],
  ['happywan', '/create/text-to-video'],
  ['seedance-2-5', '/create/text-to-video'],
  ['seedance-2-6', '/create/text-to-video'],
  ['gemini-4', '/create/text-to-video'],
] as const)('opens %s directly inside %s Community with Back to Explore', async (hubId, expectedPath) => {
  await mount();
  await visitExplore();
  const origin = location.href;
  const feed = container.querySelector<HTMLElement>('.om-explore-host:not([hidden]) .om-explore')!;
  await waitForMount(() => feed.querySelector(`.om-home-model[data-hub="${hubId}"]`), `${hubId} banner`);
  const card = feed.querySelector<HTMLElement>(`.om-home-model[data-hub="${hubId}"]`)!;
  const trigger = card.matches('button') ? card : card.querySelector<HTMLButtonElement>('button')!;
  await act(async () => trigger.click());
  expect(location.pathname).toBe(expectedPath);
  expect(page()).toMatchObject({ studioTab: 'community', communityHub: hubId });
  expect(page().studio?.workspaceRail).toBeUndefined();
  expect(container.querySelector('.om-home-topnav')).not.toBeNull();
  await waitForMount(
    () => container.querySelector(`input[aria-label="Asset draft"][data-studio-tab="community"][data-community-hub="${hubId}"]`),
    'community studio route props',
  );
  await click('All models');
  expect(page().studioTab).toBe('community');
  expect(page().communityHub).toBeFalsy();
  await waitForMount(() => container.querySelector('.om-back-to-explore'), 'Back to Explore');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-back-to-explore')!.click());
  expect(location.href).toBe(origin);
});

it('merges Image to video into Create video in the Video Studio top bar while preserving /create/image-to-video deep links', async () => {
  history.replaceState(null, '', '/create/image-to-video');
  await mount();
  await waitForMount(() => container.querySelector('.om-studio-bar[data-video-bar="true"]'), 'Video studio bar');
  const bar = container.querySelector('.om-studio-bar[data-video-bar="true"]')!;
  const tabs = [...bar.querySelectorAll<HTMLButtonElement>('nav[aria-label="Scenes"] button')];
  expect(tabs.map(button => button.textContent?.trim())).toEqual(['Create video', 'Camera control', 'Multi-shot']);
  expect(tabs[0].getAttribute('aria-current')).toBe('page');
  await act(async () => tabs[0].click());
  expect(location.pathname).toBe('/create/image-to-video');
  await act(async () => tabs[2].click());
  expect(location.pathname).toBe('/create/video-multi-shot');
  const nextTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-video-panel-modes nav[aria-label="Scenes"] button')];
  await act(async () => nextTabs[0].click());
  expect(location.pathname).toBe('/create/text-to-video');
});

it('tracks visible workspace navigation and individual header and rail clicks', async () => {
  const tracking = await import('./trackingV2');
  const view = vi.spyOn(tracking, 'trackV2ElementViewed').mockReturnValue('queued');
  const clicked = vi.spyOn(tracking, 'trackV2ElementClicked').mockReturnValue('queued');
  const observers = new Map<Element, (ratio: number) => void>();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) {
      observers.set(target, ratio => this.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio }]));
    }
    unobserve(target: Element) { observers.delete(target); }
    disconnect() {}
  });
  history.replaceState(null, '', '/studios/game');
  await mount();
  const marketing = button('Marketing & Ads');
  const github = container.querySelector<HTMLAnchorElement>('.om-header-action.motion-github-link')!;
  const logo = container.querySelector<HTMLButtonElement>('.om-app-sidebar-head .om-app-brand')!;
  view.mockClear();
  observers.get(marketing)!(0.25);
  expect(view).not.toHaveBeenCalled();
  const activated = vi.spyOn(tracking, 'onTrackingV2Activated');
  view.mockReturnValueOnce('disabled');
  observers.get(marketing)!(1);
  const retry = activated.mock.calls[0]![0];
  view.mockClear();
  observers.get(marketing)!(0);
  retry();
  expect(view).not.toHaveBeenCalled();
  view.mockReturnValueOnce('disabled');
  observers.get(marketing)!(1);
  view.mockClear();
  retry();
  observers.get(github)!(1);
  expect(view.mock.calls.map(([props]) => props)).toEqual([
    expect.objectContaining({ area: 'workspace_rail', element: 'nav_studio', position: 1 }),
    expect.objectContaining({ area: 'header', element: 'github_link' }),
  ]);
  github.addEventListener('click', event => event.preventDefault());
  clicked.mockClear();
  await act(async () => github.click());
  await act(async () => logo.click());
  expect(page().superAgent).toBe(true);
  await click('Marketing & Ads');
  expect(clicked.mock.calls.map(([props]) => props)).toEqual([
    expect.objectContaining({ area: 'header', element: 'github_link', nav_target: 'external' }),
    expect.objectContaining({ area: 'workspace_rail', element: 'brand_logo', nav_target: 'home' }),
    expect.objectContaining({ area: 'workspace_rail', element: 'nav_studio', nav_target: 'ads', position: 1 }),
  ]);
});

registerStudioRoutingConvergenceCases(() => ({ container, fetcher, page, button, mount, click, waitForMount, openNewTaskFromSidebar, chooseSidebarResult }));
