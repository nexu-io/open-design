// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrowserApp } from '../../../src/App';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

const mount = () => render(<I18nProvider initial="en"><BrowserApp /></I18nProvider>);
function setup(projects?: (workspace: string) => Promise<Response>, teamName = 'Team') {
  history.replaceState(null, '', '/projects');
  const context = (id: string) => ({
    ...workspaceContextFixture({ workspaceId: id, workspaceMemberId: 'member-' + id, workspaceName: id === 'Team' ? teamName : id,
      workspaceType: id === 'Team' ? 'team' : 'personal', workspaceSettingsUrl: 'https://console.test/settings?workspaceId=' + id }),
    authFlow: 'browser_oidc', role: 'owner', permissions: { canInviteMembers: true, canManageMembers: true },
  });
  const state = { revision: 'one', authenticated: true, active: 'Personal', items: ['Personal', 'Team'], stale: false };
  const send = vi.fn(async (path: string, init: RequestInit = {}) => {
    const url = new URL(path, location.origin);
    const headers = new Headers(init.headers);
    if (url.pathname === '/auth/session') return Response.json({ authenticated: state.authenticated, mode: 'oidc', credentialRevision: state.revision });
    if (url.pathname === '/api/workspace/directory') return Response.json({ items: state.items.map(context), activeWorkspaceId: state.active });
    if (url.pathname === '/api/workspace/active' && init.method === 'PUT') {
      const { workspaceId, workspaceMemberId, expectedCredentialRevision } = JSON.parse(String(init.body));
      if (expectedCredentialRevision !== state.revision) return Response.json({}, { status: 409 });
      if (state.stale || !state.items.includes(workspaceId) || workspaceMemberId !== 'member-' + workspaceId) {
        return Response.json({}, { status: 403 });
      }
      state.active = workspaceId;
      return Response.json({ activeWorkspaceId: workspaceId, context: context(workspaceId) });
    }
    if (url.pathname === '/api/workspace/context') {
      const id = headers.get('x-od-workspace-id') ?? state.active;
      if (!state.items.includes(id)) return Response.json({}, { status: 403 });
      return Response.json({ context: { ...context(id), ...(state.stale && id === 'Team' && { workspaceMemberId: 'other' }) } });
    }
    if (url.pathname.startsWith('/api/design/projects/p')) {
      const ws = headers.get('x-od-workspace-id') ?? url.searchParams.get('workspaceId') ?? 'Personal';
      if (!state.items.includes(ws)) {
        return Response.json({ error: { code: 'WORKSPACE_FORBIDDEN', message: 'Removed' } }, { status: 403 });
      }
      if (url.pathname.endsWith('/comments')) return Response.json([]);
      if (url.pathname.endsWith('/file')) return new Response('existing draft');
      return Response.json({ projectId: 'p', workspaceId: ws, projectMode: 'editable',
        capabilities: { canWrite: true, canComment: false }, currentVersionId: 'v1',
        headRevision: '1', title: 'Editor', filesManifest: [{ path: 'notes.txt', contentType: 'text/plain' }] });
    }
    if (url.pathname === '/api/design/templates') return Response.json([]);
    if (url.pathname.endsWith('/projects')) {
      const workspace = headers.get('x-od-workspace-id')!;
      return projects ? projects(workspace) : Response.json([{ projectId: 'p', title: workspace + ' project' }]);
    }
    if (url.pathname === '/api/integrations/vela/logout') { state.authenticated = false; return Response.json({ ok: true }); }
    throw Error('Unexpected request ' + path);
  });
  vi.stubGlobal('fetch', send);
  return { state, send };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); });
