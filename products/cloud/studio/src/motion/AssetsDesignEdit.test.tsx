// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { deferred } from './assetPageFixtures';
import { AssetsPage } from './AssetsPage';

let workspaceId: string;
vi.mock('./AccountSettings', async original => ({
  ...await original<typeof import('./AccountSettings')>(),
  useAccountSummary: () => ({ account: {
    state: 'signed-in', appUserId: 'user', activeWorkspace: { id: workspaceId, workspaceType: 'team', role: 'owner' },
  } }),
}));
vi.mock('./assetClient', () => ({ assetRequest: async () => ({ jobs: [], assets: [], total: 0, nextOffset: null }) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: async () => ({}) }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let refresh: ReturnType<typeof deferred<Response>>;
let rename: ReturnType<typeof deferred<Response>>;
const renameRequest = { path: '/api/design/projects/one', body: { workspaceId: 'team', title: 'Published' } };
const visibilityRequest = { path: '/api/design/projects/one/visibility', body: { workspaceId: 'team', visibility: 'team' } };
let writes: { path: string; body: object }[];
let trashed: string[];
const titles = () => [...document.querySelectorAll('.om-asset-tile-caption strong')].map(node => node.textContent).sort();
const render = () => act(async () => root.render(<AssetsPage active />));

beforeEach(() => {
  workspaceId = 'team';
  writes = [];
  trashed = [];
  refresh = deferred<Response>();
  rename = deferred<Response>();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true });
  const loaded = new Set<string>();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input);
    const projects = ['one', 'two', 'three'].map((id, index) => ({
      id, projectId: id, workspaceId, title: workspaceId === 'team' ? ['Draft', 'Draft B', 'Draft C'][index] : 'Other ' + id,
      scenario: 'deck', entry: 'index.html', source: 'blank', createdAt: 1, updatedAt: 2, trashedAt: null,
      revision: 'r', versionId: null, versionLabel: null, templateId: null, designSystemId: null,
      ownerMemberId: 'member', isOwner: true, capabilities: { canManageProject: true, canWrite: true }, visibility: 'private',
    }));
    if (path === '/api/design/session') return Response.json({
      authenticated: true, activeWorkspaceId: workspaceId, user: { appUserId: 'user' },
      workspaces: [{ workspaceId, workspaceMemberId: 'member' }],
    });
    if (path === designRoutes.projects) return Response.json({ projects });
    if (path === '/api/design/workspaces/' + workspaceId + '/projects') {
      if (loaded.has(workspaceId)) return refresh.promise;
      loaded.add(workspaceId);
      return Response.json(projects);
    }
    if (init?.method === 'PATCH') {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      if (path === renameRequest.path) return rename.promise;
      return Response.json({ error: 'Unavailable' }, { status: 503 });
    }
    if (init?.method === 'POST' && path.endsWith('/trash')) {
      const projectId = path.split('/').at(-2)!;
      trashed.push(projectId);
      return Response.json({ projectId, workspaceId, action: 'trash', deletedAt: '2026-12-30T00:00:00Z' });
    }
    return Response.json({ projects: [], assets: [], games: [] });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
});

async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')]
    .find(node => node.textContent?.trim() === label);
  expect(button, document.body.textContent!).toBeDefined();
  await act(async () => button!.click());
}

async function enter(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function saveEdit() {
  await render();
  await click('Design');
  expect(titles()).toEqual(['Draft', 'Draft B', 'Draft C']);
  const card = document.querySelector('strong[title=Draft]')!.closest('[data-project-card]')!;
  await act(async () => card.querySelector<HTMLButtonElement>('.om-project-card-more')!.click());
  await click('Edit project');
  await enter('Project name', 'Published');
  await act(async () => document.querySelector<HTMLButtonElement>('[role=radio][aria-checked=false]')!.click());
  await click('Save');
}

it.each([
  { query: 'Draft', status: 'pending', matches: ['Draft B', 'Draft C'], ids: ['three', 'two'] },
  { query: 'Draft', status: 'failed', matches: ['Draft B', 'Draft C'], ids: ['three', 'two'] },
  { query: 'Published', status: 'pending', matches: ['Published'], ids: ['one'] },
])('uses the saved title for bulk trash after visibility fails ($query, refresh $status)', async ({ query, status, matches, ids }) => {
  await saveEdit();
  await act(async () => rename.resolve(Response.json({ projectId: 'one', title: 'Published' })));
  expect(writes).toEqual([renameRequest, visibilityRequest]);
  expect(document.querySelector('.om-asset-action-dialog [role=alert]')?.textContent)
    .toBe('Project renamed. Failed to update visibility.');
  await click('Cancel');
  if (status === 'failed') {
    await act(async () => refresh.resolve(Response.json({ error: 'Unavailable' }, { status: 503 })));
    expect(document.body.textContent).toContain('Could not load design projects');
  }
  expect(titles()).toEqual(['Draft B', 'Draft C', 'Published']);
  await enter('Search design projects', query);
  expect(titles()).toEqual(matches);
  await click('Select');
  await click('Select all');
  await click('Move to trash (' + ids.length + ')');
  expect(document.querySelector('.om-asset-action-dialog')?.textContent).toContain(`Move ${ids.length} selected asset`);
  await click('Move to trash');
  expect(trashed.sort()).toEqual(ids);
});

it('discards an in-flight edit when the workspace changes', async () => {
  await saveEdit();
  expect(writes).toEqual([renameRequest]);
  workspaceId = 'other';
  await render();
  await act(async () => rename.resolve(Response.json({ projectId: 'one', title: 'Published' })));
  expect(document.querySelector('input[aria-label="Project name"]')).toBeNull();
  expect(titles()).toEqual(['Other one', 'Other three', 'Other two']);
  expect(writes).toEqual([renameRequest]);
  expect(trashed).toEqual([]);
});
