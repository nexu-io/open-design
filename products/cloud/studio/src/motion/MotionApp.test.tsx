// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { typeInComposer } from '../super-agent/motionComposer.test-utils';
import { dispatchMotionToolbar } from './MotionStudioHost';
import { buildStudioHash, parseStudioUrlStateFromHash } from '../utils/studioUrlState';
import { navigateWorkspaceHistory, WORKSPACE_LOCATION_CHANGED } from '../utils/workspaceHistory';
import { MotionApp } from './MotionApp';
import { preloadMotionProjectEditor } from './MotionProjectEditor';
import { resolveWorkspaceProject } from './resolveWorkspaceRoute';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { safeSessionStorage } from '../utils/safeStorage';
import { I18nProvider, translate } from '../i18n/I18n';
import { trackMotion } from './tracking';
import { hasPendingGuestStudioAutoSubmit, readPersistedStudioDrafts } from './authRecoveryStore';
import { subscribeEntitlementModal } from './entitlementModalBus';
import { preloadAllWorkspacePages } from '../router/lazyPages';

vi.mock('./MotionProjectEditor', () => ({ preloadMotionProjectEditor: vi.fn() }));
vi.mock('../App', () => ({ StudioApp: ({ resolvedProjectId }: { resolvedProjectId: string }) => <div data-viewer-project={resolvedProjectId} /> }));
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: ({ artifact }: { artifact: { projectId: string } }) => <div data-viewer-project={artifact.projectId} /> }));
vi.mock('./tracking', async importOriginal => ({ ...await importOriginal<typeof import('./tracking')>(), trackMotion: vi.fn() }));
// Guest renders mount Google One Tap, which now requests its challenge at once; it is covered by googleOneTap.test.tsx.
vi.mock('./googleOneTap', async importOriginal => ({ ...await importOriginal<typeof import('./googleOneTap')>(), MotionGoogleOneTap: () => null }));
const id = '11111111-1111-1111-1111-111111111111';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadAllWorkspacePages());
afterEach(() => { vi.unstubAllGlobals(); vi.mocked(preloadMotionProjectEditor).mockClear(); });
it.each(['/templates', '/?templates=1&embed=1'])('lets a guest open and navigate public templates at %s without an editor failure', async path => {
  history.replaceState(null, '', path);
  const items = ['first', 'second'].map(id => ({ id, title: id, kind: 'builtin', tags: [], author: 'OpenMotion', hasHtmlProject: true }));
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') writes.push(url);
    if (url.includes('/template-catalog')) return Response.json({ items, total: items.length, next: null, catalogVersion: 'guest' });
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }));
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-template-id="first"] button')!.click());
    expect(host.querySelector('dialog[open] h2.om-media-detail-title')?.textContent).toBe('first');
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next template"]')!.click());
    expect(host.querySelector('dialog[open] h2.om-media-detail-title')?.textContent).toBe('second');
    if (path === '/templates') expect(location.pathname).toBe('/templates');
    expect(host.querySelector('.om-recovery-screen, [role="alert"]')).toBeNull();
    expect(writes.filter(url => /\/preview\/open|\/sessions|\/artifacts/.test(url))).toEqual([]);
  } finally {
    act(() => root.unmount()); host.remove(); sessionStorage.clear(); history.replaceState(null, '', '/');
  }
});

