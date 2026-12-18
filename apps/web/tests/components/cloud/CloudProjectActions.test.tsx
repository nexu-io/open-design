// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { WorkspaceDirectoryItem } from '@open-design/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../src/i18n';
import { CloudProjectActions } from '../../../src/components/cloud/CloudProjectActions';
import type { DesignCloudClient, DesignProjectSummary } from '../../../src/providers/design-cloud-client';

const { cloudDirectoryMock } = vi.hoisted(() => ({
  cloudDirectoryMock: vi.fn<() => Promise<WorkspaceDirectoryItem[]>>(),
}));

vi.mock('../../../src/components/cloud/useCloudWorkspaceSession', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/components/cloud/useCloudWorkspaceSession')>();
  return {
    ...actual,
    cloudDirectory: cloudDirectoryMock,
  };
});

function makeProject(overrides: Partial<DesignProjectSummary> = {}): DesignProjectSummary {
  return {
    projectId: 'proj-1',
    workspaceId: 'ws-personal',
    ownerMemberId: 'mem-1',
    isOwner: true,
    visibility: 'private',
    projectMode: 'editable',
    isImported: false,
    title: 'Landing Page',
    description: '',
    templateId: 'blank',
    entryPath: 'index.html',
    headRevision: '1',
    currentVersionId: 'ver-1',
    createdAt: '2026-12-18T00:00:00Z',
    updatedAt: '2026-12-18T00:00:00Z',
    capabilities: {
      canWrite: true,
      canExport: true,
      canComment: true,
      canPublish: true,
      canStopShare: true,
      canRestoreVersion: true,
      canFork: true,
      canManageProject: true,
    },
    ...overrides,
  };
}

function makeClient() {
  return {
    workspaceId: 'ws-personal',
    workspaceMemberId: 'mem-1',
    renameProject: vi.fn(async () => makeProject()),
    trashProject: vi.fn(async () => ({ projectId: 'proj-1', workspaceId: 'ws-personal', action: 'trash' as const, deletedAt: '2026-12-18T00:00:00Z' })),
    deleteImportedCloudProject: vi.fn(async () => ({ deleted: true as const, projectId: 'proj-1' })),
    moveProject: vi.fn(async (_id: string, input: { destinationWorkspaceId: string; requestId?: string }) => ({
      projectId: 'proj-1',
      workspaceId: input.destinationWorkspaceId,
      visibility: 'private' as const,
      idempotentReplay: false,
    })),
  } as unknown as DesignCloudClient;
}

describe('CloudProjectActions move flow (OPEND-7762)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('moves an editable personal project to an active team workspace and reloads the list', async () => {
    cloudDirectoryMock.mockResolvedValue([
      {
        workspaceId: 'ws-personal',
        workspaceName: 'My Space',
        workspaceType: 'personal',
        workspaceMemberId: 'mem-1',
        role: 'owner',
        memberStatus: 'active',
        lifecycleState: 'active',
      },
      {
        workspaceId: 'ws-team-frozen',
        workspaceName: 'Frozen Team',
        workspaceType: 'team',
        workspaceMemberId: 'mem-2',
        role: 'owner',
        memberStatus: 'active',
        lifecycleState: 'locked',
      },
      {
        workspaceId: 'ws-team-active',
        workspaceName: 'Design Team',
        workspaceType: 'team',
        workspaceMemberId: 'mem-3',
        role: 'member',
        memberStatus: 'active',
        lifecycleState: 'active',
      },
    ]);
    const client = makeClient();
    const onChanged = vi.fn();

    render(
      <I18nProvider initial="zh-CN">
        <CloudProjectActions
          client={client}
          project={makeProject()}
          workspaceId="ws-personal"
          workspaceType="personal"
          oidc
          onChanged={onChanged}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Landing Page/ }));
    fireEvent.click(await screen.findByText('移动到团队空间'));

    const select = await screen.findByLabelText('目标空间') as HTMLSelectElement;
    expect(Array.from(select.options).map(o => o.value)).toEqual(['ws-team-active']);

    fireEvent.click(screen.getByRole('button', { name: '确认移动' }));

    await waitFor(() => expect(client.moveProject).toHaveBeenCalledWith('proj-1', expect.objectContaining({
      destinationWorkspaceId: 'ws-team-active',
      requestId: expect.any(String),
    })));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('shows a helpful empty notice when no opposite-type active workspace exists', async () => {
    cloudDirectoryMock.mockResolvedValue([
      {
        workspaceId: 'ws-team-1',
        workspaceName: 'Team A',
        workspaceType: 'team',
        workspaceMemberId: 'mem-1',
        role: 'owner',
        memberStatus: 'active',
        lifecycleState: 'active',
      },
    ]);
    const client = makeClient();

    render(
      <I18nProvider initial="zh-CN">
        <CloudProjectActions
          client={client}
          project={makeProject({ workspaceId: 'ws-team-1' })}
          workspaceId="ws-team-1"
          workspaceType="team"
          oidc
          onChanged={vi.fn()}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Landing Page/ }));
    fireEvent.click(await screen.findByText('移动到个人空间'));

    expect(await screen.findByText(/暂无可移动的目标空间/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '确认移动' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('hides move action when workspace is read-only / frozen', async () => {
    const client = makeClient();

    render(
      <I18nProvider initial="zh-CN">
        <CloudProjectActions
          client={client}
          project={makeProject()}
          workspaceId="ws-personal"
          workspaceType="personal"
          oidc
          workspaceReadOnly
          onChanged={vi.fn()}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Landing Page/ }));
    expect(screen.queryByText('移动到团队空间')).toBeNull();
  });
});
