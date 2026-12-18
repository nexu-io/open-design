// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as runtime from '../../../src/platform/hosted-runtime';
import { CloudWorkspace } from '../../../src/components/cloud/CloudWorkspace';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup(extra = {}, fail = false, dev = false) {
  history.replaceState(null, '', '/projects');
  const context = { ...workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' }),
    workspaceName: 'Studio', authFlow: 'browser_oidc' };
  const row = { projectId: 'p', title: 'Draft', projectMode: 'editable', isOwner: true,
    capabilities: { canWrite: true, canManageProject: true }, ...extra };
  const writes: string[] = [];
  let removed = false;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (path.startsWith('/api/workspace/directory')) return Response.json({ items: [context] });
    if (path.endsWith('/templates')) return Response.json([]);
    if (path.endsWith('/projects')) return Response.json(removed ? [] : [row]);
    writes.push(init.method + ' ' + path);
    if (fail) return Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 });
    if (init.method === 'PATCH') row.title = JSON.parse(String(init.body)).title;
    else removed = true;
    return Response.json({});
  });
  render(<I18nProvider initial="en"><CloudWorkspace context={context} workspaceMemberId={dev ? undefined : 'm'}
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  return writes;
}

async function menu() {
  fireEvent.click(await screen.findByRole('button', { name: /More actions/ }));
  return within(await screen.findByRole('menu'));
}

it('renames from the card menu, validates the title and reloads without opening the project', async () => {
  const writes = setup();
  fireEvent.click((await menu()).getByText('Rename'));
  const input = await screen.findByDisplayValue('Draft');
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(input, { target: { value: '   ' } });
  expect(save.disabled).toBe(true);
  fireEvent.change(input, { target: { value: '  Updated  ' } });
  fireEvent.click(save);
  await screen.findByText('Updated');
  expect(writes).toEqual(['PATCH /api/design/projects/p']);
  expect(location.pathname).toBe('/projects');
});

it('cancels without a request, then moves a regular project to trash only after confirmation', async () => {
  const writes = setup();
  fireEvent.click((await menu()).getByText('Delete'));
  fireEvent.click(await screen.findByText('Cancel'));
  expect(writes).toEqual([]);
  fireEvent.click((await menu()).getByText('Delete'));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await screen.findByText('No projects yet.');
  expect(writes).toEqual(['POST /api/design/projects/p/trash']);
});

it('only deletes the imported copy for an archive and never offers rename', async () => {
  const writes = setup({ projectMode: 'archived', isImported: true });
  const options = await menu();
  expect(options.queryByText('Rename')).toBeNull();
  fireEvent.click(options.getByText('Delete cloud copy only'));
  expect(await screen.findByText('Local files are preserved')).toBeTruthy();
  expect(writes).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Delete cloud copy only' }));
  await screen.findByText('No projects yet.');
  expect(writes).toEqual(['DELETE /api/workspaces/w/archives/projects/p']);
});

it.each([{ isOwner: false }, { capabilities: { canManageProject: false, canWrite: false } }])(
  'hides actions without management rights %j', async extra => {
    setup(extra);
    await screen.findByText('Draft');
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
  });

it('keeps the project and shows an error on denied deletion', async () => {
  setup({}, true);
  fireEvent.click((await menu()).getByText('Delete'));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.getByRole('alertdialog')).toBeTruthy();
});

it('keeps rename but hides browser-only trash for a dev session', async () => {
  setup({}, false, true);
  const options = await menu();
  expect(options.getByText('Rename')).toBeTruthy();
  expect(options.queryByText('Delete')).toBeNull();
});

it.each([true, false])('delegates branding and sign-out only to a mounted host (%s)', async hosted => {
  const host: Partial<runtime.WorkbenchHost> = {
    apiPrefix: '', fetch: (input, init) => fetch(input, init), subscribe: () => () => undefined,
  };
  if (hosted) vi.spyOn(runtime, 'workbenchHost').mockReturnValue(host as runtime.WorkbenchHost);
  setup();
  await screen.findByText('Draft');
  expect(!!screen.queryByText('Open Design')).toBe(!hosted);
  expect(!!screen.queryByRole('button', { name: 'Sign out' })).toBe(!hosted);
  expect(screen.getByText('Studio')).toBeTruthy();
  expect(screen.getByTestId('open-desktop-migration-button')).toBeTruthy();
});

