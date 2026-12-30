// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAssetDesignTrash } from './assetDesignTrash';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { designRoutes } from '../../../shared/design-project';
import { DesignProjectsGrid } from './StudioProjectsSection';
import { AssetsBulkActionBar, AssetsLibraryDialogs } from './AssetsLibraryOverlays';
import { TrashedDesignProjectsPanel, useStudioProjectCardManager, useMyDesignProjects, useTrashedDesignProjects } from './AssetsProjectsBridge';
import { useAssetsLibrarySummary, useTrashedProjectBatchActions } from './useAssetsPageUpgrades';
import { useAssetsLibraryActions } from './useAssetsLibraryActions';

vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(), useCloudDisklessMode: () => true,
}));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ locale: 'en', t: (text: string) => text }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stamp = '2026-12-29 10:30:45.123456+00';
const onError = vi.fn();
const onToast = vi.fn();
let root: Root;
let manager: ReturnType<typeof useStudioProjectCardManager>;
let batch: ReturnType<typeof useTrashedProjectBatchActions>;
let actions: ReturnType<typeof useAssetsLibraryActions>;
let session: { workspaceId: string; user: string; member?: string };
let active: ReturnType<typeof useMyDesignProjects>;
let legacy: boolean;
let gameDeleted: boolean;
let manageable: boolean;
let projectIds: string[];
let catalog: string[] | null;
let failWorkspaceList: boolean;
let grid: 'grid' | 'list' | undefined;
let posts: { path: string; body: object; headers: Headers }[];
let reads: string[];
let respond: (id: string, action: string) => Promise<Response>;

function captureActions(
  catalog: typeof active, cards: typeof manager, trashBatch: typeof batch, library: typeof actions,
) {
  active = catalog;
  manager = cards;
  batch = trashBatch;
  actions = library;
}

function Harness({ workspace, user, trash = false, filter = null }: {
  workspace: string; user: string; trash?: boolean; filter?: string | null;
}) {
  const designTrash = useAssetDesignTrash(workspace, user, false, 'local');
  const active = useMyDesignProjects(!trash, designTrash.key, designTrash.listActive);
  const deleted = useTrashedDesignProjects(trash, designTrash.key, designTrash.listTrash);
  const manager = useStudioProjectCardManager({
    designTrash, designProjects: active.projects,
    refreshDesign: active.refresh, refreshMotion: vi.fn(), refreshTv: vi.fn(), onToast, onError,
  });
  const batch = useTrashedProjectBatchActions({
    designTrash, trashedDesignProjects: deleted, myDesignProjects: active,
    myMotionProjects: { projects: [], refresh: vi.fn() }, trashedMotionProjects: { projects: [], refresh: vi.fn() },
  });
  const { visibleBulkIds } = useAssetsLibrarySummary({
    studio: false, kind: trash ? 'trash' : 'all', studioProjectView: trash ? null : 'design',
    designScenarioFilter: filter, showAllProjectsShelf: false, workspaceReadOnly: false, isTeamWorkspace: true,
    query: '', source: 'all', browserTotal: null, visibleAssets: [], designProjects: active.projects,
    motionProjects: [], games: [], tvProjects: [], trashedDesignProjects: deleted.projects, trashedMotionProjects: [],
    gameStudioEnabled: false, opentvCloudEnabled: false, gameRowColumns: 1,
  });
  const selectableIds = trash || grid ? visibleBulkIds : [...visibleBulkIds, 'game:game'];
  const actions = useAssetsLibraryActions({
    designTrash, studio: false, kind: trash ? 'trash' : 'all', gamesView: false, designView: !trash,
    motionView: false, workspaceReadOnly: false, visibleAssets: [], designProjects: active.projects,
    selectableIds, trashedDesignProjects: deleted.projects,
    trashedProjectCount: deleted.projects.length,
    onBulkRemoveProject: manager.removeProjectByKind, onAfterBulkRemoveProjects: manager.refreshProjectKinds,
    onRestoreTrashedProject: batch.restoreTrashedProjectByKind, onAfterTrashProjectMutation: batch.refreshAfterTrashProjectMutation,
    onRestoreAllProjects: batch.restoreAllTrashedProjects,
    onDeleteTrashedProjectPermanently: batch.deleteTrashedProjectByKind, onEmptyTrashedProjects: batch.emptyTrashedProjects,
    selected: undefined, selectedAssetRef: { current: undefined }, versionId: '', setSelected: vi.fn(), setVersionId: vi.fn(),
    closePreview: vi.fn(), refresh: vi.fn(), update: vi.fn(), startDraft: vi.fn(), locale: 'en',
    t: (text, params) => text.replace(/\{(\w+)\}/g, (_, key) => String(params?.[key])), showToast: onToast, onError,
  });
  useLayoutEffect(() => {
    captureActions(active, manager, batch, actions);
  });
  if (trash) return (
    <>
      <AssetsBulkActionBar kind="trash" workspaceReadOnly={false} visibleAssets={[]} selectableIds={selectableIds}
        totalTrashCount={deleted.projects.length} actions={actions} onExitTrash={vi.fn()} />
      <TrashedDesignProjectsPanel active designTrash={designTrash} readOnly={false} trashed={deleted}
        onToast={onToast} onError={onError} onRestored={active.refresh} />
    </>
  );
  if (grid) return (
    <>
      <AssetsBulkActionBar kind="all" workspaceReadOnly={false} visibleAssets={[]} selectableIds={selectableIds} actions={actions} onExitTrash={vi.fn()} />
      <DesignProjectsGrid data={active} actions={manager.designActions}
        query="" scenarioFilter={filter} sort="name" viewMode={grid} />
    </>
  );
  return <>{manager.dialogs}<AssetsLibraryDialogs actions={actions} workspaceReadOnly={false} />{active.projects?.map(project => (
    <button key={project.id} onClick={() => manager.designActions.onDelete?.(project)}>{project.id}</button>
  ))}</>;
}

