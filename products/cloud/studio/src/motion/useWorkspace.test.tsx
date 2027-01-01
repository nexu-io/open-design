// @vitest-environment happy-dom
import { apiUrl } from '../../../shared/api-paths';
import { studioApiFetch } from '../utils/studioApiFetch';
import { installMotionLane, simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { observeStudioSavedAt } from '../utils/studioSaveState';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { beginGuestRecoveryLogin, readAuthPendingDraft, saveAuthPendingDraft, clearAuthPendingDraft } from './authRecoveryStore';
import { safeLocalStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from './AccountSettings';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from './privateSession';
import { startAccountLogin } from './accountLogin';
import { beginPrivateOwnerVerification, setPrivateSwrIdentity } from './swrCache';
import { useWorkspace } from './useWorkspace';
import { notifyProjectActivity } from './workspaceRefresh';
import { I18nProvider, useI18n } from '../i18n/I18n';
import { languages, translate } from '../i18n/messages';

const first = '11111111-1111-1111-1111-111111111111';
const second = '22222222-2222-2222-2222-222222222222';
const status = { revision: 'a'.repeat(64), projectId: first, projectTitle: 'First', exportJob: null };
let workspace: ReturnType<typeof useWorkspace>;
let root: Root;
let container: HTMLDivElement;
let fetcher: ReturnType<typeof vi.fn>;
let navigate: ReturnType<typeof vi.spyOn>;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  history.replaceState(null, '', '/');
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  navigate = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  fetcher = vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(
    init?.method === 'POST' ? { ...status, projectId: second } : url.endsWith('/projects') ? { activeId: first, projects: [{ id: first, title: 'First' }] } : status,
  )));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function mount(wait: () => Promise<void>, projectId?: string, sessionId?: string, onNavigate?: (url: string, replace?: boolean) => void) {
  function Harness() { workspace = useWorkspace(wait, projectId, sessionId, onNavigate); return null; }
  await act(async () => root.render(<Harness />));
}
const writes = () => fetcher.mock.calls.filter(call => call[1]?.method === 'POST');

it('keeps drafts and mixed sessions in recent conversations but hides sessions with only trashed projects', async () => {
  const live = { id: first, title: 'Live' }, removed = { id: second, title: 'Removed', trashedAt: 10 };
  const other = { id: 'third', title: 'Also removed', trashedAt: 20 };
  const artifact = ({ id: projectId, title }: typeof live) => ({ id: projectId, projectId, title, kind: 'motion-project' });
  const sessions = [
    { id: 'mixed', title: 'Mixed', mode: 'motion', artifacts: [artifact(removed), artifact(live)], activeArtifactId: second },
    { id: 'hidden', title: 'Hidden', mode: 'motion', artifacts: [artifact(other)], activeArtifactId: other.id },
    { id: 'draft', title: 'Draft', mode: 'motion', artifacts: [] },
  ];
  let projects = [live, removed, other];
  fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects') ? { projects, sessions } : status));
  await mount(async () => {}, first, 'mixed');
  expect(workspace.sessions.map(session => session.id)).toEqual(['mixed', 'draft']);
  expect(workspace.session?.artifacts.map(item => item.projectId)).toEqual([first]);
  expect(workspace.session?.activeArtifactId).toBe(first);
  projects = [live, removed, { id: other.id, title: other.title, trashedAt: undefined }];
  await act(async () => workspace.retryConnection());
  expect(workspace.sessions.map(session => session.id)).toEqual(['mixed', 'hidden', 'draft']);
});

it('preserves the saved catalog order when project metadata changes', async () => {
  let projects = [
    { id: second, title: 'Second', createdAt: 200, openedAt: 200 },
    { id: first, title: 'First', createdAt: 200, openedAt: 100 },
    { id: 'project', title: 'Legacy project', openedAt: 9999 },
  ];
  fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects') ? { projects } : status));
  await mount(async () => {}, first);
  expect(workspace.projects.map(project => project.id)).toEqual([second, first, 'project']);
  projects = projects.map(project => ({ ...project, title: 'Renamed ' + project.title, openedAt: project.id === first ? 20000 : 1 }));
  await act(async () => workspace.retryConnection());
  expect(workspace.projects.map(project => project.id)).toEqual([second, first, 'project']);
  projects.unshift({ id: 'new', title: 'Newest', createdAt: 300, openedAt: 0 });
  await act(async () => workspace.retryConnection());
  expect(workspace.projects.map(project => project.id)).toEqual(['new', second, first, 'project']);
});

it('switches the default project label in all interface languages without saving or translating custom names', async () => {
  let locale: ReturnType<typeof useI18n>;
  let custom = false;
  fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects') ? {
    activeId: 'project', projects: [
      { id: 'project', title: 'OpenMotion 示例短片', titleKey: custom ? null : 'OpenMotion Sample Video' },
      { id: second, title: 'OpenMotion 示例短片' },
    ],
  } : { ...status, projectId: 'project' }));
  const wait = async () => {};
  function Harness() { locale = useI18n(); workspace = useWorkspace(wait, 'project'); return null; }
  await act(async () => root.render(<I18nProvider initialLocale="zh-CN"><Harness /></I18nProvider>));
  for (const { locale: language } of languages) {
    act(() => locale.setLocale(language));
    expect(workspace.projects[0].title).toBe(translate(language, 'OpenMotion Sample Video'));
    if (language !== 'en') expect(workspace.projects[0].title).not.toBe('OpenMotion Sample Video');
    expect(workspace.projects[1].title).toBe('OpenMotion 示例短片');
  }
  custom = true;
  await act(async () => workspace.retryConnection());
  act(() => locale.setLocale('en'));
  expect(workspace.projects[0].title).toBe('OpenMotion 示例短片');
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});

it('reconnects with read requests only and clears a recovered polling failure', async () => {
  const original = fetcher.getMockImplementation()!;
  fetcher.mockRejectedValue(new TypeError('Failed to fetch'));
  await mount(async () => {}, first);
  expect(workspace.errorSource).toBe('connection');
  expect(workspace.error).toBe('Failed to fetch');
  fetcher.mockImplementation(original);
  await act(async () => workspace.retryConnection());
  expect(workspace.error).toBe('');
  expect(workspace.checkingConnection).toBe(false);
  expect(writes()).toHaveLength(0);
  expect(navigate).not.toHaveBeenCalled();
});