it.each([
  ['/create/text-to-image', 'GPT Image', 'Parameter settings', 'design', 'design'],
  ['/create/text-to-video', 'Seedance', 'Generation settings', 'motion', 'motion'],
  ['/audio/music', 'ElevenLabs Music V2', 'Duration', 'motion', null],
  ['/audio/speech', 'ElevenLabs V3', 'Voice', 'motion', null],
])('signs in directly from the public generation preview at %s', async (path, model, parameter, studio, workType) => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', path);
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${url}`);
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }));
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  const modal = vi.fn();
  const unsubscribe = subscribeEntitlementModal(modal);
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    const cta = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(cta).toBeTruthy();
    expect(cta.disabled).toBe(false);
    if (path === '/create/text-to-image') {
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
      expect(trigger.textContent).toContain(model);
      await act(async () => trigger.click());
      const panel = document.querySelector(`[role="dialog"][aria-label="${parameter}"]`)!;
      expect(panel.querySelector('[role="listbox"][aria-label="Image model"]')).not.toBeNull();
      expect(panel.querySelector('[role="group"] button[aria-pressed]')).not.toBeNull();
      await act(async () => trigger.click());
    } else {
      expect(container.textContent).toContain(model);
      expect(
        container.textContent?.includes(parameter)
        || Boolean(container.querySelector(`[aria-label^="${parameter}"]`)),
      ).toBe(true);
    }
    expect(container.textContent).not.toContain('Retry loading models');
    const prompt = 'A guest generation draft';
    const textarea = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, prompt);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => cta.click());

    expect(assign).toHaveBeenCalledOnce();
    const url = new URL(assign.mock.calls[0]![0], location.origin);
    expect(url.pathname).toBe('/auth/login');
    expect(url.searchParams.get('returnTo')).toBe(path);
    expect(url.searchParams.get('hook_id')).toBe('onboarding_signin');
    expect(url.searchParams.get('studio')).toBe(studio);
    expect(url.searchParams.get('work_type')).toBe(workType);
    expect(url.searchParams.get('entry_id')).toBeTruthy();
    expect(modal).not.toHaveBeenCalled();
    expect(document.querySelector('.om-epm-dialog')).toBeNull();
    const drafts = readPersistedStudioDrafts();
    const draftKey = Object.keys(drafts).find(key => drafts[key]?.prompt === prompt)!;
    expect(draftKey).toBeTruthy();
    expect(hasPendingGuestStudioAutoSubmit(draftKey)).toBe(true);

    // Repeat click while web navigation is already in flight stays locked without emitting a second redirect.
    expect(cta.disabled).toBe(true);
    await act(async () => cta.click());
    expect(assign).toHaveBeenCalledOnce();

    // Returning via bfcache unlocks the button and disarms auto-submit while preserving the draft.
    const pageShow = new Event('pageshow');
    Object.defineProperty(pageShow, 'persisted', { value: true });
    await act(async () => { window.dispatchEvent(pageShow); });
    expect(cta.disabled).toBe(false);
    expect(hasPendingGuestStudioAutoSubmit(draftKey)).toBe(false);
    expect(readPersistedStudioDrafts()[draftKey]?.prompt).toBe(prompt);

    assign.mockImplementationOnce(() => { throw new Error('Navigation rejected'); });
    await act(async () => cta.click());
    expect(assign).toHaveBeenCalledTimes(2);
    expect(cta.disabled).toBe(false);
    expect(hasPendingGuestStudioAutoSubmit(draftKey)).toBe(false);
    expect(readPersistedStudioDrafts()[draftKey]?.prompt).toBe(prompt);
    expect(document.querySelector('.hf-toast-viewport')?.textContent).toContain('Could not update account');
    expect(modal).not.toHaveBeenCalled();
    if (path.startsWith('/audio/')) {
      expect(container.querySelector('.om-assets-guest-empty')).toBeNull();
      expect(container.querySelector('.om-sound-starters')).not.toBeNull();
      expect(container.querySelector('.om-sound-track-skeleton')).toBeNull();
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sound-toolbar-actions button')!.click());
      expect(modal).toHaveBeenCalledWith({ mode: 'guest', hookId: 'assets_empty' });
    }
    expect(requests.some(request => request.includes('POST') && request.includes('/generate'))).toBe(false);
  } finally {
    assign.mockRestore();
    act(() => root.unmount()); setCachedCloudDisklessMode(null); unsubscribe(); container.remove(); sessionStorage.clear(); history.replaceState(null, '', '/');
  }
});

it.each([
  ['empty public catalog', () => Response.json({ provider: 'opendesign', mode: 'opendesign', defaults: {}, models: [] })],
  ['public preview catalog', () => Response.json({ provider: 'opendesign', mode: 'opendesign', defaults: {}, models: [{ id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', modality: 'image', source: 'builtin' }] })],
])('asks a guest to sign in on /settings/models instead of upselling Plus (%s)', async (_name, catalog) => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/settings/models');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/models/catalog')) return catalog();
    if (url.includes('/models/status')) {
      return Response.json({ providers: [{ id: 'opendesign', label: 'OpenDesign', configured: true, enabled: true, available: false, credentialSource: 'environment' }], routes: {} });
    }
    return Response.json({ code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false, error: 'Authentication required' }, { status: 401 });
  }));
  const modal = vi.fn();
  const unsubscribe = subscribeEntitlementModal(modal);
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const main = container.querySelector('.om-settings-main')!;
    expect(main.querySelector('h1')?.textContent).toBe('Default models');
    expect(main.querySelector('[data-empty-models="true"]')).toBeNull();
    expect(main.textContent).not.toContain('Upgrade to Plus');
    expect(main.querySelector('button[aria-label="Select model"]')).toBeNull();
    const signIn = [...main.querySelectorAll<HTMLButtonElement>('[data-guest-auth-guide="true"] button')].find(button => button.textContent?.trim() === 'Sign in with OpenDesign');
    expect(signIn).toBeTruthy();
    await act(async () => signIn!.click());
    expect(modal).toHaveBeenCalledWith({ mode: 'guest', hookId: 'settings_signin' });
  } finally {
    act(() => root.unmount()); unsubscribe(); container.remove(); sessionStorage.clear(); setCachedCloudDisklessMode(null); history.replaceState(null, '', '/');
  }
});

it.each([false, true])('prepares only existing projects while browsing, and creates only the selected template (existing=%s)', async existing => {
  history.replaceState(null, '', '/?templates=1&embed=1');
  sessionStorage.clear();
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  const artifact = { id, kind: 'motion-project', projectId: id, title: 'Existing project' };
  const preparedId = '22222222-2222-2222-2222-222222222222';
  const preparedSessionId = '33333333-3333-3333-3333-333333333333';
  const catalog = { activeId: existing ? id : 'project', projects: existing ? [{ id, title: 'Existing project' }] : [], sessions: existing ? [{ id, artifacts: [artifact] }] : [] };
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    const scopedProject = parsed.searchParams.get('projectId') ?? catalog.activeId;
    const revision = scopedProject === preparedId ? 'new-revision' : 'original-revision';
    if (parsed.pathname.endsWith('/artifacts') && init?.method === 'POST') {
      catalog.activeId = preparedId;
      catalog.projects.push({ id: preparedId, title: 'Product Promo' });
      catalog.sessions.push({ id: preparedSessionId, artifacts: [{ id: preparedId, kind: 'motion-project', projectId: preparedId, title: 'Product Promo' }] });
      return Response.json({ sessionId: preparedSessionId, projectId: preparedId, projectTitle: 'Product Promo' });
    }
    if (parsed.pathname.endsWith(`/projects/${preparedId}/open`)) {
      const guard = JSON.parse(String(init?.body));
      if (guard.expectedProjectId !== scopedProject || guard.expectedRevision !== revision) return Response.json({ error: 'stale guard' }, { status: 409 });
      return Response.json({ projectId: preparedId, revision: 'new-revision' });
    }
    return Response.json(
      url.includes('/template-catalog') ? { items: [{ id: 'product-promo', title: 'Product Promo', kind: 'builtin', tags: [], author: 'OpenMotion', hasHtmlProject: true }], total: 1, next: null, catalogVersion: 'test' }
      : parsed.pathname.endsWith('/projects') ? catalog
      : parsed.pathname.endsWith('/sessions') && init?.method === 'POST' ? { sessionId: preparedSessionId, session: { artifacts: [] } }
      : parsed.pathname.includes('/sessions/') ? catalog.sessions.find(session => session.id === parsed.pathname.split('/').at(-1))
      : { projectId: scopedProject, revision },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    expect(preloadMotionProjectEditor).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('dialog[aria-label="Template library"]')).not.toBeNull();
    expect(fetcher.mock.calls.some(([url]) => url.includes('/preview/open'))).toBe(existing);
    const posts = () => fetcher.mock.calls.filter(([url, init]) => init?.method === 'POST' && !url.includes('/preview/open'));
    expect(posts()).toHaveLength(0);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-template-id="product-promo"] button')!.click());
    expect(posts()).toHaveLength(0);
    const open = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Open and edit'))!;
    await act(async () => open.click());
    expect(posts().map(([url]) => url.split('?')[0])).toEqual([
      '/design-api/sessions', `/design-api/sessions/${preparedSessionId}/artifacts`, `/motion-api/projects/${preparedId}/open`,
    ]);
    const sessionBody = JSON.parse(String(posts()[0][1]!.body));
    expect(sessionBody).toMatchObject({ templateId: 'product-promo', id: expect.any(String) });
    expect(JSON.parse(String(posts()[1][1]!.body))).toEqual({
      templateId: 'product-promo', projectType: 'template', requestId: sessionBody.id,
      expectedRevision: 'original-revision', expectedProjectId: existing ? id : 'project',
    });
    expect(posts()[2][0]).toBe(`/motion-api/projects/${preparedId}/open${existing ? `?projectId=${id}` : ''}`);
    expect(JSON.parse(String(posts()[2][1]!.body))).toEqual({ expectedRevision: existing ? 'original-revision' : 'new-revision', expectedProjectId: existing ? id : preparedId });
    expect(assign).not.toHaveBeenCalled();
    expect(location.pathname).toBe(`/editor/${preparedId}`);
    expect(location.hash).toBe(`#project/${preparedId}`);
    expect(location.search).not.toContain('templates=1');
    expect(container.querySelector('dialog[aria-label="Template library"]')).toBeNull();
  } finally {
    act(() => root.unmount()); container.remove(); assign.mockRestore(); history.replaceState(null, '', '/'); sessionStorage.clear();
  }
});
it('resolves a bookmark without switching another page globally', async () => {
  const fetcher = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(url.endsWith('/projects') ? { activeId: 'project', projects: [{ id }, { id: 'project' }] } : { projectId: id })));
  vi.stubGlobal('fetch', fetcher);
  await resolveWorkspaceProject(id, new AbortController().signal);
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/motion-api/projects', `/motion-api/preview/open?projectId=${id}`]);
  expect(fetcher.mock.calls[1][1]).toEqual({ method: 'POST', signal: expect.any(AbortSignal), priority: 'high' });
});

