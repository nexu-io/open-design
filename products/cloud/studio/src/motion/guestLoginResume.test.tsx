// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { navigateWorkspaceHistory } from '../utils/workspaceHistory';
import { PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import { HOME_PLACEHOLDER_PROMPTS } from '../../../shared/home-placeholder-prompts';
import { SUPER_AGENT_API } from '../../../shared/super-agent';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { AUTH_PENDING_DRAFT_KEY, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { apiUrl } from '../../../shared/api-paths';
import { collectDraftCarry, decodeDraftCarry, draftCarryFragment } from '../../../shared/draft-carry';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { applyDraftCarry } from '../utils/draftCarry';
import { completeRedirect } from '../../tests/guestLoginTestHarness';
import { legacyDraftHandoff } from '../../tests/legacyDraftTestHarness';
import { MotionApp } from './MotionApp';
import { getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { resetAgentRuntimesCacheForTest } from './useAgentRuntimes';
import { typeInComposer } from '../../tests/typeInComposer';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { homeBriefHandoff, queueSuperAgentHandoff } from './superAgentHandoff';

vi.mock('./MotionProjectEditor', () => ({ preloadMotionProjectEditor: vi.fn() }));
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: ({ artifact }: { artifact: { projectId: string } }) => <div data-viewer-project={artifact.projectId} /> }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(), isBrowserTrackingSuppressed: () => false }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE = '11111111-1111-1111-1111-111111111111';
const SAMPLE_SESSION = '44444444-4444-4444-4444-444444444444';
const CREATED = '22222222-2222-2222-2222-222222222222';
const TEMPLATE = { id: 'custom-agents', title: 'Custom Agents.', kind: 'builtin', tags: [], author: 'OpenMotion', hasHtmlProject: true };
// The API answers this while a freshly started pod is still loading the template catalog.
const CATALOG_WARMING_UP = { code: 'SERVICE_UNAVAILABLE', error: 'Motion template catalog is not ready yet. Retry shortly.' };

type Call = { method: string; path: string; body: Record<string, unknown> };

let host: HTMLDivElement;
let root: Root;
let assign: ReturnType<typeof vi.spyOn>;

beforeAll(() => preloadAllWorkspacePages());

beforeEach(() => {
  setPrivateSwrIdentity(null);
  sessionStorage.clear();
  localStorage.clear();
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  // Assert that the Home entry never opens an OIDC popup.
  vi.spyOn(window, 'open').mockReturnValue(null);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  assign.mockRestore();
  vi.mocked(window.open).mockRestore();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  setCachedCloudDisklessMode(null);
  setCloudFeatureOverridesForTest(null);
  history.replaceState(null, '', '/');
  vi.useRealTimers();
});

async function settle(until: () => boolean = () => false, timeoutMs = 400) {
  const deadline = performance.now() + timeoutMs;
  do {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  } while (!until() && performance.now() < deadline);
}

async function mountApp() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
  await settle();
}

function stubGuestApi(withSignupOffer = false) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/providers')) return Response.json({ providers: ['github'], turnstile: { enabled: false } });
    if (withSignupOffer && url.includes('/account/signup-grant-usage')) return Response.json({
      enabled: true, defaultImageModelId: 'image',
      models: [{ publicModelId: 'image', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
    });
    if (url.includes('/template-catalog')) return Response.json({ items: [TEMPLATE], total: 1, next: null, catalogVersion: 'test' });
    return Response.json({ code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false, error: 'Authentication required' }, { status: 401 });
  }));
}

/** Signed-in API for an existing account that owns only the sample project; the first `failures` creation calls answer 503. */
function stubSignedInApi({ failures = 1 } = {}) {
  const calls: Call[] = [];
  const catalog = {
    activeId: SAMPLE,
    projects: [{ id: SAMPLE, title: 'OpenMotion Sample Video' }],
    sessions: [{ id: SAMPLE_SESSION, artifacts: [{ id: SAMPLE, kind: 'motion-project', projectId: SAMPLE, title: 'Sample' }], activeArtifactId: SAMPLE }],
  };
  const sessionsById = new Map<string, { id: string; artifacts: Array<{ id: string; kind: string; projectId: string; title: string }> }>();
  const projectsByRequest = new Map<string, string>();
  let remainingFailures = failures;
  const createProject = (requestId: string, title: string) => {
    const existing = projectsByRequest.get(requestId);
    if (existing) return existing;
    const id = projectsByRequest.size === 0 ? CREATED : crypto.randomUUID();
    projectsByRequest.set(requestId, id);
    catalog.projects.push({ id, title });
    return id;
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsed = new URL(url, location.origin);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    calls.push({ method, path: parsed.pathname, body });
    if (url.includes('/template-catalog')) return Response.json({ items: [TEMPLATE], total: 1, next: null, catalogVersion: 'test' });
    if (parsed.pathname === '/motion-api/account/summary') {
      return Response.json({ state: 'signed-in', user: { id: 'user-1', email: 'qa@example.com' }, activeWorkspace: { id: 'ws-1' }, plan: 'free' });
    }
    const creating = method === 'POST' && (parsed.pathname === '/motion-api/sessions' || parsed.pathname === '/motion-api/projects');
    if (creating && remainingFailures > 0) {
      remainingFailures -= 1;
      return Response.json(CATALOG_WARMING_UP, { status: 503 });
    }
    if (method === 'POST' && parsed.pathname === '/motion-api/sessions') {
      const id = String(body.id);
      const session = sessionsById.get(id) ?? { id, artifacts: [] };
      sessionsById.set(id, session);
      return Response.json({ sessionId: id, session }, { status: 201 });
    }
    const artifacts = /^\/motion-api\/sessions\/([^/]+)\/artifacts$/.exec(parsed.pathname);
    if (method === 'POST' && artifacts) {
      const projectId = createProject(String(body.requestId), TEMPLATE.title);
      sessionsById.get(artifacts[1]!)?.artifacts.push({ id: projectId, kind: 'motion-project', projectId, title: TEMPLATE.title });
      return Response.json({ sessionId: artifacts[1], projectId, projectTitle: TEMPLATE.title, revision: 'r2' }, { status: 201 });
    }
    if (method === 'POST' && parsed.pathname === '/motion-api/projects') {
      const projectId = createProject(String(body.requestId), 'Untitled');
      return Response.json({ projectId, projectTitle: 'Untitled', revision: 'r2' }, { status: 201 });
    }
    if (parsed.pathname === '/motion-api/projects') return Response.json(catalog);
    if (parsed.pathname === '/motion-api/project/status') {
      return Response.json({ projectId: parsed.searchParams.get('projectId') ?? SAMPLE, projectTitle: 'Sample', revision: 'r1', exportJob: null });
    }
    const session = /^\/motion-api\/sessions\/([^/]+)$/.exec(parsed.pathname);
    if (session) return Response.json(sessionsById.get(session[1]!) ?? { id: session[1], artifacts: [] });
    if (parsed.pathname.endsWith('/open')) {
      const projectId = parsed.searchParams.get('projectId') ?? CREATED;
      return Response.json({ projectId, revision: 'r2' });
    }
    return Response.json({});
  }));
  return { calls, catalog, createdProjects: () => [...projectsByRequest.values()] };
}