it('does not erase a failed operation when a later connection check succeeds', async () => {
  await mount(async () => { throw new Error('Unsaved edit'); }, first);
  await act(() => workspace.create());
  await act(async () => workspace.retryConnection());
  expect(workspace.error).toBe('Unsaved edit');
  expect(workspace.errorSource).toBe('operation');
  expect(writes()).toHaveLength(0);
});

it('keeps connection state independent of operation errors and clearing them', async () => {
  vi.useFakeTimers();
  try {
    const original = fetcher.getMockImplementation()!;
    fetcher.mockRejectedValue(new TypeError('Failed to fetch'));
    await mount(async () => { throw new Error('Unsaved edit'); }, first);
    await act(async () => workspace.create());
    expect(workspace.errorSource).toBe('operation');
    expect(workspace.connectionError).toBe('Failed to fetch');
    act(() => workspace.clearError());
    expect(workspace.connectionError).toBe('Failed to fetch');
    await act(async () => workspace.create());
    fetcher.mockImplementation(original);
    await act(async () => vi.advanceTimersByTimeAsync(1800));
    expect(workspace.connectionError).toBe('');
    expect(workspace.error).toBe('Unsaved edit');
    expect(writes()).toHaveLength(0);
  } finally { vi.useRealTimers(); }
});

it('waits for saves, deduplicates rapid actions and opens the new project in a new document', async () => {
  let saved!: () => void;
  const pending = new Promise<void>(resolve => { saved = resolve; });
  await mount(() => pending, first);
  let operation!: Promise<boolean>;
  act(() => { operation = workspace.create(); });
  await act(async () => { await workspace.open('projects', second); });
  expect(writes()).toHaveLength(0);
  await act(async () => { saved(); await operation; });
  expect(writes()).toHaveLength(1);
  expect(writes()[0][0]).toBe(`/motion-api/projects?projectId=${first}`);
  expect(JSON.parse(writes()[0][1]!.body as string)).toEqual({ expectedRevision: status.revision, expectedProjectId: first });
  expect(navigate).toHaveBeenCalledWith(`/editor/${second}#project/${second}`);
});
it('save failures prevent creating, switching and leaving for home', async () => {
  await mount(async () => { throw new Error('Unsaved edit'); }, first);
  for (const action of [() => workspace.create(), () => workspace.open('projects', second), () => workspace.home()]) {
    await act(action);
    expect(workspace.busy).toBe(false);
    expect(workspace.error).toBe('Unsaved edit');
  }
  expect(writes()).toHaveLength(0);
  expect(navigate).not.toHaveBeenCalled();
});
it('a rejected switch stays in the original session and can be retried', async () => {
  await mount(async () => {}, first);
  fetcher.mockImplementation(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { error: 'Revision changed' } : status), { status: init?.method === 'POST' ? 409 : 200 }));
  await act(() => workspace.open('projects', second));
  expect(workspace.error).toBe('Revision changed');
  expect(workspace.busy).toBe(false);
  expect(navigate).not.toHaveBeenCalled();
});
it('home stays home when another client switches the active project', async () => {
  const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  await mount(async () => {});
  expect(workspace.status?.projectId).toBe(first);
  expect(replace).not.toHaveBeenCalled();
  await act(() => workspace.home());
  expect(navigate).toHaveBeenCalledWith('/');
  expect(writes()).toHaveLength(0);
});
it('an existing project page polls its own project without following another client', async () => {
  const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects')
    ? { activeId: second, projects: [{ id: first }, { id: second }] }
    : new URL(url, location.origin).searchParams.get('projectId') === first ? status : { ...status, projectId: second }));
  await mount(async () => {}, first, first);
  expect(workspace.status?.projectId).toBe(first);
  expect(replace).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.some(([url]) => url === `/motion-api/project/status?view=summary&projectId=${first}`)).toBe(true);
});
it('an empty conversation opens its own first artifact even when another project is globally active', async () => {
  history.replaceState(null, '', '/editor?session=conversation');
  const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects')
    ? { projects: [], sessions: [{ id: 'conversation', artifacts: [{ id: 'artifact-a', projectId: first }], activeArtifactId: 'artifact-a' }] }
    : { ...status, projectId: second }));
  await mount(async () => {}, undefined, 'conversation');
  expect(replace).toHaveBeenCalledWith(`/editor/${first}?session=conversation&openArtifact=1#project/${first}`);
});
it('keeps a home request after failure and clears it only once the project was created with that request', async () => {
  await mount(async () => {});
  localStorage.setItem('motion.home.draft.v1', 'Make a launch video');
  const original = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => init?.method === 'POST'
    ? new Response(JSON.stringify({ error: 'Creation failed' }), { status: 503 }) : original(url, init));
  await act(() => workspace.create('Make a launch video'));
  expect(localStorage.getItem('motion.home.draft.v1')).toBe('Make a launch video');
  expect(navigate).not.toHaveBeenCalled();
  fetcher.mockImplementation(original);
  await act(() => workspace.create('Make a launch video'));
  expect(JSON.parse(writes()[1][1]!.body as string).instruction).toBe('Make a launch video');
  expect(localStorage.getItem('motion.home.draft.v1')).toBeNull();
  expect(navigate).toHaveBeenCalledWith(`/editor/${second}#project/${second}`);
});
it.each([
  { cloud: false, endpoint: '/design-api/sessions' },
  { cloud: true, endpoint: '/motion-api/sessions' },
])('creates the conversation at $endpoint before generating an artifact and retains it when generation fails', async ({ cloud, endpoint }) => {
  setCachedCloudDisklessMode(cloud);
  onTestFinished(() => setCachedCloudDisklessMode(null));
  sessionStorage.removeItem('opendesign.session-error:new-session');
  await mount(async () => {});
  localStorage.setItem('motion.home.draft.v1', 'New film');
  const original = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === endpoint && init?.method === 'POST') return new Response(JSON.stringify({ sessionId: 'new-session' }));
    if (url.endsWith('/artifacts')) return new Response(JSON.stringify({ error: 'Generation failed' }), { status: 503 });
    return original(url, init);
  });
  await act(() => workspace.startSession('New film', 'product-promo'));
  expect(writes().map(call => call[0])).toEqual([endpoint, `${endpoint}/new-session/artifacts`]);
  expect(navigate).toHaveBeenCalledWith('/editor?session=new-session');
  expect(localStorage.getItem('motion.home.draft.v1')).toBeNull();
  expect(sessionStorage.getItem('opendesign.session-error:new-session')).toBe('Generation failed');
});
it('activates the viewer when an external Agent produces an artifact for an open empty conversation', async () => {
  history.replaceState(null, '', '/editor?session=conversation');
  const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  const original = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => url.endsWith('/projects') ? new Response(JSON.stringify({ projects: [], sessions: [{ id: 'conversation', artifacts: [{ id: 'artifact', projectId: first }] }] })) : original(url, init));
  await mount(async () => {}, undefined, 'conversation');
  expect(replace).toHaveBeenCalledWith(`/editor/${first}?session=conversation&openArtifact=1#project/${first}`);
});