it.each(['server error', 'timeout', 'wrong project'])('blocks a new conversation until a failed lookup is retried (%s)', async failure => {
  const sessionId = '22222222-2222-2222-2222-222222222222';
  const artifact = { id: 'motion:' + id, projectId: id, title: 'Film', kind: 'motion-project' };
  let attempts = 0;
  let late!: (response: Response) => void;
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), location.origin).pathname;
    if (path.endsWith('/preview/open')) return Response.json({ projectId: id, sessionId, artifact });
    if (path.endsWith('/agent-chat')) {
      if (++attempts > 1) return Response.json({ projectId: id, chatId: null });
      if (failure === 'timeout') return new Promise<Response>(resolve => { late = resolve; });
      if (failure === 'wrong project') return Response.json({ projectId: 'other', chatId: null });
      return Response.json({ error: 'Unavailable' }, { status: 503 });
    }
    if (init?.method === 'POST' && path.includes('/super-agent/')) writes.push(path);
    return Response.json({ conversations: [], agents: [], items: [], games: [], models: [], runtimes: [], projects: [] });
  }));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/editor/' + id);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    const retry = () => container.querySelector<HTMLButtonElement>('.om-recovery-actions button[data-primary]');
    await vi.waitFor(() => expect(retry()).toBeTruthy(), { timeout: 8000 });
    expect(container.querySelector('.om-sa-composer-editor')).toBeNull();
    expect(container.querySelector('.motion-home-navigation button')).toBeTruthy();
    expect(container.querySelector('.om-recovery-actions a')?.getAttribute('href')).toBe('/editor');
    await act(async () => retry()!.click());
    await vi.waitFor(() => expect(container.querySelector('.om-sa-composer-editor')).toBeTruthy());
    if (failure === 'timeout') {
      await act(async () => late(Response.json({ projectId: id, chatId: 'stale-chat' })));
    }
    expect(attempts).toBe(2);
    expect(container.querySelector('.om-sa-stream-title')?.textContent).toContain('Film');
    expect(writes).toEqual([]);
  } finally {
    act(() => root.unmount());
    container.remove();
    setCachedCloudDisklessMode(null);
    history.replaceState(null, '', '/');
  }
}, 15000);