it('shows Team and Private visibility badges on team workspace project cards only', async () => {
  history.replaceState(null, '', '/projects');
  const teamCtx = { ...workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm', workspaceType: 'team' }),
    workspaceName: 'Studio', authFlow: 'browser_oidc' };
  const rows = [
    { projectId: 'p1', title: 'Shared Doc', visibility: 'team', projectMode: 'editable', isOwner: true,
      capabilities: { canWrite: true, canManageProject: true } },
    { projectId: 'p2', title: 'Secret Doc', visibility: 'private', projectMode: 'editable', isOwner: true,
      capabilities: { canWrite: true, canManageProject: true } },
  ];
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.endsWith('/templates')) return Response.json([]);
    if (path.endsWith('/projects')) return Response.json(rows);
    return Response.json({});
  });
  const { unmount } = render(<I18nProvider initial="en"><CloudWorkspace context={teamCtx} workspaceMemberId="m"
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  await screen.findByText('Shared Doc');
  expect(screen.getByText('Team')).toBeTruthy();
  expect(screen.getByText('Private')).toBeTruthy();
  unmount();

  const personalCtx = { ...workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm', workspaceType: 'personal' }),
    workspaceName: 'Personal', authFlow: 'browser_oidc' };
  render(<I18nProvider initial="en"><CloudWorkspace context={personalCtx} workspaceMemberId="m"
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  await screen.findByText('Secret Doc');
  expect(screen.queryByText('Private')).toBeNull();
});

it('shows frozen banner, disables creation/import and gates billing link by role in a locked workspace', async () => {
  history.replaceState(null, '', '/projects');
  const postCalls: string[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (init.method === 'POST') postCalls.push(path);
    if (path.endsWith('/templates')) return Response.json([{ templateId: 'blank', title: 'Blank page' }]);
    if (path.endsWith('/projects')) return Response.json([]);
    return Response.json({});
  });

  const ownerFrozen = {
    ...workspaceContextFixture({
      workspaceId: 'w-frozen', workspaceMemberId: 'm-owner', role: 'owner',
      lifecycleState: 'locked', billingState: 'locked',
      workspaceSettingsUrl: 'https://open-design.powerformer.net/cloud/settings?workspaceId=w-frozen',
      permissions: {
        canManageMembers: false, canManageBilling: true, canInviteMembers: false,
        canManageAutoRecharge: false, canShareProjects: false, canWriteSyncedFiles: false,
        canViewWorkspaceSettings: true, canManageSharedResources: false,
      },
    }),
    workspaceName: 'Frozen Team', authFlow: 'browser_oidc',
  };
  const { unmount } = render(<I18nProvider initial="en"><CloudWorkspace context={ownerFrozen} workspaceMemberId="m-owner"
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  const banner = await screen.findByTestId('cloud-workspace-readonly-banner');
  expect(banner.textContent).toContain('read-only due to billing status');
  expect(within(banner).getByRole('link', { name: 'Manage billing' }).getAttribute('href'))
    .toBe('https://open-design.powerformer.net/cloud/settings?workspaceId=w-frozen');
  const blankBtn = await screen.findByRole('button', { name: 'Blank page' }) as HTMLButtonElement;
  expect(blankBtn.disabled).toBe(true);
  expect((screen.getByTestId('open-desktop-migration-button') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(blankBtn);
  expect(postCalls).toEqual([]);
  unmount();

  const memberFrozen = {
    ...ownerFrozen,
    role: 'member' as const,
    permissions: { ...ownerFrozen.permissions, canManageBilling: false },
  };
  render(<I18nProvider initial="en"><CloudWorkspace context={memberFrozen} workspaceMemberId="m-member"
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  const memberBanner = await screen.findByTestId('cloud-workspace-readonly-banner');
  expect(memberBanner.textContent).toContain('Contact the workspace owner');
  expect(within(memberBanner).queryByRole('link', { name: 'Manage billing' })).toBeNull();
});