it.each([
  '/explore?session=conversation',
  '/motion?session=conversation',
  '/settings/providers?session=conversation',
  '/settings/mcp?session=conversation',
  '/model-hub/gemini-4?session=conversation',
  '/models/custom%3Aprovider%2Fmodel?session=conversation',
  '/mcp-setup?session=conversation&host=codex',
  '/brand-kit/mine?session=conversation',
  '/skills/manim?session=conversation',
  '/studios/3d?session=conversation',
  '/studios/3d/text-to-video?session=conversation',
  '/studios/game?session=conversation&game=done',
  '/scenarios?session=conversation',
  '/scenarios/black-friday?session=conversation',
  '/assets?session=conversation',
  '/assets/asset-1?session=conversation',
  '/design/prototype?session=conversation',
  '/design/projects/d-1?session=conversation',
  '/cinema?session=conversation',
  '/cinema/text-to-video?session=conversation',
  '/sound?session=conversation',
  '/sound/sfx?session=conversation',
  '/audio/music?session=conversation',
  '/create/text-to-image?session=conversation',
])('keeps migrated standalone path %s open when a retained session gains an artifact', async standaloneHref => {
  history.replaceState(null, '', standaloneHref);
  const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  const onNavigate = vi.fn();
  const original = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => url.endsWith('/projects')
    ? new Response(JSON.stringify({ projects: [], sessions: [{ id: 'conversation', artifacts: [{ id: 'artifact', projectId: first }] }] }))
    : original(url, init));
  await mount(async () => {}, undefined, 'conversation', onNavigate);
  expect(replace).not.toHaveBeenCalled();
  expect(onNavigate).not.toHaveBeenCalled();
});

it('unlocks actions after an in-page switch and scopes subsequent polling to the next project', async () => {
  const onNavigate = vi.fn();
  await mount(async () => {}, first, first, onNavigate);
  await act(() => workspace.open('projects', second));
  expect(onNavigate).toHaveBeenCalledWith(`/editor/${second}#project/${second}`);
  expect(navigate).not.toHaveBeenCalled();
  expect(workspace.busy).toBe(false);
  fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects') ? { projects: [] } : { ...status, projectId: second }));
  await mount(async () => {}, second, second, onNavigate);
  expect(workspace.status?.projectId).toBe(second);
  expect(workspace.error).toBe('');
});

it.each([false, true])('guards browser history navigation before replacing the project (save failure=%s)', async failure => {
  const originalUrl = `/editor/${first}?session=${first}#project/${first}`;
  const targetUrl = `/editor/${second}?session=${second}#project/${second}`;
  history.replaceState(null, '', originalUrl);
  let finishSave!: () => void;
  const pending = new Promise<void>(resolve => { finishSave = resolve; });
  const onNavigate = vi.fn();
  await mount(async () => { await pending; if (failure) throw new Error('Unsaved edit'); }, first, first, onNavigate);
  await act(async () => {
    history.replaceState(null, '', targetUrl);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(onNavigate).not.toHaveBeenCalled();
  await act(async () => finishSave());
  if (failure) {
    expect(onNavigate).not.toHaveBeenCalled();
    expect(location.href).toBe(new URL(originalUrl, location.origin).href);
    expect(workspace.navigationError?.message).toBe('Unsaved edit');
  } else expect(onNavigate).toHaveBeenCalledWith(new URL(targetUrl, location.origin).href, true);
});

const countReads = () => ({
  status: fetcher.mock.calls.filter(([url]) => url.includes('/project/status?')).length,
  catalog: fetcher.mock.calls.filter(([url]) => url.endsWith('/projects')).length,
});
const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

it('discovers external projects within one minute without polling idle editor status', async () => {
  vi.useFakeTimers();
  try {
    await mount(async () => {}, first);
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => url.endsWith('/projects')
      ? Response.json({ projects: [{ id: first, title: 'First' }, { id: second, title: 'Created via MCP' }] })
      : original(url, init));
    await advance(60_000);
    expect(workspace.projects.map(project => project.id)).toEqual([first, second]);
    await advance(5000);
    expect(countReads()).toEqual({ status: 1, catalog: 2 });
    act(() => {
      observeStudioSavedAt(second, Date.now());
      observeStudioSavedAt(first, Date.now());
      observeStudioSavedAt(first, Date.now() + 1);
    });
    await advance(1800);
    expect(countReads()).toEqual({ status: 2, catalog: 2 });
  } finally { vi.useRealTimers(); }
});

it('pauses while hidden and coalesces foreground and online checks', async () => {
  vi.useFakeTimers();
  try {
    await mount(async () => {}, first);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(500);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    expect(countReads()).toEqual({ status: 1, catalog: 1 });
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(120_000);
    expect(countReads()).toEqual({ status: 1, catalog: 1 });
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(countReads()).toEqual({ status: 2, catalog: 2 });
  } finally { vi.useRealTimers(); }
});

it('refreshes only status for an active export and only the catalog for an empty session', async () => {
  vi.useFakeTimers();
  try {
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => url.includes('/project/status?')
      ? Response.json({ ...status, exportJob: { id: 'render', state: 'running' } }) : original(url, init));
    await mount(async () => {}, first);
    await advance(5400);
    expect(countReads()).toEqual({ status: 4, catalog: 1 });
    fetcher.mockImplementation(original);
    fetcher.mockClear();
    history.replaceState(null, '', '/editor?session=waiting-session');
    await mount(async () => {}, undefined, 'waiting-session');
    await advance(5400);
    expect(countReads()).toEqual({ status: 1, catalog: 4 });
  } finally { vi.useRealTimers(); }
});