it.each([
  ['existing-chat', 'mount return'], ['existing-chat', 'mount settings'],
  [null, 'accepted idle'], [null, 'accepted running'],
  [null, 'return without chat'], [null, 'return with another chat'],
  [null, 'viewer'], ['existing-chat', 'viewer'], ['deleted-chat', 'viewer'],
  [null, 'new task'], ['existing-chat', 'new task'], [null, 'first send'], [null, 'reload'], [null, 'pending navigation'], [null, 'rejected navigation'],
] as const)('opens the cloud editor inside Agent with conversation %s and protects edits during %s', async (chatId, scenario) => {
  const sessionId = '22222222-2222-2222-2222-222222222222';
  const project = { id: 'motion:' + id, projectId: id, title: 'Film', kind: 'motion-project', createdAt: 1, updatedAt: 1 };
  const historyText = 'Keep the original titles';
  const conversation = {
    id: chatId, title: 'Film chat', engine: 'codex', state: 'idle', createdAt: 1, updatedAt: 1,
    messages: [{ id: 'user', role: 'user', text: historyText, createdAt: 1 }], approvals: [],
    artifacts: [project, { ...project, id: 'other', projectId: 'other', title: 'Other film' },
      { id: 'model-catalog', kind: 'model-catalog', title: 'Game asset catalog', createdAt: 2, updatedAt: 2, assetPresentationAt: 2 }],
    activeArtifactId: 'model-catalog',
  };
  const mounted = scenario === 'mount return' || scenario === 'mount settings';
  if (mounted) conversation.artifacts = [];
  const accepted = scenario === 'accepted idle' || scenario === 'accepted running';
  const returning = scenario === 'return without chat' || scenario === 'return with another chat';
  const createFirst = scenario === 'first send' || returning;
  let lookupChatId = chatId;
  if (createFirst || accepted) setCloudAuthHint('authenticated');
  const created = { ...conversation, state: scenario === 'accepted running' ? 'running' : 'idle', id: 'created-chat', artifacts: [project], activeArtifactId: project.id };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    if ((createFirst || accepted) && url.pathname.endsWith('/settings/agents')) {
      return Response.json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] }] });
    }
    if ((createFirst || accepted) && url.pathname.endsWith('/account/summary')) {
      return Response.json({ authenticated: true, user: { id: 'test-user' }, activeWorkspace: { id: 'test-workspace' }, billing: { plan: 'free' } });
    }
    if (url.pathname.endsWith('/chats') && init?.method === 'POST') return Response.json({ conversation: created, turnStarted: true });
    if (url.pathname.endsWith('/chats/created-chat')) return Response.json({ conversation: created });
    if (url.pathname.endsWith('/preview/open')) return Response.json({ projectId: id, sessionId, artifact: project });
    if (url.pathname.endsWith('/agent-chat')) return Response.json({ projectId: id, chatId: lookupChatId });
    if (url.pathname.endsWith('/chats/existing-chat')) return Response.json({ conversation });
    if (url.pathname.endsWith('/chats/deleted-chat')) return Response.json({ error: 'Gone' }, { status: 404 });
    if (url.pathname.endsWith('/projects')) return Response.json({ activeId: id, projects: [{ id, title: project.title }] });
    if (url.pathname.endsWith('/project/status')) return Response.json({ projectId: id, revision: 'one' });
    return Response.json({ conversations: [], agents: [], items: [], games: [], models: [], runtimes: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  setCachedCloudDisklessMode(true);
  const saved = { ...parseStudioUrlStateFromHash(''), activeCompPath: 'comps/剪辑 & title.html', currentTime: 12.125, selection: { id: 'x'.repeat(4096) } };
  const updated = { ...saved, currentTime: 19.625, selection: { id: 'title' } };
  history.replaceState(null, '', '/editor/' + id + (scenario === 'reload' ? buildStudioHash(id, saved) : ''));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
      const src = container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe')?.src;
      expect(src).toContain('project=' + id);
      expect(src).toContain('superAgent=1');
      // The timeline and conversation messages load independently.
      expect(container.querySelector('.om-sa-center-slot')?.textContent).toContain(chatId === 'existing-chat' ? historyText : 'Film');
    }, { timeout: 5000 });
    expect(container.querySelector('[data-viewer-project]')).toBeNull();
    expect(container.querySelector('.om-sa-showcase-card')).toBeNull();
    expect([...container.querySelectorAll('.om-sa-viewer-tab-btn')].map(tab => tab.textContent)).toEqual(['Film']);
    if (createFirst) {
      await typeInComposer(container.querySelector<HTMLElement>('.om-sa-composer-editor')!, 'Add a scene');
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-composer button[type="submit"], .om-sa-composer button[aria-label="Send"]')!.click());
      await vi.waitFor(() => expect(container.querySelector('.om-sa-center-slot')?.textContent).toContain(historyText));
      await vi.waitFor(() => expect(location.href).toContain('created-chat'));
    }
    const frame = container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe')!;
    if (scenario === 'reload') {
      const initial = frame.src;
      expect(parseStudioUrlStateFromHash(new URL(initial).hash)).toMatchObject(saved);
      await act(async () => {
        frame.contentWindow!.history.replaceState(null, '', '#loading');
        await navigateWorkspaceHistory(buildStudioHash(id, updated));
        frame.contentWindow!.history.replaceState(null, '', buildStudioHash(id, saved));
        frame.contentWindow!.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
        frame.dispatchEvent(new Event('load'));
      });
      expect(frame.contentWindow!.location.hash).toBe(buildStudioHash(id, updated));
      expect(location.hash).toBe(buildStudioHash(id, updated));
      await act(async () => { await navigateWorkspaceHistory(buildStudioHash(id, saved)); });
      const change = async (projectId: string) => {
        await act(async () => {
          frame.contentWindow!.history.replaceState(null, '', buildStudioHash(projectId, updated));
          frame.contentWindow!.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
        });
      };
      await change('other');
      expect(location.hash).toBe(buildStudioHash(id, saved));
      await change(id);
      expect(location.hash).toBe(buildStudioHash(id, updated));
      expect(container.querySelector('.om-sa-viewer iframe') === frame).toBe(true);
      expect(frame.src).toBe(initial);
      const seek = vi.fn();
      frame.contentWindow!.addEventListener('hashchange', seek);
      await act(async () => { await navigateWorkspaceHistory(buildStudioHash(id, saved)); });
      // happy-dom also queues native hashchange events for history.replaceState.
      expect(seek).toHaveBeenCalledWith(expect.objectContaining({ newURL: frame.contentWindow!.location.href }));
      expect(parseStudioUrlStateFromHash(frame.contentWindow!.location.hash)).toMatchObject(saved);
      expect(container.querySelector('.om-sa-viewer iframe') === frame).toBe(true);
      await change(id);
    }
    const pausePlayback = vi.fn();
    const beforeViewChange = vi.fn(async () => {});
    const doc = frame.contentDocument!;
    const navigationSlot = doc.createElement('div');
    const shareSlot = doc.createElement('div');
    const menuSlot = doc.createElement('div');
    doc.body.append(navigationSlot, shareSlot, menuSlot);
    await act(async () => {
      dispatchMotionToolbar(frame, {
        navigationSlot, shareSlot, menuSlot, beforeViewChange, pausePlayback,
        layout: { disabled: false, selectedPreset: 'edit', selectPreset: vi.fn() },
      });
    });
    const workspaceButton = () => navigationSlot.querySelector<HTMLButtonElement>('button[aria-label="Projects"]');
    expect(workspaceButton()).toBeTruthy();
    const more = menuSlot.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!;
    await act(async () => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const press = (element: Element) => act(async () => {
      element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    });
    await press(more.querySelector('svg')!);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    await press(doc.body);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    const preview = doc.createElement('iframe');
    doc.body.append(preview);
    await act(async () => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      preview.focus();
      frame.contentWindow!.dispatchEvent(new Event('blur'));
    });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    preview.remove();
    const chatPane = container.querySelector<HTMLElement>('.om-sa-center-slot')!;
    expect(chatPane.dataset.motionAutoWidth).toBe('true');
    const widenChat = () => act(async () => {
      container.querySelector('.om-sa-resizer')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await widenChat();
    expect(chatPane.dataset.motionAutoWidth).toBeUndefined();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-app-sidebar-slot button[aria-label="Collapse sidebar"]')!.click());
    expect(chatPane.dataset.motionAutoWidth).toBe('true');
    await act(async () => chatPane.querySelector<HTMLButtonElement>('button[aria-label="Open sidebar"]')!.click());
    await widenChat();
    expect(chatPane.dataset.motionAutoWidth).toBeUndefined();
    await act(async () => workspaceButton()!.click());
    const stage = frame.closest('.om-sa-viewer-stage')!;
    const drawer = stage.querySelector('.motion-sidebar-drawer');
    expect(stage.querySelector('.motion-sidebar-backdrop')).toBeTruthy();
    expect(document.querySelectorAll('.motion-sidebar-drawer')).toHaveLength(1);
    expect(container.querySelector('.om-sa-center-slot')?.closest('[inert], [aria-hidden="true"]')).toBeNull();
    const composer = container.querySelector<HTMLElement>('.om-sa-center-slot .om-sa-composer-editor')!;
    expect(composer.getAttribute('contenteditable')).toBe('true');
    expect(composer.closest('[inert], [aria-hidden="true"]')).toBeNull();
    expect(drawer?.querySelector('[aria-current="page"]')?.textContent).toContain('Film');
    expect(drawer?.querySelector('input[type="search"]')).toBeTruthy();
    expect(drawer?.querySelector('button[aria-label="New project"]')).toBeTruthy();
    await act(async () => drawer!.querySelector<HTMLButtonElement>('button[aria-label="Close project list"]')!.click());
    expect(document.querySelector('.motion-sidebar-drawer:not([data-closed])')).toBeNull();
    expect(chatPane.dataset.motionAutoWidth).toBe('true');
    const pendingField = doc.createElement('input');
    pendingField.value = 'Unsaved title';
    doc.body.append(pendingField);
    const assertPending = () => {
      expect(container.querySelector('.om-sa-viewer iframe') === frame).toBe(true);
      expect(frame.contentDocument?.contains(pendingField)).toBe(true);
      expect(pendingField.value).toBe('Unsaved title');
    };
    if (mounted) {
      if (scenario === 'mount settings') await act(async () => { await navigateWorkspaceHistory('/settings/general'); });
      const original = location.href;
      beforeViewChange.mockRejectedValueOnce(new Error('Save refused'));
      await act(async () => { await navigateWorkspaceHistory('/agent/existing-chat'); });
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(1));
      expect(location.href).toBe(original);
      assertPending();
      return;
    }
    if (accepted) {
      const submit = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-composer button[type="submit"], .om-sa-composer button[aria-label="Send"]')!.click());
      const creations = () => fetcher.mock.calls.filter(([url, init]) => String(url).endsWith('/chats') && init?.method === 'POST');
      await typeInComposer(composer, 'Add a scene');
      beforeViewChange.mockRejectedValueOnce(new Error('Save refused'));
      await submit();
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(1));
      expect(creations()).toHaveLength(0);
      assertPending();
      beforeViewChange.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Save refused'));
      await submit();
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(3));
      expect(creations()).toHaveLength(1);
      expect(location.pathname).toBe('/editor/' + id);
      const original = location.href;
      await act(async () => { await navigateWorkspaceHistory('/settings/general'); });
      await vi.waitFor(() => expect(document.querySelector('.om-settings-main')).toBeTruthy());
      await act(async () => { await navigateWorkspaceHistory(original); });
      await vi.waitFor(() => expect(document.querySelector('.om-settings-main')).toBeNull());
      assertPending();
      expect(container.querySelector('.om-sa-center-slot')?.textContent).toContain(historyText);
      return;
    }
    if (returning) {
      lookupChatId = scenario === 'return with another chat' ? 'existing-chat' : null;
      const backToFilm = () => act(async () => { await navigateWorkspaceHistory('/editor/' + id); });
      beforeViewChange.mockRejectedValueOnce(new Error('Save refused'));
      await backToFilm();
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(1));
      expect(location.href).toContain('created-chat');
      assertPending();
      await backToFilm();
      await vi.waitFor(() => expect(location.pathname).toBe('/editor/' + id));
      expect(beforeViewChange).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/agent-chat')).length).toBeGreaterThan(1));
      return;
    }
    if (scenario === 'pending navigation' || scenario === 'rejected navigation') {
      let finish!: () => void;
      beforeViewChange.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
        finish = scenario === 'rejected navigation' ? () => reject(new Error('Save refused')) : resolve;
      }));
      await act(async () => { await navigateWorkspaceHistory('/assets'); });
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(1));
      await act(async () => {
        frame.contentWindow!.history.replaceState(null, '', buildStudioHash(id, updated));
        frame.contentWindow!.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
      });
      assertPending();
      await act(async () => finish());
      if (scenario === 'rejected navigation') {
        await vi.waitFor(() => expect(location.hash).toBe(buildStudioHash(id, updated)));
        assertPending();
        return;
      }
      await vi.waitFor(() => expect(location.pathname).toBe('/assets'));
      return;
    }
    if (scenario === 'new task' || scenario === 'reload') {
      const navigate = async () => {
        const button = scenario === 'new task'
          ? container.querySelector<HTMLButtonElement>('.om-app-sidebar-new-task')
          : doc.querySelector<HTMLButtonElement>('button[aria-label="Reload"]') ?? container.querySelector<HTMLButtonElement>('button[aria-label="Reload"]');
        expect(button).toBeTruthy();
        await act(async () => button!.click());
      };
      let rejectSave!: (error: Error) => void;
      beforeViewChange.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectSave = reject; }));
      await navigate();
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(1));
      assertPending();
      await act(async () => rejectSave(new Error('Save refused')));
      assertPending();
      expect(location.pathname).toBe('/editor/' + id);
      await navigate();
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => {
        if (scenario === 'new task') {
          expect(location.pathname).toBe('/agent');
          expect(container.querySelector('.om-sa-home')).toBeTruthy();
        } else {
          const fresh = container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe');
          expect(fresh?.src).toContain('project=' + id);
          expect(fresh === frame).toBe(false);
          expect(parseStudioUrlStateFromHash(new URL(fresh!.src).hash)).toMatchObject(updated);
        }
      });
      return;
    }
    beforeViewChange.mockRejectedValue(new Error('Save refused'));
    for (const selector of ['.om-sa-new-tab-btn', '.om-sa-close-viewer', '.om-sa-viewer-toggle']) {
      beforeViewChange.mockClear();
      await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
      expect(beforeViewChange).toHaveBeenCalledTimes(1);
      assertPending();
    }
    const editorUrl = location.href;
    if (scenario === 'first send') {
      beforeViewChange.mockClear();
      await act(async () => { await navigateWorkspaceHistory('/assets'); });
      await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalled());
      expect(location.href).toBe(editorUrl);
      assertPending();
    }
    await act(async () => { await navigateWorkspaceHistory('/settings/general'); });
    await vi.waitFor(() => expect(document.querySelector('.om-settings-main')).toBeTruthy());
    assertPending();
    expect(pausePlayback).toHaveBeenCalled();
    beforeViewChange.mockClear();
    await act(async () => { await navigateWorkspaceHistory('/assets'); });
    await vi.waitFor(() => expect(beforeViewChange).toHaveBeenCalled());
    expect(location.pathname).toContain('/settings');
    assertPending();
    await act(async () => { await navigateWorkspaceHistory(editorUrl); });
    await vi.waitFor(() => expect(document.querySelector('.om-settings-main')).toBeNull());
    assertPending();
    beforeViewChange.mockClear().mockResolvedValue(undefined);
    if (scenario === 'first send') {
      await act(async () => { await navigateWorkspaceHistory('/assets'); });
      await vi.waitFor(() => expect(location.pathname).toBe('/assets'));
      expect(beforeViewChange).toHaveBeenCalledTimes(1);
      return;
    }
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="View in full screen"]')!.click());
    expect(container.querySelector('[data-viewer-expanded]')).toBeTruthy();
    await act(async () => workspaceButton()!.click());
    expect(stage.querySelector('.motion-sidebar-drawer')).toBeTruthy();
    await act(async () => stage.querySelector<HTMLElement>('.motion-sidebar-backdrop')!.click());
    expect(stage.querySelector('.motion-sidebar-drawer:not([data-closed])')).toBeNull();
    await act(async () => workspaceButton()!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-new-tab-btn')!.click());
    expect(beforeViewChange).toHaveBeenCalledTimes(1);
    expect(stage.querySelector('.motion-sidebar-drawer')).toBeNull();
    const catalog = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-newtab-shortcuts button')]
      .find(button => button.textContent?.includes('Game asset catalog'));
    expect(catalog).toBeTruthy();
    await act(async () => catalog!.click());
    expect(stage.querySelector('.om-model-catalog')).toBeTruthy();
    expect(container.querySelectorAll('.om-sa-viewer-tab-btn')).toHaveLength(2);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/projects/' + id + '/agent-chat'))).toBe(true);
    expect(fetcher.mock.calls.filter(([url, init]) => String(url).includes('/chats') && init?.method === 'POST')).toHaveLength(0);
    expect(preloadMotionProjectEditor).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
    if (createFirst || accepted) setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    history.replaceState(null, '', '/');
  }
});