function stubGameApi(failFirstChat = false) {
  stubSignedInApi();
  const fallback = globalThis.fetch;
  const writes: Call[] = [];
  const agent = { id: 'pilot', label: 'Pilot', installed: true, auth: 'signed-in', models: [{ id: 'cloud-model', label: 'Cloud model', default: true }] };
  const chat = { id: SAMPLE_SESSION, title: 'Sky race', intent: 'game', state: 'idle', runtimeId: PILOT_RUNTIME_ID, engine: 'pilot', model: 'cloud-model', permissionMode: 'auto', messages: [], approvals: [], artifacts: [] };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), location.origin).pathname;
    const method = init?.method ?? 'GET';
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (path.endsWith('/settings/agents')) return Response.json({ agents: [agent] });
    if (path.endsWith('/agent-runtimes')) return Response.json({
      deploymentMode: 'cloud', defaultRuntimeId: PILOT_RUNTIME_ID, localDirectAvailable: false,
      runtimes: [{ id: PILOT_RUNTIME_ID, kind: 'remote-service', name: 'Cloud', status: 'online', agents: [agent], runnableAgentIds: ['pilot'] }],
    });
    if (path.endsWith('/games') && method === 'POST') {
      writes.push({ path, method, body });
      return Response.json({ game: { id: CREATED, shelfProjectId: 'shelf-race', source: 'mine', status: 'draft', genre: 'casual', orientation: 'landscape', title: chat.title, description: body.prompt, controls: 'Arrows' }, agentInstruction: 'Build the bound game.' });
    }
    if (path === `${SUPER_AGENT_API}/chats` || path === `${SUPER_AGENT_API}/chats/${chat.id}/turn`) {
      if (method === 'POST') {
        writes.push({ path, method, body });
        if (failFirstChat && writes.length === 1) return Response.json({ error: 'Pilot unavailable' }, { status: 503 });
        return Response.json({ conversation: chat });
      }
      return Response.json({ conversations: [] });
    }
    if (path === `${SUPER_AGENT_API}/chats/${chat.id}`) return Response.json({ conversation: chat });
    if (path.endsWith('/games')) return Response.json({ games: [], counts: {}, total: 0, nextOffset: null });
    return fallback(input, init);
  }));
  return writes;
}

it.each(['header redirect', 'sidebar redirect', 'in-place sign-in'])('keeps an unsent Home brief across %s without opening a chat', async entry => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));
  setCloudFeatureOverridesForTest({ gameStudio: true });
  setCloudAuthHint('guest');
  stubGuestApi(entry === 'sidebar redirect');
  history.replaceState(null, '', '/explore');
  await mountApp();
  const input = () => host.querySelector<HTMLTextAreaElement>('.om-home-agent-input')!;
  const prompt = 'Make a poster for a film festival';
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), prompt);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (entry !== 'in-place sign-in') {
    const returnTo = await signInFrom(() => entry === 'sidebar redirect'
      ? host.querySelector<HTMLButtonElement>('[data-testid="sidebar-login-bonus-card"] button') ?? undefined
      : Array.from(host.querySelectorAll<HTMLButtonElement>('button.om-header-action')).find(button => button.textContent === 'Sign in'));
    expect(returnTo).toBe('/explore');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
      root.unmount();
    });
    host.remove();
    history.replaceState(null, '', returnTo);
  }
  resetAccountSummaryCacheForTest();
  const writes = stubGameApi();
  if (entry !== 'in-place sign-in') {
    setCloudAuthHint('authenticated');
    await mountApp();
  } else {
    await act(async () => {
      setCloudAuthHint('authenticated');
      setPrivateSwrIdentity({ userId: 'user-1', workspaceId: 'ws-1' });
    });
  }
  expect(location.pathname).toBe('/explore');
  expect(input().value).toBe(prompt);
  expect(writes).toEqual([]);
});