it('waits for in-flight reads before reconciling a foreground event', async () => {
  vi.useFakeTimers();
  try {
    const original = fetcher.getMockImplementation()!;
    let finish!: () => void;
    fetcher.mockImplementation((url: string, init?: RequestInit) => url.includes('/project/status?')
      ? new Promise<Response>(resolve => { finish = () => resolve(Response.json(status)); })
      : original(url, init));
    await mount(async () => {}, first);
    window.dispatchEvent(new Event('online'));
    await advance(1000);
    expect(countReads()).toEqual({ status: 1, catalog: 2 });
    fetcher.mockImplementation(original);
    await act(async () => finish());
    await advance(0);
    expect(countReads()).toEqual({ status: 2, catalog: 2 });
  } finally { vi.useRealTimers(); }
});

it('backs off only the failing endpoint and restores its idle cadence after recovery', async () => {
  vi.useFakeTimers();
  try {
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/project/status?')) throw new TypeError('Disconnected');
      return original(url, init);
    });
    await mount(async () => {}, first);
    await advance(1800);
    await advance(3599);
    expect(countReads()).toEqual({ status: 2, catalog: 1 });
    expect(workspace.connectionError).toBe('Disconnected');
    fetcher.mockImplementation(original);
    await advance(1);
    expect(workspace.connectionError).toBe('');
    await advance(7200);
    expect(countReads()).toEqual({ status: 3, catalog: 1 });
  } finally { vi.useRealTimers(); }
});

it('reconciles matching render events and catches up both reads after project stream reconnection', async () => {
  vi.useFakeTimers();
  try {
    await mount(async () => {}, first);
    notifyProjectActivity(second, 'render-updated');
    await advance(1800);
    expect(countReads()).toEqual({ status: 1, catalog: 1 });
    notifyProjectActivity(first, 'render-updated');
    notifyProjectActivity(first, 'render-updated');
    await advance(1800);
    expect(countReads()).toEqual({ status: 2, catalog: 1 });
    notifyProjectActivity(first, 'reconnected');
    await advance(0);
    expect(countReads()).toEqual({ status: 3, catalog: 2 });
  } finally { vi.useRealTimers(); }
});

it('refreshes only the catalog when the server reports a workspace change', async () => {
  vi.useFakeTimers();
  try {
    await mount(async () => {}, first);
    notifyProjectActivity(first, 'catalog-changed');
    notifyProjectActivity(first, 'catalog-changed');
    await advance(0);
    expect(countReads()).toEqual({ status: 1, catalog: 2 });
  } finally { vi.useRealTimers(); }
});

it('reuses the workspace list across known projects and refreshes it on a catalog event', async () => {
  vi.useFakeTimers();
  try {
    const projects = [{ id: first, title: 'First' }, { id: second, title: 'Second' }];
    fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects')
      ? { activeId: first, projects }
      : { ...status, projectId: new URL(url, location.origin).searchParams.get('projectId') }));
    const wait = async () => {};
    function Editor({ id }: { id: string }) { workspace = useWorkspace(wait, id); return null; }
    for (const id of [first, second, first]) {
      await act(async () => root.render(<Editor id={id} />));
      expect(workspace.status?.projectId).toBe(id);
    }
    expect(countReads()).toEqual({ status: 3, catalog: 1 });
    notifyProjectActivity(first, 'catalog-changed');
    await advance(0);
    expect(countReads()).toEqual({ status: 3, catalog: 2 });
  } finally { vi.useRealTimers(); }
});

it('reconciles idle status even without a project stream and pauses reads while offline', async () => {
  vi.useFakeTimers();
  try {
    await mount(async () => {}, first);
    await advance(120_000);
    expect(countReads()).toEqual({ status: 2, catalog: 3 });
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await advance(120_000);
    expect(countReads()).toEqual({ status: 2, catalog: 3 });
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(countReads()).toEqual({ status: 3, catalog: 4 });
  } finally { vi.useRealTimers(); }
});

it('keeps finding artifacts for a long-idle empty conversation at a bounded slower cadence', async () => {
  vi.useFakeTimers();
  try {
    history.replaceState(null, '', '/editor?session=conversation');
    let artifacts: { id: string; projectId: string }[] = [];
    fetcher.mockImplementation(async (url: string) => Response.json(url.endsWith('/projects')
      ? { projects: [], sessions: [{ id: 'conversation', artifacts }] } : status));
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    await mount(async () => {}, undefined, 'conversation');
    await advance(31_000);
    const reads = countReads().catalog;
    await advance(14_000);
    expect(countReads().catalog).toBe(reads);
    artifacts = [{ id: 'artifact', projectId: first }];
    await advance(1000);
    expect(replace).toHaveBeenCalledWith(`/editor/${first}?session=conversation&openArtifact=1#project/${first}`);
  } finally { vi.useRealTimers(); }
});