it.each(['embed=1', 'hostChrome=1', 'utm_source=local_agent&utm_medium=mcp'])('preserves direct loading for plugin links with %s while the sidebar catalog is pending', async flags => {
  const session = '22222222-2222-2222-2222-222222222222';
  const artifact = { id: '33333333-3333-3333-3333-333333333333', projectId: id, title: 'Film', kind: 'motion-project' };
  let confirmProject!: (response: Response) => void;
  const confirmation = new Promise<Response>(resolve => { confirmProject = resolve; });
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/preview/open')) return confirmation;
    return new Promise<Response>(() => {});
  });
  vi.stubGlobal('fetch', fetcher);
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/editor/' + id + '?session=' + session + '&openArtifact=1&' + flags + '#project/' + id);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    expect(fetcher.mock.calls.some(([url]) => url.includes('/agent-chat'))).toBe(false);
    expect(preloadMotionProjectEditor).toHaveBeenCalledOnce();
    const openCall = fetcher.mock.calls.findIndex(([url]) => url.includes('/preview/open'));
    expect(fetcher.mock.invocationCallOrder[openCall]).toBeLessThan(vi.mocked(preloadMotionProjectEditor).mock.invocationCallOrder[0]);
    expect(container.querySelector('[data-viewer-project]')).toBeNull();
    await act(async () => confirmProject(Response.json({ projectId: id, sessionId: session, artifact })));
    expect(container.querySelector('[data-viewer-project]')?.getAttribute('data-viewer-project')).toBe(id);
    expect(new URLSearchParams(location.search).get('session')).toBe(session);
    expect(fetcher.mock.calls.filter(([url]) => url.includes('/preview/open'))).toHaveLength(1);
    expect(fetcher.mock.calls.some(([url]) => url.includes('/sessions/'))).toBe(false);
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});
it('skips speculative editor loading on a template link with a retained project', async () => {
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/?templates=1&project=' + id);
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    expect(preloadMotionProjectEditor).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it('records an explicit editor visit as Studio after its active project resolves', async () => {
  const artifact = { id: 'project', kind: 'motion-project', projectId: 'project', title: 'Existing project' };
  const catalog = { activeId: 'project', projects: [{ id: 'project', title: 'Existing project' }], sessions: [{ id: 'project', artifacts: [artifact] }] };
  history.replaceState(null, '', '/?page=editor');
  vi.mocked(trackMotion).mockClear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith('/projects') ? catalog : url.includes('/sessions/') ? { id: 'project', artifacts: [artifact] } : { projectId: 'project', revision: 'r' },
  ))));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    const pageViewCalls = vi.mocked(trackMotion).mock.calls.filter(([event]) => event === 'page_view');
    expect(pageViewCalls).toEqual([['page_view', expect.objectContaining({ page_name: 'studio', has_project: true })]]);
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
  }
});
it('invalid, deleted and conflicting links cannot silently open a different project', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ activeId: 'project', projects: [{ id: 'project' }] })));
  vi.stubGlobal('fetch', fetcher);
  await expect(resolveWorkspaceProject('../escape', new AbortController().signal)).rejects.toThrow('项目链接无效');
  expect(fetcher).not.toHaveBeenCalled();
  await expect(resolveWorkspaceProject(id, new AbortController().signal)).rejects.toThrow('项目不存在');
  expect(fetcher).toHaveBeenCalledOnce();
  fetcher.mockImplementation(async () => new Response(JSON.stringify({ error: '正在切换' }), { status: 409 }));
  await expect(resolveWorkspaceProject('project', new AbortController().signal)).rejects.toThrow('正在切换');
});
it('warms an already selected bookmark before mounting its editor', async () => {
  const fetcher = vi.fn(async (_url: string) => new Response(JSON.stringify({ activeId: id, projects: [{ id }] })));
  vi.stubGlobal('fetch', fetcher);
  await resolveWorkspaceProject(id, new AbortController().signal);
  expect(fetcher.mock.calls[1][0]).toBe(`/motion-api/preview/open?projectId=${id}`);
});
it('does not mount a bookmark when its scoped native context cannot open', async () => {
  const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/projects') ? { projects: [{ id }] } : { error: 'Native opening timed out' }), { status: url.endsWith('/projects') ? 200 : 400 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(resolveWorkspaceProject(id, new AbortController().signal)).rejects.toThrow('Native opening timed out');
});

