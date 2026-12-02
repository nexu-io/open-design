// @vitest-environment jsdom
// Regression: clicking "switch model" on an error card opens AvatarMenu and
// auto-retries once the user picks a new model. The auto-retry MUST wait until
// the newly selected model has committed into `config` rather than invoking
// `handleRetry` synchronously against the pre-switch closure.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { forwardRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectView } from '../../src/components/ProjectView';
import type { ProjectWorkspaceScopeState } from '../../src/collab/useProjectWorkspaceScope';
import type { ChatRunStatusResponse, WorkspaceCollabContext } from '@open-design/contracts';
import type {
  AgentInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  Project,
} from '../../src/types';

const listConversations = vi.fn();
const listMessages = vi.fn();
const fetchPreviewComments = vi.fn();
const loadTabs = vi.fn();
const fetchProjectFiles = vi.fn();
const fetchLiveArtifacts = vi.fn();
const fetchChatRunStatus = vi.fn();
const listActiveChatRuns = vi.fn();
const listProjectRuns = vi.fn();
const streamViaDaemon = vi.fn();
const saveMessage = vi.fn();
const createConversation = vi.fn();
const fetchBrands = vi.fn();

const workspaceScopeMocks = vi.hoisted(() => {
  const personalContext = (): WorkspaceCollabContext => ({
    workspaceId: 'workspace-personal',
    workspaceMemberId: 'member-personal',
    workspaceType: 'personal',
    role: 'owner',
    memberStatus: 'active',
    lifecycleState: 'active',
    billingState: 'active',
    planId: null,
    providerMode: 'platform_credits',
    seatSummary: {
      seatLimit: 1,
      usedSeats: 1,
      availableSeats: 0,
      isSeatFull: true,
    },
    permissions: {
      canManageMembers: true,
      canManageBilling: true,
      canInviteMembers: true,
      canManageAutoRecharge: true,
      canShareProjects: true,
      canWriteSyncedFiles: true,
      canViewWorkspaceSettings: true,
      canManageSharedResources: true,
    },
  } as WorkspaceCollabContext);
  return {
    personalContext,
    ambientContext: null as WorkspaceCollabContext | null,
    projectScope: {
      loading: false,
      scope: {
        kind: 'personal' as const,
        projectId: 'project-1',
        workspaceId: 'workspace-personal',
        visibility: 'personal' as const,
        context: personalContext(),
      },
    } as ProjectWorkspaceScopeState,
  };
});

vi.mock('../../src/analytics/provider', () => ({
  useAnalytics: () => ({ track: vi.fn(), newRequestId: () => 'switch-model-retry-req' }),
}));

vi.mock('../../src/i18n', () => ({
  useI18n: () => ({ locale: 'zh-CN', setLocale: () => undefined, t: (key: string) => key }),
  useT: () => (key: string) => key,
}));

vi.mock('../../src/router', () => ({ navigate: vi.fn() }));

vi.mock('../../src/providers/anthropic', () => ({ streamMessage: vi.fn() }));

vi.mock('../../src/collab/useWorkspaceContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/collab/useWorkspaceContext')>()),
  useWorkspaceContext: () => ({
    context: workspaceScopeMocks.ambientContext,
    loading: false,
  }),
  lastResolvedTeamProjects: () => [],
  lastResolvedWorkspaceContext: () => workspaceScopeMocks.ambientContext,
  workspaceIdentityCanBillAmr: (state: { context: unknown; loading: boolean }) =>
    state.context !== null || state.loading,
  useWorkspaceBilling: () => null,
}));

vi.mock('../../src/collab/useProjectWorkspaceScope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/collab/useProjectWorkspaceScope')>()),
  useProjectWorkspaceScope: () => workspaceScopeMocks.projectScope,
}));

vi.mock('../../src/collab/useProjectCollab', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/collab/useProjectCollab')>()),
  useProjectCollab: () => ({
    enabled: false,
    member: null,
    present: [],
    publishedVersion: null,
    syncState: 'local_only',
    viewerOnly: false,
    isOwner: true,
    writerAuthority: 'allowed',
    ownerDisplayName: null,
    ownerRole: null,
    downloadPending: false,
    reportChange: vi.fn(),
    requestPublish: vi.fn(),
    refreshPresence: vi.fn(),
    checkStatusNow: vi.fn(),
    applyContentTransferState: vi.fn(),
  }),
}));