it('falls back to unscoped status and reports a stale projectId on 404/400 when fallback is enabled', async () => {
  const staleId = '2b22bcca-8aca-45c4-808b-f7920af66a48';
  const onStaleProjectId = vi.fn();
  const seenUrls: string[] = [];
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    seenUrls.push(url);
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return Response.json({ activeId: first, projects: [{ id: first, title: 'First' }] });
    }
    if (parsed.pathname.endsWith('/project/status') && parsed.searchParams.get('projectId') === staleId) {
      return Response.json({ code: 'PROJECT_NOT_FOUND', error: 'Project was not found in this workspace.' }, { status: 404 });
    }
    if (init?.method === 'POST') return Response.json({ ...status, projectId: first });
    return Response.json(status);
  });
  function Harness() {
    workspace = useWorkspace(async () => {}, staleId, undefined, undefined, {
      allowUnscopedStatusFallback: true,
      onStaleProjectId,
    });
    return null;
  }
  await act(async () => root.render(<Harness />));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  expect(onStaleProjectId).toHaveBeenCalledWith(staleId);
  expect(workspace.status?.projectId).toBe(first);
  expect(workspace.connectionError).toBe('');
  expect(seenUrls).toContain(`/motion-api/project/status?view=summary&projectId=${staleId}`);
  expect(seenUrls).toContain('/motion-api/project/status?view=summary');

  seenUrls.length = 0;
  await act(() => workspace.open('projects', first));
  expect(seenUrls.some(url => url.includes(staleId))).toBe(false);
  expect(navigate).toHaveBeenCalledWith(`/editor/${first}#project/${first}`);
});

it('does not fall back on 404 status when editing an active project route', async () => {
  const staleId = '2b22bcca-8aca-45c4-808b-f7920af66a48';
  const onStaleProjectId = vi.fn();
  fetcher.mockImplementation(async (url: string) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects')) {
      return Response.json({ activeId: first, projects: [{ id: first, title: 'First' }] });
    }
    return Response.json({ code: 'PROJECT_NOT_FOUND', error: 'Project was not found in this workspace.' }, { status: 404 });
  });
  function Harness() {
    workspace = useWorkspace(async () => {}, staleId, undefined, undefined, {
      allowUnscopedStatusFallback: false,
      onStaleProjectId,
    });
    return null;
  }
  await act(async () => root.render(<Harness />));
  expect(onStaleProjectId).not.toHaveBeenCalled();
  expect(workspace.status).toBeNull();
  expect(workspace.connectionError).toContain('not found');
});

it('sends expectedTitle on project rename and refreshes the catalog on 409 conflict (OPEND-6425)', async () => {
  let serverTitle = 'Initial Title';
  const patchBodies: Record<string, unknown>[] = [];
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return Response.json({ activeId: first, projects: [{ id: first, title: serverTitle }] });
    }
    if (parsed.pathname.endsWith(`/projects/${first}`) && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { title: string; expectedTitle?: string };
      patchBodies.push(body);
      if (body.expectedTitle !== undefined && body.expectedTitle !== serverTitle) {
        return Response.json(
          { code: 'PROJECT_NAME_CONFLICT', error: `Project title changed from "${body.expectedTitle}" to "${serverTitle}".` },
          { status: 409 },
        );
      }
      serverTitle = body.title;
      return Response.json({ activeId: first, projects: [{ id: first, title: serverTitle }] });
    }
    return Response.json(status);
  });

  await mount(async () => {}, first);
  expect(workspace.projects[0]?.title).toBe('Initial Title');

  // Another window renames the project on the server while this window still holds "Initial Title".
  serverTitle = 'Cloud Title B';
  const onConflict = vi.fn();
  let ok = true;
  await act(async () => {
    ok = await workspace.rename(first, 'Local Title A', { onConflict });
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  expect(ok).toBe(false);
  expect(patchBodies[0]).toEqual({ title: 'Local Title A', expectedTitle: 'Initial Title' });
  expect(onConflict).toHaveBeenCalledTimes(1);
  expect(onConflict).toHaveBeenCalledWith(expect.objectContaining({
    projectId: first,
    localTitle: 'Local Title A',
    expectedTitle: 'Initial Title',
  }));
  expect(workspace.error).toBe('The project name changed. Reload it before renaming.');
  expect(workspace.projects[0]?.title).toBe('Cloud Title B');

  // A subsequent rename against the refreshed title succeeds.
  const secondConflict = vi.fn();
  await act(async () => {
    ok = await workspace.rename(first, 'Agreed Title C', { expectedTitle: 'Cloud Title B', onConflict: secondConflict });
  });
  expect(ok).toBe(true);
  expect(secondConflict).not.toHaveBeenCalled();
  expect(patchBodies[1]).toEqual({ title: 'Agreed Title C', expectedTitle: 'Cloud Title B' });
  expect(workspace.projects[0]?.title).toBe('Agreed Title C');
});

it('sends raw persisted expectedTitle when renaming a localized sample project', async () => {
  const patchBodies: Record<string, unknown>[] = [];
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return Response.json({
        activeId: 'project',
        projects: [{ id: 'project', title: 'OpenMotion Sample Video', titleKey: 'OpenMotion Sample Video' }],
      });
    }
    if (parsed.pathname.endsWith('/projects/project') && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      patchBodies.push(body);
      return Response.json({ activeId: 'project', projects: [{ id: 'project', title: String(body.title), titleKey: null }] });
    }
    return Response.json({ ...status, projectId: 'project' });
  });

  function LocalizedHarness() {
    workspace = useWorkspace(async () => {}, 'project');
    return null;
  }
  await act(async () => {
    root.render(<I18nProvider initialLocale="zh-CN"><LocalizedHarness /></I18nProvider>);
  });

  expect(workspace.projects[0]?.title).not.toBe('OpenMotion Sample Video');
  await act(async () => {
    await workspace.rename('project', 'My Film');
  });
  expect(patchBodies[0]).toEqual({ title: 'My Film', expectedTitle: 'OpenMotion Sample Video' });
});