it.each(['deleted project', 'empty session'])('keeps the project drawer reachable from a %s', async route => {
  const artifact = { id: 'project', kind: 'motion-project', projectId: 'project', title: 'Existing project' };
  const catalog = { activeId: 'project', projects: [{ id: 'project', title: 'Existing project' }], sessions: [{ id: 'project', artifacts: [artifact] }] };
  history.replaceState(null, '', route === 'empty session' ? `/?session=${id}` : `/?project=${id}`);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith('/projects') ? catalog : url.includes('/sessions/') ? { id, artifacts: [] } : { projectId: 'project', revision: 'r' },
  ))));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
    const toggle = container.querySelector<HTMLButtonElement>('.motion-workspace-menu');
    expect(toggle).not.toBeNull();
    await act(async () => toggle!.click());
    expect(document.querySelector('.motion-session')?.textContent).toContain('Existing project');
    expect(document.querySelector<HTMLButtonElement>('.motion-session')?.disabled).toBe(false);
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
  }
});

it('shows the brand while opening and exposes failures instead of leaving the splash stuck', async () => {
  let fail!: (error: Error) => void;
  const projects = new Promise<Response>((_resolve, reject) => { fail = reject; });
  const pending = new Promise<Response>(() => {});
  setCachedCloudDisklessMode(false);
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    new URL(url, location.origin).pathname.endsWith('/projects') ? projects : pending));
  history.replaceState(null, '', '/?project=project');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    expect(container.querySelector('[role="status"] .motion-loading-mark')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="project-list-skeleton"]')).toHaveLength(3);
    expect(container.querySelector('.motion-session-list')?.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('.motion-session-list')?.textContent).toBe('');
    await act(async () => fail(new Error('Project unavailable')));
    expect(container.querySelector('.motion-loading')).toBeNull();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('pre')).toBeNull();
    const details = container.querySelector<HTMLButtonElement>('.motion-error-notice-actions button')!;
    await act(async () => details.click());
    expect(container.querySelector('pre')?.textContent).toBe('Project unavailable');
  } finally {
    act(() => root.unmount());
    setCachedCloudDisklessMode(null);
    container.remove();
    history.replaceState(null, '', '/');
  }
});

