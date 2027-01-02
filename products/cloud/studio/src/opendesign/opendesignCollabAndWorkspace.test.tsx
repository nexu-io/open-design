// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cloudLabels } from '../../../packages/opendesign-studio/src/collab/cloud-labels';
import { PresenceBar } from '../../../packages/opendesign-studio/src/collab/PresenceBar';
import {
  canOpenBrowserConsole,
  openBrowserMembersConsole,
} from '../../../packages/opendesign-studio/src/collab/browser-workspace';
import { isBrowserWorkspace } from '../../../packages/opendesign-studio/src/collab/workspace-identity';
import { CloudComments } from '../../../packages/opendesign-studio/src/comments/CloudComments';
import { CloudCommentStream } from '../../../packages/opendesign-studio/src/comments/CloudCommentStream';
import { useCloudComments, type CloudCommentScope } from '../../../packages/opendesign-studio/src/comments/useCloudComments';
import { teamConsoleUrl } from '../../../packages/opendesign-studio/src/components/EntryNavRail';
import { CloudDesignLanding } from '../../../packages/opendesign-studio/src/components/cloud/CloudDesignLanding';
import { category as classifyDesignLandingCategory } from '../../../packages/opendesign-studio/src/components/cloud/design-landing-catalog';
import { CloudProjectActions } from '../../../packages/opendesign-studio/src/components/cloud/CloudProjectActions';
import { CloudStudio } from '../../../packages/opendesign-studio/src/components/cloud/CloudStudio';
import { projectMoveCopy } from '../../../packages/opendesign-studio/src/components/cloud/project-move-copy';
import { CloudVisualEditPanel } from '../../../packages/opendesign-studio/src/components/cloud/CloudVisualEditPanel';
import { CloudWorkspace, preloadCloudProjectSession } from '../../../packages/opendesign-studio/src/components/cloud/CloudWorkspace';
import { CloudWorkspaceSwitcher } from '../../../packages/opendesign-studio/src/components/cloud/CloudWorkspaceSwitcher';
import { useCloudWorkspaceSession } from '../../../packages/opendesign-studio/src/components/cloud/useCloudWorkspaceSession';
import { workspaceReadOnlyState } from '../../../packages/opendesign-studio/src/components/cloud/workspace-readonly-copy';
import {
  applyVisualPatchToHtml,
  canDeleteVisualElement,
  describeVisualElement,
} from '../../../packages/opendesign-studio/src/edit-mode/cloud-visual-engine';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import { OpenDesignRouterProvider } from '../../../packages/opendesign-studio/src/router';
import { OPEN_DESIGN_MESSAGES } from '../../../packages/opendesign-studio/src/i18n/messages';
import {
  DesignCloudApiError,
  createDesignCloudClient,
  type DesignCloudClient,
  type DesignCommentRecord,
  type DesignProjectDetail,
  type DesignProjectState,
  type DesignProjectSummary,
  type DesignVersionRecord,
} from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { createDesignCloudProjectController } from '../../../packages/opendesign-studio/src/providers/design-cloud-controller';
import {
  clearDesignCloudCaches,
  invalidateDesignSessionCache,
  peekCachedDesignSystems,
  peekCachedDesignTemplates,
} from '../../../packages/opendesign-studio/src/providers/design-cloud-cache';
import {
  installWorkbenchHost,
  workbenchHost,
  type WorkbenchHost,
} from '../../../packages/opendesign-studio/src/platform/hosted-runtime';
import type { WorkspaceCollabContext } from '../../../packages/opendesign-studio/src/shims/contracts';
import { OpenDesignToolbarProvider, preloadOpenDesignColorField } from './openDesignToolbar';
import { cloudExportMenuItems } from '../../../packages/opendesign-studio/src/components/FileViewer';
import { buildSelectedFilesZipBlob } from '../../../packages/opendesign-studio/src/components/cloud/CloudDesignFilesView';
import JSZip from 'jszip';

const activeRoots: Array<{ root: Root; container: HTMLElement }> = [];
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => Promise.all([preloadCloudProjectSession(), preloadOpenDesignColorField()]));

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  while (activeRoots.length > 0) {
    const entry = activeRoots.pop()!;
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();
  }
});

async function flushUi(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function mount(node: React.ReactNode): { root: Root; container: HTMLElement } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  activeRoots.push({ root, container });
  act(() => {
    root.render(node);
  });
  return { root, container };
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
  descriptor?.set?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new Event('change', { bubbles: true }));
}

function makeDualSessionResponse(activeWorkspaceId: string, includeTeam = true, teamWriteAccess: 'writable' | 'read_only' | 'unknown' = 'writable') {
  return {
    authenticated: true,
    user: {
      authUserId: 'oidc_u1',
      appUserId: 'app_u1',
      displayName: 'Author One',
      email: 'author@example.test',
      avatarUrl: null,
    },
    activeWorkspaceId,
    canSwitchWorkspace: includeTeam,
    amrConsoleUrl: 'https://open-design.ai/cloud',
    workspaces: [
      {
        workspaceId: 'ws_personal',
        workspaceName: 'Personal',
        workspaceType: 'personal' as const,
        workspaceMemberId: 'mem_personal',
        role: 'owner' as const,
        lifecycleState: 'active' as const,
        effectiveWriteAccess: 'writable' as const,
        isDefault: true,
      },
      ...(includeTeam
        ? [{
            workspaceId: 'ws_team',
            workspaceName: 'Design Team',
            workspaceType: 'team' as const,
            workspaceMemberId: 'mem_team',
            role: 'member' as const,
            lifecycleState: 'active' as const,
            effectiveWriteAccess: teamWriteAccess,
            isDefault: false,
          }]
        : []),
    ],
  };
}

function mountEditorToolbar({
  locale = 'zh-CN', visibility = 'team', workspaceType = 'team', manage = true, previewTools = false, workspaceReadOnly = false,
}: {
  locale?: 'zh-CN' | 'en';
  visibility?: DesignProjectDetail['visibility'];
  workspaceType?: 'team' | 'personal';
  manage?: boolean;
  workspaceReadOnly?: boolean;
  previewTools?: boolean;
} = {}) {
  const client = createDesignCloudClient('team', undefined, 'owner');
  const project: DesignProjectDetail = {
    projectId: 'example', workspaceId: 'team', ownerMemberId: 'owner', isOwner: true,
    title: 'Demo', entryPath: 'index.html', projectMode: 'editable', visibility, filesManifest: [],
    createdAt: '', updatedAt: '', headRevision: '1', currentVersionId: null, templateId: null, description: '',
    capabilities: {
      canWrite: true, canComment: true, canExport: true, canFork: true,
      canManageProject: manage, canPublish: manage, canRestoreVersion: true, canStopShare: manage,
    },
  };
  const state = createDesignCloudProjectController({ client, projectId: project.projectId }).getState();
  const toggle = vi.fn();
  const reload = vi.fn();
  const version: DesignVersionRecord = {
    version_id: 'second', project_id: project.projectId, shelf_revision: '2', source: 'agent',
    label: 'v2', summary: '', restored_from_version_id: null, request_id: null, created_by_app_user_id: 'u',
    created_by_member_id: 'owner', files_manifest: [], created_at: '2026-12-21T06:15:00Z',
  };
  const listVersions = vi.fn(async () => [
    version, { ...version, shelf_revision: '1', version_id: 'first', source: 'init' as const, label: '自定义名称' },
  ]);
  const onSelect = vi.fn(), onExport = vi.fn(), onOpenChange = vi.fn(), onVisibilityChange = vi.fn();
  function Editor() {
    const comments = useCloudComments(undefined);
    return <CloudStudio companion embedded
      {...(previewTools && { renderDrawer: () => null, onFilesViewChange: vi.fn(), onViewportChange: vi.fn(), onZoomChange: vi.fn(),
        onCaptureScreenshot: vi.fn(), onToggleBrowserFullscreen: vi.fn() })}
      cloud={{ client, project, workspaceType, workspaceReadOnly, onVisibilityChange, onForkSuccess: vi.fn() }}
      comments={comments} state={state} manifest={project.filesManifest} path={project.entryPath}
      versionMenu={{ controller: { listVersions }, versionId: version.version_id, onSelect }}
      exportMenu={{ items: cloudExportMenuItems(project.capabilities), onOpenChange, onExport }}
      toggle={toggle} onReload={reload} onSourceChange={vi.fn()} onSelectFile={vi.fn()} onFilesOpenChange={vi.fn()}
      source={false} annotate={false} pending={false} dirty={false} revoked={false} historical={false}
      notices={null} children={null} />;
  }
  const { container } = mount(<OpenDesignLocaleProvider locale={locale}>
    <OpenDesignToolbarProvider><Editor /></OpenDesignToolbarProvider>
  </OpenDesignLocaleProvider>);
  const header = container.querySelector('header')!;
  return { header, toggle, reload, listVersions, onSelect, onExport, onOpenChange, version, client, project, onVisibilityChange };
}

it('shows a red badge only for new comments from others, isolated by project and viewer', () => {
  function Trigger({ ids, viewer = 'me', projectId = 'badge-project', open = false }: {
    ids: string[]; viewer?: string; projectId?: string; open?: boolean;
  }) {
    const controller = useCloudComments(undefined);
    const rows = ids.map(commentId => ({
      commentId, projectId, authorMemberId: commentId === 'mine' ? 'me' : 'external:guest',
      status: 'open',
    } as DesignCommentRecord));
    return <OpenDesignLocaleProvider locale="zh-CN">
      <CloudComments {...controller} comments={rows} workspaceId="badge-workspace" projectId={projectId}
        viewerMemberId={viewer} streamOpen={open} onOpenStream={() => {}} />
    </OpenDesignLocaleProvider>;
  }
  const { container, root } = mount(<Trigger ids={['old']} />);
  const badge = () => container.querySelector('[data-slot="badge-indicator"]');
  expect(badge()).toBeNull();
  act(() => root.render(<Trigger ids={['old', 'mine']} />));
  expect(badge()).toBeNull();
  const ids = ['old', 'mine', 'new'];
  act(() => root.render(<Trigger ids={ids} />));
  expect(badge()?.textContent).toBe('1');
  expect(badge()?.getAttribute('data-variant')).toBe('danger');
  act(() => root.render(<Trigger ids={ids} viewer="someone-else" />));
  expect(badge()).toBeNull();
  act(() => root.render(<Trigger ids={ids} projectId="another-project" />));
  expect(badge()).toBeNull();
  act(() => root.render(<Trigger ids={ids} />));
  expect(badge()?.textContent).toBe('1');
  act(() => root.render(<Trigger ids={ids} open />));
  expect(badge()).toBeNull();
  act(() => root.render(<Trigger key="remount" ids={ids} />));
  expect(badge()).toBeNull();
});

it('uses compact mode tabs and Studio tooltips for editor and collaboration controls', async () => {
  const { header, toggle, reload } = mountEditorToolbar();
  expect(header.querySelector('button[title]')).toBeNull();
  expect(header.querySelector('[role="tablist"]')?.getAttribute('data-size')).toBe('mini');
  expect(header.querySelector('button[aria-label="演讲者备注"]')).toBeNull();
  for (const name of ['评论', '版本历史', '导出', '刷新', '创建副本']) {
    const button = header.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    await act(async () => button.focus());
    const tip = document.querySelector('[role="tooltip"]');
    expect(tip?.textContent).toBe(name);
    expect(tip?.classList.contains('studio-toolbar-tooltip')).toBe(true);
    expect(tip?.getAttribute('data-side')).toBe('bottom');
    expect(button.getAttribute('aria-describedby')).toBe(tip?.id);
    await act(async () => button.blur());
    await flushUi();
  }
  const comment = header.querySelector<HTMLButtonElement>('button[aria-label="评论"]')!;
  const trigger = comment.parentElement!;
  vi.useFakeTimers();
  try {
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      comment.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(250);
    });
  } finally {
    vi.useRealTimers();
  }
  expect(document.querySelector('.studio-tooltip[role="tooltip"]')?.textContent).toBe('评论');
  await act(async () => comment.click());
  expect(toggle).toHaveBeenCalledWith('comments');
  await act(async () => header.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!.click());
  expect(reload).toHaveBeenCalledOnce();
});

it('offers eligible downloads in an anchored export menu and closes on selection', async () => {
  const { header, onOpenChange, onExport, toggle } = mountEditorToolbar();
  const exportButton = header.querySelector<HTMLButtonElement>('button[aria-label="导出"]')!;
  expect(exportButton.textContent).toBe('导出');
  expect(exportButton.querySelector('svg')).not.toBeNull();
  expect(exportButton.getAttribute('aria-haspopup')).toBe('menu');
  await act(async () => exportButton.click());
  await flushUi();
  expect(onOpenChange.mock.calls[0]?.[0]).toBe(true);
  const menu = document.querySelector('[data-menu-panel][role="menu"][aria-label="导出"]')!;
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map(item => item.textContent)).toEqual(['导出 HTML', '导出 ZIP', '导出 PNG', '导出 JPG', '导出 PDF', '打印 / 矢量 PDF', '导出 PPTX']);
  expect(items.every(item => item.querySelector('.motion-menu-icon svg'))).toBe(true);
  expect(items.at(-1)?.getAttribute('aria-disabled')).toBe('true');
  expect(toggle).not.toHaveBeenCalledWith('export');
  await act(async () => items[1]!.click());
  await flushUi();
  expect(onExport).toHaveBeenCalledWith('zip');
  expect(exportButton.getAttribute('aria-expanded')).toBe('false');
});

it('loads versions on demand and shows one title per revision in the menu', async () => {
  const { header, listVersions, version, onSelect, toggle } = mountEditorToolbar();
  const versionsButton = header.querySelector<HTMLButtonElement>('button[aria-label="版本历史"]')!;
  expect(versionsButton.textContent).toBe('');
  expect(versionsButton.querySelector('svg')).not.toBeNull();
  expect(listVersions).not.toHaveBeenCalled();
  await act(async () => versionsButton.click());
  await flushUi();
  const history = document.querySelector('[data-menu-panel][role="menu"][aria-label="版本历史"]')!;
  const versions = [...history.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(versions).toHaveLength(2);
  expect(versions[0]!.getAttribute('aria-current')).toBe('true');
  expect(versions[0]!.textContent).toContain('版本 2');
  expect(versions[0]!.textContent).not.toContain('v2');
  expect(versions[0]!.textContent).toContain('AI 编辑');
  expect(versions[0]!.querySelector('time')?.dateTime).toBe(version.created_at);
  expect(versions[1]!.textContent).toContain('自定义名称');
  expect(toggle).not.toHaveBeenCalledWith('versions');
  await act(async () => versions[1]!.click());
  await flushUi();
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ version_id: 'first' }));
  expect(versionsButton.getAttribute('aria-expanded')).toBe('false');
});