it('polls status while activeAgentTurn is active, refreshes catalog on unlock, and handles PROJECT_AGENT_ACTIVE 409 (OPEND-6424)', async () => {
  vi.useFakeTimers();
  try {
    let activeAgentTurn: { chatId: string; state: 'running' | 'waiting' } | null = null;
    let serverTitle = 'V7 Motion';
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
      const parsed = new URL(url, location.origin);
      if (parsed.pathname.endsWith('/project/status')) {
        return Response.json({ ...status, projectTitle: serverTitle, activeAgentTurn });
      }
      if (parsed.pathname.endsWith('/projects') && !init?.method) {
        return Response.json({ activeId: first, projects: [{ id: first, title: serverTitle }] });
      }
      if (parsed.pathname.endsWith(`/projects/${first}`) && init?.method === 'PATCH') {
        if (activeAgentTurn) {
          return Response.json(
            { code: 'PROJECT_AGENT_ACTIVE', error: 'Super Agent is updating this project. Wait for the run to finish before renaming.', applied: false, activeAgentTurn },
            { status: 409 },
          );
        }
        const body = JSON.parse(String(init.body)) as { title: string; expectedTitle?: string };
        if (body.expectedTitle !== serverTitle) {
          return Response.json({ code: 'VERSION_CONFLICT', applied: false, details: { currentTitle: serverTitle } }, { status: 409 });
        }
        serverTitle = body.title;
        return Response.json({ activeId: first, projects: [{ id: first, title: serverTitle }] });
      }
      return Response.json(status);
    });

    await mount(async () => {}, first);
    expect(workspace.status?.activeAgentTurn).toBeNull();
    // The Agent starts in another window, before this window's next idle status poll.
    activeAgentTurn = { chatId: 'chat-1', state: 'running' };

    // Rename attempted while agent is active gets 409 PROJECT_AGENT_ACTIVE without invoking the rename-conflict chooser.
    const onConflict = vi.fn();
    const onAgentActive = vi.fn();
    let ok = true;
    await act(async () => {
      ok = await workspace.rename(first, 'Blocked Rename', { expectedTitle: 'V7 Motion', onConflict, suppressConflictError: true, onAgentActive });
    });
    expect(ok).toBe(false);
    expect(onConflict).not.toHaveBeenCalled();
    expect(onAgentActive).toHaveBeenCalledTimes(1);
    expect(workspace.error).toBe('Super Agent is updating this project. Wait for the run to finish before renaming.');

    await advance(0);
    expect(workspace.status?.activeAgentTurn).toEqual(activeAgentTurn);

    // Agent finishes (activeAgentTurn clears -> null) and updates title to V8 Motion; active polling detects unlock and refreshes catalog.
    activeAgentTurn = null;
    serverTitle = 'V8 Motion';
    await advance(1800);
    expect(workspace.status?.activeAgentTurn).toBeNull();
    // The immediate catalog refresh is scheduled from inside the status timer.
    await advance(1);
    expect(workspace.projects[0]?.title).toBe('V8 Motion');

    // A stale expected title after unlock is a real title conflict, not a soft lock.
    await act(async () => {
      ok = await workspace.rename(first, 'Local Draft', { expectedTitle: 'V7 Motion', onConflict, suppressConflictError: true, onAgentActive });
    });
    expect(ok).toBe(false);
    expect(onAgentActive).toHaveBeenCalledTimes(1);
    expect(onConflict).toHaveBeenCalledWith({ projectId: first, localTitle: 'Local Draft', cloudTitle: 'V8 Motion', expectedTitle: 'V7 Motion' });
    expect(workspace.error).toBe('');

    // Rename succeeds immediately after unlock.
    await act(async () => {
      ok = await workspace.rename(first, 'Unlocked Rename', { expectedTitle: 'V8 Motion' });
    });
    expect(ok).toBe(true);
    expect(workspace.projects[0]?.title).toBe('Unlocked Rename');
  } finally {
    vi.useRealTimers();
  }
});

it('forwards details.currentTitle from a 409 VERSION_CONFLICT response and respects suppressConflictError (LOCK-04)', async () => {
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return Response.json({ activeId: 'proj-1', projects: [{ id: 'proj-1', title: 'Initial V1' }] });
    }
    if (parsed.pathname.endsWith('/projects/proj-1') && init?.method === 'PATCH') {
      return Response.json(
        {
          code: 'VERSION_CONFLICT',
          error: 'Project title changed from "Initial V1" to "Cloud Title B".',
          applied: false,
          details: { currentTitle: 'Cloud Title B' },
        },
        { status: 409 },
      );
    }
    return Response.json({ ...status, projectId: 'proj-1' });
  });

  await mount(async () => {}, 'proj-1');
  const onConflict = vi.fn();
  let ok = true;
  await act(async () => {
    ok = await workspace.rename('proj-1', 'Local Title A', {
      expectedTitle: 'Initial V1',
      suppressConflictError: true,
      onConflict,
    });
  });

  expect(ok).toBe(false);
  expect(workspace.error).toBe('');
  expect(onConflict).toHaveBeenCalledWith({
    projectId: 'proj-1',
    localTitle: 'Local Title A',
    cloudTitle: 'Cloud Title B',
    expectedTitle: 'Initial V1',
  });
});

it('hands off blank creations after saving without creating projects in the old workspace', async () => {
  const assign = vi.fn();
  installMotionLane();
  vi.stubGlobal('location', Object.assign(new URL('https://game-ogsd.example.test/assets'), { assign }));
  const wait = vi.fn().mockRejectedValueOnce(new Error('Not saved')).mockResolvedValue(undefined);
  await mount(wait, first);
  await act(async () => { expect(await workspace.create()).toBe(false); });
  expect(assign).not.toHaveBeenCalled();
  await act(async () => { expect(await workspace.create()).toBe(true); });
  await act(async () => { expect(await workspace.startSession()).toBe(true); });
  expect(assign).toHaveBeenCalledTimes(2);
  expect(assign).toHaveBeenCalledWith('/motion?returnTo=%2Fassets');
  expect(writes()).toHaveLength(0);
  await act(async () => { await workspace.open('projects', second); });
  expect(writes()[0][0]).toContain('/projects/' + second + '/open');
});

it('recovers via cache-bypassing retry when GET /projects returns an empty 200 body', async () => {
  let projectCalls = 0;
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      projectCalls++;
      if (projectCalls === 1) {
        return new Response('', { status: 200 });
      }
      expect(init?.cache).toBe('no-store');
      return Response.json({ activeId: first, projects: [{ id: first, title: 'Recovered' }] });
    }
    return Response.json(status);
  });

  await mount(async () => {}, first);

  expect(projectCalls).toBe(2);
  expect(workspace.projects.map(project => project.id)).toEqual([first]);
  expect(workspace.projects[0]?.title).toBe('Recovered');
  expect(workspace.connectionError).toBe('');
});