it.each(['signed in', 'guest sign-in', 'other tab', 'cancelled sign-in', 'retry'])('sends a hosted Home brief to Pilot as general Super Agent without forcing game mode after %s', async entry => {
  // Exercise the standard Home brief outside the year-end models-first layout.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCloudFeatureOverridesForTest({ gameStudio: true });
  const guest = entry === 'other tab' || entry === 'guest sign-in' || entry === 'cancelled sign-in';
  setCloudAuthHint(guest ? 'guest' : 'authenticated');
  let writes: Call[] = [];
  if (guest) stubGuestApi();
  else writes = stubGameApi(entry === 'retry');
  history.replaceState(null, '', '/explore');
  await mountApp();
  const findHomePromptInput = () =>
    host.querySelector<HTMLTextAreaElement | HTMLInputElement>(
      'textarea[aria-label="Create anything"]',
    )!;
  const input = findHomePromptInput();
  const prompt = 'Race gliders through a canyon.';
  await act(async () => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, prompt);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = () => host.querySelector<HTMLButtonElement>(
    '.om-home-agent button[aria-label="Send"]',
  )!;
  let expectedKey: string | undefined;
  if (guest) {
    const returnTo = await signInFrom(send);
    expect(returnTo).toBe('/explore');
    expect(input.value).toBe(prompt);
    const pending = readAuthPendingDraft();
    expect(pending).toMatchObject({ action: 'create_brief', instruction: prompt, autoResume: true });
    expect(window.open).not.toHaveBeenCalled();
    expectedKey = pending!.idempotencyKey;
    expect(vi.mocked(fetch).mock.calls.filter(([url, init]) => init?.method === 'POST' && /\/(games|chats|turn)$/.test(String(url)))).toEqual([]);
    act(() => root.unmount());
    host.remove();
    history.replaceState(null, '', entry === 'cancelled sign-in' ? `${returnTo}?auth_cancelled=1` : returnTo);
    resetAccountSummaryCacheForTest();
    setCloudAuthHint('authenticated');
    writes = stubGameApi();
    if (entry === 'guest sign-in') await completeRedirect();
    await mountApp();
    if (entry === 'other tab') {
      expect(writes).toEqual([]);
      expect(findHomePromptInput()?.value).toBe(prompt);
      expect(location.pathname).toBe('/explore');
      return;
    }
    if (entry === 'cancelled sign-in') {
      expect(writes).toEqual([]);
      expect(location.pathname).toBe('/explore');
      expect(readAuthPendingDraft()).toMatchObject({ instruction: prompt, idempotencyKey: expectedKey });
      expect(readAuthPendingDraft()?.autoResume).toBeUndefined();
      expect(findHomePromptInput()?.value).toBe(prompt);
      expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      await act(async () => send().click());
    }
  } else {
    await act(async () => send().click());
  }
  if (entry === 'retry') {
    const composerSend = () => host.querySelector<HTMLButtonElement>('.om-sa-send-btn');
    await settle(() => writes.length === 1 && composerSend()?.disabled === false);
    expect(host.querySelector('.om-sa-composer-editor')?.textContent).toBe(prompt);
    expect(host.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBeNull();
    expect(writes.map(write => write.path)).toEqual([`${SUPER_AGENT_API}/chats`]);
    expectedKey = String(writes[0].body.requestId);
    await act(async () => composerSend()!.click());
    await settle(() => writes.length === 3);
    writes = writes.slice(1);
  }
  await settle(() => writes.length >= 2, 3_000);
  // Hosted Explore sends a neutral Super Agent turn without hard-binding game mode or 9:16 options.
  expect(writes.map(write => write.path)).toEqual([`${SUPER_AGENT_API}/chats`, `${SUPER_AGENT_API}/chats/${SAMPLE_SESSION}/turn`]);
  expectedKey ??= String(writes[0].body.requestId);
  expect(writes[0].body).toMatchObject({ runtimeId: PILOT_RUNTIME_ID, requestId: expectedKey });
  expect(writes[0].body.intent).toBeUndefined();
  expect(writes[1].body).toMatchObject({ text: prompt, runtimeId: PILOT_RUNTIME_ID, requestId: expectedKey });
  expect(writes[1].body.mode).toBeUndefined();
  expect(writes[1].body.attachments ?? []).toEqual([]);
  expect(writes[1].body.contextTags).toBeUndefined();
  expect(readAuthPendingDraft()).toBeNull();
});

it.each(['guest', 'next account'])('keeps an open Home brief across a refresh for the %s only when it is theirs', async visitor => {
  const popup = await import('../utils/hostedPopup');
  using _api = vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://accounts.example.test');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCloudFeatureOverridesForTest({ gameStudio: true });
  setCloudAuthHint('guest');
  stubGuestApi();
  history.replaceState(null, '', '/explore');
  await mountApp();
  const input = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Create anything"]')!;
  const prompt = 'Race gliders through a canyon.';
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), prompt);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => host.querySelector<HTMLButtonElement>('.om-home-agent button[aria-label="Send"]')!.click());
  // Exercise the open dialog, not the direct redirect that already arms the brief.
  const dialog = () => document.querySelector('dialog.om-embedded-auth[open] [data-auth-provider=github]');
  await settle(() => Boolean(dialog()));
  expect(assign).not.toHaveBeenCalled();
  expect(dialog()).toBeTruthy();
  expect(readAuthPendingDraft()).toMatchObject({ action: 'create_brief', instruction: prompt });
  // The stored flag is insufficient without the originating login's permission.
  expect(readAuthPendingDraft()?.autoResume).toBe(true);
  expect((await import('./guestAction')).guestActionStore.approved()).toBeNull();
  if (visitor === 'next account') {
    const { setPrivateSwrIdentity } = await import('./swrCache');
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'w' });
    setPrivateSwrIdentity(null);
  }
  act(() => root.unmount());
  host.remove();
  await mountApp();
  expect(input().value).toBe(visitor === 'guest' ? prompt : '');
  expect(vi.mocked(fetch).mock.calls.filter(([url, init]) => init?.method === 'POST' && /\/(games|chats|turn)$/.test(String(url)))).toEqual([]);
});

it.each(['email mismatch', 'blocked provider'])('handles a pending favorite on a signed-in return after %s', async reason => {
  const popup = await import('../utils/hostedPopup');
  const api = vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://accounts.example.test');
  const { EmbeddedLoginModal } = await import('./EmbeddedLoginModal');
  history.replaceState(null, '', '/agent');
  setCloudAuthHint('guest');
  vi.stubGlobal('turnstile', {
    render: (_: unknown, options: { callback(value: string): void }) => { options.callback('fixture'); return 'widget'; },
    remove: vi.fn(),
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/providers')) return Response.json({ providers: ['email', 'github'], turnstile: { enabled: true, siteKey: 'test' } });
    if (url.includes('/email-flow/start')) return Response.json({ kind: 'password' });
    if (url.includes('/sign-in/email')) return Response.json({});
    if (url.endsWith('/account/resolve')) return Response.json({ current: { appUserId: 'user-1', sessionId: 'other', email: 'qa@example.com' } });
    throw new Error('Unexpected request');
  }));
  const callback = vi.fn();
  const modal = document.body.appendChild(document.createElement('div'));
  const dialog = createRoot(modal);
  try {
    await act(async () => dialog.render(<EmbeddedLoginModal open mode="guest" hookId="community_signin" onClose={() => {}}
      pendingRedirectDraft={{ action: 'game_favorite', gameId: 'fixture-game', favoriteValue: true, gameSource: 'community' }}
      onAuthSuccess={callback} />));
    if (reason === 'blocked provider') {
      await act(async () => modal.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click());
    } else {
      for (const type of ['email', 'password']) {
        await act(async () => {
          const field = modal.querySelector<HTMLInputElement>('input[type=' + type + ']')!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, type === 'email' ? 'first@example.test' : 'fixture');
          field.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => modal.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
      }
    }
    await settle(() => assign.mock.calls.length > 0);
    expect(assign).toHaveBeenCalledOnce();
    expect(callback).not.toHaveBeenCalled();
  } finally {
    act(() => dialog.unmount());
    modal.remove();
    api.mockRestore();
  }
  const armed = Boolean(readAuthPendingDraft()?.autoResume);
  setCloudAuthHint('authenticated');
  const { calls } = stubSignedInApi();
  await mountApp();
  await settle();
  const writes = calls.filter(call => call.method === 'POST' && call.path.endsWith('/games/fixture-game/favorite'));
  expect([armed, writes.length]).toEqual(reason === 'blocked provider' ? [true, 1] : [false, 0]);
});