beforeEach(() => {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  session = { workspaceId: 'team', user: 'user' };
  legacy = false;
  gameDeleted = false;
  manageable = true;
  projectIds = ['same', 'two', 'three'];
  catalog = projectIds;
  failWorkspaceList = false;
  grid = undefined;
  setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true });
  posts = [];
  reads = [];
  respond = async (projectId, action) => Response.json({
    workspaceId: 'team', projectId, action, deletedAt: action === 'trash' ? stamp : null,
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input);
    const { workspaceId, user } = session;
    const workspaceMemberId = session.member ?? 'member-' + user;
    if (path.endsWith('/games/game') && init?.method === 'DELETE') {
      return gameDeleted ? Response.json({ deleted: true, id: 'game' }) : Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (legacy) {
      if (!path.startsWith(designRoutes.projects)) throw new Error('No remote API');
      const project = {
        id: 'same', title: 'same', scenario: 'prototype', entry: 'index.html', source: 'blank',
        createdAt: 1, updatedAt: 2, trashedAt: path.endsWith('?trashed=1') ? 3 : null,
        revision: 'r', versionId: null, versionLabel: null, templateId: null, designSystemId: null,
      };
      if (init?.method === 'POST') {
        posts.push({ path, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
        return Response.json({ project });
      }
      reads.push(path);
      return Response.json({ projects: [project] });
    }
    if (init?.method === 'POST' || init?.method === 'DELETE') {
      posts.push({ path, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
      if (path.startsWith('/motion-api/design')) {
        return Response.json({ error: 'Legacy /motion-api/design writes are retired; use /api/design/*.' }, { status: 410 });
      }
      const [, id, action] = path.match(/^\/api\/design\/projects\/([^/]+)\/(trash|restore)$/) ?? [];
      return respond(id, action);
    }
    reads.push(path);
    if (path === '/api/design/session') return Response.json({
      authenticated: true, activeWorkspaceId: workspaceId, user: { appUserId: user }, workspaces: [{ workspaceId, workspaceMemberId }],
    });
    if (path === designRoutes.projects) {
      if (!catalog) return Response.json({ error: 'Unavailable' }, { status: 503 });
      return Response.json({ projects: catalog.map(id => ({
        id, title: id, scenario: id === 'same' ? 'prototype' : 'deck', entry: 'index.html', source: 'blank',
        createdAt: 1, updatedAt: 2, trashedAt: null, revision: 'r',
        versionId: null, versionLabel: null, templateId: null, designSystemId: null,
      })) });
    }
    const rows = projectIds.map(projectId => ({
      workspaceId: projectId === 'foreign' ? 'elsewhere' : workspaceId, projectId, title: projectId,
      ownerMemberId: projectId === 'other' ? 'someone' : workspaceMemberId, isOwner: projectId !== 'other',
      capabilities: { canManageProject: manageable }, canManageProject: manageable && projectId !== 'other', deletedAt: projectId === 'three' ? '' : stamp,
    }));
    if (path === '/api/design/workspaces/' + workspaceId + '/projects') {
      if (failWorkspaceList) return Response.json({ error: 'Unavailable' }, { status: 503 });
      return Response.json(rows);
    }
    if (path.startsWith('/api/design/trash?')) return Response.json({ projects: rows });
    throw new Error('Unexpected request ' + path);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  setCloudFeatureOverridesForTest(null);
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('moves a design to trash through the workspace API', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await manager.removeProjectByKind('design', 'same');
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/trash']);
  expect(posts[0].body).toEqual({ workspaceId: 'team' });
  expect(posts[0].headers.get('x-od-workspace-member-id')).toBe('member-user');
  expect(posts[0].headers.get('x-od-workspace-id')).toBe('team');
});

it('confirms a card once and reloads the list even after a timeout', async () => {
  respond = async () => { throw new DOMException('Timeout', 'TimeoutError'); };
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await act(async () => document.querySelector('button')!.click());
  const confirm = [...document.querySelectorAll('button')].find(b => b.textContent === 'Move to trash')!;
  await act(async () => { confirm.click(); confirm.click(); });
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/trash']);
  expect(reads.filter(path => path.endsWith('/team/projects'))).toHaveLength(2);
  expect(onError).toHaveBeenCalledWith(expect.stringContaining('Could not confirm'));
  expect(onToast).not.toHaveBeenCalled();
});

it('restores only the selected generation with the original PostgreSQL precision', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  expect(reads).toContain('/api/design/trash?workspaceId=team&workspaceMemberId=member-user');
  await act(async () => actions.setBulkSelectedIds(['trash-design:same']));
  await act(async () => actions.runBulkTrashOrRestore(false));
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/restore']);
  expect(posts[0].body).toEqual({ workspaceId: 'team', deletedAt: stamp });
  expect(reads.filter(path => path.startsWith('/api/design/trash'))).toHaveLength(2);
});

it('reports successful, rejected and unconfirmed changes separately without retrying or deleting', async () => {
  respond = async (projectId, action) => {
    if (projectId === 'two') return Response.json({ error: 'Forbidden' }, { status: 403 });
    if (projectId === 'three') throw new TypeError('Network timeout');
    return Response.json({ workspaceId: 'team', projectId, action, deletedAt: stamp });
  };
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await act(async () => actions.setBulkSelectedIds(['design:same', 'design:same', 'design:two', 'design:three']));
  await act(async () => { await Promise.all([actions.runBulkTrashOrRestore(true), actions.runBulkTrashOrRestore(true)]); });
  expect(posts.map(p => p.path)).toEqual(['same', 'two', 'three'].map(id => '/api/design/projects/' + id + '/trash'));
  expect(onError).toHaveBeenCalledWith(expect.stringContaining('Completed 1. Failed 1. Unconfirmed 1.'));
  expect(reads.filter(path => path.endsWith('/team/projects'))).toHaveLength(2);
});

it('refuses foreign and teammate projects and never permanently deletes designs', async () => {
  projectIds = [...projectIds, 'other', 'foreign'];
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  for (const id of ['other', 'foreign']) await expect(manager.removeProjectByKind('design', id)).rejects.toThrow();
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  for (const id of ['other', 'foreign']) await expect(batch.restoreTrashedProjectByKind('design', id)).rejects.toThrow();
  await expect(batch.deleteTrashedProjectByKind('design', 'same')).rejects.toThrow();
  await batch.emptyTrashedProjects();
  expect(posts).toEqual([]);
});

it.each([['new-team', 'user'], ['team', 'new-user']])('stops a pending restore-all across a switch to %s / %s', async (workspace, user) => {
  const pending = Promise.withResolvers<Response>();
  respond = () => pending.promise;
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  let done!: Promise<void>;
  await act(async () => { done = actions.runRestoreAllTrash(); });
  session = { workspaceId: workspace, user };
  await act(async () => root.render(<Harness workspace={workspace} user={user} trash />));
  pending.resolve(Response.json({ workspaceId: 'team', projectId: 'same', action: 'restore', deletedAt: null }));
  await act(async () => done);
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/restore']);
  expect(onToast).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it('offers restore alone on a trash card and keeps the deletion stamp intact', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  const empty = [...document.querySelectorAll('button')].find(b => b.textContent === 'Empty trash');
  expect(empty?.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click());
  const items = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
  expect(items.map(item => item.textContent)).toEqual(['Restore']);
  await act(async () => items[0].click());
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/restore']);
  expect(posts[0].body).toEqual({ workspaceId: 'team', deletedAt: stamp });
});

it('rejects a mismatched Design session even if the same project id exists', async () => {
  session.user = 'other';
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await expect(manager.removeProjectByKind('design', 'same')).rejects.toThrow();
  expect(reads).toEqual(['/api/design/session']);
  expect(posts).toEqual([]);
});

it('clears an open confirmation and rejects its old callback after a workspace switch', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  const original = manager;
  await act(async () => document.querySelector('button')!.click());
  session.workspaceId = 'next';
  await act(async () => root.render(<Harness workspace="next" user="user" />));
  expect(document.body.textContent).not.toContain('Move to trash');
  await expect(original.removeProjectByKind('design', 'same')).rejects.toThrow();
  expect(posts).toEqual([]);
});

it('refreshes after a stale restore without retrying or permanently deleting the project', async () => {
  respond = async () => Response.json({ error: 'Trash entry changed' }, { status: 409 });
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  await act(async () => actions.setBulkSelectedIds(['trash-design:same']));
  await act(async () => actions.setBulkDeleteMode('selected'));
  await act(async () => actions.confirmBulkPermanentDelete());
  expect(posts).toEqual([]);
  await act(async () => actions.runBulkTrashOrRestore(false));
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/restore']);
  expect(onError).toHaveBeenCalledWith(expect.stringContaining('Completed 0. Failed 1.'));
  expect(onToast).not.toHaveBeenCalled();
  expect(reads.filter(path => path.startsWith('/api/design/trash'))).toHaveLength(2);
});

it('lists, trashes and restores on a legacy deployment without warning about public links', async () => {
  legacy = true;
  setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: false });
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  expect(active.projects?.map(p => p.id)).toEqual(['same']);
  await act(async () => {
    actions.setBulkSelectedIds(['design:same']);
    actions.setTrashingBulk(true);
  });
  expect(document.body.textContent).toContain('Move to trash?');
  expect(document.body.textContent).not.toContain('public links');
  await act(async () => actions.setTrashingBulk(false));
  await act(async () => document.querySelector('button')!.click());
  expect(document.body.textContent).not.toContain('public links');
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Move to trash')!.click());
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  await batch.restoreTrashedProjectByKind('design', 'same');
  expect(reads).toContain(designRoutes.projects + '?trashed=1');
  expect(posts.map(p => p.path)).toEqual([designRoutes.projectAction('same', 'trash'), designRoutes.projectAction('same', 'restore')]);
});

it.each([true, false])('distinguishes partial bulk outcomes when game deletion succeeds = %s', async success => {
  gameDeleted = success;
  if (success) respond = async () => Response.json({ error: 'Forbidden' }, { status: 403 });
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await act(async () => actions.setBulkSelectedIds(['game:game', 'design:same']));
  await act(async () => actions.runBulkTrashOrRestore(true, { allowPermanentProjectDelete: true }));
  expect(onError).toHaveBeenCalledWith(expect.stringContaining(
    `Permanently deleted ${Number(success)}. Moved to trash ${Number(!success)}. Failed 1. Unconfirmed 0.`,
  ));
});

it('confirms the same project after a catalog refresh', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await act(async () => document.querySelector('button')!.click());
  await act(async () => active.refresh());
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Move to trash')!.click());
  expect(posts).toHaveLength(1);
  expect(posts[0].path).toMatch(/\/same\/trash$/);
});

it('rebinds on retry after membership replacement and invalidates the previous actions', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  const old = manager;
  await act(async () => document.querySelector('button')!.click());
  session.member = 'replacement';
  await act(async () => active.retry());
  expect(active.error).toBe(false);
  expect(document.body.textContent).not.toContain('Move to trash');
  await expect(old.removeProjectByKind('design', 'same')).rejects.toThrow();
  await manager.removeProjectByKind('design', 'same');
  expect(posts.map(p => p.headers.get('x-od-workspace-member-id'))).toEqual(['replacement']);
});

