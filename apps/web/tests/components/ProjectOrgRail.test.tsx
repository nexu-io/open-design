// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type {
  ProjectDisplayStatus,
  ProjectGroup,
  ProjectOrgItem,
  ProjectTaskState,
} from '@open-design/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryNavRail } from '../../src/components/EntryNavRail';
import { formatCompactRelativeTime } from '../../src/components/entry-nav-rail/RailRecentRow';
import { ProjectSearchModal } from '../../src/components/ProjectSearchModal';
import { RecentProjectsStrip } from '../../src/components/RecentProjectsStrip';
import { I18nProvider } from '../../src/i18n';
import {
  partitionProjectsByOrg,
  type ProjectOrganizationController,
} from '../../src/state/project-organization';
import type { Project } from '../../src/types';

function makeProject(id: string, ts: number, name = `Project ${id}`): Project {
  return {
    id,
    name,
    skillId: null,
    designSystemId: null,
    createdAt: ts,
    updatedAt: ts,
    lastUserQueryAt: ts,
  } as Project;
}

function makeOrgController(
  initial: { groups?: ProjectGroup[]; items?: ProjectOrgItem[] } = {},
): ProjectOrganizationController {
  const groups = initial.groups ?? [];
  const items = initial.items ?? [];
  return {
    scopeKey: 'local',
    loaded: true,
    lastError: null,
    clearError: vi.fn(),
    groups,
    groupsById: new Map(groups.map((g) => [g.id, g])),
    itemsById: new Map(items.map((i) => [i.projectId, i])),
    createGroup: vi.fn(async (name, color = 'slate') => ({
      id: 'grp-new',
      scopeKey: 'local',
      name,
      color,
      sortOrder: groups.length,
      collapsed: false,
      createdAt: 1,
      updatedAt: 1,
    })),
    renameGroup: vi.fn(async () => {}),
    setGroupColor: vi.fn(async () => {}),
    setGroupCollapsed: vi.fn(async () => {}),
    toggleGroupCollapsed: vi.fn(async () => {}),
    deleteGroup: vi.fn(async () => {}),
    reorderGroups: vi.fn(async () => {}),
    moveProjectToGroup: vi.fn(async () => {}),
    reorderProjectsInContainer: vi.fn(async () => {}),
    setProjectPinned: vi.fn(async () => {}),
    setProjectTaskState: vi.fn(async () => {}),
    archiveProject: vi.fn(async () => {}),
    unarchiveProject: vi.fn(async () => {}),
    batchArchive: vi.fn(async () => {}),
    batchUnarchive: vi.fn(async () => {}),
    batchMoveToGroup: vi.fn(async () => {}),
  };
}

afterEach(() => {
  cleanup();
});

