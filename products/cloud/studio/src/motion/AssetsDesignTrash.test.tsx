// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAssetDesignTrash } from './assetDesignTrash';
import { AssetsBulkActionBar } from './AssetsLibraryOverlays';
import { TrashedDesignProjectsPanel, useStudioProjectCardManager, useMyDesignProjects, useTrashedDesignProjects } from './AssetsProjectsBridge';
import { useTrashedProjectBatchActions } from './useAssetsPageUpgrades';
import { useAssetsLibraryActions } from './useAssetsLibraryActions';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ locale: 'en', t: (text: string) => text }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stamp = '2026-12-29 10:30:45.123456+00';
const onError = vi.fn();
const onToast = vi.fn();
let root: Root;
let manager: ReturnType<typeof useStudioProjectCardManager>;
let batch: ReturnType<typeof useTrashedProjectBatchActions>;
let actions: ReturnType<typeof useAssetsLibraryActions>;
let session: { workspaceId: string; user: string };
let posts: { path: string; body: object; headers: Headers }[];
let reads: string[];
let respond: (id: string, action: string) => Promise<Response>;

function Harness({ workspace, user, trash = false }: { workspace: string; user: string; trash?: boolean }) {
  const designTrash = useAssetDesignTrash(workspace, user, false, 'local');
  const active = useMyDesignProjects(!trash, designTrash.key, designTrash.listActive);
  const deleted = useTrashedDesignProjects(trash, designTrash.key, designTrash.listTrash);
  manager = useStudioProjectCardManager({
    designTrash, designProjects: active.projects,
    refreshDesign: active.refresh, refreshMotion: vi.fn(), refreshTv: vi.fn(), onToast, onError,
  });
  batch = useTrashedProjectBatchActions({
    designTrash, trashedDesignProjects: deleted, myDesignProjects: active,
    myMotionProjects: { projects: [], refresh: vi.fn() }, trashedMotionProjects: { projects: [], refresh: vi.fn() },
  });
  const selectableIds = (trash ? deleted.projects : active.projects ?? []).map(p => (trash ? 'trash-design:' : 'design:') + p.id);
  actions = useAssetsLibraryActions({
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
  if (trash) return (
    <>
      <AssetsBulkActionBar kind="trash" workspaceReadOnly={false} visibleAssets={[]} selectableIds={selectableIds}
        totalTrashCount={deleted.projects.length} actions={actions} onExitTrash={vi.fn()} />
      <TrashedDesignProjectsPanel active designTrash={designTrash} readOnly={false} trashed={deleted}
        onToast={onToast} onError={onError} onRestored={active.refresh} />
    </>
  );
  return <>{manager.dialogs}{active.projects?.map(project => (
    <button key={project.id} onClick={() => manager.designActions.onDelete?.(project)}>{project.id}</button>
  ))}</>;
}

beforeEach(() => {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  session = { workspaceId: 'team', user: 'user' };
  posts = [];
  reads = [];
  respond = async (projectId, action) => Response.json({
    workspaceId: 'team', projectId, action, deletedAt: action === 'trash' ? stamp : null,
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input);
    const { workspaceId, user } = session;
    const workspaceMemberId = 'member-' + user;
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
    if (path === '/motion-api/design/projects') return Response.json({ projects: [] });
    const rows = ['same', 'two', 'three', 'other', 'foreign'].map(projectId => ({
      workspaceId: projectId === 'foreign' ? 'elsewhere' : workspaceId, projectId, title: projectId,
      ownerMemberId: projectId === 'other' ? 'someone' : workspaceMemberId, isOwner: projectId !== 'other',
      capabilities: { canManageProject: true }, canManageProject: projectId !== 'other', deletedAt: stamp,
    }));
    if (path === '/api/design/workspaces/' + workspaceId + '/projects') return Response.json(rows);
    if (path.startsWith('/api/design/trash?')) return Response.json({ projects: rows });
    throw new Error('Unexpected request ' + path);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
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