it('distinguishes an empty history from a load failure and retries when reopened', async () => {
  const { header, listVersions } = mountEditorToolbar();
  listVersions.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce([]);
  const button = header.querySelector<HTMLButtonElement>('button[aria-label="版本历史"]')!;
  for (const message of ['无法加载版本。', '暂无版本。']) {
    await act(async () => button.click());
    await flushUi();
    expect(document.querySelector('[role="menu"] [role="status"]')?.textContent).toBe(message);
    await act(async () => button.click());
    await flushUi();
  }
  expect(listVersions).toHaveBeenCalledTimes(2);
});

it('does not render a recent projects section above the template catalog even when editable projects exist', async () => {
  const projects = Array.from({ length: 8 }, (_, i) => ({
    projectId: String(i), title: 'Project ' + i, updatedAt: '2026-01-0' + (i + 1),
    projectMode: i === 7 ? 'archived' : 'editable',
  } as DesignProjectSummary));
  const { container } = mount(
    <OpenDesignLocaleProvider locale="zh-CN">
      <CloudDesignLanding catalogOnly hosted={false} pilotEnabled workspaceReadOnly={false}
        client={{} as DesignCloudClient} templates={[]} systems={[]} projects={projects}
        create={vi.fn()} renderProject={() => null} />
    </OpenDesignLocaleProvider>,
  );
  expect(container.querySelector('section[aria-label="最近项目"]')).toBeNull();
  expect(container.querySelector('a[href="/assets?tab=design"]')).toBeNull();
  expect(container.querySelector('h2')?.textContent).toBe('探索模板');
});

it('hides My Designs and Trash in the embedded catalog and keeps categories available while searching systems', async () => {
  const { container } = mount(
    <OpenDesignLocaleProvider locale="zh-CN">
      <CloudDesignLanding
        catalogOnly hosted={false} pilotEnabled workspaceReadOnly={false}
        client={{ buildTemplatePreviewUrl: () => 'about:blank' } as DesignCloudClient}
        templates={[{ templateId: 'mobile-app', title: 'Mobile demo', entryPath: 'index.html' }]}
        systems={[{ id: 'sample', name: 'Sample system', category: 'Brand', description: '', swatches: [], previewPages: [], readOnly: true }]}
        projects={[]} create={vi.fn()} renderProject={() => null}
        renderTrashedProject={() => null}
      />
    </OpenDesignLocaleProvider>,
  );
  expect(container.querySelector('h2')?.textContent).toBe('探索模板');
  const filters = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
  const [templates, systems] = filters;
  expect(templates.textContent).toBe('探索模板');
  expect(systems.textContent).toBe('设计体系');
  expect(filters.some(button => button.textContent?.includes('我的设计'))).toBe(false);
  expect(filters.some(button => button.textContent?.includes('回收站'))).toBe(false);
  const category = () => Array.from(container.querySelectorAll('button[aria-pressed]'))
    .find(item => item.textContent?.startsWith('移动应用')) as HTMLButtonElement;
  const search = () => container.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => category().click());
  expect(container.textContent).toContain('Mobile demo');
  await act(async () => systems.click());
  expect(systems.getAttribute('aria-pressed')).toBe('true');
  expect(category()).toBeUndefined();
  expect(container.textContent).not.toContain('Mobile demo');
  expect(container.textContent).toContain('Sample system');
  expect(search().placeholder).toContain('品牌');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), 'missing');
    search().dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.textContent).not.toContain('Sample system');
  await act(async () => templates.click());
  expect(systems.getAttribute('aria-pressed')).toBe('false');
  expect(search().value).toBe('');
  expect(category().getAttribute('aria-pressed')).toBe('true');
  expect(container.textContent).toContain('Mobile demo');
});