it('restores a legacy Home auto-resume draft without sending or navigating', async () => {
  // Exercise the standard Home brief outside the year-end models-first layout.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCloudFeatureOverridesForTest({ gameStudio: true });
  setCloudAuthHint('authenticated');
  history.replaceState(null, '', '/explore');
  const prompt = 'Race gliders through a canyon.';
  sessionStorage.setItem(AUTH_PENDING_DRAFT_KEY, JSON.stringify({
    action: 'create_game', instruction: prompt, returnTo: '/explore',
    autoResume: true, savedAt: Date.now(), idempotencyKey: 'legacy-brief',
  }));
  const writes = stubGameApi();
  await mountApp();
  await settle();
  expect(location.pathname).toBe('/explore');
  expect(host.querySelector<HTMLTextAreaElement | HTMLInputElement>(
    '.om-home-agent-input',
  )?.value).toBe(prompt);
  expect(readAuthPendingDraft()?.autoResume).toBeUndefined();
  expect(writes).toEqual([]);
});

it('rotates cross-modality examples on hosted Home and opens the selected example as an editable draft', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(Date.parse('2026-12-09T12:00:00+08:00'));
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCloudFeatureOverridesForTest({ gameStudio: true });
  setCloudAuthHint('authenticated');
  const writes = stubGameApi();
  history.replaceState(null, '', '/explore');
  await mountApp();
  const input = host.querySelector<HTMLTextAreaElement>('.om-home-agent-input')!;
  const first = input.placeholder;
  expect(first).toBe(HOME_PLACEHOLDER_PROMPTS[0]);
  await act(async () => { vi.advanceTimersByTime(2800); });
  const second = input.placeholder;
  expect(second).toBe(HOME_PLACEHOLDER_PROMPTS[1]);
  await act(async () => { vi.advanceTimersByTime(2800); });
  const third = input.placeholder;
  expect(third).toBe(HOME_PLACEHOLDER_PROMPTS[2]);
  await act(async () => { vi.advanceTimersByTime(2800); });
  const fourth = input.placeholder;
  expect(fourth).toBe(HOME_PLACEHOLDER_PROMPTS[3]);
  await act(async () => host.querySelector<HTMLButtonElement>('.om-home-agent button')!.click());
  await settle(() => Boolean(host.querySelector('.om-sa-stream[data-mode="motion"] .om-sa-composer-editor')?.textContent));
  expect(host.querySelector('.om-sa-stream[data-mode="motion"] .om-sa-composer-editor')?.textContent).toBe(fourth);
  expect(writes).toEqual([]);
});

/** Clicks the guest entry, which starts full-page sign-in directly, and returns the `returnTo` the server would redirect back to. */
async function signInFrom(click: () => HTMLButtonElement | undefined) {
  const entry = click();
  expect(entry).toBeDefined();
  expect(entry!.disabled).toBe(false);
  await act(async () => entry!.click());
  await settle(() => assign.mock.calls.length > 0);
  expect(assign).toHaveBeenCalledTimes(1);
  const loginUrl = new URL(String(assign.mock.calls[0]![0]), location.origin);
  expect(loginUrl.pathname).toBe('/auth/login');
  expect(loginUrl.searchParams.has('popup')).toBe(false);
  return loginUrl.searchParams.get('returnTo')!;
}

/** Simulates the full-page OIDC round trip: the document unloads, then reloads at `returnTo` signed in. */
async function returnFromLogin(returnTo: string) {
  act(() => root.unmount());
  host.remove();
  // A fresh document has no in-memory guest hint or account summary. Keep only
  // the persisted intent to model the full-page login round trip.
  resetAccountSummaryCacheForTest();
  history.replaceState(null, '', returnTo);
  const api = stubSignedInApi();
  await mountApp();
  return api;
}

it('ODSM-064 never runs an executable legacy draft on interruption, re-entry or late completion', async () => {
  const entry = '/explore?template=custom-agents';
  const draft = saveAuthPendingDraft({
    action: 'use_template', templateId: TEMPLATE.id, returnTo: entry, autoResume: true,
  });
  const carry = collectDraftCarry(window);
  const encodedDraft = decodeDraftCarry(carry.value)?.drafts[AUTH_PENDING_DRAFT_KEY];
  expect(JSON.parse(encodedDraft!)).toMatchObject({ ...draft, autoResume: true });
  const fragment = draftCarryFragment(carry);
  // The old host and Studio do not share session storage.
  safeSessionStorage()!.removeItem(AUTH_PENDING_DRAFT_KEY);
  const handoff = await legacyDraftHandoff('/studio' + entry);
  const api = stubSignedInApi({ failures: 0 });
  const signedInFetch = globalThis.fetch;
  const writes: string[] = [];
  const visit = async (target: string) => {
    const signedIn = handoff.signedIn();
    const reads = new Set<string>();
    resetAccountSummaryCacheForTest();
    setCloudAuthHint(signedIn ? 'authenticated' : 'guest');
    if (!signedIn) stubGuestApi();
    const respond = signedIn ? signedInFetch : globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const path = url.pathname.replace(/^\/studio\//, '/');
      if (method === 'GET') reads.add(path);
      if (method === 'POST' && /\/(sessions|projects|artifacts|chats|turn|games)\/?$/.test(path)) writes.push(path);
      return respond(path + url.search, init);
    });
    history.replaceState(null, '', target);
    expect(applyDraftCarry().status).toBe(target.includes('#og_carry=') ? 'disabled' : 'absent');
    await mountApp();
    if (signedIn) {
      await settle(() => reads.has(apiUrl('project/status')), 2_000);
      expect(reads.has(apiUrl('project/status'))).toBe(true);
    }
    act(() => root.unmount());
    host.remove();
  };
  const expectNoCreation = () => {
    expect(writes).toEqual([]);
    expect(api.createdProjects()).toEqual([]);
    expect(readAuthPendingDraft()).toBeNull();
    expect(location.hash).toBe('');
  };
  try {
    const abandoned = await handoff.issue();
    expect(handoff.signedIn()).toBe(false);
    await visit('/studio' + entry);
    expectNoCreation();

    const retry = await handoff.issue();
    await visit(await handoff.complete(retry));
    expectNoCreation();

    // A stale browser fragment must not restore the old host's pending action.
    await visit(await handoff.complete(abandoned) + fragment);
    expectNoCreation();

    // Positive control: this same intent, armed locally, must start one task and one project.
    saveAuthPendingDraft(draft);
    await visit('/studio' + entry);
    expect(writes).toEqual([apiUrl('sessions'), apiUrl(`sessions/${draft.idempotencyKey}/artifacts`)]);
    expect(api.createdProjects()).toEqual([CREATED]);
  } finally {
    handoff.cleanup();
    resetAccountSummaryCacheForTest();
  }
}, 15_000);