vi.mock('../../src/providers/daemon', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/daemon')>()),
  GENERIC_DAEMON_DISCONNECT_CODE: 'GENERIC_DAEMON_DISCONNECT',
  GENERIC_DAEMON_DISCONNECT_MESSAGE: 'daemon stream disconnected before run completed',
  fetchChatRunStatus: (...args: unknown[]) => fetchChatRunStatus(...args),
  listActiveChatRuns: (...args: unknown[]) => listActiveChatRuns(...args),
  listProjectRuns: (...args: unknown[]) => listProjectRuns(...args),
  publishDaemonRunFinishedEvent: vi.fn(),
  reattachDaemonRun: vi.fn(),
  streamViaDaemon: (...args: unknown[]) => streamViaDaemon(...args),
  fetchAmrWalletSnapshot: vi.fn().mockResolvedValue(null),
  formatVelaBalanceUsd: (value: string | null) => `$${value ?? '0'}`,
  fetchVelaLoginStatus: vi.fn().mockResolvedValue({ loggedIn: true }),
  startVelaLogin: vi.fn(),
  cancelVelaLogin: vi.fn(),
  canUpgradeVelaPlan: vi.fn().mockReturnValue(false),
  launchAntigravityOauth: vi.fn(),
}));

vi.mock('../../src/providers/project-events', () => ({
  useProjectFileEvents: vi.fn(),
}));

vi.mock('../../src/runtime/brands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/runtime/brands')>()),
  fetchBrands: (...args: unknown[]) => fetchBrands(...args),
}));

vi.mock('../../src/providers/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/registry')>()),
  deletePreviewComment: vi.fn(),
  fetchDesignSystem: vi.fn(),
  fetchLiveArtifacts: (...args: unknown[]) => fetchLiveArtifacts(...args),
  fetchPreviewComments: (...args: unknown[]) => fetchPreviewComments(...args),
  fetchProjectFiles: (...args: unknown[]) => fetchProjectFiles(...args),
  fetchSkill: vi.fn(),
  getTemplate: vi.fn(),
  patchPreviewCommentStatus: vi.fn(),
  upsertPreviewComment: vi.fn(),
  writeProjectTextFile: vi.fn(),
}));

vi.mock('../../src/state/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/state/projects')>()),
  registerQueuedSubmission: vi.fn(async (projectId, submission) => ({
    id: submission.id, projectId, conversationId: submission.conversationId, acceptedAt: submission.submittedAt,
  })),
  createConversation: (...args: unknown[]) => createConversation(...args),
  deleteConversation: vi.fn(),
  listConversations: (...args: unknown[]) => listConversations(...args),
  listMessages: (...args: unknown[]) => listMessages(...args),
  loadTabs: (...args: unknown[]) => loadTabs(...args),
  patchConversation: vi.fn(),
  patchProject: vi.fn(),
  persistTabsToDaemonNow: vi.fn(),
  saveMessage: (...args: unknown[]) => saveMessage(...args),
  saveTabs: vi.fn(),
  cacheTabsLocally: (_projectId: string, state: unknown) => state,
}));