describe('OPEND-7960 workspace switcher & single-project move entry points', () => {
  it('marks cloud session contexts as browser_oidc and exposes workspace switcher & move actions', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/design/session')) {
        return new Response(JSON.stringify(makeDualSessionResponse('ws_personal', true, 'writable')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    let capturedContext: WorkspaceCollabContext | null = null;
    function SessionProbe() {
      const { runtime } = useCloudWorkspaceSession();
      useEffect(() => {
        capturedContext = runtime?.context ?? null;
      }, [runtime]);
      return null;
    }

    mount(<SessionProbe />);
    await flushUi();

    expect(capturedContext).not.toBeNull();
    expect(isBrowserWorkspace(capturedContext)).toBe(true);
    expect(capturedContext!.workspaceId).toBe('ws_personal');
    expect(capturedContext!.workspaceMemberId).toBe('mem_personal');

    // Workspace switcher renders Personal and switches cleanly.
    const selectSpy = vi.fn(async () => {});
    const { container: switcherContainer } = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <CloudWorkspaceSwitcher context={capturedContext!} select={selectSpy} disabled={false} />
      </OpenDesignLocaleProvider>,
    );
    await flushUi();
    const trigger = switcherContainer.querySelector('button');
    expect(trigger).not.toBeNull();
    expect(trigger?.disabled).toBe(false);

    // Project card actions include "移动到团队空间" when oidc is true and exclude read_only workspaces from targets.
    const summary: DesignProjectSummary = {
      projectId: 'proj_1',
      workspaceId: 'ws_personal',
      title: 'Landing Draft',
      visibility: 'private',
      projectMode: 'editable',
      headRevision: '1',
      currentVersionId: 'ver_1',
      entryFile: 'index.html',
      ownerMemberId: 'mem_personal',
      isOwner: true,
      isImported: false,
      capabilities: {
        canWrite: true,
        canComment: true,
        canFork: true,
        canRestoreVersion: true,
        canExport: true,
        canPublish: true,
        canStopShare: true,
        canManageProject: true,
      },
    };
    const fakeClient = {
      workspaceId: 'ws_personal',
      workspaceMemberId: 'mem_personal',
      renameProject: vi.fn(),
      moveProject: vi.fn(),
      trashProject: vi.fn(),
      deleteImportedCloudProject: vi.fn(),
    } as unknown as DesignCloudClient;

    // Make team workspace read_only in directory response to confirm move filters out read_only targets.
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify(makeDualSessionResponse('ws_personal', true, 'read_only')), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const { container: actionsContainer } = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <CloudProjectActions
          client={fakeClient}
          project={summary}
          workspaceId="ws_personal"
          workspaceType="personal"
          oidc={isBrowserWorkspace(capturedContext)}
          onChanged={() => {}}
        />
      </OpenDesignLocaleProvider>,
    );
    await flushUi();
    const menuTrigger = actionsContainer.querySelector('button');
    expect(menuTrigger).not.toBeNull();
    await act(async () => {
      menuTrigger!.click();
    });
    await flushUi();

    const menuItems = [...document.body.querySelectorAll('[role="menuitem"]')];
    const moveItem = menuItems.find(el => el.textContent?.includes('移动到团队空间'));
    expect(moveItem).toBeDefined();
    await act(async () => {
      (moveItem as HTMLElement).click();
    });
    await flushUi();

    // Since Design Team is read_only, it must NOT be offered as an eligible move target.
    const options = [...document.body.querySelectorAll('option')];
    expect(options.some(opt => opt.value === 'ws_team')).toBe(false);
  });

  it('excludes unknown-write workspaces from both move targets and multi-workspace fork dialog', async () => {
    const forkProject = vi.fn().mockResolvedValue({});
    const fakeClient = {
      workspaceId: 'ws_personal',
      workspaceMemberId: 'mem_personal',
      renameProject: vi.fn(),
      moveProject: vi.fn(),
      forkProject,
      trashProject: vi.fn(),
      deleteImportedCloudProject: vi.fn(),
    } as unknown as DesignCloudClient;
    const summary: DesignProjectSummary = {
      projectId: 'proj_unknown_ws',
      title: 'Unknown Access Project',
      visibility: 'private',
      projectMode: 'editable',
      isOwner: true,
      updatedAt: '2026-06-01T00:00:00Z',
      capabilities: {
        canWrite: true,
        canComment: true,
        canFork: true,
        canRestoreVersion: true,
        canExport: true,
        canPublish: true,
        canStopShare: true,
        canManageProject: true,
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify(makeDualSessionResponse('ws_personal', true, 'unknown')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const { container: actionsContainer } = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <CloudProjectActions
          client={fakeClient}
          project={summary}
          workspaceId="ws_personal"
          workspaceType="personal"
          oidc
          onChanged={() => {}}
        />
      </OpenDesignLocaleProvider>,
    );
    await flushUi();

    // 1. Move dialog must exclude the unknown-write team workspace.
    await act(async () => {
      actionsContainer.querySelector('button')!.click();
    });
    await flushUi();
    const moveItem = [...document.body.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.includes('移动到团队空间'));
    expect(moveItem).toBeDefined();
    await act(async () => {
      (moveItem as HTMLElement).click();
    });
    await flushUi();
    expect(document.querySelector('[role="dialog"]')?.classList.contains('od-cloud-modal')).toBe(true);
    expect([...document.body.querySelectorAll('option')].some(opt => opt.value === 'ws_team')).toBe(false);

    // Close move dialog, then trigger Fork: since only 1 workspace is truly writable, it forks directly without opening the workspace picker dialog.
    const cancelBtn = [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(el => el.textContent?.includes('取消'));
    await act(async () => {
      cancelBtn!.click();
    });
    await flushUi();

    await act(async () => {
      actionsContainer.querySelector('button')!.click();
    });
    await flushUi();
    const forkItem = [...document.body.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.includes('复制到空间'));
    expect(forkItem).toBeDefined();
    await act(async () => {
      (forkItem as HTMLElement).click();
    });
    await flushUi();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(forkProject).toHaveBeenCalledTimes(1);
    expect(forkProject).toHaveBeenCalledWith('proj_unknown_ws', expect.not.objectContaining({ destinationWorkspaceId: 'ws_team' }));
  });
});

describe('OPEND-7962 frontend revoked-workspace draft hold & recovery', () => {
  it('holds the current revoked workspace when a draft is dirty and switches cleanly when clean', async () => {
    let phase: 'team' | 'recovered' = 'team';
    let dirty = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify(
            phase === 'team'
              ? makeDualSessionResponse('ws_team', true)
              : makeDualSessionResponse('ws_personal', false),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    let latest: ReturnType<typeof useCloudWorkspaceSession> | undefined;
    function HookHost() {
      const value = useCloudWorkspaceSession({ shouldHoldRevokedWorkspace: () => dirty });
      latest = value;
      return null;
    }

    mount(<HookHost />);
    await flushUi();
    expect(latest?.runtime?.context?.workspaceId).toBe('ws_team');
    expect(latest?.workspaceRevoked).toBe(false);

    // Server recovers session to Personal while editor holds unsaved draft -> keep context, set workspaceRevoked=true.
    phase = 'recovered';
    await act(async () => {
      await latest!.refresh();
    });
    expect(latest?.runtime?.context?.workspaceId).toBe('ws_team');
    expect(latest?.workspaceRevoked).toBe(true);

    // Once draft is discarded, refreshing transitions cleanly to Personal and clears workspaceRevoked.
    dirty = false;
    await act(async () => {
      await latest!.refresh();
    });
    expect(latest?.runtime?.context?.workspaceId).toBe('ws_personal');
    expect(latest?.workspaceRevoked).toBe(false);
  });
});

describe('OPEND-7963 automatic comment sync without losing local draft', () => {
  it('propagates openCommentCount through controller polling and syncs CloudCommentStream while keeping drafts intact', async () => {
    const baseCapabilities = {
      canWrite: true,
      canComment: true,
      canFork: true,
      canRestoreVersion: true,
      canExport: true,
      canPublish: true,
      canStopShare: true,
      canManageProject: true,
    };
    const projectDetail: DesignProjectDetail = {
      projectId: 'proj_sync_1',
      workspaceId: 'ws_team',
      title: 'Team Sync Project',
      visibility: 'team',
      projectMode: 'editable',
      headRevision: '1',
      currentVersionId: 'ver_1',
      entryFile: 'index.html',
      ownerMemberId: 'mem_a',
      isOwner: false,
      isImported: false,
      capabilities: baseCapabilities,
      files: [{ path: 'index.html', sizeBytes: 20, contentType: 'text/html', sha256: 'abc' }],
    };

    let remoteCommentCount = 0;
    const remoteComments: DesignCommentRecord[] = [{
      commentId: 'cmt_from_b',
      projectId: 'proj_sync_1',
      authorMemberId: 'mem_b',
      authorDisplayName: 'Author B',
      body: 'Original comment',
      filePath: 'index.html',
      status: 'open',
      createdAt: '2026-12-19T11:00:00.000Z',
      updatedAt: '2026-12-19T11:00:00.000Z',
      canManage: true,
    }];
    const listComments = vi.fn(async () => [...remoteComments]);

    const mockClient = {
      workspaceId: 'ws_team',
      workspaceMemberId: 'mem_b',
      getProject: vi.fn(async () => projectDetail),
      getProjectState: vi.fn(async (): Promise<DesignProjectState> => ({
        projectId: 'proj_sync_1',
        headRevision: '1',
        currentVersionId: 'ver_1',
        projectMode: 'editable',
        openCommentCount: remoteCommentCount,
        activeViewers: [],
        capabilities: baseCapabilities,
      })),
      listComments,
      createComment: vi.fn(),
      updateComment: vi.fn(),
      deleteComment: vi.fn(),
      batchUpdateCommentsStatus: vi.fn(),
      buildCommentPreviewUrl: () => '',
    } as unknown as DesignCloudClient;

    // 1. Controller tracks openCommentCount changes during polling even if headRevision stays 1.
    const observedCounts: Array<number | undefined> = [];
    const controller = createDesignCloudProjectController({
      client: mockClient,
      projectId: 'proj_sync_1',
      onStateChange: next => {
        observedCounts.push(next.openCommentCount);
      },
    });
    await controller.initialize();
    expect(controller.getState().openCommentCount).toBe(0);

    remoteCommentCount = 1;
    await controller.pollNow();
    expect(controller.getState().openCommentCount).toBe(1);
    expect(observedCounts).toContain(1);
    controller.dispose();

    const locateComment = vi.fn();
    // 2. useCloudComments + CloudCommentStream auto-refresh on openCommentCount change without clearing unsaved draft.
    function CommentSyncHarness(props: { scope: CloudCommentScope }) {
      const comments = useCloudComments(props.scope);
      return (
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <CloudCommentStream
              comments={comments}
              workspaceId="ws_team"
              projectId="proj_sync_1"
              headRevision="1"
              onLocateComment={locateComment}
              canWrite
            />
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>
      );
    }

    const baseScope: CloudCommentScope = {
      client: mockClient,
      projectId: 'proj_sync_1',
      canComment: true,
      authorityKey: 'k1',
      syncRevision: '1',
      openCommentCount: 1,
      liveSync: true,
      liveSyncIntervalMs: 60_000,
    };
    const { root, container } = mount(<CommentSyncHarness scope={baseScope} />);
    await flushUi();
    expect(listComments).toHaveBeenCalledTimes(1);

    expect(container.querySelector('textarea')).toBeNull();
    const card = container.querySelector('[data-testid="cloud-comment-card-cmt_from_b"]')!;
    expect(card.textContent).not.toContain('index.html');
    expect(card.querySelector('time')?.dateTime).toBe(remoteComments[0]!.createdAt);
    expect(card.querySelector('button[aria-label="发送给agent"]')).not.toBeNull();
    expect(card.querySelector('button[aria-label="编辑"]')).toBeNull();

    // Member B edits an existing comment while the list refreshes.
    async function startEdit() {
      await act(async () => card.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!.click());
      await flushUi();
      const actions = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      expect(actions.map(item => item.textContent)).toEqual(['编辑', '删除']);
      await act(async () => actions[0]!.click());
    }
    await startEdit();
    const textarea = card.querySelector('textarea')!;
    expect(textarea.dataset.formControl).toBe('boxed');
    expect(textarea.value).toBe('Original comment');
    expect(document.activeElement).toBe(textarea);
    expect(card.querySelector('p')).toBeNull();
    expect(card.querySelector('button[type="submit"]')?.textContent).toBe('保存');
    act(() => {
      textarea.click();
      setTextareaValue(textarea, 'B is still drafting feedback...');
    });
    expect(textarea.value).toBe('B is still drafting feedback...');

    // Member A posts a comment remotely; poll reports openCommentCount=2.
    remoteComments.push({
      commentId: 'cmt_from_a',
      projectId: 'proj_sync_1',
      authorMemberId: 'mem_a',
      authorDisplayName: 'Author A',
      body: 'SYNC-09 feedback from A',
      status: 'open',
      createdAt: '2026-12-19T12:00:00.000Z',
      updatedAt: '2026-12-19T12:00:00.000Z',
      canManage: false,
    });
    act(() => {
      root.render(<CommentSyncHarness scope={{ ...baseScope, openCommentCount: 2 }} />);
    });
    await flushUi();

    expect(listComments).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('SYNC-09 feedback from A');
    const selectAll = container.querySelector<HTMLInputElement>('label input[type="checkbox"]')!;
    const boxes = container.querySelectorAll<HTMLInputElement>('article input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(selectAll.dataset.variant).toBe('white');
    expect(Array.from(boxes, box => box.dataset.variant)).toEqual(['white', 'white']);
    const resolveSelected = () => container.querySelector<HTMLButtonElement>('[data-testid="cloud-comments-resolve-selected"]');
    expect(resolveSelected()).toBeNull();
    act(() => selectAll.click());
    expect(Array.from(boxes, box => box.checked)).toEqual([true, true]);
    act(() => boxes[0]!.click());
    expect(selectAll.checked).toBe(false);
    expect(selectAll.indeterminate).toBe(true);
    expect(container.textContent).toContain('已选 1 条');
    expect(Array.from(boxes, box => box.checked)).toEqual([false, true]);

    // Repeat authors keep separate shortcuts. The overflow count follows the current filter.
    for (let i = 0; i < 6; i++) {
      remoteComments.push({
        ...remoteComments[1]!, commentId: `extra-${i}`, body: `Extra ${i}`,
        status: i === 5 ? 'resolved' : 'open', canManage: i === 5,
      });
    }
    act(() => root.render(<CommentSyncHarness scope={{ ...baseScope, openCommentCount: 7 }} />));
    await flushUi();
    const collapse = container.querySelector<HTMLButtonElement>('button[aria-label="收起评论区"]')!;
    await act(async () => collapse.focus());
    await flushUi();
    const tip = document.getElementById(collapse.getAttribute('aria-describedby')!);
    expect(tip?.textContent).toBe('收起评论区');
    expect(tip?.classList.contains('studio-toolbar-tooltip')).toBe(true);
    await act(async () => collapse.click());
    const rail = container.querySelector('[data-testid="cloud-comment-rail"]')!;
    expect(rail.querySelectorAll('[data-slot="avatar"]')).toHaveLength(5);
    expect(rail.querySelectorAll('button[aria-label^="Author A ·"]')).toHaveLength(4);
    const more = rail.querySelector<HTMLButtonElement>('button[aria-label="展开评论区 (+2)"]')!;
    expect(more.textContent).toBe('+2');
    await act(async () => more.click());
    expect(card.closest('aside')?.hidden).toBe(false);
    expect(boxes[1]!.checked).toBe(true);

    // Local edit draft MUST be preserved untouched.
    expect(card.querySelector('textarea')?.value).toBe('B is still drafting feedback...');
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('textarea')).toBeNull();
    expect(card.querySelector('p')?.textContent).toBe('Original comment');
    expect(locateComment).not.toHaveBeenCalled();
    expect(mockClient.updateComment).not.toHaveBeenCalled();

    await flushUi();
    await startEdit();
    const updated = { ...remoteComments[0]!, body: 'Edited feedback' };
    vi.mocked(mockClient.updateComment).mockResolvedValueOnce(updated);
    act(() => setTextareaValue(card.querySelector('textarea')!, updated.body));
    await act(async () => card.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flushUi();
    expect(mockClient.updateComment).toHaveBeenCalledWith('proj_sync_1', 'cmt_from_b', { body: updated.body });
    expect(card.querySelector('textarea')).toBeNull();
    expect(card.querySelector('p')?.textContent).toBe(updated.body);
    expect(container.textContent).toContain('SYNC-09 feedback from A');
    const allTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find(tab => tab.textContent?.includes('全部'))!;
    await act(async () => allTab.click());
    const resolvedCard = () => container.querySelector('[data-testid="cloud-comment-card-extra-5"]');
    expect(resolvedCard()?.textContent).toContain('已解决');
    const resolvedTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find(tab => tab.textContent?.startsWith('已解决'))!;
    await act(async () => resolvedTab.click());
    const resolved = resolvedCard()!;
    expect(resolved.textContent).not.toContain('已解决');
    expect([...resolved.querySelectorAll('button')].map(button => button.getAttribute('aria-label')))
      .toEqual(['更多操作']);
    await act(async () => resolved.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!.click());
    await flushUi();
    const resolvedActions = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(resolvedActions.map(item => item.textContent)).toEqual(['重新打开', '删除']);
    vi.mocked(mockClient.updateComment).mockResolvedValueOnce({ ...remoteComments[7]!, status: 'open' });
    await act(async () => resolvedActions[0]!.click());
    await flushUi();
    expect(mockClient.updateComment).toHaveBeenLastCalledWith('proj_sync_1', 'extra-5', { status: 'open' });
    expect(resolvedCard()).toBeNull();
    await act(async () => allTab.click());
    expect(resolvedCard()?.querySelector('button[aria-label="更多操作"]')).not.toBeNull();
    expect(resolveSelected()?.disabled).toBe(true);
    const currentBoxes = container.querySelectorAll<HTMLInputElement>('article input[type="checkbox"]');
    act(() => currentBoxes[0]!.click());
    expect(resolveSelected()?.getAttribute('aria-label')).toBe('标为已解决');
    vi.mocked(mockClient.batchUpdateCommentsStatus).mockResolvedValueOnce({
      updatedIds: [updated.commentId],
      comments: [{ ...updated, status: 'resolved' }],
    });
    await act(async () => resolveSelected()!.click());
    await flushUi();
    expect(mockClient.batchUpdateCommentsStatus).toHaveBeenCalledWith('proj_sync_1', {
      commentIds: ['cmt_from_b'], status: 'resolved',
    });
    expect(currentBoxes[1]!.checked).toBe(true);
    expect(resolveSelected()?.disabled).toBe(true);
    expect(locateComment).not.toHaveBeenCalled();
  });
});

describe('OPEND-7964 PresenceBar zh-CN localization & complete i18n keys', () => {
  it('renders readable Chinese activity descriptions and accessible labels with no raw collabPresence keys', async () => {
    const members = [
      { memberId: 'mem_a', name: 'Author A', role: 'owner' as const, filePath: 'index.html' },
      { memberId: 'mem_b', name: 'Member B', role: 'member' as const, filePath: 'index.html' },
      { memberId: 'mem_c', name: 'Member C', role: 'member' as const },
    ];
    const { container } = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <PresenceBar members={members} selfMemberId="mem_a" />
      </OpenDesignLocaleProvider>,
    );
    await flushUi();

    const group = container.querySelector('[role="group"]');
    const button = container.querySelector('button');
    expect(group?.getAttribute('aria-label')).toBe('3 位协作者在线（含你）');
    expect(button?.getAttribute('aria-label')).toBe('3 位协作者在线（含你）');
    expect(button?.getAttribute('aria-label')).not.toContain('collabPresence.');

    await act(async () => {
      button!.click();
    });
    await flushUi();

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const text = dialog!.textContent ?? '';
    expect(text).toContain('你正在查看 index.html');
    expect(text).toContain('正在查看 index.html');
    expect(text).toContain('正在查看此项目');
    expect(text).not.toContain('collabPresence.');
  });

  it('defines all collabPresence and fileViewer copy keys across all 19 supported locales', () => {
    const requiredKeys = [
      'collabPresence.ariaOne',
      'collabPresence.aria',
      'collabPresence.ariaWithSelfOne',
      'collabPresence.ariaWithSelf',
      'collabPresence.viewingFileSelf',
      'collabPresence.viewingFileOther',
      'collabPresence.viewingProjectSelf',
      'collabPresence.viewingProjectOther',
      'fileViewer.copy',
      'fileViewer.copied',
    ];
    const locales = Object.keys(OPEN_DESIGN_MESSAGES);
    expect(locales.length).toBe(19);
    for (const locale of locales) {
      const table = OPEN_DESIGN_MESSAGES[locale as keyof typeof OPEN_DESIGN_MESSAGES];
      for (const key of requiredKeys) {
        expect(table[key], `Missing ${key} in ${locale}`).toBeTruthy();
        expect(table[key]).not.toBe(key);
      }
    }
  });
});

it('uses the same visual edit history for quick font presets and decimal sizes', async () => {
  const doc = new DOMParser().parseFromString('<p style="font-size:16px">Body</p>', 'text/html');
  const selected = describeVisualElement(doc.querySelector('p')!, doc)!;
  const onApplyPatch = vi.fn();
  const { container } = mount(
    <OpenDesignLocaleProvider locale="zh-CN">
      <OpenDesignToolbarProvider>
        <CloudVisualEditPanel selected={selected} syncVersion={1} writable dirty={false}
          quick={{ previewRef: { current: null }, surfaceRef: { current: null }, scale: 1, onExpand: vi.fn() }}
          saving={false} conflict={false} saveFailed={false} onApplyPatch={onApplyPatch} onUploadImage={async () => null}
          onSave={vi.fn()} onDiscard={vi.fn()} onClose={vi.fn()} />
      </OpenDesignToolbarProvider>
    </OpenDesignLocaleProvider>,
  );
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="字号"]')!;
  const history = { coalesceKey: `${selected.selector}:fontSize` };
  await act(async () => trigger.click());
  await flushUi();
  const choices = [...document.querySelectorAll<HTMLButtonElement>('button[data-menu-row]')];
  expect(choices.find(row => row.getAttribute('aria-current') === 'true')?.textContent).toBe('16');
  expect(onApplyPatch).not.toHaveBeenCalled();
  await act(async () => choices.find(row => row.textContent === '24')!.click());
  await flushUi();
  expect(onApplyPatch).toHaveBeenCalledWith({ fontSize: '24px' }, history);
  expect(trigger.textContent).toBe('24');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  await act(async () => trigger.click());
  await flushUi();
  const input = document.querySelector<HTMLInputElement>('input[aria-label="字号"]')!;
  expect(input.value).toBe('24');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, '13.5');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onApplyPatch).toHaveBeenLastCalledWith({ fontSize: '13.5px' }, history);
  expect(trigger.textContent).toBe('13.5');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('uses Motion color triggers, labeled CSS sides and percentage opacity in visual properties', async () => {
  const doc = new DOMParser().parseFromString('<body><h1>Title</h1></body>', 'text/html');
  const selected = describeVisualElement(doc.querySelector('h1')!, doc)!;
  Object.assign(selected.styles, {
    color: 'rgb(255, 224, 102)', backgroundColor: 'rgba(12, 34, 56, 0.5)',
    lineHeight: '1.5',
    padding: '0px', margin: '2px auto -4px', opacity: '0.5', fontWeight: '400',
  });
  const onApplyPatch = vi.fn();
  const { container } = mount(
    <OpenDesignLocaleProvider locale="zh-CN">
      <OpenDesignToolbarProvider>
        <CloudVisualEditPanel selected={selected} syncVersion={1} writable dirty
          saving={false} conflict={false} saveFailed={false} onApplyPatch={onApplyPatch} onUploadImage={async () => null}
          onSave={vi.fn()} onDiscard={vi.fn()} onClose={vi.fn()} />
      </OpenDesignToolbarProvider>
    </OpenDesignLocaleProvider>,
  );
  const heading = container.querySelector('[data-testid="cloud-visual-panel-handle"]')!;
  expect(heading.textContent).toContain('Title');
  expect(heading.textContent).not.toContain('<h1>');
  for (const placeholder of ['16', '24', '8']) {
    expect(container.querySelector(`input[placeholder="${placeholder}"]`)?.getAttribute('data-form-control')).toBe('boxed');
  }
  expect(container.querySelector('input[type="color"]')).toBeNull();
  expect([...container.querySelectorAll('[data-flat-color-trigger]')].map(el => el.textContent)).toEqual([
    'FFE066100%', '0C223850%', '0000000%',
  ]);
  expect(container.querySelector('select')).toBeNull();
  const weight = container.querySelector<HTMLElement>('[role="combobox"][aria-label="字重"]')!;
  expect(weight.textContent).toContain('400');
  await act(async () => weight.click());
  await flushUi();
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map(option => option.textContent)).toEqual(['默认', '400', '500', '600', '700', '800']);
  await act(async () => options[3]!.click());
  expect(onApplyPatch).toHaveBeenCalledWith({ fontWeight: '600' });
  const alignment = container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="对齐方式"] button');
  expect([...alignment].map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  await act(async () => alignment[1]!.click());
  expect(onApplyPatch).toHaveBeenCalledWith({ textAlign: 'center' });
  const input = (label: string) => container.querySelector<HTMLInputElement>(`input[type="text"][aria-label="${label}"]`)!;
  const sides = (label: string) => ['上', '右', '下', '左'].map(side => input(`${label} ${side}`).value);
  expect(input('内边距 上').dataset.formControl).toBe('embedded');
  expect(input('外边距 左').dataset.formControl).toBe('embedded');
  expect(sides('内边距')).toEqual(['0px', '0px', '0px', '0px']);
  expect(sides('外边距')).toEqual(['2px', 'auto', '-4px', 'auto']);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="减少 内边距 上"]')?.disabled).toBe(true);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="增加 内边距 左"]')!.click());
  expect(onApplyPatch).toHaveBeenCalledWith({ padding: '0px 0px 0px 1px' }, expect.anything());
  for (const label of ['内边距', '外边距']) {
    const group = container.querySelector(`[role="group"][aria-label="${label}"]`)!;
    const toggle = group.previousElementSibling as HTMLButtonElement;
    await act(async () => toggle.click());
    expect(input(label).closest('[data-spacing-layout="single"]')).toBe(toggle.parentElement);
    await act(async () => toggle.click());
    expect(toggle.parentElement?.dataset.spacingLayout).toBe('sides');
    expect(sides(label)).toHaveLength(4);
  }
  const sizeField = (name: string) => [...container.querySelectorAll('label')]
    .find(label => label.firstElementChild?.textContent === name)!.querySelector('input')!;
  const originalHeight = sizeField('行高');
  onApplyPatch.mockClear();
  act(() => { originalHeight.focus(); originalHeight.blur(); });
  expect(originalHeight.value).toBe('1.5');
  expect(onApplyPatch).not.toHaveBeenCalled();
  for (const [name, prop, raw] of [
    ['字号', 'fontSize', '36.5'],
    ['行高', 'lineHeight', '42'],
    ['圆角', 'borderRadius', '.5'],
  ] as const) {
    const field = sizeField(name);
    const change = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => field.focus());
    change(raw);
    expect(field.value).toBe(raw);
    expect(field.closest('[data-slot="input"]')?.nextElementSibling?.textContent).toBe('px');
    expect(onApplyPatch).toHaveBeenLastCalledWith({ [prop]: `${raw}px` }, expect.anything());
    onApplyPatch.mockClear();
    for (const invalid of ['2em', '150%', '8px', '36..5', '3.4.5', '-1', '+', '1e3', '中文']) {
      change(invalid);
      expect(field.value).toBe(raw);
    }
    expect(onApplyPatch).not.toHaveBeenCalled();
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(field.value).toBe(raw === '.5' ? '0.5' : raw);
  }
  const opacity = input('透明度');
  expect(opacity.dataset.formControl).toBe('boxed');
  expect(opacity.value).toBe('50');
  expect(opacity.closest('[data-slot="input"]')?.nextElementSibling?.textContent).toBe('%');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(opacity, '25%');
    opacity.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(onApplyPatch).toHaveBeenLastCalledWith({ opacity: '0.25' }, expect.anything());
});