it.each(['list', 'grid'] as const)('hides trash for an owner without management rights in %s', async mode => {
  grid = mode;
  manageable = false;
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click());
  expect(document.querySelector('[role=menu]')!.textContent).not.toContain('Move to trash');
});

it('skips unmanaged and unstamped entries during restore all', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  await act(async () => {
    expect(await batch.restoreAllTrashedProjects()).toEqual({ restored: 2, failed: 0, unconfirmed: 0 });
  });
});

it.each([false, true])('warns about irreversible public link loss before remote trash, bulk = %s', async bulk => {
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  if (bulk) {
    await act(async () => {
      actions.setBulkSelectedIds(['game:game', 'design:same']);
      actions.setTrashingBulk(true);
    });
  } else await act(async () => document.querySelector('button')!.click());
  expect(document.body.textContent).toContain('Published public links will stop working. Restoring a design project will not restore its links. Publish again to create new links.');
});

it('does not retry a forbidden remote change through the legacy API', async () => {
  respond = async () => Response.json({ error: 'Forbidden' }, { status: 403 });
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await expect(manager.removeProjectByKind('design', 'same')).rejects.toMatchObject({ status: 403 });
  expect(posts).toHaveLength(1);
  expect(posts[0].path).toMatch(/^\/api\/design\//);
});

it('rechecks management rights after refresh and excludes blocked designs from bulk removal', async () => {
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  await act(async () => document.querySelector('button')!.click());
  manageable = false;
  await act(async () => active.refresh());
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Move to trash')!.click());
  expect(posts).toEqual([]);
  expect(onError).toHaveBeenCalledWith(expect.stringContaining('Project unavailable'));
  await act(async () => actions.setBulkSelectedIds(['design:same', 'game:game']));
  expect(actions.removableSelectedIds).toEqual(['game:game']);
  expect(actions.warnAboutDesignLinks).toBe(false);
});

function button(label: string) {
  return [...document.querySelectorAll('button')].find(b => b.textContent === label)!;
}

async function selectAll() {
  await act(async () => actions.setBulkSelecting(true));
  await act(async () => button('Select all').click());
}

it.each(['failed', 'partial'])('only trashes the prototype with a %s catalog', async mode => {
  grid = 'list';
  if (mode === 'partial') catalog = ['same', 'two'];
  await act(async () => root.render(<Harness workspace="team" user="user" filter="prototype" />));
  if (mode === 'failed') {
    catalog = null;
    await act(async () => active.refresh());
  }
  await selectAll();
  await act(async () => actions.runBulkTrashOrRestore(true));
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/trash']);
  expect(active.projects?.find(p => p.id === 'two')?.scenario).toBe('deck');
  expect(document.body.textContent).not.toContain('three');
});

it('keeps unknown designs visible for individual trash but out of select all', async () => {
  grid = 'grid';
  catalog = ['same'];
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  expect(document.body.textContent).toContain('two');
  await selectAll();
  expect(actions.bulkSelectedIds).toEqual(['design:same']);
  await manager.removeProjectByKind('design', 'two');
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/two/trash']);
});

it.each(['workspace', 'user', 'member'])('forgets verified types after a %s change', async change => {
  grid = 'list';
  await act(async () => root.render(<Harness workspace="team" user="user" filter="prototype" />));
  expect(document.body.textContent).toContain('same');
  catalog = null;
  if (change === 'member') {
    session.member = 'replacement';
    await act(async () => active.refresh());
  } else {
    if (change === 'workspace') session.workspaceId = 'new-team';
    else session.user = 'new-user';
    await act(async () => root.render(<Harness workspace={session.workspaceId} user={session.user} filter="prototype" />));
  }
  expect(active.projects?.map(p => p.scenario)).toEqual([undefined, undefined, undefined]);
  await act(async () => actions.setBulkSelecting(true));
  expect(button('Select all')).toBeUndefined();
  expect(document.body.textContent).not.toContain('same');
});

it.each(['grid', 'list'] as const)('keeps selectable cards visible with Retry after a failed %s refresh', async mode => {
  grid = mode;
  await act(async () => root.render(<Harness workspace="team" user="user" />));
  failWorkspaceList = true;
  await act(async () => active.refresh());
  await selectAll();
  expect(button('Retry')).toBeDefined();
  expect(actions.bulkSelectedIds).toEqual(['design:same', 'design:two', 'design:three']);
  for (const id of actions.bulkSelectedIds) expect(document.body.textContent).toContain(id.slice('design:'.length));
  failWorkspaceList = false;
  await act(async () => button('Retry').click());
  expect(button('Retry')).toBeUndefined();
});

it('enables Restore all only when a restorable project appears', async () => {
  manageable = false;
  await act(async () => root.render(<Harness workspace="team" user="user" trash />));
  expect(button('Restore all').disabled).toBe(true);
  manageable = true;
  await act(async () => batch.refreshAfterTrashProjectMutation(new Set(['design'])));
  expect(button('Restore all').disabled).toBe(false);
  await act(async () => button('Restore all').click());
  expect(posts.map(p => p.path)).toEqual(['/api/design/projects/same/restore', '/api/design/projects/two/restore']);
});