it('keeps chrome, sidebar search and geometry mounted while replacing only the project viewer', async () => {
  const second = '22222222-2222-2222-2222-222222222222';
  const artifacts = [id, second].map((projectId, index) => ({ id: projectId, kind: 'motion-project', projectId, title: `Project ${index + 1}` }));
  const catalog = { activeId: id, projects: artifacts.map((item, index) => ({ id: item.projectId, title: item.title, createdAt: 200 - index * 100, openedAt: 200 - index * 100 })), sessions: artifacts.map(item => ({ id: item.id, artifacts: [item] })) };
  let finishOpening!: () => void;
  const opening = new Promise<void>(resolve => { finishOpening = resolve; });
  history.replaceState(null, '', `/?project=${id}&embed=1&tracking_context=33333333-3333-3333-3333-333333333333#project/${id}`);
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const projectId = new URL(url, location.origin).searchParams.get('projectId') ?? id;
    if (init?.method === 'POST' && url.includes('/projects/') && url.split('?')[0].endsWith('/open')) {
      const opened = new URL(url, location.origin).pathname.split('/').at(-2)!;
      catalog.projects.find(project => project.id === opened)!.openedAt = Date.now();
    }
    if ((url.includes('/preview/open') || url.includes('/project/status')) && projectId === second) await opening;
    return Response.json(url.endsWith('/projects') && !init?.method ? catalog
      : url.includes('/design-api/sessions/') ? catalog.sessions.find(item => url.includes(item.id))
      : url.includes('/open') && url.includes('/projects/') ? { projectId: new URL(url, location.origin).pathname.split('/').at(-2), revision: 'r' }
      : { projectId, revision: 'r' });
  }));
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    const appSidebar = container.querySelector('aside.om-app-sidebar');
    expect(appSidebar).not.toBeNull();
    const sidebar = container.querySelector('.motion-sidebar');
    const content = container.querySelector('.motion-workspace-content');
    const firstViewer = container.querySelector('[data-viewer-project]');
    expect(firstViewer?.getAttribute('data-viewer-project')).toBe(id);
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(search, 'Project');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const row = [...container.querySelectorAll<HTMLButtonElement>('.motion-session')].find(button => button.textContent === 'Project 2')!;
    const originalRows = [...sidebar!.querySelectorAll('.motion-session')];
    expect(originalRows.map(item => item.textContent)).toEqual(['Project 1', 'Project 2']);
    await act(async () => row.click());
    expect(assign).not.toHaveBeenCalled();
    expect(container.querySelector('aside.om-app-sidebar')).toBe(appSidebar);
    expect(container.querySelector('.motion-sidebar')).toBe(sidebar);
    expect(container.querySelector('.motion-workspace-content')).toBe(content);
    expect(search.value).toBe('Project');
    expect(sidebar?.querySelector('[data-testid="project-list-skeleton"]')).toBeNull();
    expect(sidebar?.querySelector('.motion-session-empty')).toBeNull();
    expect([...sidebar!.querySelectorAll('.motion-session')]).toEqual(originalRows);
    expect(firstViewer?.isConnected).toBe(false);
    expect(content?.querySelectorAll('.motion-loading')).toHaveLength(1);
    expect(row.disabled).toBe(true);
    await act(async () => finishOpening());
    expect(content?.querySelector('[data-viewer-project]')?.getAttribute('data-viewer-project')).toBe(second);
    expect(content?.querySelector('.motion-loading')).toBeNull();
    expect([...sidebar!.querySelectorAll('.motion-session')]).toEqual(originalRows);
    expect(row.getAttribute('aria-current')).toBe('page');
    expect(row.closest('.om-project-sidebar-row')?.getAttribute('data-active')).toBe('true');
    expect(row.closest('.om-project-sidebar-row')?.querySelector('[aria-label="Actions for Project 2"]')).not.toBeNull();
    expect(location.search).toContain('embed=1');
    expect(location.search).toContain('tracking_context=33333333-3333-3333-3333-333333333333');
    const firstRow = [...container.querySelectorAll<HTMLButtonElement>('.motion-session')].find(button => button.textContent === 'Project 1')!;
    expect(firstRow.disabled).toBe(false);
    await act(async () => firstRow.click());
    expect(content?.querySelector('[data-viewer-project]')?.getAttribute('data-viewer-project')).toBe(id);
    expect(container.querySelector('.motion-sidebar')).toBe(sidebar);
    expect([...sidebar!.querySelectorAll('.motion-session')]).toEqual(originalRows);
    expect(firstRow.closest('.om-project-sidebar-row')?.getAttribute('data-active')).toBe('true');
    expect(row.closest('.om-project-sidebar-row')?.getAttribute('data-active')).toBe('false');
  } finally {
    act(() => root.unmount()); container.remove(); assign.mockRestore(); history.replaceState(null, '', '/');
  }
});