describe('partitionProjectsByOrg', () => {
  it('separates focus, grouped, ungrouped, and archived items cleanly with manual ordering', () => {
    const projects = [
      makeProject('p1', 100),
      makeProject('p2', 200),
      makeProject('p3', 300),
      makeProject('p4', 400),
      makeProject('p5', 500),
    ];
    const groups: ProjectGroup[] = [
      {
        id: 'g1',
        scopeKey: 'local',
        name: '橱窗',
        color: 'blue',
        sortOrder: 0,
        collapsed: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const itemsById = new Map<string, ProjectOrgItem>([
      [
        'p1',
        {
          scopeKey: 'local',
          projectId: 'p1',
          groupId: 'g1',
          sortOrder: 0,
          pinned: true,
          taskState: 'none',
          archivedAt: null,
          updatedAt: 1,
        },
      ],
      [
        'p2',
        {
          scopeKey: 'local',
          projectId: 'p2',
          groupId: 'g1',
          sortOrder: 1,
          pinned: false,
          taskState: 'todo',
          archivedAt: null,
          updatedAt: 1,
        },
      ],
      [
        'p3',
        {
          scopeKey: 'local',
          projectId: 'p3',
          groupId: null,
          sortOrder: null,
          pinned: false,
          taskState: 'doing',
          archivedAt: null,
          updatedAt: 1,
        },
      ],
      [
        'p5',
        {
          scopeKey: 'local',
          projectId: 'p5',
          groupId: 'g1',
          sortOrder: 0,
          pinned: false,
          taskState: 'done',
          archivedAt: 999,
          updatedAt: 999,
        },
      ],
    ]);
    const runStatusByProjectId = new Map<string, ProjectDisplayStatus>([
      ['p4', 'running'],
    ]);

    const result = partitionProjectsByOrg({ projects, groups, itemsById, runStatusByProjectId });

    // Pinned section contains ONLY pinned items (p1); archived p5 excluded.
    // Pinned items move out of their original group/ungrouped list (no duplicates).
    expect(result.focused.map((p) => p.id)).toEqual(['p1']);
    expect(result.groupBuckets[0]?.projects.map((p) => p.id)).toEqual(['p2']);
    expect(result.ungrouped.map((p) => p.id)).toEqual(['p4', 'p3']);
    expect(result.archived.map((p) => p.id)).toEqual(['p5']);
  });
});

describe('EntryNavRail + ProjectOrgRail UI', () => {
  it('renders groups, focus zone, archived disclosure, inline group creator, and row org actions', async () => {
    const groups: ProjectGroup[] = [
      {
        id: 'g1',
        scopeKey: 'local',
        name: '橱窗方案',
        color: 'blue',
        sortOrder: 0,
        collapsed: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const items: ProjectOrgItem[] = [
      {
        scopeKey: 'local',
        projectId: 'p1',
        groupId: 'g1',
        sortOrder: 0,
        pinned: true,
        taskState: 'doing',
        archivedAt: null,
        updatedAt: 1,
      },
      {
        scopeKey: 'local',
        projectId: 'p3',
        groupId: null,
        sortOrder: null,
        pinned: false,
        taskState: 'none',
        archivedAt: 1000,
        updatedAt: 1000,
      },
    ];
    const projectOrg = makeOrgController({ groups, items });
    const projects = [
      makeProject('p1', 300, '橱窗界面背景'),
      makeProject('p2', 200, '背包设计'),
      makeProject('p3', 100, '旧草稿归档'),
    ];

    const onCreateInGroup = vi.fn();

    render(
      <I18nProvider initial="zh-CN">
        <EntryNavRail
          view="home"
          onViewChange={() => {}}
          onNewProject={() => {}}
          open
          context={null}
          recentProjects={projects}
          projectOrg={projectOrg}
          onCreateProjectInGroup={onCreateInGroup}
          onOpenRecentProject={() => {}}
          onRenameRecentProject={() => {}}
          onDeleteRecentProject={async () => true}
        />
      </I18nProvider>,
    );

    // Pinned zone shows p1 with its origin group subtitle, and p1 does NOT duplicate in g1
    const focusZone = screen.getByTestId('entry-nav-focus-section');
    expect(within(focusZone).getByText('橱窗界面背景')).toBeTruthy();
    expect(within(focusZone).getByTestId('entry-nav-pinned-origin').textContent).toContain('橱窗方案');
    fireEvent.click(within(focusZone).getByTestId('entry-nav-quick-pin'));
    expect(projectOrg.setProjectPinned).toHaveBeenCalledWith('p1', false);

    // Group section shows g1 header without duplicating pinned p1 inside it,
    // and clicking the + button beside ⋮ starts a new session inside g1
    const groupBlock = screen.getByTestId('entry-nav-group-g1');
    expect(within(groupBlock).getByText('橱窗方案')).toBeTruthy();
    expect(within(groupBlock).queryByText('橱窗界面背景')).toBeNull();
    fireEvent.click(within(groupBlock).getByTestId('entry-nav-group-new-session-g1'));
    expect(onCreateInGroup).toHaveBeenCalledWith('g1');

    // Ungrouped shows p2 (not archived p3)
    const ungrouped = screen.getByTestId('entry-nav-ungrouped-section');
    expect(within(ungrouped).getByText('背包设计')).toBeTruthy();
    expect(within(ungrouped).queryByText('旧草稿归档')).toBeNull();

    // Archived section starts collapsed and reveals p3 when toggled
    const archiveToggle = screen.getByTestId('entry-nav-archive-toggle');
    expect(archiveToggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(archiveToggle);
    expect(screen.getByText('旧草稿归档')).toBeTruthy();

    // Inline group creation calls createGroup
    fireEvent.click(screen.getByTestId('entry-nav-new-group'));
    const input = screen.getByTestId('entry-nav-new-group-input');
    fireEvent.change(input, { target: { value: '视频实验' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('entry-nav-new-group-form'));
    });
    expect(projectOrg.createGroup).toHaveBeenCalledWith('视频实验', 'blue');

    // Open ungrouped row p2 menu -> archive triggers archiveProject + shows undo toast
    const p2More = within(ungrouped).getByTestId('entry-nav-recent-more');
    fireEvent.click(p2More);
    fireEvent.click(screen.getByTestId('entry-nav-recent-archive'));
    expect(projectOrg.archiveProject).toHaveBeenCalledWith('p2');
    expect(screen.getByTestId('entry-nav-archive-undo-toast')).toBeTruthy();
    fireEvent.click(screen.getByTestId('entry-nav-archive-undo-btn'));
    expect(projectOrg.unarchiveProject).toHaveBeenCalledWith('p2');

    // Hover quick-action buttons on active row p2 (Pin + Archive) and archived row p3 (Unarchive)
    fireEvent.click(within(ungrouped).getByTestId('entry-nav-quick-pin'));
    expect(projectOrg.setProjectPinned).toHaveBeenCalledWith('p2', true);
    fireEvent.click(within(ungrouped).getByTestId('entry-nav-quick-archive'));
    expect(projectOrg.archiveProject).toHaveBeenCalledTimes(2);
    const archiveSection = screen.getByTestId('entry-nav-archive-section');
    fireEvent.click(within(archiveSection).getByTestId('entry-nav-quick-unarchive'));
    expect(projectOrg.unarchiveProject).toHaveBeenCalledWith('p3');
  });
});

describe('RecentProjectsStrip & ProjectSearchModal organization integration', () => {
  it('separates archived tab and filters by group in RecentProjectsStrip', () => {
    const groups: ProjectGroup[] = [
      {
        id: 'g1',
        scopeKey: 'local',
        name: '品牌视觉',
        color: 'emerald',
        sortOrder: 0,
        collapsed: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const items: ProjectOrgItem[] = [
      {
        scopeKey: 'local',
        projectId: 'p1',
        groupId: 'g1',
        sortOrder: 0,
        pinned: false,
        taskState: 'todo' as ProjectTaskState,
        archivedAt: null,
        updatedAt: 1,
      },
      {
        scopeKey: 'local',
        projectId: 'p2',
        groupId: null,
        sortOrder: null,
        pinned: false,
        taskState: 'none',
        archivedAt: 500,
        updatedAt: 500,
      },
    ];
    const projectOrg = makeOrgController({ groups, items });
    const projects = [
      makeProject('p1', 200, '品牌主页'),
      makeProject('p2', 100, '历史旧稿'),
    ];

    render(
      <I18nProvider initial="zh-CN">
        <RecentProjectsStrip
          projects={projects}
          projectOrg={projectOrg}
          heading="全部项目"
          space="drafts"
          onOpen={() => {}}
        />
      </I18nProvider>,
    );

    // Active tab hides archived p2 and displays group pill for p1
    expect(screen.getByText('品牌主页')).toBeTruthy();
    expect(screen.queryByText('历史旧稿')).toBeNull();
    expect(screen.getByTestId('recent-projects-card-group-p1').textContent).toContain('品牌视觉');

    // Switch to archived tab -> shows p2 and hides p1
    fireEvent.click(screen.getByTestId('recent-projects-collection-archived'));
    expect(screen.getByText('历史旧稿')).toBeTruthy();
    expect(screen.queryByText('品牌主页')).toBeNull();
  });

  it('keeps archived items searchable with group and archived badges in ProjectSearchModal', () => {
    const groups: ProjectGroup[] = [
      {
        id: 'g1',
        scopeKey: 'local',
        name: '橱窗组',
        color: 'amber',
        sortOrder: 0,
        collapsed: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const items: ProjectOrgItem[] = [
      {
        scopeKey: 'local',
        projectId: 'p1',
        groupId: 'g1',
        sortOrder: 0,
        pinned: false,
        taskState: 'none',
        archivedAt: null,
        updatedAt: 1,
      },
      {
        scopeKey: 'local',
        projectId: 'p2',
        groupId: null,
        sortOrder: null,
        pinned: false,
        taskState: 'none',
        archivedAt: 999,
        updatedAt: 999,
      },
    ];
    const projectOrg = makeOrgController({ groups, items });
    const projects = [
      makeProject('p1', 100, '方案一'),
      makeProject('p2', 900, '归档旧方案'),
    ];

    render(
      <I18nProvider initial="zh-CN">
        <ProjectSearchModal
          projects={projects}
          projectOrg={projectOrg}
          onOpenProject={() => {}}
          onClose={() => {}}
        />
      </I18nProvider>,
    );

    // Active p1 appears before archived p2 even though p2 has newer updatedAt
    const options = screen.getAllByRole('option');
    expect(options[0]?.getAttribute('data-testid')).toBe('project-search-item-p1');
    expect(options[1]?.getAttribute('data-testid')).toBe('project-search-item-p2');
    expect(screen.getByTestId('project-search-group-p1').textContent).toContain('橱窗组');
    expect(screen.getByTestId('project-search-archived-p2').textContent).toContain('已归档');

    // Searching by group name finds p1
    fireEvent.change(screen.getByTestId('project-search-input'), { target: { value: '橱窗' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByTestId('project-search-item-p1')).toBeTruthy();
  });

  it('formats compact relative timestamps cleanly across buckets', () => {
    const now = new Date(2026, 10, 30, 12, 0, 0).getTime();
    expect(formatCompactRelativeTime(now - 20_000, now, 'zh-CN')).toBe('刚刚');
    expect(formatCompactRelativeTime(now - 20_000, now, 'en')).toBe('now');
    expect(formatCompactRelativeTime(now - 15 * 60_000, now, 'zh-CN')).toBe('15m');
    expect(formatCompactRelativeTime(now - 13 * 3_600_000, now, 'zh-CN')).toBe('13h');
    expect(formatCompactRelativeTime(now - 3 * 86_400_000, now, 'zh-CN')).toBe('3d');
    expect(formatCompactRelativeTime(now - 14 * 86_400_000, now, 'zh-CN')).toBe('2w');
    expect(formatCompactRelativeTime(new Date(2026, 9, 18, 12, 0, 0).getTime(), now, 'zh-CN')).toBe('10/18');
    expect(formatCompactRelativeTime(new Date(2025, 9, 18, 12, 0, 0).getTime(), now, 'zh-CN')).toBe('25/10');
  });
});