const switcher = () => screen.getByRole('button', { name: /^Workspaces ·/ });
async function findProject(title: string) {
  // A verified switch remounts the whole landing page. Wait for the target
  // identity before selecting its tab, even if the old grid is still visible.
  if (title === 'Team project') await screen.findByRole('button', { name: /^Workspaces · Team/ });
  if (title === 'Personal project') await screen.findByRole('button', { name: 'Workspaces · Personal' });
  const tab = await screen.findByRole('button', { name: /My designs/ });
  if (tab.getAttribute('aria-pressed') !== 'true') fireEvent.click(tab);
  return screen.findByText(title);
}
async function openSwitcher() {
  await waitFor(() => expect((switcher() as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(switcher());
}
async function switchTeam() {
  await openSwitcher();
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Team' }));
}

it('persists only explicit switches and keeps an existing tab pinned across remounts', async () => {
  const { state, send } = setup();
  const view = mount();
  await findProject('Personal project');
  await switchTeam();
  await findProject('Team project');
  expect(screen.getByRole('button', { name: 'Members' })).toBeTruthy();
  expect(state.active).toBe('Team');
  state.active = 'Personal'; // Another tab changed the session default.
  view.unmount();
  mount();
  await findProject('Team project');
  expect(send.mock.calls.filter(([url]) => url.endsWith('/workspace/active'))).toHaveLength(1);
  expect(state.active).toBe('Personal');
  const headers = new Headers(send.mock.calls.find(([url]) => url.endsWith('/Team/projects'))?.[1]?.headers);
  expect(headers.get('x-od-workspace-member-id')).toBe('member-Team');
});

it('refreshes the directory on return from AMR without importing another tab’s default', async () => {
  const { state, send } = setup();
  state.items = ['Personal'];
  mount();
  await openSwitcher();
  await screen.findByRole('menuitemradio', { name: 'Personal', checked: true });
  const create = screen.getByRole('menuitem', { name: 'New workspace' }) as HTMLAnchorElement;
  expect(create.href).toBe('https://console.test/dashboard?workspaceId=Personal&workspace=create');
  expect(create.target).toBe('_blank');
  state.active = 'Team';
  state.items.push('Team');
  fireEvent(window, new Event('pageshow'));
  await screen.findByRole('menuitemradio', { name: 'Team' });
  expect(screen.getByRole('menuitemradio', { name: 'Personal', checked: true })).toBeTruthy();
  expect(send.mock.calls.some(([url]) => url.endsWith('/Team/projects'))).toBe(false);
});

it('refreshes only the verified tab list once on return, including arrivals and departures', async () => {
  let titles = ['Moved away'];
  const { state, send } = setup(async () => Response.json(titles.map(title => ({ title, projectId: title }))));
  mount();
  await findProject('Moved away');
  state.active = 'Team';
  titles = ['Moved here'];
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
  expect(screen.getByText('Moved away')).toBeTruthy();
  hidden.mockReturnValue(false);
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('focus'));
    fireEvent(window, new Event('pageshow'));
  });
  await findProject('Moved here');
  expect(screen.queryByText('Moved away')).toBeNull();
  expect(send.mock.calls.filter(([url]) => url.endsWith('/Personal/projects'))).toHaveLength(2);
  expect(send.mock.calls.some(([url]) => url.endsWith('/Team/projects'))).toBe(false);
  expect(send.mock.calls.filter(([url]) => url.endsWith('/templates'))).toHaveLength(1);
  titles = [];
  await act(async () => { fireEvent(window, new Event('focus')); });
  await waitFor(() => expect(screen.queryByText('Moved here')).toBeNull());
});

it('ignores a late project list after a newer foreground check or a workspace switch', async () => {
  const pending: ((response: Response) => void)[] = [];
  let pause = false;
  setup(async workspace => pause && workspace === 'Personal'
    ? new Promise<Response>(resolve => pending.push(resolve))
    : Response.json([{ projectId: 'p', title: workspace + ' project' }]));
  mount();
  await findProject('Personal project');
  pause = true;
  await act(async () => { fireEvent(window, new Event('focus')); });
  await waitFor(() => expect(pending).toHaveLength(1));
  pause = false;
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
  await act(async () => { pending[0]!(Response.json([{ projectId: 'old', title: 'Stale' }])); });
  expect(screen.getByText('Personal project')).toBeTruthy();
  pause = true;
  await act(async () => { fireEvent(window, new Event('pageshow')); });
  await waitFor(() => expect(pending).toHaveLength(2));
  await switchTeam();
  await findProject('Team project');
  await act(async () => { pending[1]!(Response.json([{ projectId: 'old', title: 'Stale' }])); });
  expect(screen.queryByText('Stale')).toBeNull();
  expect(screen.getByText('Team project')).toBeTruthy();
});