it('does not crash useWorkspace when GET /projects repeatedly returns empty or incomplete 200 payloads', async () => {
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return new Response('', { status: 200 });
    }
    return Response.json(status);
  });

  await mount(async () => {}, first);

  expect(Array.isArray(workspace.projects)).toBe(true);
  expect(workspace.projects).toEqual([]);
  expect(workspace.connectionError).not.toBe('');

  // Even a valid JSON 200 object missing `projects` must degrade to a connection error instead of throwing in render.
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return Response.json({ ok: true });
    }
    return Response.json(status);
  });

  await act(async () => workspace.retryConnection());

  expect(Array.isArray(workspace.projects)).toBe(true);
  expect(workspace.projects).toEqual([]);
  expect(workspace.connectionError).not.toBe('');
});

it('preserves existing projects when a rename PATCH response omits the catalog projects array', async () => {
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.endsWith('/projects') && !init?.method) {
      return Response.json({ activeId: first, projects: [{ id: first, title: 'Initial' }] });
    }
    if (parsed.pathname.endsWith(`/projects/${first}`) && init?.method === 'PATCH') {
      return Response.json({ ok: true });
    }
    return Response.json(status);
  });

  await mount(async () => {}, first);
  expect(workspace.projects.map(project => project.id)).toEqual([first]);

  let ok = false;
  await act(async () => {
    ok = await workspace.rename(first, 'Renamed');
  });

  expect(ok).toBe(true);
  expect(Array.isArray(workspace.projects)).toBe(true);
  expect(workspace.projects.map(project => project.id)).toEqual([first]);
});

it.each(['pending', 'switch', 'replacement'])('rechecks the session draft after delayed saves (%s)', async state => {
  setPrivateSwrIdentity({ userId: 'first' });
  onTestFinished(() => { setPrivateSwrIdentity(null); clearAuthPendingDraft(); });
  const saves = Promise.withResolvers<void>();
  await mount(() => saves.promise);
  const draft = saveAuthPendingDraft({ action: 'start_session', instruction: 'unsent' });
  await act(async () => {
    const creating = workspace.startSession(draft.instruction, undefined, 'motion', draft.idempotencyKey);
    if (state === 'replacement') saveAuthPendingDraft({ action: 'start_session', instruction: 'new' });
    else beginPrivateOwnerVerification();
    if (state === 'switch') setPrivateSwrIdentity({ userId: 'second' });
    saves.resolve();
    await creating;
  });
  expect(writes()).toHaveLength(0);
});

it.each([200, 401])('does not clear or replace a newer draft after an old session response (%s)', async statusCode => {
  const response = Promise.withResolvers<Response>();
  const sent = Promise.withResolvers<void>();
  await mount(async () => {});
  onTestFinished(() => clearAuthPendingDraft());
  fetcher.mockImplementationOnce(() => { sent.resolve(); return response.promise; });
  await act(async () => {
    const creating = workspace.startSession('old');
    await sent.promise;
    saveAuthPendingDraft({ action: 'start_session', instruction: 'new' });
    response.resolve(Response.json(statusCode === 401 ? { errorCode: 'auth_required' } : { sessionId: 'old' }, { status: statusCode }));
    await creating;
  });
  expect(readAuthPendingDraft()?.instruction).toBe('new');
  expect(navigate).not.toHaveBeenCalled();
});

it('ignores an in-flight 401 during verification without losing the original draft', async () => {
  const owner = { userId: 'first', workspaceId: 'original' };
  setPrivateSwrIdentity(owner);
  onTestFinished(() => { setPrivateSwrIdentity(null); clearAuthPendingDraft(); });
  await mount(async () => {});
  const draft = saveAuthPendingDraft({ action: 'start_session', instruction: 'unsent' });
  fetcher.mockImplementationOnce(async () => {
    beginPrivateOwnerVerification();
    return Response.json({ errorCode: 'auth_required' }, { status: 401 });
  });
  await act(async () => { await workspace.startSession(draft.instruction); });
  expect(writes()).toHaveLength(1);
  expect(readAuthPendingDraft()).toBeNull();
  setPrivateSwrIdentity(owner);
  expect(readAuthPendingDraft()).toEqual(draft);
});

it.each(['same owner', 'different user', 'different workspace', 'guest', 'guest with draft', 'guest remote', 'guest missed logout', 'project', 'project status'])(
  'recovers the current request after its own 401 only for its owner (%s)', async scenario => {
    const owner = { userId: 'original', workspaceId: 'known' };
    const guest = scenario.startsWith('guest');
    setPrivateSwrIdentity(guest ? null : owner);
    onTestFinished(() => { setPrivateSwrIdentity(null); clearAuthPendingDraft(); });
    await mount(async () => {});
    const instruction = 'Unsent launch brief';
    const project = scenario.startsWith('project');
    const requestId = guest && scenario !== 'guest with draft' ? undefined : 'original-request';
    if (!project && requestId) saveAuthPendingDraft({ action: 'start_session', instruction, idempotencyKey: requestId });
    const original = fetcher.getMockImplementation()!;
    const statusDenied = scenario === 'project status';
    const denied = () => Response.json({ errorCode: 'auth_required' }, { status: 401 });
    if (statusDenied) fetcher.mockImplementationOnce(async () => denied());
    else fetcher.mockImplementation(async (url: string, init?: RequestInit) => init?.method === 'POST' ? denied() : original(url, init));
    await act(async () => {
      const result = project ? await workspace.create(instruction, requestId) : await workspace.startSession(instruction);
      expect(result).toBe(false);
    });
    expect(writes()).toHaveLength(statusDenied ? 0 : 1);
    const sent = statusDenied ? { requestId } : JSON.parse(writes()[0][1]!.body as string);
    if (!guest) expect(readAuthPendingDraft()).toBeNull();
    if (guest && scenario !== 'guest remote') {
      setCachedCloudDisklessMode(true);
      onTestFinished(() => { setCachedCloudDisklessMode(null); });
      await act(async () => { await startAccountLogin({ hookId: 'header_signin', entryId: 'login' }); });
      expect(navigate).toHaveBeenCalledOnce();
    }
    if (scenario === 'guest missed logout') safeLocalStorage()!.setItem(STUDIO_LOGOUT_REVISION, 'missed');
    if (scenario === 'guest remote') {
      safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'other:known');
      await act(async () => { simulateBrowserEvent(window, new StorageEvent('storage', {
        key: PRIVATE_SCOPE_STORAGE_KEY, newValue: 'other:known', storageArea: safeLocalStorage(),
      })); });
    }
    const next = ['different user', 'guest missed logout', 'guest remote'].includes(scenario) ? { ...owner, userId: 'other' }
      : scenario === 'different workspace' ? { ...owner, workspaceId: 'other' } : owner;
    await act(async () => { setPrivateSwrIdentity(next); });
    if (next !== owner) {
      expect(readAuthPendingDraft()).toBeNull();
      expect(writes()).toHaveLength(statusDenied ? 0 : 1);
      return;
    }
    expect(readAuthPendingDraft()).toMatchObject({
      instruction, idempotencyKey: project ? sent.requestId : sent.id, action: project ? 'create_project' : 'start_session',
    });
    expect(readAuthPendingDraft()?.autoResume).not.toBe(true);
  },
);

