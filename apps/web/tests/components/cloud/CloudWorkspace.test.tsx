// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as runtime from '../../../src/platform/hosted-runtime';
import { CloudWorkspace } from '../../../src/components/cloud/CloudWorkspace';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup(extra = {}, fail = false, dev = false, locale: 'en' | 'zh-CN' = 'en') {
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
  render(<I18nProvider initial={locale}><CloudWorkspace context={context} workspaceMemberId={dev ? undefined : 'm'}
    pilotEnabled={false} select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} /></I18nProvider>);
  return writes;
}

it.each([
  ['en', 'team', 'Team'], ['en', 'private', 'Private'],
  ['zh-CN', 'team', '团队'], ['zh-CN', 'private', '私有'],
] as const)('shows %s visibility for %s without a trash entry', async (locale, visibility, label) => {
  setup({ visibility }, false, false, locale);
  expect(within(await screen.findByRole('article')).getByText(label)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /trash|回收站/i })).toBeNull();
});

async function menu() {
  fireEvent.click(await screen.findByRole('button', { name: /More actions|更多操作/ }));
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

it.each([
  ['en', 'Delete', 'Cancel'], ['zh-CN', '删除', '取消'],
] as const)('soft deletes only after confirming %s with %s', async (locale, label, cancel) => {
  const writes = setup({}, false, false, locale);
  fireEvent.click((await menu()).getByText(label));
  fireEvent.click(await screen.findByText(cancel));
  expect(writes).toEqual([]);
  fireEvent.click((await menu()).getByText(label));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: label }));
  await waitFor(() => expect(screen.queryByText('Draft')).toBeNull());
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
    expect(screen.queryByRole('button', { name: /More actions|更多操作/ })).toBeNull();
  });

it('keeps the project and shows an error on denied deletion', async () => {
  setup({}, true);
  fireEvent.click((await menu()).getByText('Delete'));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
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