it('uses the embedded authorized sidebar activation to mount its target without another preview open', async () => {
  const other = '22222222-2222-2222-2222-222222222222';
  const session = '33333333-3333-3333-3333-333333333333';
  const meta = document.createElement('meta');
  meta.name = 'openmotion-runtime';
  meta.content = 'cloud-diskless';
  meta.dataset.editorOpen = '1';
  document.head.append(meta);
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/?embed=1&project=' + id);
  const projects = [{ id, title: 'First' }, { id: other, title: 'Target' }];
  const result = (projectId: string) => ({
    projectId, sessionId: session,
    artifact: { id: projectId, projectId, kind: 'motion-project', title: projectId === id ? 'First' : 'Target' },
  });
  const fetcher = vi.fn(async (url: string) => {
    const { pathname, searchParams } = new URL(url, location.origin);
    if (pathname === '/motion-api/projects') return Response.json({ activeId: id, projects });
    if (pathname === '/motion-api/preview/open') return Response.json(result(id));
    if (pathname === '/motion-api/projects/' + other + '/open') return Response.json(result(other));
    return Response.json({ projectId: searchParams.get('projectId'), revision: 'revision' });
  });
  vi.stubGlobal('fetch', fetcher);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    expect(el.querySelector('[data-viewer-project]')?.getAttribute('data-viewer-project')).toBe(id);
    fetcher.mockClear();
    const button = el.querySelector<HTMLButtonElement>('button.motion-session[aria-label="Target"]');
    expect(button).toBeTruthy();
    await act(async () => button!.click());
    expect(el.querySelector('[data-viewer-project]')?.getAttribute('data-viewer-project')).toBe(other);
    const urls = fetcher.mock.calls.map(([url]) => url);
    expect(urls).toContain('/motion-api/projects/' + other + '/open?view=editor&projectId=' + id);
    expect(urls.some(url => url.includes('/preview/open') || url.includes('/project/status?view=summary&projectId=' + id))).toBe(false);
    expect(urls).not.toContain('/motion-api/projects');
  } finally {
    act(() => root.unmount());
    el.remove();
    meta.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it.each([
  '/brand-kits',
  '/does-not-exist',
  '/create/missing',
  '/studios/unknown',
  '/?page=unknown',
])('redirects unknown route %s to /404 without opening the sample editor', async badPath => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/projects')) return Response.json({ activeId: id, projects: [{ id, title: 'Sample' }] });
    if (url.endsWith('/template-catalog')) return Response.json({ items: [], total: 0, next: null, catalogVersion: 'test' });
    return Response.json({ projectId: id, revision: 'r1' });
  });
  vi.stubGlobal('fetch', fetcher);
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', badPath);
  const historyLengthBefore = history.length;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    expect(location.pathname).toBe('/404');
    expect(history.length).toBe(historyLengthBefore);
    expect(preloadMotionProjectEditor).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/preview/open'))).toBe(false);
    expect(container.querySelector('[data-viewer-project]')).toBeNull();
    expect(container.querySelector('.motion-loading')).toBeNull();
    expect(container.querySelector('.om-not-found-code')?.textContent).toBe('404');
    expect(container.querySelector('.om-not-found-title')?.textContent).toBe('Page not found');

    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.om-not-found-actions button')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain('Back to Explore');
    await act(async () => buttons[0].click());
    expect(location.pathname).toBe('/explore');
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it('renders /404 directly with only the Back to Explore action and without loading a project', async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/projects')) return Response.json({ activeId: id, projects: [{ id, title: 'Sample' }] });
    return Response.json({ projectId: id, revision: 'r1' });
  });
  vi.stubGlobal('fetch', fetcher);
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/404');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    expect(location.pathname).toBe('/404');
    expect(preloadMotionProjectEditor).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/preview/open'))).toBe(false);
    expect(container.querySelector('.motion-loading')).toBeNull();
    expect(container.querySelector('.om-not-found-code')?.textContent).toBe('404');
    expect(container.querySelector('.om-not-found-title')?.textContent).toBe('Page not found');
    expect(container.querySelectorAll('.om-not-found-actions button')).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it('shows the desktop guide on narrow mobile viewports when opening an editor route', async () => {
  const userAgent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1');
  const originalWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/projects')) return Response.json({ activeId: id, projects: [{ id, title: 'Sample' }] });
    return Response.json({ projectId: id, revision: 'r1' });
  });
  vi.stubGlobal('fetch', fetcher);
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', `/editor/${id}`);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    expect(container.querySelector('.om-mobile-editor-guide-title')?.textContent).toBe('Edit on desktop');
    expect(container.querySelector('.motion-workspace-content')?.hasAttribute('hidden')).toBe(true);
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.om-mobile-editor-guide-actions button')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain('Copy link');
    expect(buttons[1].textContent).toContain('Back to Explore');

    await act(async () => buttons[1].click());
    expect(location.pathname).toBe('/explore');
  } finally {
    act(() => root.unmount());
    container.remove();
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalWidth });
    userAgent.mockRestore();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it('shows a localized sign-in gate without generic failure or English auth errors when opening a cloud project while logged out (OPEND-5719)', async () => {
  window.sessionStorage.clear();
  const projectUuid = '96d90a40-7393-4041-8aa0-4752f676fadc';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/preview/open') || String(url).includes('/projects') || String(url).includes('/project/status') || String(url).includes('/account/summary')) {
      return Response.json(
        { error: 'Authentication required', code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false },
        { status: 401 },
      );
    }
    return Response.json({});
  }));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', `/editor/${projectUuid}?source=codex`);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

    const authGate = container.querySelector('[data-testid="project-auth-required"]');
    expect(authGate).not.toBeNull();
    expect(authGate?.textContent).toContain('登录后打开此项目');
    expect(authGate?.textContent).toContain('使用 OpenDesign 登录');
    expect(container.textContent).not.toContain('无法打开项目');
    expect(container.textContent).not.toContain('Authentication required');
    // Must not also pop up a duplicate top AuthRecoveryNotice alert bar for the same 401.
    expect(container.querySelector('.om-auth-recovery-banner')).toBeNull();
    expect(container.querySelector('[data-viewer-project]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
    window.sessionStorage.clear();
  }
});

it('shows localized workspace-mismatch guidance when an authenticated user opens a project from another workspace (OPEND-5719)', async () => {
  const projectUuid = '96d90a40-7393-4041-8aa0-4752f676fadc';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/preview/open')) {
      return Response.json(
        { error: `Project ${projectUuid} was not found in this workspace.`, code: 'NOT_FOUND' },
        { status: 404 },
      );
    }
    if (String(url).endsWith('/projects')) {
      return Response.json({ activeId: id, projects: [{ id, title: 'Other' }], sessions: [] });
    }
    return Response.json({ projectId: id, revision: 'r1' });
  }));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', `/editor/${projectUuid}`);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

    const notFound = container.querySelector('[data-testid="project-workspace-not-found"]');
    expect(notFound).not.toBeNull();
    expect(notFound?.textContent).toContain('当前工作空间中未找到该项目');
    expect(notFound?.textContent).toContain('账户设置');
    expect(container.textContent).not.toContain('was not found in this workspace');
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it('preserves auth_unavailable recovery banner and retry UI when /preview/open returns 503 AUTH_UNAVAILABLE', async () => {
  const projectUuid = '96d90a40-7393-4041-8aa0-4752f676fadc';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/preview/open')) {
      return Response.json(
        { error: 'Temporarily unable to verify login status.', code: 'AUTH_UNAVAILABLE', errorCode: 'auth_unavailable' },
        { status: 503 },
      );
    }
    if (String(url).endsWith('/projects')) {
      return Response.json({ activeId: id, projects: [{ id, title: 'Other' }], sessions: [] });
    }
    return Response.json({ projectId: id, revision: 'r1' });
  }));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', `/editor/${projectUuid}`);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

    const banner = container.querySelector('.om-auth-recovery-banner[data-kind="auth_unavailable"]');
    expect(banner).not.toBeNull();
    const unavailable = container.querySelector('[data-testid="project-auth-unavailable"]');
    expect(unavailable).not.toBeNull();
    expect(unavailable?.textContent).toContain('暂时无法验证登录状态');
    expect(container.textContent).not.toContain('无法打开项目');
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCachedCloudDisklessMode(null);
  }
});

it('shows localized sign-in gate without calling /projects or hanging on loading when a known cloud guest opens /editor/ directly (OPEND-8438)', async () => {
  safeSessionStorage()?.clear();
  const fetcher = vi.fn(async () => Response.json({ error: 'Authentication required' }, { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  history.replaceState(null, '', '/editor/');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

    const authGate = container.querySelector('[data-testid="project-auth-required"]');
    expect(authGate).not.toBeNull();
    expect(container.querySelector('.motion-editor-cover')).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/projects'))).toBe(false);
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    safeSessionStorage()?.clear();
  }
});

it('treats a bare 401 from /projects without errorCode as auth_required on /editor/ (OPEND-8438)', async () => {
  safeSessionStorage()?.clear();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Unauthorized' }, { status: 401 })));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/editor/');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><MotionApp /></I18nProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

    expect(container.querySelector('[data-testid="project-auth-required"]')).not.toBeNull();
    expect(container.textContent).not.toContain('无法打开项目');
  } finally {
    act(() => root.unmount());
    container.remove();
    history.replaceState(null, '', '/');
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    safeSessionStorage()?.clear();
  }
});