it('preserves a template action when a creator invitation replaces hosted login with a redirect', async () => {
  const popup = await import('../utils/hostedPopup');
  const api = vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://accounts.example.test');
  try {
    const entry = '/explore?template=custom-agents&ref=invite_1&utm_source=creator_demo';
    history.replaceState(null, '', entry);
    stubGuestApi();
    await mountApp();
    const returnTo = await signInFrom(() =>
      [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Open and edit')));
    expect(returnTo).toBe(entry);
    const login = new URL(String(assign.mock.calls[0][0]), location.origin);
    expect(Object.fromEntries(login.searchParams)).toMatchObject({ ref: 'invite_1', utm_source: 'creator_demo' });
    expect(readAuthPendingDraft()).toMatchObject({ action: 'use_template', templateId: 'custom-agents', returnTo, autoResume: true });
  } finally {
    api.mockRestore();
  }
});

it('creates exactly one template project after a guest signs in from Open and edit, retrying a transient 503', async () => {
  history.replaceState(null, '', '/explore?template=custom-agents');
  stubGuestApi();
  await mountApp();

  const returnTo = await signInFrom(() =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Open and edit')));
  expect(returnTo).toBe('/explore?template=custom-agents');
  const intent = readAuthPendingDraft();
  expect(intent).toMatchObject({ action: 'use_template', templateId: 'custom-agents', autoResume: true });

  const api = await returnFromLogin(returnTo);
  await settle(() => api.createdProjects().length > 0 && location.pathname.startsWith('/editor/'), 3_000);

  const sessionPosts = api.calls.filter(call => call.method === 'POST' && call.path === '/motion-api/sessions');
  expect(sessionPosts.length).toBe(2);
  expect(sessionPosts.every(call => call.body.id === intent!.idempotencyKey && call.body.templateId === 'custom-agents')).toBe(true);
  const artifactPosts = api.calls.filter(call => call.method === 'POST' && call.path.endsWith('/artifacts'));
  expect(artifactPosts.map(call => call.body.requestId)).toEqual([intent!.idempotencyKey]);
  expect(api.createdProjects()).toEqual([CREATED]);
  expect(api.catalog.projects.map(project => project.id)).toEqual([SAMPLE, CREATED]);
  expect(readAuthPendingDraft()).toBeNull();
  expect(location.pathname).toBe(`/editor/${CREATED}`);
});

it('creates exactly one blank project after a guest signs in from legacy /motion, retrying a transient 503 on canonical /studios/motion', async () => {
  const intent = saveAuthPendingDraft({
    action: 'create_project',
    returnTo: '/motion',
    autoResume: true,
  });

  const api = await returnFromLogin('/studios/motion');
  await settle(() => api.createdProjects().length > 0 && location.pathname.startsWith('/editor/'), 3_000);

  const projectPosts = api.calls.filter(call => call.method === 'POST' && call.path === '/motion-api/projects');
  expect(projectPosts.length).toBe(2);
  expect(projectPosts.every(call => call.body.requestId === intent.idempotencyKey)).toBe(true);
  expect(api.createdProjects()).toEqual([CREATED]);
  expect(api.catalog.projects.map(project => project.id)).toEqual([SAMPLE, CREATED]);
  expect(readAuthPendingDraft()).toBeNull();
  expect(location.pathname).toBe(`/editor/${CREATED}`);
});

it.each(['create_project', 'use_template'] as const)('does not automatically replay a %s intent after sign-in on another route', async action => {
  const intent = saveAuthPendingDraft({
    action,
    templateId: action === 'use_template' ? 'custom-agents' : undefined,
    returnTo: action === 'use_template' ? '/explore?template=custom-agents' : '/motion',
    autoResume: true,
  });
  history.replaceState(null, '', '/explore');
  const api = stubSignedInApi({ failures: 0 });
  await mountApp();
  await settle(() => false, 400);
  expect(api.calls.filter(call => call.method === 'POST' && /\/motion-api\/(sessions|projects)/.test(call.path))).toEqual([]);
  expect(api.createdProjects()).toEqual([]);
  expect(location.pathname + location.search).toBe('/explore');
  expect(readAuthPendingDraft()).toMatchObject({ idempotencyKey: intent.idempotencyKey, returnTo: intent.returnTo });
  expect(readAuthPendingDraft()?.autoResume).toBeUndefined();
  expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
});

/** Lets the initial automatic resume and its three timed retries run and fail. */
async function exhaustAutomaticRetries() {
  for (const delay of [1_000, 3_000, 6_000]) {
    await act(async () => { await vi.advanceTimersByTimeAsync(delay); });
    await settle();
  }
}

function sessionPosts(calls: Call[]) {
  return calls.filter(call => call.method === 'POST' && call.path === '/motion-api/sessions');
}

it('cancels scheduled automatic retries when the user leaves the saved route', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  history.replaceState(null, '', '/explore?template=custom-agents');
  const intent = saveAuthPendingDraft({ action: 'use_template', templateId: 'custom-agents', returnTo: '/explore?template=custom-agents', autoResume: true });
  const api = stubSignedInApi({ failures: 4 });
  await mountApp();
  expect(sessionPosts(api.calls)).toHaveLength(1);
  await act(async () => { await navigateWorkspaceHistory('/motion'); });
  await settle();
  await exhaustAutomaticRetries();
  expect(sessionPosts(api.calls)).toHaveLength(1);
  expect(readAuthPendingDraft()).toMatchObject({ idempotencyKey: intent.idempotencyKey, returnTo: intent.returnTo });
  expect(readAuthPendingDraft()?.autoResume).toBeUndefined();
  expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
  expect(location.pathname).toBe('/studios/motion');
});

it('closes the template detail and offers a usable Continue prompt once automatic retries are exhausted', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  history.replaceState(null, '', '/explore?template=custom-agents');
  const intent = saveAuthPendingDraft({ action: 'use_template', templateId: 'custom-agents', returnTo: '/explore?template=custom-agents', autoResume: true });
  const api = stubSignedInApi({ failures: 4 });
  await mountApp();
  expect(document.querySelector('dialog[aria-label="Template preview"][open]')).not.toBeNull();

  await exhaustAutomaticRetries();
  expect(sessionPosts(api.calls)).toHaveLength(4);
  expect(readAuthPendingDraft()).toMatchObject({ idempotencyKey: intent.idempotencyKey, templateId: 'custom-agents' });
  expect(readAuthPendingDraft()?.autoResume).toBeUndefined();
  // The modal detail would make the prompt behind it inert, so it closes before the prompt appears.
  expect(document.querySelector('dialog[aria-label="Template preview"][open]')).toBeNull();
  expect(new URLSearchParams(location.search).has('template')).toBe(false);

  const resume = [...host.querySelectorAll<HTMLButtonElement>('[data-kind="pending_draft"] button')]
    .find(button => button.textContent?.includes('Continue'));
  expect(resume).toBeDefined();
  await act(async () => resume!.click());
  await settle(() => api.createdProjects().length > 0 && location.pathname.startsWith('/editor/'), 2_000);

  expect(sessionPosts(api.calls).map(call => call.body.id)).toEqual(Array(5).fill(intent.idempotencyKey));
  expect(api.createdProjects()).toEqual([CREATED]);
  expect(readAuthPendingDraft()).toBeNull();
  expect(location.pathname).toBe(`/editor/${CREATED}`);
});

it('resumes again when a later sign-in in the same page re-saves the same intent after the retry chain ended', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  history.replaceState(null, '', '/explore?template=custom-agents');
  const intent = saveAuthPendingDraft({ action: 'use_template', templateId: 'custom-agents', returnTo: '/explore?template=custom-agents', autoResume: true });
  const api = stubSignedInApi({ failures: 4 });
  await mountApp();
  await exhaustAutomaticRetries();
  expect(readAuthPendingDraft()?.autoResume).toBeUndefined();

  // Desktop and bridge sign-in keep the SPA mounted, re-save the intent and announce the account change.
  const again = saveAuthPendingDraft({ action: 'use_template', templateId: 'custom-agents', autoResume: true });
  expect(again.idempotencyKey).toBe(intent.idempotencyKey);
  await act(async () => { window.dispatchEvent(new Event('motion:account-changed')); });
  await settle(() => api.createdProjects().length > 0 && location.pathname.startsWith('/editor/'), 2_000);

  expect(sessionPosts(api.calls).map(call => call.body.id)).toEqual(Array(5).fill(intent.idempotencyKey));
  expect(api.createdProjects()).toEqual([CREATED]);
  expect(readAuthPendingDraft()).toBeNull();
});

