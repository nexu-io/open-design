// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { AssetDesignProject } from './assetDesignTrash';
import { AssetsBulkActionBar } from './AssetsLibraryOverlays';
import { DesignProjectsRow } from './StudioProjectsSection';
import { useAssetsLibraryActions } from './useAssetsLibraryActions';
import { useAssetsLibrarySummary } from './useAssetsPageUpgrades';

vi.mock('../i18n/I18n', () => ({
  ensureLocaleNamespaces: vi.fn(),
  useI18n: () => ({ locale: 'zh-CN', t: (text: string) => text === 'Design' ? '设计' : text }),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const projects: AssetDesignProject[] = ['1', '2', '3', '4', '5', '6'].map(id => ({
  id, title: '设计 ' + id, scenario: id === '6' ? undefined : 'deck', entry: 'index.html',
  designSystemId: id === '1' || id === '6' ? 'system' : null, templateId: null, source: 'blank',
  createdAt: 1, updatedAt: 2, trashedAt: null, revision: 'r', versionId: null, versionLabel: null,
  isOwner: true, canManageProject: true,
}));
const remove = vi.fn(async () => {});
let root: ReturnType<typeof createRoot>;
let summary: ReturnType<typeof useAssetsLibrarySummary>;
let actions: ReturnType<typeof useAssetsLibraryActions>;

function Harness({ shelf, filter }: { shelf: boolean; filter?: string }) {
  const query = shelf ? '设计' : '';
  const library = useAssetsLibrarySummary({
    studio: false, kind: 'all', studioProjectView: shelf ? null : 'design',
    designScenarioFilter: filter, showAllProjectsShelf: shelf, workspaceReadOnly: false, isTeamWorkspace: true,
    query, source: 'all', browserTotal: 0, visibleAssets: [], designProjects: projects,
    motionProjects: [], games: [], tvProjects: [], trashedDesignProjects: [], trashedMotionProjects: [],
    gameStudioEnabled: false, opentvCloudEnabled: false, gameRowColumns: 1,
  });
  const bulk = useAssetsLibraryActions({
    studio: false, kind: 'all', gamesView: false, designView: !shelf, motionView: false,
    workspaceReadOnly: false, visibleAssets: [], designProjects: projects, selectableIds: library.visibleBulkIds,
    onBulkRemoveProject: remove, selected: undefined, selectedAssetRef: { current: undefined }, versionId: '',
    setSelected: vi.fn(), setVersionId: vi.fn(), closePreview: vi.fn(), refresh: vi.fn(), update: vi.fn(),
    startDraft: vi.fn(), locale: 'zh-CN', t: text => text, showToast: vi.fn(), onError: vi.fn(),
  });
  useLayoutEffect(() => {
    summary = library;
    actions = bulk;
  });
  return <>
    {shelf && <DesignProjectsRow data={{ projects, error: false, retry: vi.fn(), refresh: vi.fn() }}
      query={query} onViewAll={vi.fn()} />}
    <AssetsBulkActionBar kind="all" workspaceReadOnly={false} visibleAssets={[]}
      selectableIds={library.visibleBulkIds} actions={bulk} onExitTrash={vi.fn()} />
  </>;
}

async function renderLibrary(shelf: boolean, filter?: string) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Harness shelf={shelf} filter={filter} />));
}

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it('excludes unknown types with a design system from filtered counts and selection', async () => {
  await renderLibrary(false, 'design-system');
  expect(summary.activeSearchResultCount).toBe(1);
  expect(summary.visibleBulkIds).toEqual(['design:1']);
});

it('counts unknown types in the unfiltered Design tab without selecting them', async () => {
  await renderLibrary(false);
  expect(summary.activeSearchResultCount).toBe(6);
  expect(summary.visibleBulkIds).toEqual(['design:1', 'design:2', 'design:3', 'design:4', 'design:5']);
});

it('limits localized shelf results before skipping unknown types for bulk trash', async () => {
  await renderLibrary(true);
  expect(document.body.textContent).toContain('设计 6');
  expect(document.body.textContent).not.toContain('设计 5');
  await act(async () => actions.setBulkSelecting(true));
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Select all')!.click());
  await act(async () => actions.runBulkTrashOrRestore(true));
  expect(remove.mock.calls).toEqual(['1', '2', '3', '4'].map(id => ['design', id]));
});
