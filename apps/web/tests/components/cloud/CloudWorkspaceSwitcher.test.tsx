// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrowserApp } from '../../../src/App';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

const mount = () => render(<I18nProvider initial="en"><BrowserApp /></I18nProvider>);
function setup() {
  history.replaceState(null, '', '/projects');
  const context = (id: string) => ({
    ...workspaceContextFixture({ workspaceId: id, workspaceMemberId: 'member-' + id, workspaceName: id,
      workspaceType: id === 'Team' ? 'team' : 'personal', workspaceSettingsUrl: 'https://console.test/settings?workspaceId=' + id }),
    authFlow: 'browser_oidc', role: 'owner', permissions: { canInviteMembers: true, canManageMembers: true },
  });
  const state = { revision: 'one', authenticated: true, active: 'Personal', items: ['Personal', 'Team'], stale: false };
  const send = vi.fn(async (path: string, init: RequestInit = {}) => {
    const url = new URL(path, location.origin);
    const headers = new Headers(init.headers);
    if (url.pathname === '/auth/session') return Response.json({ authenticated: state.authenticated, mode: 'oidc', credentialRevision: state.revision });
    if (url.pathname === '/api/workspace/directory') return Response.json({ items: state.items.map(context), activeWorkspaceId: state.active });
    if (url.pathname === '/api/workspace/context') {
      const id = headers.get('x-od-workspace-id') ?? state.active;
      if (!state.items.includes(id)) return Response.json({}, { status: 403 });
      return Response.json({ context: { ...context(id), ...(state.stale && id === 'Team' && { workspaceMemberId: 'other' }) } });
    }
    if (url.pathname.startsWith('/api/design/projects/p')) {
      if (url.pathname.endsWith('/comments')) return Response.json([]);
      if (url.pathname.endsWith('/file')) return new Response('existing draft');
      return Response.json({ projectId: 'p', workspaceId: 'Personal', projectMode: 'editable',
        capabilities: { canWrite: true, canComment: false }, currentVersionId: 'v1',
        headRevision: '1', title: 'Editor', filesManifest: [{ path: 'notes.txt', contentType: 'text/plain' }] });
    }
    if (url.pathname === '/api/design/templates') return Response.json([]);
    if (url.pathname.endsWith('/projects')) return Response.json([{ projectId: 'p', title: headers.get('x-od-workspace-id') + ' project' }]);
    if (url.pathname === '/api/integrations/vela/logout') { state.authenticated = false; return Response.json({ ok: true }); }
    throw Error('Unexpected request ' + path);
  });
  vi.stubGlobal('fetch', send);
  return { state, send };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); });
const switcher = () => screen.getByRole('combobox', { name: 'Workspaces' });
async function switchTeam() {
  await screen.findByRole('option', { name: 'Team' });
  fireEvent.change(switcher(), { target: { value: 'Team' } });
}

it('pins a verified workspace in this tab across remounts without mutating the default', async () => {
  const { send } = setup();
  const view = mount();
  await screen.findByText('Personal project');
  await switchTeam();
  await screen.findByText('Team project');
  expect(screen.getByRole('button', { name: 'Members' })).toBeTruthy();
  view.unmount();
  mount();
  await screen.findByText('Team project');
  expect(send.mock.calls.some(([url]) => url.includes('/workspace/active'))).toBe(false);
  const headers = new Headers(send.mock.calls.find(([url]) => url.endsWith('/Team/projects'))?.[1]?.headers);
  expect(headers.get('x-od-workspace-member-id')).toBe('member-Team');
});

it('refreshes the directory on return from AMR without importing another tab’s default', async () => {
  const { state, send } = setup();
  state.items = ['Personal'];
  mount();
  await screen.findByRole('option', { name: 'Personal' });
  const create = screen.getByRole('link', { name: 'New workspace' }) as HTMLAnchorElement;
  expect(create.href).toBe('https://console.test/dashboard?workspaceId=Personal&workspace=create');
  expect(create.target).toBe('_blank');
  state.active = 'Team';
  state.items.push('Team');
  fireEvent(window, new Event('pageshow'));
  await screen.findByRole('option', { name: 'Team' });
  expect((switcher() as HTMLSelectElement).value).toBe('Personal');
  expect(send.mock.calls.some(([url]) => url.endsWith('/Team/projects'))).toBe(false);
});

it('rejects replacement membership instead of showing that workspace', async () => {
  const { state, send } = setup();
  mount();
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
  await screen.findByText('Team project');
  state.items = ['Personal'];
  fireEvent(window, new Event('focus'));
  await screen.findByText('Personal project');
  expect(screen.queryByText('Team project')).toBeNull();
});

it('clears only cloud session state on sign-out and revalidates on sign-in', async () => {
  const { state, send } = setup();
  mount();
  await switchTeam();
  await screen.findByText('Team project');
  sessionStorage.setItem('od.pilot.v1:old', 'old');
  sessionStorage.setItem('unrelated', 'keep');
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByRole('link', { name: 'Sign in' });
  expect(send).toHaveBeenCalledWith('/api/integrations/vela/logout', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ expectedCredentialRevision: 'one' }),
  }));
  expect(Object.keys(sessionStorage)).toEqual(['unrelated']);
  state.revision = 'two';
  state.authenticated = true;
  fireEvent(window, new Event('focus'));
  await screen.findByText('Personal project');
  expect(screen.queryByText('Team project')).toBeNull();
});

it('drops the previous session selection after an account change, even on reload', async () => {
  const { state } = setup();
  const previous = mount();
  await switchTeam();
  await screen.findByText('Team project');
  previous.unmount();
  state.revision = 'two';
  sessionStorage.setItem('od.pilot.v1:old', 'old');
  mount();
  await screen.findByText('Personal project');
  expect(sessionStorage.getItem('od.pilot.v1:old')).toBeNull();
  fireEvent(window, new StorageEvent('storage', { key: 'od.cloud.logout.v1', newValue: 'one' }));
  expect(screen.getByText('Personal project')).toBeTruthy();
  fireEvent(window, new StorageEvent('storage', { key: 'od.cloud.logout.v1', newValue: 'two' }));
  await screen.findByRole('link', { name: 'Sign in' });
});

it('never lets a late switch reopen content after sign-out in another tab', async () => {
  const { send } = setup();
  mount();
  await screen.findByRole('option', { name: 'Team' });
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
  const { state } = setup();
  mount();
  fireEvent.click(await screen.findByText('Personal project'));
  fireEvent.change(await screen.findByDisplayValue('existing draft'), { target: { value: 'unsaved' } });
  state.active = 'Team';
  await act(async () => { fireEvent(window, new Event('focus')); });
  expect(screen.getByDisplayValue('unsaved')).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: 'Workspaces' })).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Back to projects' }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(screen.getByDisplayValue('unsaved')).toBeTruthy();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back to projects' }));
  await screen.findByText('Personal project');
  await switchTeam();
  await screen.findByText('Team project');
});