it('treats dismissing the guest sign-in prompt as cancel, so a later sign-in creates nothing', async () => {
  history.replaceState(null, '', '/explore?template=custom-agents');
  stubGuestApi();
  await mountApp();

  const entry = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Open and edit'));
  await act(async () => entry!.click());
  await settle();
  expect(readAuthPendingDraft()).toMatchObject({ action: 'use_template', autoResume: true });
  const close = document.querySelector<HTMLButtonElement>('.motion-loading button');
  expect(close).not.toBeNull();
  await act(async () => close!.click());
  await settle();
  expect(readAuthPendingDraft()).toBeNull();

  // Later the user signs in from the top bar and lands on the same page.
  const api = await returnFromLogin('/explore?template=custom-agents');
  await settle(() => false, 600);
  expect(api.calls.filter(call => call.method === 'POST' && /\/motion-api\/(sessions|projects)/.test(call.path))).toEqual([]);
  expect(api.createdProjects()).toEqual([]);
  expect(location.pathname + location.search).toBe('/explore?template=custom-agents');
});

it('retains an empty NB3 hub intent across sign-in before a prompt has been entered', async () => {
  const { savePersistedStudioDraft, readPersistedStudioDrafts, clearPersistedStudioDraft } = await import('./authRecoveryStore');
  const key = 'test/nb3-empty';
  try {
    savePersistedStudioDraft(key, { modality: 'image', prompt: '', references: [], preferredModel: 'hub:nano-banana-3' });
    expect(readPersistedStudioDrafts()[key]).toMatchObject({ preferredModel: 'hub:nano-banana-3', prompt: '' });
  } finally {
    clearPersistedStudioDraft(key);
  }
});

it('auto-resumes a pending game_reaction draft saved on legacy /agent?mode=game when returning to canonical /studios/game', async () => {
  const gameId = 'community-omw-castle-valley';
  setCloudFeatureOverridesForTest({ gameStudio: true });
  setCloudAuthHint('authenticated');
  history.replaceState(null, '', `/agent?mode=game&game=${gameId}`);
  saveAuthPendingDraft({
    action: 'game_reaction',
    gameId,
    reactionValue: 1,
    gameSource: 'community',
    autoResume: true,
  });
  history.replaceState(null, '', `/studios/game?game=${gameId}#comments`);
  const { calls } = stubSignedInApi();
  await mountApp();
  await settle(() => calls.some(call => call.method === 'POST' && call.path.endsWith(`/games/${gameId}/reaction`)), 2_000);
  const writes = calls.filter(call => call.method === 'POST' && call.path.endsWith(`/games/${gameId}/reaction`));
  expect(writes).toHaveLength(1);
  expect(readAuthPendingDraft()).toBeNull();
});