it('clears denied cards without looping when the membership still verifies', async () => {
  let denied = false;
  const { send } = setup(async () => denied
    ? Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 })
    : Response.json([{ projectId: 'p', title: 'Private project' }]));
  mount();
  await findProject('Private project');
  denied = true;
  await act(async () => { fireEvent(window, new Event('focus')); });
  await screen.findByRole('alert');
  expect(screen.queryByText('Private project')).toBeNull();
  expect(send.mock.calls.filter(([url]) => url.endsWith('/Personal/projects'))).toHaveLength(3);
  denied = false;
  await act(async () => { fireEvent(window, new Event('focus')); });
  await findProject('Private project');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('rejects replacement membership instead of showing that workspace', async () => {
  const { state, send } = setup();
  mount();
  await findProject('Personal project');
  state.stale = true;
  await switchTeam();
  await screen.findByRole('alert');
  expect(screen.getByText('Personal project')).toBeTruthy();
  expect(send.mock.calls.some(([url]) => url.endsWith('/Team/projects'))).toBe(false);
});

it('recovers a removed team to a verified personal workspace', async () => {
  const { state } = setup();
  mount();
  await switchTeam();
  await findProject('Team project');
  state.items = ['Personal'];
  fireEvent(window, new Event('focus'));
  await findProject('Personal project');
  expect(screen.queryByText('Team project')).toBeNull();
});

it('clears only cloud session state on sign-out and revalidates on sign-in', async () => {
  const { state, send } = setup();
  mount();
  await switchTeam();
  await findProject('Team project');
  sessionStorage.setItem('od.pilot.v1:old', 'old');
  sessionStorage.setItem('od.pilot.init.v1:old', 'brief');
  sessionStorage.setItem('unrelated', 'keep');
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByRole('link', { name: 'Sign in' });
  expect(send).toHaveBeenCalledWith('/api/integrations/vela/logout', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ expectedCredentialRevision: 'one' }),
  }));
  expect(Object.keys(sessionStorage)).toEqual(['unrelated']);
  state.revision = 'two';
  state.active = 'Personal';
  state.authenticated = true;
  fireEvent(window, new Event('focus'));
  await findProject('Personal project');
  expect(screen.queryByText('Team project')).toBeNull();
});

it('drops the previous session selection after an account change, even on reload', async () => {
  const { state } = setup();
  const previous = mount();
  await switchTeam();
  await findProject('Team project');
  previous.unmount();
  state.active = 'Personal';
  state.revision = 'two';
  sessionStorage.setItem('od.pilot.v1:old', 'old');
  mount();
  await findProject('Personal project');
  expect(sessionStorage.getItem('od.pilot.v1:old')).toBeNull();
  fireEvent(window, new StorageEvent('storage', { key: 'od.cloud.logout.v1', newValue: 'one' }));
  expect(screen.getByText('Personal project')).toBeTruthy();
  fireEvent(window, new StorageEvent('storage', { key: 'od.cloud.logout.v1', newValue: 'two' }));
  await screen.findByRole('link', { name: 'Sign in' });
});

it('never lets a late switch reopen content after sign-out in another tab', async () => {
  const { send } = setup();
  mount();
  await findProject('Personal project');
  let respond!: (response: Response) => void;
  send.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
  await switchTeam();
  await waitFor(() => expect(respond).toBeDefined());
  fireEvent(window, new StorageEvent('storage', { key: 'od.cloud.logout.v1', newValue: 'one' }));
  await screen.findByRole('link', { name: 'Sign in' });
  await act(async () => {
    respond(Response.json({ context: workspaceContextFixture({ workspaceId: 'Team', workspaceMemberId: 'member-Team' }) }));
  });
  expect(screen.queryByText('Team project')).toBeNull();
  expect(sessionStorage.getItem('od.cloud.workspace.v1')).toBeNull();
});