it('keeps visual properties inside the canvas without changing the selection or discarding edits on drag', async () => {
  const doc = new DOMParser().parseFromString('<body><main><section><h1>Title</h1><p>Body</p></section></main></body>', 'text/html');
  const onApplyPatch = vi.fn();
  const onDiscard = vi.fn();
  const onClose = vi.fn();
  const render = (selector: string) => (
    <OpenDesignLocaleProvider locale="zh-CN">
      <CloudVisualEditPanel
        selected={describeVisualElement(doc.querySelector(selector)!, doc)!}
        syncVersion={1} writable dirty saving={false} conflict={false} saveFailed={false}
        onApplyPatch={onApplyPatch} onUploadImage={async () => null}
        onSave={vi.fn()} onDiscard={onDiscard} onClose={onClose}
      />
    </OpenDesignLocaleProvider>
  );
  const { container, root } = mount(render('h1'));
  const panel = container.querySelector<HTMLElement>('[data-testid="cloud-visual-edit-panel"]')!;
  expect(panel.querySelector('nav, [aria-label="选父级"]')).toBeNull();
  expect(panel.querySelector('textarea')?.value).toBe('Title');
  const handle = panel.querySelector<HTMLElement>('[data-testid="cloud-visual-panel-handle"]')!;
  Object.defineProperties(container, { clientWidth: { value: 700 }, clientHeight: { value: 600 } });
  Object.defineProperties(panel, {
    offsetWidth: { value: 320 }, offsetHeight: { value: 420 },
    offsetLeft: { get: () => parseInt(panel.style.left) }, offsetTop: { get: () => parseInt(panel.style.top) },
  });
  handle.setPointerCapture = vi.fn();
  const pointer = (type: string, clientX: number, clientY: number) =>
    handle.dispatchEvent(new PointerEvent(type, { pointerId: 2, button: 0, clientX, clientY, bubbles: true }));
  pointer('pointerdown', 10, 12);
  expect(handle.setPointerCapture).toHaveBeenCalledWith(2);
  pointer('pointermove', 190, 70);
  expect([panel.style.left, panel.style.top]).toEqual(['180px', '58px']);
  pointer('pointermove', 900, -30);
  expect([panel.style.left, panel.style.top]).toEqual(['380px', '0px']);
  pointer('pointercancel', 900, -30);
  pointer('pointermove', 150, 100);
  handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect([panel.style.left, panel.style.top]).toEqual(['380px', '8px']);
  await act(async () => root.render(render('p')));
  expect([panel.style.left, panel.style.top]).toEqual(['380px', '8px']);
  expect(panel.querySelector('textarea')?.value).toBe('Body');
  expect(onApplyPatch).not.toHaveBeenCalled();
  await act(async () => panel.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(onDiscard).not.toHaveBeenCalled();
});

describe('OPEND-7910 last visible element delete guard in visual edit mode', () => {
  it('allows deleting earlier elements but blocks deleting the last visible element in flat or nested markup', () => {
    const startHtml = [
      '<!DOCTYPE html><html><head><title>Guard</title></head><body>',
      '<h1 id="title">Hello</h1>',
      '<a id="link" href="https://example.com">Test Link</a>',
      '<img id="hero" src="assets/a.png" alt="Hero">',
      '<script>console.log("ignored")</script>',
      '<style>.x { color: red; }</style>',
      '<div hidden>hidden node</div>',
      '<div data-od-visual-outline="1"></div>',
      '</body></html>',
    ].join('');

    const step1 = applyVisualPatchToHtml(startHtml, '#title', { delete: true }, 'title');
    expect(step1.applied).toBe(true);
    expect(step1.html).not.toContain('id="title"');

    const step2 = applyVisualPatchToHtml(step1.html, '#hero', { delete: true }, 'hero');
    expect(step2.applied).toBe(true);
    expect(step2.html).not.toContain('id="hero"');

    // Only #link remains visible (ignoring script/style/hidden/outline) -> delete MUST be blocked.
    const doc = new DOMParser().parseFromString(step2.html, 'text/html');
    const lastLink = doc.querySelector('#link')!;
    expect(canDeleteVisualElement(lastLink, doc)).toBe(false);
    expect(describeVisualElement(lastLink, doc)?.canDelete).toBe(false);

    const step3 = applyVisualPatchToHtml(step2.html, '#link', { delete: true }, 'link');
    expect(step3.applied).toBe(false);
    expect(step3.html).toBe(step2.html);

    // Single content element inside nested empty wrappers is also protected.
    const nestedHtml = '<!DOCTYPE html><html><body><main id="m"><section><h1 id="only">Only</h1></section></main></body></html>';
    expect(applyVisualPatchToHtml(nestedHtml, '#only', { delete: true }, 'only').applied).toBe(false);
    expect(applyVisualPatchToHtml(nestedHtml, '#m', { delete: true }, 'm').applied).toBe(false);

    // Removing a child inside a wrapper that keeps sibling text remains allowed.
    const mixedHtml = '<!DOCTYPE html><html><body><main>Keep text <span id="drop">gone</span></main></body></html>';
    const mixedRes = applyVisualPatchToHtml(mixedHtml, '#drop', { delete: true }, 'drop');
    expect(mixedRes.applied).toBe(true);
    expect(mixedRes.html).not.toContain('id="drop"');
  });

  it('disables the delete button and displays a clear Chinese floor-guard notice for the last element', async () => {
    const doc = new DOMParser().parseFromString('<html><body><h1 id="sole">Sole Heading</h1></body></html>', 'text/html');
    const selected = describeVisualElement(doc.querySelector('#sole')!, doc)!;
    expect(selected.canDelete).toBe(false);

    const onApplyPatch = vi.fn();
    const { container } = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <CloudVisualEditPanel
          selected={selected}
          syncVersion={1}
          writable
          dirty={false}
          saving={false}
          conflict={false}
          saveFailed={false}
          onApplyPatch={onApplyPatch}
          onUploadImage={async () => null}
          onSave={() => {}}
          onDiscard={() => {}}
          onClose={() => {}}
        />
      </OpenDesignLocaleProvider>,
    );
    await flushUi();

    const deleteBtn = container.querySelector('[data-testid="cloud-visual-delete-button"]') as HTMLButtonElement | null;
    expect(deleteBtn).not.toBeNull();
    expect(deleteBtn?.disabled).toBe(true);
    await act(async () => {
      deleteBtn?.click();
    });
    expect(onApplyPatch).not.toHaveBeenCalled();

    const notice = container.querySelector('[data-testid="cloud-visual-last-element-notice"]');
    expect(notice?.textContent).toContain('无法删除最后一个元素');
  });
});