it('clears guest send and auth pending drafts when switching away from an authenticated account', async () => {
  const { SA_GUEST_SEND_DRAFT_KEY } = await import('./authRecoveryStore');
  setPrivateSwrIdentity({ userId: 'user-a' });
  safeSessionStorage()?.setItem(SA_GUEST_SEND_DRAFT_KEY, JSON.stringify({ text: 'Private prompt A', autoSend: true, savedAt: Date.now() }));
  saveAuthPendingDraft({ action: 'create_brief', instruction: 'Private brief A', autoResume: true });
  setPrivateSwrIdentity({ userId: 'user-b' });
  expect(safeSessionStorage()?.getItem(SA_GUEST_SEND_DRAFT_KEY)).toBeNull();
  expect(readAuthPendingDraft()).toBeNull();
});

async function coldHome(options: { persisted?: boolean; delayRuntime?: boolean; withAttachment?: boolean } = {}) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCloudFeatureOverridesForTest({ gameStudio: true });
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  meta.content = 'session';
  document.head.append(meta);
  onTestFinished(() => meta.remove());
  if (options.persisted) {
    // Prime only the browser scope, without publishing a verified account.
    const storageArea = safeLocalStorage()!;
    storageArea.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'user-1:ws-1');
    simulateBrowserEvent(window, new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, storageArea }));
  }
  setCloudAuthHint('authenticated');
  resetAgentRuntimesCacheForTest();
  const writes = stubGameApi();
  const fallback = fetch;
  const summary = Promise.withResolvers<Response>();
  const runtime = Promise.withResolvers<void>();
  if (!options.delayRuntime) runtime.resolve();
  const signedIn = (user = 'user-1', workspace = 'ws-1') =>
    Response.json({ authenticated: true, user: { id: user }, activeWorkspace: { id: workspace } });
  let read = async () => (await summary.promise).clone();
  const headers: Headers[] = [];
  let runtimeReady = false;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), location.origin).pathname;
    if (path.endsWith('/account/summary')) return read();
    if (path.endsWith('/agent-runtimes')) {
      await runtime.promise;
      runtimeReady = true;
    }
    const result = await fallback(input, init);
    if (path === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      headers.push(new Headers(init.headers));
      return Response.json({ ...await result.json(), turnStarted: true });
    }
    return result;
  });
  const prompt = 'Private canyon glider brief';
  if (options.withAttachment) {
    // Home's text box has no file picker. Exercise the same queue with an asset as well.
    history.replaceState(null, '', '/agent');
    queueSuperAgentHandoff({ ...homeBriefHandoff(prompt, 'with-image'),
      attachments: [{ id: 'image', kind: 'asset', title: 'canyon.png', modality: 'image', versionId: 'v1' }] });
    await mountApp();
  } else {
    history.replaceState(null, '', '/explore');
    await mountApp();
    const input = host.querySelector<HTMLTextAreaElement>('.om-home-agent-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, prompt);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.om-home-agent-go')!.click());
    expect(input.value).toBe('');
  }
  const editor = () => host.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const send = () => host.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  await settle(() => Boolean(editor()));
  expect(location.pathname).toBe('/agent');
  expect(getPrivateSwrIdentity()).toBe(options.persisted ? 'user-1:ws-1' : null);
  expect(runtimeReady).toBe(!options.delayRuntime);
  expect(writes).toEqual([]);
  return {
    prompt, editor, send, writes,
    ready: () => act(async () => runtime.resolve()),
    fail: () => act(async () => summary.resolve(new Response(null, { status: 503 }))),
    succeed: (user = 'user-1') => act(async () => summary.resolve(signedIn(user))),
    async refresh(user: string | null, workspace = 'ws-1') {
      read = async () => user ? signedIn(user, workspace) : Response.json({ authenticated: false });
      await act(async () => { simulateBrowserEvent(window, new Event('motion:account-changed')); });
      expect(getPrivateSwrIdentity()).toBe(user ? `${user}:${workspace}` : null);
    },
    expectSinglePost() {
      expect(writes).toMatchObject([{ path: `${SUPER_AGENT_API}/chats`, body: { turn: { text: prompt } } }]);
      expect(headers[0].get('x-studio-draft-user-id')).toBe('user-1');
      expect(headers[0].get('x-studio-draft-workspace-id')).toBe('ws-1');
    },
  };
}

it.each(['before runtime', 'after runtime', 'with attachment'])('recovers a cold Home 503 for manual retry only (%s)', async timing => {
  const h = await coldHome({ delayRuntime: timing === 'before runtime', withAttachment: timing === 'with attachment' });
  expect(host.textContent).toContain(h.prompt);
  await h.fail();
  expect(host.textContent).not.toContain(h.prompt);
  await h.ready();
  await h.refresh('user-1');
  expect(h.writes).toEqual([]);
  expect(h.editor().textContent).toBe(h.prompt);
  if (timing === 'with attachment') expect(host.querySelector('.om-sa-motion-media-thumb[aria-label="canyon.png"]')).toBeTruthy();
  expect(h.send().disabled).toBe(false);
  await act(async () => h.send().click());
  h.expectSinglePost();
  if (timing === 'with attachment') expect(h.writes[0].body.turn).toMatchObject({ attachments: [{ id: 'image' }] });
});

it('keeps a returning user’s cold Home message visible and blocks duplicate creation during the first read', async () => {
  const h = await coldHome({ persisted: true });
  expect.soft(host.querySelector('.om-sa-home')).toBeNull();
  expect.soft(host.textContent).toContain(h.prompt);
  await typeInComposer(h.editor(), h.prompt);
  expect(h.editor().textContent).toBe(h.prompt);
  expect.soft(h.send().disabled).toBe(true);
  expect.soft(h.send().dataset.sending).toBe('true');
  await act(async () => h.send().click());
  expect(h.writes).toEqual([]);
  await h.succeed();
  await settle();
  h.expectSinglePost();
});