vi.mock('../../src/components/AppChromeHeader', () => ({
  AppChromeHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));
vi.mock('../../src/components/Loading', () => ({ CenteredLoader: () => null }));
vi.mock('../../src/components/FileWorkspace', () => ({
  DESIGN_SYSTEM_TAB: '__design_system__',
  FileWorkspace: () => <div data-testid="file-workspace" />,
}));
vi.mock('../../src/components/AssistantMessage', () => ({
  AssistantMessage: ({ message }: { message: ChatMessage }) => <div>{message.content}</div>,
}));
vi.mock('../../src/components/ChatComposer', () => ({
  ChatComposer: forwardRef(({ leading }: { leading?: ReactNode }, _ref) => (
    <div data-testid="composer">{leading}</div>
  )),
}));
vi.mock('../../src/components/AvatarMenu', () => ({
  AvatarMenu: ({
    openSignal,
    onAgentModelChange,
  }: {
    openSignal?: number;
    onAgentModelChange: (agentId: string, choice: { model?: string; serviceTier?: string }) => void;
  }) => (
    <div data-testid="mock-avatar-menu" data-open-signal={String(openSignal ?? 0)}>
      <button
        type="button"
        data-testid="pick-new-model"
        onClick={() => onAgentModelChange('antigravity', { model: 'gemini-4-neon-high', serviceTier: undefined })}
      >
        Pick High
      </button>
    </div>
  ),
}));
vi.mock('../../src/components/ChatPane', () => ({
  ChatPane: ({
    messages,
    onSwitchModel,
    composerFooterAccessory,
  }: {
    messages: ChatMessage[];
    onSwitchModel?: (msg: ChatMessage) => void;
    composerFooterAccessory?: ReactNode;
  }) => {
    const failed = messages.find((m) => m.role === 'assistant' && m.runStatus === 'failed');
    return (
      <div data-testid="mock-chat-pane">
        {failed ? (
          <button
            type="button"
            data-testid="error-card-switch-model"
            onClick={() => onSwitchModel?.(failed)}
          >
            Switch model
          </button>
        ) : null}
        {composerFooterAccessory}
      </div>
    );
  },
}));

const conversation: Conversation = {
  id: 'conv-a',
  projectId: 'project-1',
  title: 'A',
  createdAt: 1,
  updatedAt: 1,
};

const antigravityAgent: AgentInfo = {
  id: 'antigravity',
  name: 'Antigravity',
  bin: 'agy',
  available: true,
  version: '1.5.21',
  supportsCustomModel: false,
  modelsSource: 'live',
  models: [
    { id: 'default', label: 'Default (CLI config)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  ],
};

const userMsg: ChatMessage = {
  id: 'user-1',
  role: 'user',
  content: '做一个界面',
  createdAt: 1,
};

const failedAssistantMsg: ChatMessage = {
  id: 'assistant-1',
  role: 'assistant',
  content: '',
  agentId: 'antigravity',
  runId: 'run-failed-1',
  runStatus: 'failed',
  createdAt: 2,
  events: [
    {
      kind: 'status',
      label: 'error',
      detail: 'rate limited',
      code: 'AGENT_EXECUTION_FAILED',
    },
  ],
};

function Harness() {
  const [model, setModel] = useState('gemini-4-neon-medium');
  const project: Project = {
    id: 'project-1',
    name: 'Project',
    skillId: null,
    designSystemId: null,
    metadata: {
      kind: 'other',
      runtimePrefs: {
        mode: 'daemon',
        agentId: 'antigravity',
        agentModels: {
          antigravity: { model },
        },
      },
    },
    createdAt: 1,
    updatedAt: 1,
  };
  const config: AppConfig = {
    mode: 'daemon',
    apiProtocol: 'anthropic',
    apiKey: '',
    baseUrl: '',
    model: '',
    agentId: 'antigravity',
    agentModels: {
      antigravity: { model },
    },
    skillId: null,
    designSystemId: null,
  };

  return (
    <ProjectView
      project={project}
      routeFileName={null}
      config={config}
      agents={[antigravityAgent]}
      skills={[]}
      designTemplates={[]}
      designSystems={[]}
      daemonLive
      onModeChange={vi.fn()}
      onAgentChange={vi.fn()}
      onAgentModelChange={(_agentId, choice) => {
        if (choice.model) setModel(choice.model);
      }}
      onRefreshAgents={vi.fn()}
      onOpenSettings={vi.fn()}
      onBack={vi.fn()}
      onClearPendingPrompt={vi.fn()}
      onTouchProject={vi.fn()}
      onProjectChange={vi.fn()}
      onProjectsRefresh={vi.fn()}
    />
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  workspaceScopeMocks.ambientContext = workspaceScopeMocks.personalContext();
  listConversations.mockResolvedValue([conversation]);
  createConversation.mockResolvedValue(conversation);
  listMessages.mockResolvedValue([userMsg, failedAssistantMsg]);
  fetchPreviewComments.mockResolvedValue([]);
  fetchProjectFiles.mockResolvedValue([]);
  fetchLiveArtifacts.mockResolvedValue([]);
  fetchBrands.mockResolvedValue([]);
  loadTabs.mockResolvedValue({ tabs: [], active: null });
  listActiveChatRuns.mockResolvedValue([]);
  listProjectRuns.mockResolvedValue([]);
  saveMessage.mockResolvedValue(undefined);
  fetchChatRunStatus.mockResolvedValue({
    id: 'run-failed-1',
    projectId: 'project-1',
    conversationId: 'conv-a',
    assistantMessageId: 'assistant-1',
    agentId: 'antigravity',
    status: 'failed',
    createdAt: 2,
    updatedAt: 2,
  } satisfies ChatRunStatusResponse);
  streamViaDaemon.mockReset();
  streamViaDaemon.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ProjectView switch-model auto-retry', () => {
  it('dispatches the retry with the newly selected model instead of the stale pre-switch closure', async () => {
    render(<Harness />);

    const switchBtn = await screen.findByTestId('error-card-switch-model');
    fireEvent.click(switchBtn);

    expect(screen.getByTestId('mock-avatar-menu').getAttribute('data-open-signal')).toBe('1');

    fireEvent.click(screen.getByTestId('pick-new-model'));

    await waitFor(() => {
      expect(streamViaDaemon).toHaveBeenCalledTimes(1);
    });

    const dispatchOptions = streamViaDaemon.mock.calls[0]?.[0] as
      | { agentId?: string; model?: string }
      | undefined;
    expect(dispatchOptions?.agentId).toBe('antigravity');
    expect(dispatchOptions?.model).toBe('gemini-4-neon-high');
  });
});
