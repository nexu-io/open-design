// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as runtime from '../../../src/platform/hosted-runtime';
import { CloudWorkspace } from '../../../src/components/cloud/CloudWorkspace';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup(extra = {}, fail = false, dev = false) {
  history.replaceState(null, '', '/projects');
  const context = { ...workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' }),
    workspaceName: 'Studio', authFlow: 'browser_oidc' };
  const row = { projectId: 'p', title: 'Draft', projectMode: 'editable', isOwner: true,
    capabilities: { canWrite: true, canManageProject: true }, ...extra };
  const writes: string[] = [];
  let removed = false;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (path.startsWith('/api/workspace/directory')) return Response.json({ items: [context, { ...context, workspaceId: 'other', workspaceType: 'personal' }] });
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
  const designsTab = screen.queryByRole('button', { name: /My designs/ });
  if (designsTab) fireEvent.click(designsTab);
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

it.each([true, false])('delegates header chrome only to a mounted host while keeping desktop import accessible (%s)', async hosted => {
  const host: Partial<runtime.WorkbenchHost> = {
    apiPrefix: '', fetch: (input, init) => fetch(input, init), subscribe: () => () => undefined,
  };
  if (hosted) vi.spyOn(runtime, 'workbenchHost').mockReturnValue(host as runtime.WorkbenchHost);
  setup();
  await screen.findByText('Draft');
  expect(!!screen.queryByText('Open Design')).toBe(!hosted);
  expect(!!screen.queryByRole('button', { name: 'Sign out' })).toBe(!hosted);
  expect(!!screen.queryByText('Studio')).toBe(!hosted);
  expect(screen.getByTestId('open-desktop-migration-button')).toBeTruthy();
});

it('switches between studio home, dedicated projects and dedicated brand kits on hosted shell route changes', async () => {
  let href = '/';
  const listeners = new Set<(snapshot: runtime.WorkbenchSnapshot) => void>();
  const navigate = vi.fn(async (next: string) => {
    href = next;
    for (const listener of listeners) listener({ href } as runtime.WorkbenchSnapshot);
    return true;
  });
  const host: Partial<runtime.WorkbenchHost> = {
    apiPrefix: '',
    fetch: (input, init) => fetch(input, init),
    snapshot: () => ({ href } as runtime.WorkbenchSnapshot),
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    navigate,
  };
  vi.spyOn(runtime, 'workbenchHost').mockReturnValue(host as runtime.WorkbenchHost);
  vi.spyOn(runtime, 'workbenchPathname').mockImplementation(() => href);
  const context = workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' });
  const system = { id: 'linear', name: 'Linear', category: 'Tools', description: '', swatches: ['#abc'], previewPages: [] };
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.endsWith('/templates')) return Response.json([{ templateId: 'a', title: 'Store', builtIn: true, mode: 'prototype' }]);
    if (path.endsWith('/design-systems')) return Response.json([system]);
    if (path.endsWith('/projects')) return Response.json([{ projectId: 'p1', title: 'Coastal notes', projectMode: 'editable' }]);
    return Response.json({});
  });
  render(<I18nProvider initial="en"><CloudWorkspace context={context} workspaceMemberId="m"
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);

  // Hosted / renders Studio Hero + Discover templates without standalone top header.
  expect(screen.getByRole('heading', { level: 1, name: 'Design anything, from visuals to live HTML' })).toBeTruthy();
  await screen.findByText('Store');
  expect(screen.queryByTestId('open-desktop-migration-button')).toBeNull();

  // Shell navigates to /projects -> dedicated My designs view with immediate projects + desktop import.
  await act(async () => { await navigate('/projects'); });
  expect(screen.getByRole('heading', { level: 1, name: 'My designs' })).toBeTruthy();
  expect(screen.queryByText('Discover templates')).toBeNull();
  expect(await screen.findByText('Coastal notes')).toBeTruthy();
  expect(screen.getByTestId('open-desktop-migration-button')).toBeTruthy();

  // Shell navigates to /design-systems -> dedicated Brand kits view.
  await act(async () => { await navigate('/design-systems'); });
  expect(screen.getByRole('heading', { level: 1, name: 'Brand kits' })).toBeTruthy();
  expect(screen.queryByText('Coastal notes')).toBeNull();
  expect(await screen.findByText('Linear')).toBeTruthy();

  // Shell navigates back to / -> restores Studio Hero + templates.
  await act(async () => { await navigate('/'); });
  expect(screen.getByRole('heading', { level: 1, name: 'Design anything, from visuals to live HTML' })).toBeTruthy();
  expect(await screen.findByText('Store')).toBeTruthy();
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
  fireEvent.click(screen.getByRole('button', { name: /My designs/ }));
  await screen.findByText('Shared Doc');
  expect(screen.getByText('Team')).toBeTruthy();
  expect(screen.getByText('Private')).toBeTruthy();
  unmount();

  const personalCtx = { ...workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm', workspaceType: 'personal' }),
    workspaceName: 'Personal', authFlow: 'browser_oidc' };
  render(<I18nProvider initial="en"><CloudWorkspace context={personalCtx} workspaceMemberId="m"
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: /My designs/ }));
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
  expect((screen.getByRole('textbox', { name: 'Prototype' }) as HTMLTextAreaElement).disabled).toBe(true);
  const blankBtn = await screen.findByRole('button', { name: 'Quick start' }) as HTMLButtonElement;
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