describe('OPEND-7722 invite teammates & members console handoff in dual-service mode', () => {
  it('formats workspaceSettingsUrl with /settings?workspaceId=... and calls /api/design/workspace/members/console', async () => {
    const requests: Array<{ url: string; headers: HeadersInit | undefined }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      requests.push({ url, headers: init?.headers });
      if (url.includes('/api/design/session')) {
        return new Response(JSON.stringify(makeDualSessionResponse('ws_personal', true, 'writable')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/design/workspace/members/console')) {
        return new Response(
          JSON.stringify({ url: 'https://open-design.ai/cloud/team?workspaceId=ws_personal&invite=auto' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    let capturedContext: WorkspaceCollabContext | null = null;
    function Probe() {
      const { runtime } = useCloudWorkspaceSession();
      useEffect(() => {
        capturedContext = runtime?.context ?? null;
      }, [runtime]);
      return null;
    }

    mount(<Probe />);
    await flushUi();

    expect(capturedContext?.workspaceSettingsUrl).toBe('https://open-design.ai/cloud/settings?workspaceId=ws_personal');
    expect(teamConsoleUrl(capturedContext?.workspaceSettingsUrl, 'create-team')).toBe('https://open-design.ai/cloud/create-team');
    expect(canOpenBrowserConsole(capturedContext!, 'invite')).toBe(true);

    const assignSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: assignSpy },
    });
    try {
      const opened = await openBrowserMembersConsole(capturedContext!, 'invite');
      expect(opened).toBe(true);
      const consoleReq = requests.find(r => r.url.includes('/api/design/workspace/members/console'));
      expect(consoleReq).toBeDefined();
      expect(assignSpy).toHaveBeenCalledWith(
        'https://open-design.ai/cloud/team?workspaceId=ws_personal&invite=auto&workspaceScope=invite',
      );
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('hides the read-only workspace banner for guest/unauthenticated contexts while keeping it for authenticated read-only and billing-frozen workspaces', () => {
    const guestContext: WorkspaceCollabContext = {
      workspaceId: 'guest',
      workspaceName: 'OpenDesign',
      workspaceType: 'personal',
      workspaceMemberId: '',
      role: 'member',
      memberStatus: 'active',
      lifecycleState: 'active',
      effectiveWriteAccess: 'read_only',
      permissions: { canShareProjects: false, canWriteSyncedFiles: false },
    };
    expect(workspaceReadOnlyState(guestContext)).toMatchObject({
      readOnly: true,
      showBanner: false,
      billingFrozen: false,
      billingUrl: undefined,
    });

    const authedReadOnly: WorkspaceCollabContext = {
      workspaceId: 'ws_team_ro',
      workspaceName: 'Acme Design',
      workspaceType: 'team',
      workspaceMemberId: 'mem_1',
      role: 'member',
      memberStatus: 'active',
      lifecycleState: 'active',
      effectiveWriteAccess: 'read_only',
      permissions: { canShareProjects: false, canWriteSyncedFiles: false },
    };
    expect(workspaceReadOnlyState(authedReadOnly, { authenticated: false }).showBanner).toBe(false);
    expect(workspaceReadOnlyState(authedReadOnly, { authenticated: true })).toMatchObject({
      readOnly: true,
      showBanner: true,
      billingFrozen: false,
    });

    const authedFrozenOwner: WorkspaceCollabContext = {
      ...authedReadOnly,
      role: 'owner',
      billingState: 'locked',
      workspaceSettingsUrl: 'https://open-design.ai/cloud/settings?workspaceId=ws_team_ro',
      permissions: { canShareProjects: false, canWriteSyncedFiles: false, canManageBilling: true },
    };
    expect(workspaceReadOnlyState(authedFrozenOwner, { authenticated: true })).toMatchObject({
      readOnly: true,
      showBanner: true,
      billingFrozen: true,
      canManageBilling: true,
      billingUrl: 'https://open-design.ai/cloud/settings?workspaceId=ws_team_ro',
    });
  });
});

describe('Team workspace private visibility label clarity', () => {
  it('renders 仅自己可见 / Only me instead of ambiguous 私有 / Private in team workspace controls and move hint', async () => {
    expect(cloudLabels['zh-CN'][1]).toBe('仅自己可见');
    expect(cloudLabels['zh-TW'][1]).toBe('僅自己可見');
    expect(cloudLabels.en[1]).toBe('Only me');
    expect(projectMoveCopy('zh-CN').moveHint).toContain('仅自己可见');
    expect(projectMoveCopy('zh-TW').moveHint).toContain('僅自己可見');
    expect(projectMoveCopy('en').moveHint).toContain('visible only to you');

    for (const locale of ['zh-CN', 'en'] as const) {
      const { client, header } = mountEditorToolbar({ visibility: 'private', locale });
      vi.spyOn(client, 'getPublication').mockResolvedValue(null);
      const trigger = header.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
      await act(async () => trigger.click());
      await flushUi();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog.querySelector('[role="combobox"]')?.textContent).toContain(cloudLabels[locale][1]);
      await act(async () => trigger.click());
      await flushUi();
    }
  });
});

it('separates workspace visibility from public links and keeps the canvas panel unchanged', async () => {
  const { client, project, header, toggle, onVisibilityChange } = mountEditorToolbar();
  const status = vi.spyOn(client, 'getPublication').mockResolvedValue(null);
  const publish = vi.spyOn(client, 'publishProject').mockResolvedValue({
    status: 'active', url: 'https://example.test/s/demo', publicToken: 'demo', generation: 1,
    title: project.title, entryPath: project.entryPath, sourceVersionId: null, sourceRevision: '1',
    publishedAt: '', stoppedAt: null,
  });
  const update = vi.spyOn(client, 'updateProjectVisibility').mockResolvedValue({ ...project, visibility: 'private' });
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  expect(header.querySelector('[role="switch"], [data-testid="project-visibility-control"]')).toBeNull();
  expect(status).not.toHaveBeenCalled();
  await act(async () => header.querySelector<HTMLButtonElement>('button[aria-label="分享"]')!.click());
  await flushUi();
  const panel = document.querySelector<HTMLElement>('[role="dialog"][aria-label="分享"]')!;
  expect(status).toHaveBeenCalledWith(project.projectId);
  const scope = panel.querySelector<HTMLElement>('[role="combobox"]')!;
  expect(scope.textContent).toContain('团队');
  await act(async () => scope.click());
  await flushUi();
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent.includes('仅自己可见'));
  await act(async () => option!.click());
  await flushUi();
  expect(update).toHaveBeenCalledWith(project.projectId, 'private');
  expect(onVisibilityChange).toHaveBeenCalledWith(expect.objectContaining({ visibility: 'private' }));
  expect(scope.textContent).toContain('仅自己可见');
  expect(publish).not.toHaveBeenCalled();
  const visitorHint = '任何人都可通过链接查看和交互，登录后可评论。';
  expect(panel.textContent).toContain(visitorHint);
  const create = [...panel.querySelectorAll('button')].find(el => el.textContent.includes('生成并复制链接'))!;
  const access = panel.querySelector<HTMLElement>('[role="switch"]')!;
  await act(async () => access.click());
  expect(create.disabled).toBe(true);
  await act(async () => access.click());
  await act(async () => create.click());
  expect(publish).toHaveBeenCalledOnce();
  expect(writeText).toHaveBeenCalledWith('https://example.test/s/demo');
  expect(panel.querySelector('a')?.href).toBe('https://example.test/s/demo');
  expect(panel.querySelector('a')?.parentElement?.previousElementSibling?.textContent).toBe(visitorHint);
  expect(panel.textContent).not.toContain('任何拿到链接的人都可在线查看');
  expect(panel.textContent).not.toContain('自动同步回你的项目');
  await act(async () => panel.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click());
  expect(toggle).not.toHaveBeenCalled();
});

it.each([
  { workspaceType: 'personal', manage: true, workspaceReadOnly: false },
  { workspaceType: 'team', manage: false, workspaceReadOnly: false },
  { workspaceType: 'team', manage: true, workspaceReadOnly: true },
] as const)('respects workspace visibility permissions in Share (%j)', async options => {
  const { header, client } = mountEditorToolbar(options);
  vi.spyOn(client, 'getPublication').mockResolvedValue(null);
  await act(async () => header.querySelector<HTMLButtonElement>('button[aria-label="分享"]')!.click());
  const panel = document.querySelector<HTMLElement>('[role="dialog"][aria-label="分享"]')!;
  const scope = panel.querySelector<HTMLButtonElement>('[role="combobox"]');
  if (options.workspaceReadOnly) expect(scope?.disabled).toBe(true);
  else expect(scope).toBeNull();
  expect(panel.textContent.includes('生成并复制链接')).toBe(options.manage && !options.workspaceReadOnly);
});

describe('OPEND-8341 Embedded CloudStudio responsive toolbar compaction', () => {
  it('collapses and restores Export and Share together as the split view resizes', async () => {
    vi.stubGlobal('innerWidth', 1280);
    let observedWidth = 960;
    const resizeCallbacks: Array<(entries: ResizeObserverEntry[], observer: ResizeObserver) => void> = [];
    vi.stubGlobal('ResizeObserver', class FakeResizeObserver {
      private cb: (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;
      constructor(cb: (entries: ResizeObserverEntry[], observer: ResizeObserver) => void) { this.cb = cb; }
      observe() { resizeCallbacks.push(this.cb); }
      disconnect() {}
    });

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.tagName === 'HEADER') {
        return {
          width: observedWidth, height: 40, top: 0, left: 0, right: observedWidth, bottom: 40, x: 0, y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });

    try {
      const { header } = mountEditorToolbar({ previewTools: true });
      expect(header.querySelector('[data-testid="cloud-preview-viewport"]')?.textContent).toBe('100%');
      expect(header.getAttribute('data-compact')).toBeNull();
      expect(header.querySelector('button[role="switch"]')).toBeNull();
      expect(header.querySelector('button[aria-label="导出"]')).not.toBeNull();
      observedWidth = 740;
      await act(async () => { for (const cb of resizeCallbacks) cb([], {} as ResizeObserver); });
      expect(header.getAttribute('data-compact')).toBe('true');
      expect(header.getAttribute('data-tight')).toBeNull();
      const full = header.querySelector<HTMLButtonElement>('button[aria-label="导出"]')!;
      expect(full.textContent).toBe('导出');
      const downloadIcon = full.querySelector('svg')!.innerHTML;
      observedWidth = 580;
      await act(async () => { for (const cb of resizeCallbacks) cb([], {} as ResizeObserver); });
      expect(header.getAttribute('data-tight')).toBe('true');
      const compact = header.querySelector<HTMLButtonElement>('button[aria-label="导出"]')!;
      expect(compact.textContent).toBe('');
      expect(compact.querySelector('svg')!.innerHTML).toBe(downloadIcon);
      vi.useFakeTimers();
      try {
        await act(async () => {
          compact.parentElement!.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
          compact.parentElement!.dispatchEvent(new MouseEvent('mouseenter'));
          compact.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
          await vi.advanceTimersByTimeAsync(250);
        });
      } finally {
        vi.useRealTimers();
      }
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('导出');
      await act(async () => compact.click());
      await flushUi();
      expect(document.querySelector('[data-testid="cloud-export-html"]')).not.toBeNull();

      // A 1280px viewport leaves 640px for an even split, and less with the sidebar open.
      const previewTab = header.querySelector<HTMLButtonElement>('[role="tab"][aria-label="预览"]')!;
      expect(previewTab.textContent).toBe('预览');
      expect(previewTab.getAttribute('title')).toBeNull();
      for (const width of [640, 580, 540, 500, 640, 740]) {
        observedWidth = width;
        await act(async () => { for (const cb of resizeCallbacks) cb([], {} as ResizeObserver); });
        const share = header.querySelector<HTMLButtonElement>('button[aria-label="分享"]')!;
        const exportAction = header.querySelector<HTMLButtonElement>('button[aria-label="导出"]')!;
        expect(exportAction.textContent).toBe(width >= 640 ? '导出' : '');
        expect(share.textContent).toBe(width >= 640 ? '分享' : '');
        expect(share.querySelector('svg')).not.toBeNull();
        expect(share.disabled).toBe(false);
      }
    } finally {
      rectSpy.mockRestore();
    }
  });
});

describe('OPEND-8241 Design controller save failure scoping against stale retries and edits', () => {
  it('clears lastSaveFailure on continued editing, in-flight retry, and explicit discard while emitting Lens failure telemetry', async () => {
    const track = vi.fn();
    const previousHost = workbenchHost();
    installWorkbenchHost({
      apiPrefix: '',
      fetch: globalThis.fetch.bind(globalThis),
      track,
    } as unknown as WorkbenchHost);
    const capabilities = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };
    const detail: DesignProjectDetail = {
      projectId: 'proj_save_1',
      workspaceId: 'ws_team',
      title: 'Save Scoping Project',
      visibility: 'team',
      projectMode: 'editable',
      headRevision: '1',
      currentVersionId: 'ver_1',
      entryFile: 'index.html',
      ownerMemberId: 'mem_a',
      isOwner: true,
      isImported: false,
      capabilities,
      files: [{ path: 'index.html', sizeBytes: 10, contentType: 'text/html', sha256: 'abc' }],
    };
    let rejectRetry!: (error: unknown) => void;
    const saveSnapshot = vi.fn()
      .mockRejectedValueOnce(new DesignCloudApiError(503, 'UPSTREAM_DOWN', 'Service unavailable', true, false))
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectRetry = reject; }));
    const mockClient = {
      workspaceId: 'ws_team',
      workspaceMemberId: 'mem_a',
      getProject: vi.fn(async () => detail),
      getProjectState: vi.fn(async (): Promise<DesignProjectState> => ({
        projectId: 'proj_save_1', headRevision: '1', currentVersionId: 'ver_1',
        projectMode: 'editable', activeViewers: [], capabilities,
      })),
      saveSnapshot,
    } as unknown as DesignCloudClient;
    const controller = createDesignCloudProjectController({ client: mockClient, projectId: 'proj_save_1' });
    try {
      await controller.initialize();
      controller.setDirty(true);
      await expect(controller.saveSnapshot({ source: 'visual', summary: 'edit 1', puts: [{ path: 'index.html', content: 'edit' }] })).rejects.toThrow();
      expect(track).toHaveBeenCalledWith('editor_save_failed', expect.objectContaining({
        studio: 'design', save_mode: 'visual', status_code: 503, error_code: 'SERVER_ERROR', unsaved_changes_lost: false,
      }));
      expect(controller.getLastSaveFailure()).toEqual({ saveMode: 'visual', statusCode: 503, errorCode: 'SERVER_ERROR' });

      // Continuing to edit supersedes the prior failed draft version.
      controller.setDirty(true);
      expect(controller.getLastSaveFailure()).toBeNull();

      // An in-flight retry must not expose a stale failure until it actually fails.
      const pendingRetry = controller.saveSnapshot({ source: 'visual', summary: 'edit 2', puts: [{ path: 'index.html', content: 'edit' }] });
      expect(controller.mutating).toBe(true);
      expect(controller.getLastSaveFailure()).toBeNull();
      rejectRetry(new DesignCloudApiError(502, 'BAD_GATEWAY', 'Bad gateway', true, false));
      await expect(pendingRetry).rejects.toThrow();
      expect(controller.getLastSaveFailure()).toEqual({ saveMode: 'visual', statusCode: 502, errorCode: 'SERVER_ERROR' });

      // Explicit discard clears the failure cleanly.
      controller.setDirty(false);
      expect(controller.getLastSaveFailure()).toBeNull();

      controller.setDirty(true);
      const draft = { source: 'manual' as const, puts: [{ path: 'index.html', content: 'edit' }] };
      const unavailable = new DesignCloudApiError(503, 'DOWN', 'Unavailable', true, false);
      for (const error of [new DOMException('cancelled', 'AbortError'),
        new DesignCloudApiError(503, 'APPLIED', 'Already applied', false, true)]) {
        track.mockClear();
        saveSnapshot.mockRejectedValueOnce(error);
        await expect(controller.saveSnapshot(draft)).rejects.toBe(error);
        expect(controller.getLastSaveFailure(true)).toBeNull();
        expect(track).not.toHaveBeenCalled();
      }
      saveSnapshot.mockRejectedValueOnce(unavailable);
      await expect(controller.saveSnapshot({ source: 'manual', deletes: ['other.html'] })).rejects.toBe(unavailable);
      expect(controller.getLastSaveFailure(true)).toBeNull();

      // A failed source save cannot be paired with dirty notes, or vice versa.
      controller.setDirty(false);
      saveSnapshot.mockRejectedValueOnce(unavailable);
      await expect(controller.saveSnapshot(draft)).rejects.toBe(unavailable);
      expect(controller.getLastSaveFailure(true)).toBeNull();
      const notes = { ...draft, source: 'visual' as const, telemetrySaveMode: 'manual' as const };
      controller.setDirty(true);
      saveSnapshot.mockRejectedValueOnce(unavailable);
      await expect(controller.saveSnapshot(notes)).rejects.toBe(unavailable);
      expect(controller.getLastSaveFailure(false)).toBeNull();
      expect(controller.getLastSaveFailure(true)?.saveMode).toBe('manual');
      controller.noteDraftChanged();
      expect(controller.getLastSaveFailure(true)).toBeNull();
      saveSnapshot.mockImplementationOnce(() => new Promise((_, reject) => { rejectRetry = reject; }));
      const stale = controller.saveSnapshot(notes);
      controller.noteDraftChanged();
      rejectRetry(unavailable);
      await expect(stale).rejects.toBe(unavailable);
      expect(controller.getLastSaveFailure(true)).toBeNull();
    } finally {
      controller.dispose();
      installWorkbenchHost(previousHost as unknown as WorkbenchHost);
    }
  });

  it('tracks speaker-notes 503 failure through permanent pagehide as confirmed lost draft and clears it on revert', async () => {
    const projectId = 'proj_notes_loss_8241';
    const workspaceId = 'ws_personal_8241';
    const track = vi.fn();
    const previousHost = workbenchHost();
    const deckHtml = [
      '<!doctype html><html><body><div class="deck">',
      '<section class="slide">S1</section>',
      '<section class="slide">S2</section>',
      '</div></body></html>',
    ].join('');
    const caps = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };
    const manifest = [
      { path: 'index.html', sizeBytes: deckHtml.length, blobSha256: 'a'.repeat(64), contentType: 'text/html; charset=utf-8' },
    ];
    const snapshotBodies: Array<Record<string, unknown>> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://127.0.0.1:5173');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname.endsWith(`/projects/${projectId}`)) {
        return new Response(JSON.stringify({
          projectId, workspaceId, ownerMemberId: 'mem_1', visibility: 'private', projectMode: 'editable',
          isOwner: true, capabilities: caps, title: 'Deck 8241', description: '', templateId: 'deck-guizang-editorial',
          entryPath: 'index.html', headRevision: '1', currentVersionId: 'ver_1',
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), filesManifest: manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname.endsWith(`/projects/${projectId}/state`)) {
        return new Response(JSON.stringify({
          projectId, headRevision: '1', currentVersionId: 'ver_1', updatedAt: new Date().toISOString(),
          versionCount: 1, openCommentCount: 0, capabilities: caps,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname.endsWith(`/projects/${projectId}/comments`)) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname.endsWith(`/projects/${projectId}/file`)) {
        return new Response(deckHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (method === 'POST' && url.pathname.endsWith(`/projects/${projectId}/snapshot`)) {
        if (typeof init?.body === 'string') snapshotBodies.push(JSON.parse(init.body) as Record<string, unknown>);
        return new Response(JSON.stringify({ error: { code: 'UPSTREAM_DOWN', message: 'Service unavailable', retryable: true } }), {
          status: 503, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'POST' && url.pathname.endsWith(`/projects/${projectId}/preview-token`)) {
        return new Response(JSON.stringify({ error: { code: 'PREVIEW_UNAVAILABLE' } }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', mockFetch);
    installWorkbenchHost({
      apiPrefix: '',
      fetch: mockFetch,
      track,
    } as unknown as WorkbenchHost);

    const context: WorkspaceCollabContext = {
      workspaceId, workspaceName: 'Personal', workspaceType: 'personal',
      workspaceMemberId: 'mem_1', role: 'owner', memberStatus: 'active',
      lifecycleState: 'active', effectiveWriteAccess: 'writable',
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    const pageHideHandlers = new Set<EventListener>();
    const origAdd = window.addEventListener.bind(window);
    const origRemove = window.removeEventListener.bind(window);
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, opts) => {
      if (type === 'pagehide' && typeof listener === 'function') pageHideHandlers.add(listener);
      return origAdd(type, listener, opts);
    });
    const removeSpy = vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, opts) => {
      if (type === 'pagehide' && typeof listener === 'function') pageHideHandlers.delete(listener);
      return origRemove(type, listener, opts);
    });
    const firePageHide = (persisted: boolean) => {
      const event = new Event('pagehide');
      Object.defineProperty(event, 'persisted', { value: persisted });
      for (const listener of Array.from(pageHideHandlers)) listener(event);
    };

    try {
      const mountWorkspace = () => mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
              <CloudWorkspace
                context={context}
                workspaceMemberId="mem_1"
                pilotEnabled={false}
                select={async () => {}}
                logout={async () => {}}
                refreshSession={async () => {}}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );

      // 1. Notes 503 followed by bfcache (ignored) and then permanent pagehide (confirmed lost draft).
      const first = mountWorkspace();
      await flushUi();
      await flushUi();
      const notesPanel = first.container.querySelector<HTMLElement>('[data-testid="cloud-speaker-notes-panel"]')!;
      await act(async () => notesPanel.querySelector<HTMLElement>('[role="textbox"]')!.click());
      const ta = first.container.querySelector('textarea[aria-label="演讲者备注"]') as HTMLTextAreaElement;
      await act(async () => { setTextareaValue(ta, 'Unsaved speaker note draft'); });
      await act(async () => { ta.blur(); });
      await flushUi();

      // Wire payload keeps source='visual' (no documentRevision remount) and omits local telemetrySaveMode.
      expect(snapshotBodies).toHaveLength(1);
      expect(snapshotBodies[0]?.source).toBe('visual');
      expect('telemetrySaveMode' in (snapshotBodies[0] ?? {})).toBe(false);
      expect(track).toHaveBeenCalledWith('editor_save_failed', expect.objectContaining({
        studio: 'design', save_mode: 'manual', status_code: 503, error_code: 'SERVER_ERROR', unsaved_changes_lost: false,
      }));

      // bfcache pagehide must NOT emit confirmed draft loss.
      firePageHide(true);
      expect(track.mock.calls.filter(([, payload]) => (payload as Record<string, unknown>)?.unsaved_changes_lost === true)).toHaveLength(0);

      // Permanent pagehide MUST emit confirmed lost draft with save_mode='manual'.
      firePageHide(false);
      expect(track).toHaveBeenCalledWith('editor_save_failed', expect.objectContaining({
        studio: 'design', save_mode: 'manual', status_code: 503, error_code: 'SERVER_ERROR', unsaved_changes_lost: true,
      }));

      firePageHide(false);
      expect(track.mock.calls.filter(([, payload]) => payload.unsaved_changes_lost)).toHaveLength(1);
      await act(async () => { first.root.unmount(); });
      first.container.remove();
      activeRoots.pop();
      firePageHide(false);
      expect(track.mock.calls.filter(([, payload]) => payload.unsaved_changes_lost)).toHaveLength(1);

      // 2. Reverting speaker notes back to saved text clears the manual save failure so permanent pagehide emits nothing.
      track.mockClear();
      const second = mountWorkspace();
      await flushUi();
      await flushUi();
      const secondNotes = second.container.querySelector<HTMLElement>('[data-testid="cloud-speaker-notes-panel"]')!;
      await act(async () => secondNotes.querySelector<HTMLElement>('[role="textbox"]')!.click());
      const ta2 = second.container.querySelector('textarea[aria-label="演讲者备注"]') as HTMLTextAreaElement;
      await act(async () => { setTextareaValue(ta2, 'Will revert this draft'); });
      await act(async () => { ta2.blur(); });
      await flushUi();
      expect(track).toHaveBeenCalledWith('editor_save_failed', expect.objectContaining({
        studio: 'design', save_mode: 'manual', status_code: 503, unsaved_changes_lost: false,
      }));

      await act(async () => secondNotes.querySelector<HTMLElement>('[role="textbox"]')!.click());
      const ta2Revert = second.container.querySelector('textarea[aria-label="演讲者备注"]') as HTMLTextAreaElement;
      await act(async () => { setTextareaValue(ta2Revert, ''); });
      await flushUi();

      firePageHide(false);
      expect(track.mock.calls.filter(([, payload]) => (payload as Record<string, unknown>)?.unsaved_changes_lost === true)).toHaveLength(0);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
      installWorkbenchHost(previousHost as unknown as WorkbenchHost);
    }
  });
});

describe('OPEND-7909 Cloud Design Trash tab and restore/delete lifecycle', () => {
  it('opens on Trash via ?tab=trash, lists trashed projects, restores with verbatim microsecond deletedAt, and permanently deletes after confirmation', async () => {
    const originalUrl = window.location.href;
    window.history.replaceState(null, '', '/design?tab=trash');
    const deletedStamp = '2026-12-22 07:30:12.123456+00';
    let trashed = [
      {
        projectId: 'proj_trash_1',
        workspaceId: 'ws_1',
        title: 'Aster Atelier',
        deletedAt: deletedStamp,
        canManageProject: true,
      },
      {
        projectId: 'proj_trash_2',
        workspaceId: 'ws_1',
        title: 'Temp Draft',
        deletedAt: '2026-12-22 07:31:00.654321+00',
        canManageProject: true,
      },
    ];
    const restoreCalls: Array<{ id: string; body: unknown }> = [];
    const deleteCalls: Array<{ id: string; body: unknown }> = [];

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'https://studio.test');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === '/api/design/templates') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === '/api/design/workspaces/ws_1/projects') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === '/api/design/trash') {
        return new Response(JSON.stringify({ projects: trashed }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const restoreMatch = /^\/api\/design\/projects\/([^/]+)\/restore$/.exec(url.pathname);
      if (method === 'POST' && restoreMatch) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        restoreCalls.push({ id: restoreMatch[1]!, body });
        trashed = trashed.filter(item => item.projectId !== restoreMatch[1]);
        return new Response(JSON.stringify({ projectId: restoreMatch[1], workspaceId: 'ws_1', action: 'restore', deletedAt: null }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      const deleteMatch = /^\/api\/design\/projects\/([^/]+)\/delete$/.exec(url.pathname);
      if (method === 'POST' && deleteMatch) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        deleteCalls.push({ id: deleteMatch[1]!, body });
        trashed = trashed.filter(item => item.projectId !== deleteMatch[1]);
        return new Response(JSON.stringify({ projectId: deleteMatch[1], workspaceId: 'ws_1', action: 'delete', deletedAt: null }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }));

    try {
      const { CloudWorkspace } = await import('../../../packages/opendesign-studio/src/components/cloud/CloudWorkspace');
      const { OpenDesignRouterProvider } = await import('../../../packages/opendesign-studio/src/router');
      const { container } = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignRouterProvider route={{ kind: 'home', view: 'projects' }} onNavigate={() => {}}>
            <CloudWorkspace
              context={{
                workspaceId: 'ws_1', workspaceName: 'Personal', workspaceType: 'personal',
                workspaceMemberId: 'mem_1', role: 'owner', memberStatus: 'active',
                lifecycleState: 'active', effectiveWriteAccess: 'writable',
                permissions: { canShareProjects: true, canWriteSyncedFiles: true },
              }}
              workspaceMemberId="mem_1"
              authenticated
              pilotEnabled={false}
              select={async () => {}}
              logout={async () => {}}
              refreshSession={async () => {}}
            />
          </OpenDesignRouterProvider>
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      await flushUi();

      const trashTab = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
        .find(btn => btn.textContent?.includes('回收站'));
      expect(trashTab?.getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelectorAll('[data-testid="cloud-trashed-project-card"]')).toHaveLength(2);
      expect(container.textContent).toContain('Aster Atelier');
      // Formatted human-readable timestamp instead of raw PostgreSQL microsecond +00 string (OPEND-8532).
      const firstTime = container.querySelector('[data-testid="cloud-trashed-project-card"] time');
      expect(firstTime?.getAttribute('dateTime')).toBe(deletedStamp);
      expect(firstTime?.textContent).not.toContain('123456+00');
      expect(firstTime?.textContent).toContain('2026');

      // Restore first trashed project with exact PostgreSQL microsecond deletedAt timestamp.
      const restoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-trash-restore"]')!;
      await act(async () => { restoreBtn.click(); });
      await flushUi();
      await flushUi();
      expect(restoreCalls).toEqual([{ id: 'proj_trash_1', body: { workspaceId: 'ws_1', deletedAt: deletedStamp } }]);
      expect(container.querySelectorAll('[data-testid="cloud-trashed-project-card"]')).toHaveLength(1);

      // Permanently delete remaining trashed project via confirmation dialog.
      const deleteBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-trash-delete"]')!;
      await act(async () => { deleteBtn.click(); });
      await flushUi();
      const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="cloud-trash-delete-confirm"]')!;
      expect(confirmBtn).not.toBeNull();
      await act(async () => { confirmBtn.click(); });
      await flushUi();
      await flushUi();
      expect(deleteCalls).toEqual([{ id: 'proj_trash_2', body: { workspaceId: 'ws_1', deletedAt: '2026-12-22 07:31:00.654321+00' } }]);
      expect(container.querySelector('[data-testid="cloud-trash-empty"]')).not.toBeNull();
    } finally {
      window.history.replaceState(null, '', originalUrl);
    }
  });

  it('hides the Trash tab and skips /api/design/trash and workspace projects when mounted in catalogOnly mode on /design (OPEND-8532)', async () => {
    let trashFetched = false;
    let projectsFetched = false;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'https://studio.test');
      if (url.pathname === '/api/design/trash') {
        trashFetched = true;
        return new Response(JSON.stringify({ projects: [{ projectId: 'p1', workspaceId: 'ws_1', title: 'Old', deletedAt: '2026-12-22 07:30:12.123456+00', canManageProject: true }] }), { status: 200 });
      }
      if (url.pathname === '/api/design/templates') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.pathname === '/api/design/workspaces/ws_1/projects') {
        projectsFetched = true;
        return new Response(JSON.stringify([{ projectId: 'p_recent', title: 'Recent demo', updatedAt: '2026-12-22T07:30:12Z', projectMode: 'editable' }]), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));

    const { CloudWorkspace } = await import('../../../packages/opendesign-studio/src/components/cloud/CloudWorkspace');
    const { OpenDesignRouterProvider } = await import('../../../packages/opendesign-studio/src/router');
    const { container } = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <OpenDesignRouterProvider route={{ kind: 'home', view: 'studio' }} onNavigate={() => {}}>
          <CloudWorkspace
            context={{
              workspaceId: 'ws_1', workspaceName: 'Personal', workspaceType: 'personal',
              workspaceMemberId: 'mem_1', role: 'owner', memberStatus: 'active',
              lifecycleState: 'active', effectiveWriteAccess: 'writable',
              permissions: { canShareProjects: true, canWriteSyncedFiles: true },
            }}
            workspaceMemberId="mem_1"
            authenticated
            catalogOnly
            pilotEnabled={false}
            select={async () => {}}
            logout={async () => {}}
            refreshSession={async () => {}}
          />
        </OpenDesignRouterProvider>
      </OpenDesignLocaleProvider>,
    );
    await flushUi();
    await flushUi();

    const trashTab = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
      .find(btn => btn.textContent?.includes('回收站'));
    expect(trashTab).toBeUndefined();
    expect(trashFetched).toBe(false);
    expect(projectsFetched).toBe(false);
    expect(container.querySelector('section[aria-label="最近项目"]')).toBeNull();
  });
});

describe('OPEND-8435 Companion fullscreen does not oscillate when host bridge updates', () => {
  it('calls onToggleFullscreen exactly once on enter and once on exit without bouncing on re-renders', async () => {
    const { CloudFileViewer } = await import('../../../packages/opendesign-studio/src/components/FileViewer');
    const { installWorkbenchHost } = await import('../../../packages/opendesign-studio/src/platform/hosted-runtime');
    const calls: boolean[] = [];
    let toggleFn: (() => void) | null = null;
    const makeHost = () => ({
      embedded: true,
      theme: 'light' as const,
      apiPrefix: '',
      assetPrefix: '/',
      snapshot: () => ({ href: 'https://studio.test/design', theme: 'light' as const, locale: 'zh-CN' as const, locales: ['zh-CN' as const], account: { signedIn: true, email: 'a@b.c' }, tokens: {} }),
      subscribe: () => () => {},
      navigate: async () => true,
      back: async () => true,
      setLeaveGuard: () => {},
      fetch: globalThis.fetch,
      track: () => {},
      setLocale: () => {},
      openSettings: () => {},
      signIn: () => {},
      registerFullscreenToggle: (fn: (() => void) | null) => { toggleFn = fn; },
      onToggleFullscreen: (next: boolean) => { calls.push(next); },
      storage: { migrationDaemonOrigin: () => null, read: async () => null, write: async () => {} },
    });
    installWorkbenchHost(makeHost());
    try {
      const client = createDesignCloudClient('ws_1', undefined, 'mem_1');
      const project = {
        projectId: 'p_fs', workspaceId: 'ws_1', ownerMemberId: 'mem_1', visibility: 'private' as const,
        projectMode: 'editable' as const, isOwner: true, title: 'FS Demo', description: '',
        templateId: null, entryPath: 'index.html', headRevision: '1', currentVersionId: 'v1',
        createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T00:00:00Z',
        capabilities: {
          canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
          canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
        },
        filesManifest: [{ path: 'index.html', sizeBytes: 12, blobSha256: 'a'.repeat(64), contentType: 'text/html' }],
      };
      const controller = {
        mutating: false,
        setViewingFile: vi.fn(),
        setDirty: vi.fn(),
        readFileText: vi.fn(async () => '<html><body>Hi</body></html>'),
        buildFileUrl: () => '/api/design/projects/p_fs/file',
        restoreVersion: vi.fn(),
      } as unknown as Parameters<typeof CloudFileViewer>[0]['controller'];
      const comments = {
        comments: [], previews: [], unreadCount: 0, openCount: 0, canComment: true, pending: false,
        save: vi.fn(), resolve: vi.fn(), reopen: vi.fn(), remove: vi.fn(), refresh: vi.fn(),
      } as unknown as Parameters<typeof CloudFileViewer>[0]['comments'];
      const baseProps = {
        controller,
        state: {
          project, headRevision: '1', remoteHeadRevision: '1', hasUnsavedChanges: false,
          conflict: false, busy: false, accessDenied: false, activeViewers: [],
        } as unknown as Parameters<typeof CloudFileViewer>[0]['state'],
        cloud: { project, client },
        fileName: 'index.html',
        onSelectFile: vi.fn(),
        source: false,
        onSourceChange: vi.fn(),
        comments,
        onReload: vi.fn(),
      };
      const { root, container } = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <CloudFileViewer {...baseProps} />
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      expect(toggleFn).not.toBeNull();
      await act(async () => { toggleFn!(); });
      expect(calls).toEqual([true]);
      // Reinstall a brand-new host object and re-render FileViewer (simulating parent state update)
      installWorkbenchHost(makeHost());
      await act(async () => {
        root.render(
          <OpenDesignLocaleProvider locale="zh-CN">
            <CloudFileViewer {...baseProps} />
          </OpenDesignLocaleProvider>,
        );
      });
      await flushUi();
      expect(calls).toEqual([true]);
      // Exit fullscreen via CloudStudio button
      const exitBtn = container.querySelector<HTMLButtonElement>('button[aria-label="退出全屏"]');
      expect(exitBtn).not.toBeNull();
      await act(async () => { exitBtn!.click(); });
      expect(calls).toEqual([true, false]);
    } finally {
      installWorkbenchHost(undefined);
    }
  });
});

describe('OPEND-8427 / OPEND-8423 Comment sidebar tabs and inline editing', () => {
  it.each(['open', 'pending_review'] as const)('treats %s as open for editing, handoff and tab filtering', async status => {
    const initialComment = {
      commentId: 'cmt_open_1',
      projectId: 'proj_cmt_1',
      authorMemberId: 'mem_1',
      authorAppUserId: 'user_1',
      authorDisplayName: 'Owner',
      filePath: 'index.html',
      anchor: { selector: 'h1', label: 'Hero Title', position: { x: 10, y: 10, width: 100, height: 30 } },
      body: 'Original feedback',
      status,
      shelfRevision: '1',
      hasPreview: true,
      createdAt: '2026-12-22T06:00:00.000Z',
      updatedAt: '2026-12-22T06:00:00.000Z',
      canManage: true,
    };
    const updateComment = vi.fn(async (_pid: string, _cid: string, patch: { body?: string }) => ({
      ...initialComment,
      body: patch.body ?? initialComment.body,
    }));
    const mockClient = {
      workspaceId: 'ws_1',
      listComments: vi.fn(async () => [initialComment]),
      createComment: vi.fn(),
      updateComment,
      deleteComment: vi.fn(),
      batchUpdateCommentsStatus: vi.fn(),
      buildCommentPreviewUrl: () => '/api/design/projects/proj_cmt_1/comments/cmt_open_1/preview',
    } as unknown as DesignCloudClient;

    function CommentHarness() {
      const comments = useCloudComments({
        client: mockClient,
        projectId: 'proj_cmt_1',
        canComment: true,
        authorityKey: 'k1',
      });
      return (
        <OpenDesignLocaleProvider locale="en">
          <CloudCommentStream
            comments={comments}
            workspaceId="ws_1"
            projectId="proj_cmt_1"
            headRevision="1"
            canWrite
          />
        </OpenDesignLocaleProvider>
      );
    }

    const { container } = mount(<CommentHarness />);
    await flushUi();

    // OPEND-8423: The sidebar has no persistent composer.
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.textContent).not.toContain('Pending review');
    expect(container.querySelector('button[aria-label="Reopen"]')).toBeNull();

    // Click Edit -> inline editor appears prefilled with comment body.
    const editBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!;
    expect(editBtn).not.toBeNull();
    await act(async () => { editBtn.click(); });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    expect(textarea.value).toBe('Original feedback');

    // Modify and click Save -> updates comment and collapses the inline editor automatically.
    act(() => { setTextareaValue(textarea, 'Updated feedback'); });
    const saveBtn = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => { saveBtn.click(); });
    await flushUi();
    expect(updateComment).toHaveBeenCalledWith('proj_cmt_1', 'cmt_open_1', { body: 'Updated feedback' });
    expect(container.querySelector('textarea')).toBeNull();

    // OPEND-8427: The send action follows the selected open comments across filters.
    const cardCheckbox = container.querySelector<HTMLInputElement>('article input[type="checkbox"]')!;
    await act(async () => { cardCheckbox.click(); });
    const sendSelected = container.querySelector<HTMLButtonElement>('[data-testid="cloud-comments-send-to-ai"]')!;
    expect(sendSelected.textContent).toBe('Send to agent');
    await act(async () => { sendSelected.click(); });
    const handoff = container.querySelector('[data-testid="cloud-comment-handoff-card"]')!;
    expect(handoff.textContent).toContain('Copy prompt');
    expect(handoff.textContent).not.toContain('Mark pending review');
    expect(mockClient.batchUpdateCommentsStatus).not.toHaveBeenCalled();
    expect(container.textContent).toContain('1 selected');

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const resolvedTab = tabs.find(t => t.textContent?.includes('Resolved'))!;
    const allTab = tabs.find(t => t.textContent?.includes('All'))!;
    const openTab = tabs.find(t => t.textContent?.includes('Open'))!;

    await act(async () => { resolvedTab.click(); });
    expect(resolvedTab.getAttribute('aria-selected')).toBe('true');
    expect(openTab.getAttribute('aria-selected')).toBe('false');
    expect(container.querySelectorAll('article')).toHaveLength(0);
    expect(container.querySelector('[data-testid="cloud-comments-send-to-ai"]')).toBeNull();
    expect(container.querySelector('[data-testid="cloud-comments-resolve-selected"]')).toBeNull();

    await act(async () => { allTab.click(); });
    expect(allTab.getAttribute('aria-selected')).toBe('true');
    expect(resolvedTab.getAttribute('aria-selected')).toBe('false');
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(container.querySelector('[data-testid="cloud-comments-send-to-ai"]')).not.toBeNull();
    expect(container.textContent).toContain('1 selected');

    expect(container.querySelector('[data-testid="cloud-comment-thumb-cmt_open_1"]')).toBeNull();
  });

  it('hides Edit for non-author project owners (canManage=true, canEdit=false) while keeping Resolve, Delete, and Send to agent (ODC-80)', async () => {
    const teammateComment: DesignCommentRecord = {
      commentId: 'cmt_teammate_1',
      projectId: 'proj_cmt_2',
      authorMemberId: 'mem_bob',
      authorAppUserId: 'user_bob',
      authorDisplayName: 'Bob',
      filePath: 'index.html',
      anchor: { selector: 'h1', label: 'Hero Title', position: { x: 10, y: 10, width: 100, height: 30 } },
      body: 'Teammate feedback',
      status: 'open',
      shelfRevision: '1',
      hasPreview: false,
      createdAt: '2026-12-22T06:00:00.000Z',
      updatedAt: '2026-12-22T06:00:00.000Z',
      canManage: true,
      canEdit: false,
    };
    const updateComment = vi.fn(async (_pid: string, _cid: string, patch: { body?: string; status?: 'open' | 'pending_review' | 'resolved' }) => ({
      ...teammateComment,
      status: patch.status ?? teammateComment.status,
      body: patch.body ?? teammateComment.body,
    }));
    const deleteComment = vi.fn(async () => ({ commentId: 'cmt_teammate_1' }));
    const mockClient = {
      workspaceId: 'ws_1',
      listComments: vi.fn(async () => [teammateComment]),
      createComment: vi.fn(),
      updateComment,
      deleteComment,
      batchUpdateCommentsStatus: vi.fn(),
      buildCommentPreviewUrl: () => '/api/design/projects/proj_cmt_2/comments/cmt_teammate_1/preview',
    } as unknown as DesignCloudClient;

    let controllerRef: ReturnType<typeof useCloudComments> | undefined;
    function OwnerHarness() {
      const comments = useCloudComments({
        client: mockClient,
        projectId: 'proj_cmt_2',
        canComment: true,
        authorityKey: 'owner-k1',
      });
      controllerRef = comments;
      return (
        <OpenDesignLocaleProvider locale="en">
          <CloudCommentStream
            comments={comments}
            workspaceId="ws_1"
            projectId="proj_cmt_2"
            headRevision="1"
            canWrite
          />
        </OpenDesignLocaleProvider>
      );
    }

    const { container } = mount(<OwnerHarness />);
    await flushUi();

    // Edit must NOT be rendered for a teammate's comment even though owner has canManage=true.
    expect(container.querySelector('button[aria-label="Edit"]')).toBeNull();
    // Resolve, Delete, and Send to agent remain available for the project owner.
    expect(container.querySelector('button[aria-label="Resolve"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Delete"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Send to agent"]')).not.toBeNull();

    // Programmatic body save attempt is also blocked on the controller.
    const blocked = await act(async () => controllerRef!.mutate('cmt_teammate_1', 'save', 'Tampered'));
    expect(blocked).toBeNull();
    expect(updateComment).not.toHaveBeenCalled();

    // Status transition (Resolve) still succeeds.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Resolve"]')!.click();
    });
    await flushUi();
    expect(updateComment).toHaveBeenCalledWith('proj_cmt_2', 'cmt_teammate_1', { status: 'resolved' });
  });
});