it.each(['expired', 'unavailable', 'superseded', 'hidden', 'replacement', 'conflict'])(
  'never replays a submission while the tab checks the session (%s)', async mode => {
    setCachedCloudDisklessMode(true);
    const dispose = installPrivateSession(acceptVerifiedSession);
    onTestFinished(() => {
      dispose();
      resetAccountSummaryCacheForTest();
      setPrivateSwrIdentity(null);
      clearAuthPendingDraft();
      setCachedCloudDisklessMode(null);
    });
    const account = (id: string) => Response.json({ authenticated: true, user: { id }, activeWorkspace: { id: 'one' } });
    const expired = () => Response.json({ errorCode: 'auth_required', sessionExpired: true }, { status: 401 });
    fetcher.mockResolvedValueOnce(account('first'));
    await studioApiFetch(apiUrl('account/summary'));
    await mount(async () => {});
    if (mode === 'hidden') vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const probe = Promise.withResolvers<Response>();
    const replaced = mode === 'replacement' || mode === 'conflict';
    fetcher.mockResolvedValueOnce(mode === 'conflict'
      ? Response.json({ errorCode: 'studio_owner_changed' }, { status: 409 }) : expired())
      .mockReturnValueOnce(mode === 'expired' ? Promise.resolve(expired()) : probe.promise);
    await act(async () => {
      const submission = workspace.startSession('Unsent film');
      if (mode !== 'expired') {
        await vi.waitFor(() => expect(readPrivateView().masked).toBe(true));
        expect(fetcher.mock.calls.some(([url]) => url === '/auth/me')).toBe(true);
        if (mode === 'superseded') {
          fetcher.mockResolvedValueOnce(expired());
          verifyPrivateSession(true);
        }
        probe.resolve(mode === 'unavailable' ? new Response(null, { status: 503 }) : replaced ? account('other') : expired());
      }
      expect(await submission).toBe(false);
    });
    if (!replaced && mode !== 'unavailable') await vi.waitFor(() => expect(readPrivateView().guest).toBe(true));
    expect(readAuthPendingDraft()).toBeNull();
    fetcher.mockResolvedValueOnce(account('first'));
    await act(async () => { await studioApiFetch(apiUrl('account/summary')); });
    if (replaced) expect(readAuthPendingDraft()).toBeNull();
    else {
      expect(readAuthPendingDraft()).toMatchObject({ instruction: 'Unsent film', action: 'start_session' });
      expect(readAuthPendingDraft()?.autoResume).not.toBe(true);
    }
    expect(writes()).toHaveLength(1);
  },
);

it.each(['project', 'session', 'artifact', 'first artifact'])('keeps the %s target if the status check expires before the write', async kind => {
  const owner = { userId: 'original', workspaceId: 'known' };
  setPrivateSwrIdentity(owner);
  onTestFinished(() => { setPrivateSwrIdentity(null); clearAuthPendingDraft(); });
  await mount(async () => {}, first);
  if (kind === 'first artifact') fetcher.mockResolvedValueOnce(Response.json({ sessionId: 'created' }));
  fetcher.mockResolvedValueOnce(Response.json({ errorCode: 'auth_required' }, { status: 401 }));
  await act(async () => {
    if (kind === 'project') await workspace.open('projects', second);
    else if (kind === 'session') await workspace.openSession('target');
    else if (kind === 'artifact') await workspace.createArtifact('target');
    else await workspace.startSession('Brief', 'template', 'motion', 'request');
  });
  expect(writes()).toHaveLength(kind === 'first artifact' ? 1 : 0);
  expect(readAuthPendingDraft()).toBeNull();
  await act(async () => { setPrivateSwrIdentity(owner); });
  const draft = readAuthPendingDraft();
  if (kind === 'project') expect(draft).toMatchObject({ action: 'open_editor', projectId: second });
  else if (kind === 'first artifact') expect(draft).toMatchObject({ action: 'create_artifact', sessionId: 'created', templateId: 'template', idempotencyKey: 'request' });
  else {
    expect(draft).toMatchObject({ action: kind === 'session' ? 'open_editor' : 'create_artifact', sessionId: 'target' });
    expect(draft?.projectId).toBeUndefined();
  }
});

it('never hands a private target without a verified scope to the next guest login', async () => {
  setPrivateSwrIdentity(null);
  onTestFinished(() => { setPrivateSwrIdentity(null); clearAuthPendingDraft(); });
  await mount(async () => {});
  fetcher.mockResolvedValueOnce(Response.json({ errorCode: 'auth_required', sessionExpired: true }, { status: 401 }));
  await act(async () => { await workspace.openSession('private-session', second); });
  expect(beginGuestRecoveryLogin()).toBe(false);
  await act(async () => { setPrivateSwrIdentity({ userId: 'other', workspaceId: 'known' }); });
  expect(readAuthPendingDraft()).toBeNull();
});