it('revalidates an editor without discarding a dirty draft or bypassing the back guard', async () => {
  const { state, send } = setup();
  mount();
  fireEvent.click(await findProject('Personal project'));
  fireEvent.change(await screen.findByDisplayValue('existing draft'), { target: { value: 'unsaved' } });
  state.active = 'Team';
  await act(async () => { fireEvent(window, new Event('focus')); });
  expect(screen.getByDisplayValue('unsaved')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Workspaces ·/ })).toBeNull();
  expect(send.mock.calls.filter(([url]) => url.endsWith('/Personal/projects'))).toHaveLength(1);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Back to projects' }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(screen.getByDisplayValue('unsaved')).toBeTruthy();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back to projects' }));
  await findProject('Personal project');
  await switchTeam();
  await findProject('Team project');
});

it('keeps a dirty draft read-only after team removal on focus and recovers to personal when leaving', async () => {
  const { state } = setup();
  mount();
  await switchTeam();
  fireEvent.click(await findProject('Team project'));
  const textarea = await screen.findByDisplayValue('existing draft') as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: 'unsaved team work' } });
  state.items = ['Personal'];
  await act(async () => { fireEvent(window, new Event('focus')); });
  const banner = await screen.findByTestId('cloud-access-revoked-banner');
  expect(banner.textContent).toContain('revoked');
  expect(textarea.value).toBe('unsaved team work');
  expect(textarea.readOnly).toBe(true);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(sessionStorage.getItem('od.cloud.workspace.v1')).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getAllByRole('button', { name: 'Back to projects' })[0]!);
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  await findProject('Personal project');
  expect(screen.queryByText('Team project')).toBeNull();
});

it('still unmounts a dirty draft immediately when signed out in another tab', async () => {
  const { state } = setup();
  mount();
  await switchTeam();
  fireEvent.click(await findProject('Team project'));
  const textarea = await screen.findByDisplayValue('existing draft') as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: 'secret draft' } });
  state.authenticated = false;
  fireEvent(window, new StorageEvent('storage', { key: 'od.cloud.logout.v1', newValue: 'one' }));
  await screen.findByRole('link', { name: 'Sign in' });
  expect(screen.queryByDisplayValue('secret draft')).toBeNull();
});

it('shows loading instead of flashing a file-missing alert while recovering a clean revoked editor to personal', async () => {
  const { state, send } = setup();
  mount();
  await switchTeam();
  fireEvent.click(await findProject('Team project'));
  await screen.findByDisplayValue('existing draft');
  state.items = ['Personal'];
  let releaseDirectory!: () => void;
  const baseFetch = send.getMockImplementation()!;
  send.mockImplementation(async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname === '/api/workspace/directory') {
      await new Promise<void>(resolve => { releaseDirectory = resolve; });
    }
    if (url.pathname.startsWith('/api/design/projects/p') && (new Headers(init?.headers).get('x-od-workspace-id') === 'Personal')) {
      return Response.json({ error: { code: 'PROJECT_NOT_FOUND', message: 'Not found' } }, { status: 404 });
    }
    return baseFetch(path, init);
  });
  await act(async () => { fireEvent(window, new Event('focus')); });
  await waitFor(() => expect(releaseDirectory).toBeDefined());
  expect(screen.queryByDisplayValue('existing draft')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Loading…')).toBeTruthy();
  await act(async () => { releaseDirectory(); });
  const denied = await screen.findByTestId('cloud-access-denied-view');
  expect(denied.textContent).toContain('revoked');
  fireEvent.click(screen.getByRole('button', { name: 'Back to projects' }));
  await findProject('Personal project');
});

it.each([
  'Team-Plus（Test）（US$110.00））',
  'Team-Plus（Test）（（US$110.00））',
])('corrects %s in the directory and selected option while retaining the workspace ID', async (name) => {
  setup(undefined, name);
  mount();
  const label = 'Team-Plus（Test）（US$110.00）';
  await openSwitcher();
  const option = await screen.findByRole('menuitemradio', { name: label });
  fireEvent.click(option);
  await findProject('Team project');
  expect(switcher().textContent).toBe(label);
});