for (const phase of ['failed', 'pending']) {
  it.each(['account', 'workspace', 'sign-out'])('discards a ' + phase + ' cold Home message on %s', async change => {
    const h = await coldHome({ persisted: phase === 'pending' });
    if (phase === 'failed') {
      await h.fail();
      if (change !== 'sign-out') await h.refresh('user-1');
      expect(h.editor().textContent).toBe(change === 'sign-out' ? '' : h.prompt);
    } else expect(host.textContent).toContain(h.prompt);
    await h.refresh(change === 'account' ? 'user-2' : change === 'workspace' ? 'user-1' : null, change === 'workspace' ? 'ws-2' : 'ws-1');
    expect(host.textContent).not.toContain(h.prompt);
    if (phase === 'pending') await h.succeed();
    await h.refresh('user-1');
    expect(host.textContent).not.toContain(h.prompt);
    expect(h.editor().textContent).toBe('');
    await act(async () => h.send().click());
    expect(h.writes).toEqual([]);
  });
}

it.each(['first summary', 'refresh after 503'])('drops a cold Home message when the persisted user differs from the %s', async timing => {
  const h = await coldHome({ persisted: true });
  if (timing === 'first summary') await h.succeed('user-2');
  else {
    await h.fail();
    expect(host.textContent).not.toContain(h.prompt);
    await h.refresh('user-2');
  }
  expect(getPrivateSwrIdentity()).toBe('user-2:ws-1');
  expect(host.textContent).not.toContain(h.prompt);
  expect(h.writes).toEqual([]);
});

it('retires a failed cold Home draft when another tab changes the scope before verification', async () => {
  const h = await coldHome();
  await h.fail();
  expect(host.textContent).not.toContain(h.prompt);
  await act(async () => {
    const storageArea = safeLocalStorage()!;
    storageArea.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'user-2:ws-1');
    simulateBrowserEvent(window, new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, storageArea }));
  });
  expect(getPrivateSwrIdentity()).toBe('user-2:ws-1');
  expect(host.textContent).not.toContain(h.prompt);
  await h.refresh('user-2');
  expect(h.editor().textContent).toBe('');
  expect(h.writes).toEqual([]);
});

it.each(['/create/text-to-image', '/sound/music'].flatMap(path =>
  ['plain 503', 'AUTH_UNAVAILABLE', 'persistent 503', 'guest', 'popup off'].map(scenario => [path, scenario]),
))('recovers generation in place at %s (%s)', async (path, scenario) => {
  const popup = await import('../utils/hostedPopup');
  const hosted = scenario !== 'popup off';
  using _api = vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue(hosted ? 'https://accounts.example.test' : null);
  const guest = scenario === 'guest';
  setCloudAuthHint(guest ? 'guest' : 'authenticated');
  if (guest) stubGuestApi();
  else stubSignedInApi({ failures: 0 });
  const fallback = fetch;
  const firstRead = Promise.withResolvers<void>();
  let reads = 0;
  const writes: { prompt: string; modality: string; headers: Headers }[] = [];
  const models = [
    { id: 'opendesign:image', modelId: 'image', modality: 'image', mode: 'text-to-image' },
    { id: 'opendesign:elevenlabs-music-v2', modelId: 'elevenlabs-music-v2', modality: 'audio', mode: 'text-to-audio' },
  ].map(model => ({ ...model, label: model.modelId, provider: 'opendesign', source: 'live' }));
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const route = new URL(String(input), location.origin).pathname;
    if (route.endsWith('/account/summary') && !guest) {
      reads++;
      if (reads === 1) await firstRead.promise;
      if (reads === 1 || scenario === 'persistent 503') {
        return Response.json(scenario === 'AUTH_UNAVAILABLE' ? { code: scenario } : {}, { status: 503 });
      }
      return Response.json({ authenticated: true, user: { id: 'user-1' }, activeWorkspace: { id: 'ws-1' }, billing: { plan: 'plus' } });
    }
    if (route.endsWith('/models/catalog')) return Response.json({ models });
    if (route.endsWith('/models/status')) return Response.json({ providers: [{ id: 'opendesign', available: true, mediaEntitlement: 'included' }] });
    if (route.endsWith('/phase1/call')) {
      const args = JSON.parse(String(init?.body)).arguments;
      if (args.action === 'generate') {
        writes.push({ ...args, headers: new Headers(init?.headers) });
        return Response.json({ job: { ...args, id: CREATED, model: models.find(m => m.id === args.model), state: 'running' } });
      }
      return Response.json({ assets: [], jobs: [], total: 0, nextOffset: null });
    }
    return fallback(input, init);
  });
  history.replaceState(null, '', path);
  await mountApp();
  await act(async () => firstRead.resolve());
  const prompt = 'Late summer rain';
  const field = host.querySelector('textarea')!;
  const generate = () => host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  // The cloud header also retries account loading independently of the composer.
  if (!guest) expect([...host.querySelectorAll('.om-home-topnav-actions button')].filter(b => b.textContent?.trim() === 'Retry')).toHaveLength(1);
  const retries = () => [...host.querySelectorAll('[role="alert"] button')].filter(b => /^(Retry|Try again)$/.test(b.textContent!.trim()));
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, prompt);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(generate().disabled).toBe(hosted && !guest);
  expect(writes).toEqual([]);
  if (!guest) expect(reads).toBe(1);
  if (hosted && !guest) {
    expect(retries()).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/account|login status/i);
    await act(async () => retries()[0].click());
    await settle();
    expect(reads).toBe(2);
    expect(host.querySelector('textarea')).toBe(field);
    expect(field.value).toBe(prompt);
    expect(writes).toEqual([]);
    if (scenario === 'persistent 503') {
      expect(generate().disabled).toBe(true);
      expect(retries()).toHaveLength(1);
      expect(retries()[0].disabled).toBe(false);
      return;
    }
  }
  expect(retries()).toHaveLength(0);
  expect(generate().disabled).toBe(false);
  await act(async () => generate().click());
  if (guest) {
    await settle(() => Boolean(document.querySelector('dialog.om-embedded-auth[open]')));
    expect(document.querySelector('dialog.om-embedded-auth[open]')).toBeTruthy();
    expect(writes).toEqual([]);
    return;
  }
  await settle();
  expect(writes).toMatchObject([{ prompt, modality: path === '/sound/music' ? 'audio' : 'image' }]);
  expect(writes[0].headers.get('x-studio-draft-user-id')).toBe('user-1');
  expect(writes[0].headers.get('x-studio-draft-workspace-id')).toBe('ws-1');
});