describe('OPEND-8490 & OPEND-8489 Design catalog SWR cache, Remix seed reuse, and adaptive personal polling', () => {
  it('caches templates and design systems across client calls and avoids duplicate GET /projects/{id} after Remix', async () => {
    clearDesignCloudCaches();
    let templateCalls = 0;
    let systemCalls = 0;
    let getProjectCalls = 0;
    let getStateCalls = 0;
    const createdDetail = {
      projectId: 'proj_remix_fast',
      workspaceId: 'ws_p1',
      ownerMemberId: 'mem_p1',
      visibility: 'private' as const,
      projectMode: 'editable' as const,
      isOwner: true,
      title: 'Kami Landing',
      description: '',
      templateId: 'kami-landing',
      entryPath: 'index.html',
      headRevision: '1',
      currentVersionId: 'ver_1',
      createdAt: '2026-12-22T00:00:00Z',
      updatedAt: '2026-12-22T00:00:00Z',
      capabilities: {
        canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
        canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
      },
      filesManifest: [{ path: 'index.html', sizeBytes: 24, blobSha256: 'b'.repeat(64), contentType: 'text/html' }],
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/design/templates')) {
        templateCalls += 1;
        return new Response(JSON.stringify([{ templateId: 'kami-landing', title: 'Kami Landing', entryPath: 'index.html', builtIn: true }]), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/design/design-systems')) {
        systemCalls += 1;
        return new Response(JSON.stringify([{ id: 'ds_1', name: 'Editorial', category: 'Editorial', description: '', swatches: ['#000'], previewPages: [], readOnly: true }]), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/design/workspaces/ws_p1/projects') && init?.method === 'POST') {
        return new Response(JSON.stringify(createdDetail), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/design/projects/proj_remix_fast/state')) {
        getStateCalls += 1;
        return new Response(JSON.stringify({
          projectId: 'proj_remix_fast',
          headRevision: '1',
          currentVersionId: 'ver_1',
          updatedAt: '2026-12-22T00:00:00Z',
          capabilities: createdDetail.capabilities,
          activeViewers: [],
          versionCount: 1,
          openCommentCount: 0,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/design/projects/proj_remix_fast')) {
        getProjectCalls += 1;
        return new Response(JSON.stringify(createdDetail), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const client = createDesignCloudClient('ws_p1', undefined, 'mem_p1');
      // OPEND-8490: Templates and design systems populate SWR cache and second call hits cache (0 extra requests).
      const [t1, ds1] = await Promise.all([client.listTemplates(), client.listDesignSystems()]);
      expect(t1).toHaveLength(1);
      expect(ds1).toHaveLength(1);
      expect(peekCachedDesignTemplates()).toHaveLength(1);
      expect(peekCachedDesignSystems()).toHaveLength(1);
      await Promise.all([client.listTemplates(), client.listDesignSystems()]);
      expect(templateCalls).toBe(1);
      expect(systemCalls).toBe(1);

      // OPEND-8489: Remix createTemplateProject seeds the project detail so controller.initialize()
      // hydrates immediately with 0 duplicate GET /projects/{id} and 0 blocking GET /state.
      const created = await client.createTemplateProject({ templateId: 'kami-landing', requestId: 'req-remix-1' });
      expect(created.projectId).toBe('proj_remix_fast');
      const controller = createDesignCloudProjectController({
        client,
        projectId: created.projectId,
        adaptivePolling: true,
      });
      const initialized = await controller.initialize();
      expect(initialized.project?.projectId).toBe('proj_remix_fast');
      expect(getProjectCalls).toBe(0);
      expect(getStateCalls).toBe(0);
      controller.dispose();
      invalidateDesignSessionCache();
    } finally {
      clearDesignCloudCaches();
      fetchSpy.mockRestore();
    }
  });

  it('classifies web-clone templates under web-clone instead of prototype when scenario is web-clone (OPEND-8501)', () => {
    expect(
      classifyDesignLandingCategory({
        templateId: 'web-clone',
        title: 'Web Clone',
        entryPath: 'index.html',
        builtIn: true,
        mode: 'prototype',
        scenario: 'web-clone',
      }),
    ).toBe('web-clone');
    expect(
      classifyDesignLandingCategory({
        templateId: 'saas-landing',
        title: 'SaaS Landing',
        entryPath: 'index.html',
        builtIn: true,
        mode: 'prototype',
        scenario: 'marketing',
      }),
    ).toBe('prototype');
  });
});

describe('ODC-179 project Design Files card grid and multi-select batch operations', () => {
  it('displays categorized file cards with thumbnails, zips only selected files, and batch deletes after confirmation', async () => {
    const projectId = 'proj_odc179_files';
    let manifest = [
      { path: 'index.html', sizeBytes: 120, blobSha256: '1'.repeat(64), contentType: 'text/html' },
      { path: 'notes.md', sizeBytes: 64, blobSha256: '2'.repeat(64), contentType: 'text/markdown' },
      { path: 'hero.png', sizeBytes: 2048, blobSha256: '3'.repeat(64), contentType: 'image/png' },
      { path: 'styles.css', sizeBytes: 96, blobSha256: '4'.repeat(64), contentType: 'text/css' },
    ];
    const contents: Record<string, string> = {
      'index.html': '<!doctype html><html><body><h1>Home</h1></body></html>',
      'notes.md': '# Release Notes\n- Item A',
      'hero.png': 'PNG_BYTES_MOCK',
      'styles.css': 'body { margin: 0; }',
    };
    const snapshotPayloads: Array<{ deletes?: string[] }> = [];
    let rev = 2;

    const capabilities = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId, workspaceId: 'ws_1', ownerMemberId: 'mem_1', visibility: 'team',
          projectMode: 'editable', isOwner: true, title: 'Design Files Project', description: '',
          templateId: null, entryPath: 'index.html', headRevision: String(rev), currentVersionId: `ver_${rev}`,
          createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T12:00:00Z',
          capabilities, filesManifest: manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: String(rev), currentVersionId: `ver_${rev}`,
          updatedAt: '2026-12-22T12:00:00Z', capabilities, activeViewers: [], versionCount: 1, openCommentCount: 0,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        const filePath = url.searchParams.get('filePath') ?? '';
        const body = contents[filePath] ?? '';
        const ct = manifest.find(f => f.path === filePath)?.contentType ?? 'application/octet-stream';
        return new Response(body, { status: 200, headers: { 'Content-Type': ct } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/snapshot`) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { deletes?: string[] };
        snapshotPayloads.push(body);
        const delSet = new Set(body.deletes ?? []);
        manifest = manifest.filter(item => !delSet.has(item.path));
        rev += 1;
        return new Response(JSON.stringify({
          applied: true,
          idempotentReplay: false,
          versionId: `ver_${rev}`,
          revision: String(rev),
          version: {
            version_id: `ver_${rev}`,
            shelf_revision: String(rev),
            source: 'manual',
            label: 'Delete files',
            created_at: '2026-12-22T12:05:00Z',
            files_manifest: manifest,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ code: 'PREVIEW_UNAVAILABLE' }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const context: WorkspaceCollabContext = {
        workspaceId: 'ws_1', workspaceName: 'Team', workspaceType: 'team',
        workspaceMemberId: 'mem_1', role: 'owner', memberStatus: 'active',
        lifecycleState: 'active', effectiveWriteAccess: 'writable',
        permissions: { canShareProjects: true, canWriteSyncedFiles: true },
      };

      const { container } = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
              <CloudWorkspace
                context={context}
                workspaceMemberId="mem_1"
                pilotEnabled={false}
                select={async () => {}}
                logout={async () => {}}
                refreshSession={async () => {}}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      await flushUi();
      await flushUi();

      // Switch to Design Files overview tab.
      const filesTab = container.querySelector<HTMLButtonElement>('[data-testid="cloud-mode-files"]')!;
      expect(filesTab).not.toBeNull();
      await act(async () => { filesTab.click(); });
      await flushUi();
      await flushUi();

      // Verify categorized counts & rendered cards + thumbnails.
      expect(container.querySelector('[data-testid="design-files-filter-all"]')?.textContent).toContain('4');
      expect(container.querySelector('[data-testid="design-files-filter-page"]')?.textContent).toContain('1');
      expect(container.querySelector('[data-testid="design-files-filter-doc"]')?.textContent).toContain('1');
      expect(container.querySelector('[data-testid="design-files-filter-image"]')?.textContent).toContain('1');
      expect(container.querySelector('[data-testid="design-files-filter-code"]')?.textContent).toContain('1');
      expect(container.querySelectorAll('[data-testid="cloud-design-file-card"]')).toHaveLength(4);
      const htmlCard = container.querySelector('[data-file-path="index.html"]')!;
      expect(htmlCard.querySelector('iframe')).not.toBeNull();
      const imgCard = container.querySelector('[data-file-path="hero.png"]')!;
      expect(imgCard.querySelector('img')).not.toBeNull();

      // Multi-select notes.md & styles.css -> verify batch bar wording and actions.
      const notesCheck = container.querySelector<HTMLInputElement>('[data-testid="design-file-checkbox-notes.md"]')!;
      const cssCheck = container.querySelector<HTMLInputElement>('[data-testid="design-file-checkbox-styles.css"]')!;
      await act(async () => { notesCheck.click(); });
      await act(async () => { cssCheck.click(); });
      await flushUi();

      const batchBar = container.querySelector('[data-testid="cloud-design-files-batch-bar"]')!;
      expect(batchBar).not.toBeNull();
      expect(batchBar.textContent).toContain('下载选中的 2 个文件为 ZIP');

      // Verify ZIP builder includes ONLY the selected files.
      const client = createDesignCloudClient('ws_1', undefined, 'mem_1');
      const zipBlob = await buildSelectedFilesZipBlob(client, projectId, ['notes.md', 'styles.css']);
      const loadedZip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
      expect(Object.keys(loadedZip.files).sort()).toEqual(['notes.md', 'styles.css']);
      expect(await loadedZip.file('notes.md')!.async('string')).toContain('# Release Notes');

      // Cancel selection clears selection & hides batch bar.
      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-batch-cancel"]')!.click(); });
      await flushUi();
      expect(container.querySelector('[data-testid="cloud-design-files-batch-bar"]')).toBeNull();

      // Selecting ONLY protected entry file disables delete button.
      await act(async () => { container.querySelector<HTMLInputElement>('[data-testid="design-file-checkbox-index.html"]')!.click(); });
      await flushUi();
      expect(container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-batch-delete"]')!.disabled).toBe(true);
      await act(async () => { container.querySelector<HTMLInputElement>('[data-testid="design-file-checkbox-index.html"]')!.click(); });

      // Select notes.md -> Delete -> Cancel keeps file, Confirm deletes via saveSnapshot({ deletes }).
      await act(async () => { container.querySelector<HTMLInputElement>('[data-testid="design-file-checkbox-notes.md"]')!.click(); });
      await flushUi();
      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-batch-delete"]')!.click(); });
      await flushUi();
      expect(container.querySelector('[data-testid="cloud-design-files-delete-dialog"]')).not.toBeNull();

      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-delete-cancel"]')!.click(); });
      await flushUi();
      expect(snapshotPayloads).toHaveLength(0);
      expect(container.querySelectorAll('[data-testid="cloud-design-file-card"]')).toHaveLength(4);

      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-batch-delete"]')!.click(); });
      await flushUi();
      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-delete-confirm"]')!.click(); });
      await flushUi();
      await flushUi();

      expect(snapshotPayloads).toHaveLength(1);
      expect(snapshotPayloads[0]!.deletes).toEqual(['notes.md']);
      expect(container.querySelectorAll('[data-testid="cloud-design-file-card"]')).toHaveLength(3);
      expect(container.querySelector('[data-file-path="notes.md"]')).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('hides batch delete and keeps batch download available in read-only or frozen workspaces', async () => {
    const projectId = 'proj_odc179_readonly';
    const manifest = [
      { path: 'index.html', sizeBytes: 120, blobSha256: '1'.repeat(64), contentType: 'text/html' },
      { path: 'notes.md', sizeBytes: 64, blobSha256: '2'.repeat(64), contentType: 'text/markdown' },
    ];
    const capabilities = {
      canWrite: false, canComment: true, canFork: true, canRestoreVersion: false,
      canExport: true, canPublish: false, canStopShare: false, canManageProject: false,
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      if (url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId, workspaceId: 'ws_frozen', ownerMemberId: 'mem_1', visibility: 'team',
          projectMode: 'editable', isOwner: false, title: 'Frozen Project', description: '',
          templateId: null, entryPath: 'index.html', headRevision: '1', currentVersionId: 'ver_1',
          createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T12:00:00Z',
          capabilities, filesManifest: manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: '1', currentVersionId: 'ver_1',
          updatedAt: '2026-12-22T12:00:00Z', capabilities, activeViewers: [], versionCount: 1, openCommentCount: 0,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === `/api/design/projects/${projectId}/file`) {
        return new Response('<h1>Frozen</h1>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const context: WorkspaceCollabContext = {
        workspaceId: 'ws_frozen', workspaceName: 'Frozen Team', workspaceType: 'team',
        workspaceMemberId: 'mem_viewer', role: 'viewer', memberStatus: 'active',
        lifecycleState: 'frozen', effectiveWriteAccess: 'read_only',
        permissions: { canShareProjects: false, canWriteSyncedFiles: false },
      };

      const { container } = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
              <CloudWorkspace
                context={context}
                workspaceMemberId="mem_viewer"
                pilotEnabled={false}
                select={async () => {}}
                logout={async () => {}}
                refreshSession={async () => {}}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      await flushUi();
      await flushUi();

      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-mode-files"]')!.click(); });
      await flushUi();
      await act(async () => { container.querySelector<HTMLInputElement>('[data-testid="design-file-checkbox-notes.md"]')!.click(); });
      await flushUi();

      expect(container.querySelector('[data-testid="cloud-design-files-batch-delete"]')).toBeNull();
      expect(container.querySelector('[data-testid="cloud-design-files-readonly-delete-hint"]')).not.toBeNull();
      expect(container.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-batch-download"]')!.disabled).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('hides the desktop-only import migration button and collapses catalogToolsHost when hideWorkspaceControls is set (OPEND-8619)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://studio.test');
      if (url.pathname === '/api/design/templates' || url.pathname === '/api/design/workspaces/ws_web_1/projects') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === '/api/design/trash') {
        return new Response(JSON.stringify({ projects: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const toolsHost = document.createElement('div');
    document.body.appendChild(toolsHost);

    try {
      const context: WorkspaceCollabContext = {
        workspaceId: 'ws_web_1', workspaceName: 'Personal workspace', workspaceType: 'personal',
        workspaceMemberId: 'mem_owner', role: 'owner', memberStatus: 'active',
        lifecycleState: 'active', effectiveWriteAccess: 'writable',
        permissions: { canShareProjects: true, canWriteSyncedFiles: true },
      };

      // Hosted Cloud Web `/design` (`catalogOnly` + `hideWorkspaceControls`): no desktop migration button, portal host stays empty.
      const hostedCatalog = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={{ kind: 'home' }} onNavigate={() => {}}>
              <CloudWorkspace
                context={context}
                authenticated
                hideWorkspaceControls
                catalogOnly
                catalogToolsHost={toolsHost}
                workspaceMemberId="mem_owner"
                pilotEnabled={false}
                select={async () => {}}
                logout={async () => {}}
                refreshSession={async () => {}}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      expect(hostedCatalog.container.querySelector('[data-testid="open-desktop-migration-button"]')).toBeNull();
      expect(toolsHost.querySelector('[data-testid="open-desktop-migration-button"]')).toBeNull();
      expect(toolsHost.innerHTML).toBe('');

      // Hosted Cloud Web `/design/projects` (`!catalogOnly` + `hideWorkspaceControls`): no desktop migration button.
      const hostedFull = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={{ kind: 'home' }} onNavigate={() => {}}>
              <CloudWorkspace
                context={context}
                authenticated
                hideWorkspaceControls
                workspaceMemberId="mem_owner"
                pilotEnabled={false}
                select={async () => {}}
                logout={async () => {}}
                refreshSession={async () => {}}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      expect(hostedFull.container.querySelector('[data-testid="open-desktop-migration-button"]')).toBeNull();

      // Standalone mode (`hideWorkspaceControls=false`): desktop migration button remains available.
      const standalone = mount(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={{ kind: 'home' }} onNavigate={() => {}}>
              <CloudWorkspace
                context={context}
                authenticated
                workspaceMemberId="mem_owner"
                pilotEnabled={false}
                select={async () => {}}
                logout={async () => {}}
                refreshSession={async () => {}}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>,
      );
      await flushUi();
      expect(standalone.container.querySelector('[data-testid="open-desktop-migration-button"]')).not.toBeNull();
    } finally {
      toolsHost.remove();
      fetchSpy.mockRestore();
    }
  });
});