it('moves from My designs to an eligible personal workspace and refreshes', async () => {
  const writes = setup();
  fireEvent.click((await menu()).getByText('Move to personal workspace'));
  const move = await screen.findByRole('button', { name: 'Move' }) as HTMLButtonElement;
  await waitFor(() => expect(move.disabled).toBe(false));
  fireEvent.click(move);
  await screen.findByText('No projects yet.');
  expect(writes).toEqual(['POST /api/design/projects/p/move']);
});

function renderComposer(path = '/') {
  history.replaceState(null, '', path);
  const context = workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' });
  const writes: unknown[] = [];
  const system = { id: 'linear', name: 'Linear', category: 'Tools', description: '', swatches: ['#abc'], previewPages: [] };
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (path.endsWith('/templates')) return Response.json([
      { templateId: 'a', title: 'Store', builtIn: true, mode: 'prototype' },
      { templateId: 'b', title: 'Pitch', builtIn: true, mode: 'deck' },
    ]);
    if (path.endsWith('/design-systems')) return Response.json([system]);
    if (path.endsWith('/linear')) return Response.json(system);
    if (init.method === 'POST') {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({ projectId: 'created', workspaceId: 'w' });
    }
    if (path.endsWith('/projects')) return Response.json([]);
    return new Promise<Response>(() => {});
  });
  render(<I18nProvider initial="en"><CloudWorkspace context={context} workspaceMemberId="m"
    pilotEnabled select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  return writes;
}

it.each([true, false])('relays hosted briefs without queuing Pilot (handled=%s)', async handled => {
  const onCompanionEvent = vi.fn(() => handled);
  const navigate = vi.fn(async () => true);
  const host: Partial<runtime.WorkbenchHost> = {
    embedded: false, apiPrefix: '', fetch: (input, init) => fetch(input, init),
    subscribe: () => () => undefined, onCompanionEvent, navigate,
  };
  vi.spyOn(runtime, 'workbenchHost').mockReturnValue(host as runtime.WorkbenchHost);
  const store = vi.spyOn(Storage.prototype, 'setItem');
  const writes = renderComposer();
  expect(screen.getByText('Super Agent')).toBeTruthy();
  expect(screen.queryByText('Pilot')).toBeNull();
  fireEvent.click(await screen.findByText('Attach to prompt'));
  fireEvent.click(screen.getByRole('button', { name: /Brand kits 1/ }));
  fireEvent.click(screen.getByText('Linear'));
  fireEvent.click(screen.getByText('Set as style & theme'));
  const input = screen.getByRole('textbox', { name: 'Prototype' }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: '  A new store  ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCompanionEvent.mock.calls).toEqual([[{
    type: 'prompt', prompt: 'A new store', scenario: 'prototype', templateId: 'a', designSystemId: 'linear',
  }]]);
  if (handled) {
    expect(input.value).toBe('');
    expect(navigate).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  } else {
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/projects/created', undefined));
    expect(writes).toEqual([{ templateId: 'a', title: 'Store · Linear', requestId: expect.any(String), designSystemId: 'linear' }]);
  }
  expect(store).not.toHaveBeenCalledWith(expect.any(String), 'A new store');
});

it('switches scenarios, searches templates and submits the attached template and brand kit once', async () => {
  const writes = renderComposer();
  expect(screen.getByText('Pilot')).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Design anything, from visuals to live HTML');
  const dock = within(screen.getByRole('group', { name: 'Design scenarios' }));
  expect(dock.getAllByRole('button')).toHaveLength(9);
  await screen.findByText('Store');
  fireEvent.click(dock.getByText('Image design'));
  expect(screen.getByText(/Image generation is unavailable/)).toBeTruthy();
  fireEvent.click(dock.getByText('Slide deck (PPT)'));
  expect(screen.queryByText('Store')).toBeNull();
  fireEvent.click(screen.getByText('Investor pitch'));
  const input = screen.getByRole('textbox', { name: 'Slide deck (PPT)' }) as HTMLTextAreaElement;
  expect(input.value).toContain('Investor pitch');
  fireEvent.click(screen.getByRole('button', { name: /All templates 2/ }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pitch' } });
  expect(screen.queryByText('Store')).toBeNull();
  fireEvent.click(screen.getByText('Pitch'));
  fireEvent.click(within(screen.getByRole('dialog')).getByText('Attach to prompt'));
  fireEvent.click(screen.getByRole('button', { name: /Brand kits 1/ }));
  fireEvent.click(screen.getByText('Linear'));
  fireEvent.click(screen.getByText('Set as style & theme'));
  fireEvent.change(input, { target: { value: '  A new deck  ' } });
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(writes).toEqual([]);
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(location.pathname).toBe('/projects/created'));
  expect(writes).toEqual([{ templateId: 'b', title: 'Pitch · Linear', requestId: expect.any(String), designSystemId: 'linear' }]);
  expect(sessionStorage.getItem('od.pilot.init.v1:["w","m","created"]')).toBe('A new deck');
});
