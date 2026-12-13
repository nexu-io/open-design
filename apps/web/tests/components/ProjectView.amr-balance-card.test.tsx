// @vitest-environment jsdom
//
// 红测:余额判定的**呈现**改了口径 —— 产品 2026-08-26 裁决
// 「告警可继续的不弹窗,只有卡片;余额不足再弹窗」。
//
//   拦截档(余额耗尽)     → 弹窗**保留**,**同时**也出卡片。
//   空钱包但硬拦让了位     → 只出卡片,不弹窗、不挡发送(T55 的兜底档)。
//
// ⚠️ **原来还有第三档「告警档」(余额 > 0 但撑不住下一轮),已经整档撤掉。**
// 产品 2026-09-07 原话「这个要不先不要了,跟产品说了一下,不要这个了」——
// 余额 `> 0` 现在一律 `allow`,什么都不出。见规格 **T66**,红测在
// `tests/components/t66-low-balance-tier-retired.test.tsx`。
//
// 这一层管的是「判定结果怎么呈现」,判定本身在 `runtime/amr-balance-gate.ts`;
// 「付费档余额 0 = 不限量,不拦」是另一条已定口径(#7190),属于判定不属于呈现,
// 这里只保证这张卡**不会把判定放行的人重新拦回去**。
//
// `ChatPane` 在这一层是 mock 的(它自带半个应用),所以这里断言的是
// **ProjectView 把哪份数据交给了 ChatPane** + 弹窗的去留。
// 「ChatPane 拿到这份数据之后真的画出了那张卡」由
// `tests/components/chat/ChatPane.wired-cards.test.tsx` 从真实 ChatPane 断言,
// 两段靠同一个 prop 名(typecheck 保证)接在一起。

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  buildWorkspacePermissions,
  buildWorkspaceSeatSummary,
  type AmrWalletSnapshot,
  type WorkspaceCollabContext,
} from '@open-design/contracts';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectView } from '../../src/components/ProjectView';
import { ChatComposer, STAGE_ATTACHMENT_EVENT } from '../../src/components/ChatComposer';
import { composerText, flushMounts, typeAndSettle } from '../helpers/lexical-composer';
import type { ProjectWorkspaceScopeState } from '../../src/collab/useProjectWorkspaceScope';
import { resetWorkspaceContextCache } from '../../src/collab/useWorkspaceContext';
import { streamViaDaemon } from '../../src/providers/daemon';
import { checkAmrBalanceGate } from '../../src/runtime/amr-balance-gate';
import { advanceWorkspaceAccountGeneration, resetWorkspaceAccountGeneration } from '../../src/collab/workspace-identity';
import { invalidateAmrFundingFeedback } from '../../src/runtime/amr-funding-feedback';
import {
  createConversation,
  listConversations,
  listMessages,
  loadTabs,
  saveMessage,
} from '../../src/state/projects';
import {
  fetchPreviewComments,
  fetchProjectFiles,
} from '../../src/providers/registry';
import { fetchBrands } from '../../src/runtime/brands';
import type {
  AgentInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  DesignSystemSummary,
  Project,
  SkillSummary,
} from '../../src/types';

const PROJECT_ID = 'caustic-pool-project';
/** The team workspace from the report. */
const TEAM_WORKSPACE = 'nt3itfm1b95puq5w33tvzu44';
const TEAM_MEMBER = 'member-sender';
/** The 「水面焦散」 card's seeded prompt. */
const SEED_PROMPT =
  '自包含 WebGL2 主视觉：由域扭曲涟漪织成的动态水面焦散；点击水面掉涟漪。无网格、无贴图。';

/**
 * 这一页管的是「告警出卡 / 拦截出卡 + 弹窗」这一层,不是身份分支那一层。
 *
 * 身份钉在 **非 Max · owner** 上,因为那一组的弹窗就是 `AmrBalanceDialog` ——
 * 也就是这一页原本断言的那张。四种身份各自唤起哪张弹窗,由
 * `ProjectView.amr-balance-branches.test.tsx` 单独断言(规格 §6.V)。
 */
const CALLER_CONTEXT: WorkspaceCollabContext = {
  workspaceId: TEAM_WORKSPACE,
  workspaceType: 'team',
  workspaceMemberId: TEAM_MEMBER,
  role: 'owner',
  memberStatus: 'active',
  lifecycleState: 'active',
  billingState: 'active',
  planId: 'team_pro',
  providerMode: 'platform_credits',
  seatSummary: buildWorkspaceSeatSummary({ seatLimit: 5, usedSeats: 2 }),
  permissions: buildWorkspacePermissions({ role: 'owner', lifecycleState: 'active' }),
} as WorkspaceCollabContext;


const workspaceScopeMocks = vi.hoisted(() => ({
  projectScope: { loading: true, scope: null } as ProjectWorkspaceScopeState,
  ambientContext: null as WorkspaceCollabContext | null,
}));
const chatPaneSpy = vi.hoisted(() => vi.fn());
const useRealComposer = vi.hoisted(() => ({ value: false }));
const resourceContextObservations = vi.hoisted(
  () => [] as Array<WorkspaceCollabContext | null>,
);
const projectCollabMocks = vi.hoisted(() => ({
  writerAuthority: 'allowed' as 'allowed' | 'denied' | 'pending',
  viewerOnly: false,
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
}));

vi.mock('../../src/collab/useProjectWorkspaceScope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/collab/useProjectWorkspaceScope')>()),
  useProjectWorkspaceScope: () => workspaceScopeMocks.projectScope,
}));

vi.mock('../../src/collab/useProjectCollab', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/collab/useProjectCollab')>()),
  useProjectCollab: () => ({
    enabled: true,
    member: null,
    present: [],
    publishedVersion: null,
    syncState: null,
    viewerOnly: projectCollabMocks.viewerOnly,
    writerAuthority: projectCollabMocks.writerAuthority,
    isOwner: projectCollabMocks.writerAuthority === 'allowed',
    ownerDisplayName: null,
    ownerRole: null,
    downloadPending: false,
    reportChange: () => undefined,
    requestPublish: () => undefined,
    refreshPresence: () => undefined,
    checkStatusNow: () => undefined,
  }),
}));

vi.mock('../../src/providers/daemon', () => ({
  fetchChatRunStatus: vi.fn(),
  listActiveChatRuns: vi.fn().mockResolvedValue([]),
  listProjectRuns: vi.fn().mockResolvedValue([]),
  publishDaemonRunFinishedEvent: vi.fn(),
  reattachDaemonRun: vi.fn(),
  streamViaDaemon: vi.fn(),
  // 拦截档的弹窗是**真的**渲染出来的(这一条正是要断言的),所以它用到的
  // provider 也得在这里给全。
  fetchAmrWalletSnapshot: vi.fn().mockResolvedValue(null),
  formatVelaBalanceUsd: (value: string | null) => `$${value ?? '0'}`,
  fetchVelaLoginStatus: vi.fn().mockResolvedValue({ loggedIn: true }),
  startVelaLogin: vi.fn(),
  cancelVelaLogin: vi.fn(),
  canUpgradeVelaPlan: vi.fn().mockReturnValue(false),
}));

// The balance gate is not what is under test; it must simply allow the send so
// the run POST is reached. Its ARGUMENT is asserted below.
vi.mock('../../src/runtime/amr-balance-gate', async () => {
  const actual = await vi.importActual<typeof import('../../src/runtime/amr-balance-gate')>(
    '../../src/runtime/amr-balance-gate',
  );
  return { ...actual, checkAmrBalanceGate: vi.fn().mockResolvedValue({ kind: 'allow' }) };
});

vi.mock('../../src/providers/project-events', () => ({
  useProjectFileEvents: vi.fn(),
}));

// 呈现层曾经用 `isPaidAmrPlan(await resolveAmrPlan(...))` 把免费档的告警滤掉。
// 产品 2026-09-03 裁决(OPEND-2600)把那道过滤删了 —— 告警对所有档位可见,
// 呈现层也不再读套餐。这份 mock 因此已经不影响结论,留着只是把套餐读数钉死,
// 免得哪天有人重新把它接回发送路径而没人发现。档位覆盖见
// `tests/components/w116-amr-low-balance-card-tiers.test.tsx`。
vi.mock('../../src/runtime/amr-low-balance-plan', async () => {
  const actual = await vi.importActual<
    typeof import('../../src/runtime/amr-low-balance-plan')
  >('../../src/runtime/amr-low-balance-plan');
  return { ...actual, resolveAmrPlan: vi.fn().mockResolvedValue('pro') };
});

vi.mock('../../src/runtime/brands', async () => {
  const actual = await vi.importActual<typeof import('../../src/runtime/brands')>(
    '../../src/runtime/brands',
  );
  return { ...actual, fetchBrands: vi.fn().mockResolvedValue([]) };
});

vi.mock('../../src/providers/registry', async () => {
  const actual = await vi.importActual<typeof import('../../src/providers/registry')>(
    '../../src/providers/registry',
  );
  return {
    ...actual,
    deletePreviewComment: vi.fn(),
    fetchDesignSystem: vi.fn(),
    fetchLiveArtifacts: vi.fn().mockResolvedValue([]),
    fetchPreviewComments: vi.fn().mockResolvedValue([]),
    fetchProjectFiles: vi.fn().mockResolvedValue([]),
    fetchSkill: vi.fn(),
    getTemplate: vi.fn(),
    patchPreviewCommentStatus: vi.fn(),
    upsertPreviewComment: vi.fn(),
    writeProjectTextFile: vi.fn(),
  };
});

vi.mock('../../src/state/projects', async () => {
  const actual = await vi.importActual<typeof import('../../src/state/projects')>(
    '../../src/state/projects',
  );
  return {
    ...actual,
    registerQueuedSubmission: vi.fn(async (projectId, submission) => ({
      id: submission.id, projectId, conversationId: submission.conversationId, acceptedAt: submission.submittedAt,
    })),
    createConversation: vi.fn(),
    listConversations: vi.fn(),
    listMessages: vi.fn(),
    loadTabs: vi.fn().mockResolvedValue({ tabs: [], active: null }),
    patchConversation: vi.fn(),
    patchProject: vi.fn(),
    persistTabsToDaemonNow: vi.fn(),
    saveMessage: vi.fn(),
    saveTabs: vi.fn(),
  };
});

vi.mock('../../src/components/AppChromeHeader', () => ({
  AppChromeHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));
vi.mock('../../src/components/AvatarMenu', () => ({ AvatarMenu: () => null }));
vi.mock('../../src/components/FileWorkspace', async () => {
  const { useProjectCollabContext } = await import('../../src/collab/collab-context');
  return {
    DESIGN_SYSTEM_TAB: '__design_system__',
    FileWorkspace: ({
      onTabsStateChange,
    }: {
      onTabsStateChange?: (state: { tabs: string[]; active: string | null }) => void;
    }) => {
      const { workspaceContext } = useProjectCollabContext();
      resourceContextObservations.push(workspaceContext);
      return (
        <div data-testid="file-workspace">
          <button
            type="button"
            data-testid="queue-tab-write"
            onClick={() => onTabsStateChange?.({
              tabs: ['index.html'],
              active: 'index.html',
            })}
          >
            queue tab write
          </button>
          <button
            type="button"
            data-testid="queue-alt-tab-write"
            onClick={() => onTabsStateChange?.({
              tabs: ['index.html', 'about.html'],
              active: 'about.html',
            })}
          >
            queue alternate tab write
          </button>
        </div>
      );
    },
  };
});
vi.mock('../../src/components/Loading', () => ({
  CenteredLoader: () => <div data-testid="loader" />,
}));
vi.mock('../../src/components/ChatPane', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/components/ChatPane')>()),
  ChatPane: (props: {
    activeConversationId?: string | null;
    conversations?: Conversation[];
    loading?: boolean;
    messages?: ChatMessage[];
    messagesConversationId?: string | null;
    previewComments?: unknown[];
    onDeleteComment?: (commentId: string) => void;
    onSelectConversation?: (conversationId: string) => void;
    sendDisabled?: boolean;
    streaming?: boolean;
    onStop?: () => void;
    queuedItems?: Array<{ prompt: string }>;
    amrBalanceCardUsd?: number | null;
    amrBalanceCardAnchorMessageId?: string | null;
    onSend?: ComponentProps<typeof ChatComposer>['onSend'];
  }) => {
    chatPaneSpy(props);
    return (
      <div>
        <div data-testid="active-conversation">{props.activeConversationId ?? ''}</div>
        <div data-testid="amr-balance-card-prop">
          {props.amrBalanceCardUsd == null ? 'none' : String(props.amrBalanceCardUsd)}
        </div>
        {/* T61:读数是替哪一轮取的。`none` = 没有轮次可锚,落在流水末尾。 */}
        <div data-testid="amr-balance-anchor-prop">
          {props.amrBalanceCardAnchorMessageId ?? 'none'}
        </div>
        {/* 这一轮的助手消息 id —— 断言锚点指的就是它,而不是随便一条。 */}
        <div data-testid="last-assistant-id">
          {[...(props.messages ?? [])].reverse().find((m) => m.role === 'assistant')?.id ?? ''}
        </div>
        {useRealComposer.value ? <ChatComposer
          projectId={PROJECT_ID} projectFiles={[]} skills={[]}
          streaming={props.streaming ?? false} onStop={props.onStop ?? (() => {})}
          onEnsureProject={async () => PROJECT_ID}
          onSend={props.onSend ?? (() => {})}
        /> : null}
        <button
          type="button"
          data-testid="normal-send"
          disabled={props.sendDisabled}
          onClick={() => props.onSend?.('normal prompt', [], [])}
        >
          send
        </button>
      </div>
    );
  },
}));

const mockedStreamViaDaemon = vi.mocked(streamViaDaemon);
const mockedCheckAmrBalanceGate = vi.mocked(checkAmrBalanceGate);
const mockedListConversations = vi.mocked(listConversations);
const mockedCreateConversation = vi.mocked(createConversation);
const mockedListMessages = vi.mocked(listMessages);
const mockedLoadTabs = vi.mocked(loadTabs);
const mockedFetchPreviewComments = vi.mocked(fetchPreviewComments);
const mockedFetchProjectFiles = vi.mocked(fetchProjectFiles);
const mockedFetchBrands = vi.mocked(fetchBrands);

/** AMR on a daemon runtime — the reported configuration. */
const config: AppConfig = {
  mode: 'daemon',
  apiProtocol: 'openai',
  apiKey: '',
  baseUrl: '',
  model: 'deepseek-v4-flash',
  agentId: 'amr',
  skillId: null,
  designSystemId: null,
};

const conversation = (projectId: string): Conversation => ({
  id: `conv-${projectId}`,
  projectId,
  title: null,
  createdAt: 1,
  updatedAt: 1,
});



/**
 * The project Home just created from the example card: bound to the team
 * workspace, carrying the seeded prompt and the applied plugin.
 */
const project = (): Project => ({
  id: PROJECT_ID,
  name: 'Caustic Pool',
  skillId: null,
  designSystemId: null,
  createdAt: 1,
  updatedAt: 1,
  pendingPrompt: SEED_PROMPT,
  metadata: { kind: 'prototype', pluginId: 'example-webgl-experience' },
  // The daemon's read model of the project's single `workspace_projects` row,
  // carried on the project record itself (`Project.workspaceId`). Home created
  // this project in the caller's workspace, so it names that workspace.
  workspaceId: TEAM_WORKSPACE,
} as Project);

/**
 * Answer the caller-identity read, and leave the PROJECT-scope read pending
 * forever. That is the window the auto-send fires in: `useProjectWorkspaceScope`
 * needs a round trip, while the auto-send gate only waits for the conversation
 * and message reads.
 */
function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/context')) {
        return new Response(JSON.stringify({ context: CALLER_CONTEXT }), { status: 200 });
      }
      if (url.includes('/workspace-scope')) {
        // Never settles — the scope is unread at send time.
        return new Promise<Response>(() => {});
      }
      return new Response('{}', { status: 200 });
    }),
  );
}

function resolvedTeamScope(context: WorkspaceCollabContext): ProjectWorkspaceScopeState {
  return {
    loading: false,
    scope: {
      kind: 'team', projectId: PROJECT_ID, workspaceId: context.workspaceId,
      visibility: 'team', context: { ...context, workspaceType: 'team' },
    },
  };
}

function projectViewElement(overrides: Partial<ComponentProps<typeof ProjectView>> = {}) {
  return (
    <ProjectView
      project={project()}
      routeFileName={null}
      config={config}
      agents={[{ id: 'amr', name: 'amr', available: true }] as unknown as AgentInfo[]}
      skills={[] as SkillSummary[]}
      designTemplates={[] as SkillSummary[]}
      designSystems={[] as DesignSystemSummary[]}
      daemonLive
      onModeChange={vi.fn()}
      onAgentChange={vi.fn()}
      onAgentModelChange={vi.fn()}
      onRefreshAgents={vi.fn()}
      onOpenSettings={vi.fn()}
      onBack={vi.fn()}
      onClearPendingPrompt={vi.fn()}
      onTouchProject={vi.fn()}
      onProjectChange={vi.fn()}
      onProjectsRefresh={vi.fn()}
      {...overrides}
    />
  );
}

function renderProjectView(overrides: Partial<ComponentProps<typeof ProjectView>> = {}) {
  return render(projectViewElement(overrides));
}

/** 一份可用的钱包读数,余额由调用方给。 */
const snapshot = (balanceUsd: string): AmrWalletSnapshot => ({
  status: 'available',
  profile: 'prod',
  user: { plan: 'pro' },
  balanceUsd,
  updatedAt: null,
  fetchedAt: new Date().toISOString(),
  stale: false,
  source: 'vela_api',
});

describe('余额判定的呈现:拦截出卡加弹窗,让位只出卡', () => {
  beforeEach(() => {
    resourceContextObservations.length = 0;
    useRealComposer.value = false;
    window.sessionStorage.clear();
    window.localStorage.clear();
    resetWorkspaceContextCache();
    resetWorkspaceAccountGeneration();
    invalidateAmrFundingFeedback();
    stubFetch();
    mockedListConversations.mockImplementation(async (projectId: string) => [
      conversation(projectId),
    ]);
    mockedCreateConversation.mockImplementation(async (projectId: string) =>
      conversation(projectId),
    );
    mockedListMessages.mockResolvedValue([]);
    mockedFetchPreviewComments.mockResolvedValue([]);
    mockedFetchProjectFiles.mockResolvedValue([]);
    mockedFetchBrands.mockResolvedValue([]);
    mockedStreamViaDaemon.mockResolvedValue(undefined);
    mockedCheckAmrBalanceGate.mockResolvedValue({ kind: 'allow' });
    workspaceScopeMocks.projectScope = { loading: true, scope: null };
    workspaceScopeMocks.ambientContext = CALLER_CONTEXT;
    projectCollabMocks.writerAuthority = 'allowed';
    projectCollabMocks.viewerOnly = false;
    mockedLoadTabs.mockResolvedValue({ tabs: [], active: null });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    resetWorkspaceContextCache();
  });

  /** 项目页发一条,不走 Home 的自动发送。 */
  async function sendOnce(
    gate: Awaited<ReturnType<typeof checkAmrBalanceGate>>,
  ) {
    mockedCheckAmrBalanceGate.mockResolvedValue(gate as never);
    renderProjectView({ project: { ...project(), pendingPrompt: null } as never });
    // 按钮一渲染就在,但流水还在加载 —— 那段时间 `sendDisabled` 是真的,按下去
    // 什么都不会发生,后面每一条断言都只是赢在「什么都还没发生」上。CI 上慢过
    // 几毫秒就整条判定路都走不到(实测阈值在 1ms 和 5ms 之间)。先等它可用。
    await screen.findByTestId('normal-send');
    await waitFor(() =>
      expect((screen.getByTestId('normal-send') as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByTestId('normal-send'));
  }

  it.each(['owner', 'admin', 'member'] as const)('authoritative insufficient blocks %s before run transport and returns the original composer payload for manual retry', async (role) => {
    const context = { ...CALLER_CONTEXT, role, permissions: buildWorkspacePermissions({ role, lifecycleState: 'active' }) };
    workspaceScopeMocks.ambientContext = context;
    workspaceScopeMocks.projectScope = resolvedTeamScope(context);
    let funding = 'insufficient';
    const preflights: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        preflights.push(url);
        const query = new URL(url, 'http://localhost').searchParams;
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          modelId: query.get('modelId'), generatedAt: new Date().toISOString(), fundingCheck: funding, balanceUsd: '0',
        } }));
      }
      return new Response('{}');
    }));
    renderProjectView({ project: { ...project(), pendingPrompt: null } as never });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    const send = () => chatPaneSpy.mock.calls.at(-1)![0].onSend;
    const attachments = [{ path: 'attachments/design.png', name: 'design.png', kind: 'image', size: 1 }];
    let outcome: unknown;
    await act(async () => { outcome = await send()('keep my exact draft', attachments, []); });
    expect(outcome).toBe('restore-draft');
    expect(vi.mocked(saveMessage)).not.toHaveBeenCalled();
    expect(preflights).toHaveLength(1);
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems ?? []).toHaveLength(0);
    expect(chatPaneSpy.mock.calls.at(-1)![0].messages.some((m: ChatMessage) => m.content === 'keep my exact draft')).toBe(false);
    // A second click still checks the same principal afresh; a denial is not a reusable positive.
    await act(async () => { outcome = await send()('keep my exact draft', attachments, []); });
    expect(outcome).toBe('restore-draft');
    expect(preflights).toHaveLength(2);
    funding = 'available';
    invalidateAmrFundingFeedback();
    await act(async () => { await Promise.resolve(); });
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    await act(async () => { outcome = await send()('keep my exact draft', attachments, []); });
    expect(outcome).toBeUndefined();
    expect(mockedStreamViaDaemon).toHaveBeenCalledTimes(1);
    expect(mockedStreamViaDaemon.mock.calls[0]![0]).toMatchObject({ attachments: attachments.map((attachment) => attachment.path) });
  });

  it.each([
    { title: 'independent 300ms billing reads', hintDelayMs: 300, hintStatus: 'available' as const, fundingDelayMs: 300, early: false },
    { title: 'RUN-003 fresh insufficiency before a late full hint', hintDelayMs: 450, hintStatus: 'full' as const, fundingDelayMs: 200, early: true },
  ])('returns a funding refusal within 500ms with $title', async ({ hintDelayMs, hintStatus, fundingDelayMs, early }) => {
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    renderProjectView({ project: { ...project(), pendingPrompt: undefined } });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    await flushMounts();
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/billing/request-concurrency?')) {
        await new Promise((resolve) => setTimeout(resolve, hintDelayMs));
        return new Response(JSON.stringify({ requestConcurrencyHint: {
          workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          status: hintStatus, running: hintStatus === 'full' ? 10 : 0, limit: 10, observedAt: new Date().toISOString(),
        } }));
      }
      if (url.includes('/billing/preflight?')) {
        await new Promise((resolve) => setTimeout(resolve, fundingDelayMs));
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          modelId: new URL(url, 'http://localhost').searchParams.get('modelId'),
          generatedAt: new Date().toISOString(), fundingCheck: 'insufficient', balanceUsd: '0',
        } }));
      }
      return new Response('{}');
    }));
    const attachments = [{ path: 'attachments/held.txt', name: 'held.txt', kind: 'file' }];
    let outcome: unknown;
    let finishedAt: number | undefined;
    const startedAt = Date.now();
    let pending!: Promise<unknown>;
    act(() => {
      pending = chatPaneSpy.mock.calls.at(-1)![0].onSend('keep my timed draft', attachments, [])
        .then((result: unknown) => { outcome = result; finishedAt = Date.now() - startedAt; });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(299); });
    if (early) {
      expect(finishedAt).toBeDefined();
      expect(screen.queryByRole('alertdialog')).not.toBeNull();
    } else {
      expect(finishedAt).toBeUndefined();
    }
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(201); });
    const finishedWithinDeadline = finishedAt;
    const dialogWithinDeadline = screen.queryByRole('alertdialog') !== null;
    // Drain even the old serial implementation so a baseline failure leaves
    // no pending request or React work behind for the next test.
    await act(async () => { await vi.advanceTimersByTimeAsync(300); await pending; });
    expect(finishedWithinDeadline).toBeDefined();
    expect(finishedWithinDeadline).toBeLessThanOrEqual(500);
    expect(dialogWithinDeadline).toBe(true);
    expect(outcome).toBe('restore-draft');
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    expect(vi.mocked(saveMessage)).not.toHaveBeenCalled();
    expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems ?? []).toHaveLength(0);
    expect(chatPaneSpy.mock.calls.at(-1)![0].messages.some((m: ChatMessage) => m.content === 'keep my timed draft')).toBe(false);
    expect(screen.queryByRole('alertdialog')).not.toBeNull();
  });

  it.each(['owner', 'admin', 'member'] as const)('keeps an earlier temporarily parked input manual after %s gets a hard funding refusal and remounts with funds', async (role) => {
    workspaceScopeMocks.ambientContext = {
      ...CALLER_CONTEXT,
      role,
      permissions: buildWorkspacePermissions({ role, lifecycleState: 'active' }),
    };
    const currentProject = { ...project(), pendingPrompt: undefined };
    const attachments = [{ path: 'attachments/held.txt', name: 'held.txt', kind: 'file' }];
    mockedCheckAmrBalanceGate.mockResolvedValue({ kind: 'unavailable' });
    const first = renderProjectView({ project: currentProject });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    await act(async () => {
      await chatPaneSpy.mock.calls.at(-1)![0].onSend('earlier temporarily parked input', attachments, []);
    });
    await waitFor(() => expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toHaveLength(1));
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();

    // The next explicit Send confirms an exhausted wallet. It returns this
    // new draft to its composer without turning the older parked submission
    // into permission to run after payment or reload.
    mockedCheckAmrBalanceGate.mockResolvedValue({
      kind: 'hard', reason: 'insufficient', snapshot: snapshot('0'),
    });
    let outcome: unknown;
    await act(async () => {
      outcome = await chatPaneSpy.mock.calls.at(-1)![0].onSend('new blocked draft', [], []);
    });
    expect(outcome).toBe('restore-draft');
    expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toHaveLength(1);
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();

    first.unmount();
    mockedCheckAmrBalanceGate.mockResolvedValue({ kind: 'allow' });
    invalidateAmrFundingFeedback();
    renderProjectView({ project: currentProject });
    await waitFor(() => expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toHaveLength(1));
    await flushMounts();
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    expect(mockedCheckAmrBalanceGate).toHaveBeenCalledTimes(2);

    const props = chatPaneSpy.mock.calls.at(-1)![0];
    const held = props.queuedItems[0];
    expect(held.prompt).toBe('earlier temporarily parked input');
    await act(async () => { props.onSendQueuedNow(held.id); });
    await waitFor(() => expect(mockedStreamViaDaemon).toHaveBeenCalledTimes(1));
    expect(mockedCheckAmrBalanceGate).toHaveBeenCalledTimes(3);
    expect(mockedStreamViaDaemon.mock.calls[0]![0]).toMatchObject({
      attachments: ['attachments/held.txt'],
      history: expect.arrayContaining([
        expect.objectContaining({ role: 'user', content: 'earlier temporarily parked input' }),
      ]),
    });
  });

  it('keeps a funding-refused input manual across agent and workspace changes, then rechecks A on explicit send', async () => {
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    const currentProject = { ...project(), pendingPrompt: undefined };
    mockedCheckAmrBalanceGate.mockResolvedValue({ kind: 'unavailable' });
    const first = renderProjectView({ project: currentProject });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    await act(async () => {
      await chatPaneSpy.mock.calls.at(-1)![0].onSend('held after funding refusal', [], []);
    });
    await waitFor(() => expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toHaveLength(1));

    mockedCheckAmrBalanceGate.mockResolvedValue({
      kind: 'hard', reason: 'insufficient', snapshot: snapshot('0'),
    });
    await act(async () => {
      await chatPaneSpy.mock.calls.at(-1)![0].onSend('blocked draft', [], []);
    });
    first.unmount();

    const agents = [
      { id: 'amr', name: 'amr', available: true },
      { id: 'claude', name: 'claude', available: true },
    ] as unknown as AgentInfo[];
    const view = renderProjectView({
      project: currentProject,
      config: { ...config, agentId: 'claude' },
      agents,
    });
    await waitFor(() => expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toHaveLength(1));
    await flushMounts();
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();

    // The browser's ambient selection is B, but this project and its queued
    // request still belong to A. B having funds cannot admit A's request.
    workspaceScopeMocks.ambientContext = {
      ...CALLER_CONTEXT, workspaceId: 'funded-workspace-b', workspaceMemberId: 'member-b',
    };
    let aFunding: 'insufficient' | 'available' = 'insufficient';
    const checkedWorkspaceIds: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        const query = new URL(url, 'http://localhost').searchParams;
        const workspaceId = query.get('workspaceId') ?? '';
        checkedWorkspaceIds.push(workspaceId);
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId,
          workspaceMemberId: workspaceId === TEAM_WORKSPACE ? TEAM_MEMBER : 'member-b',
          modelId: query.get('modelId'), generatedAt: new Date().toISOString(),
          fundingCheck: workspaceId === TEAM_WORKSPACE ? aFunding : 'available',
          balanceUsd: workspaceId === TEAM_WORKSPACE && aFunding === 'insufficient' ? '0' : '10',
        } }));
      }
      return new Response('{}');
    }));
    mockedCheckAmrBalanceGate.mockResolvedValue({ kind: 'allow' });
    view.rerender(projectViewElement({ project: currentProject, config, agents }));
    await flushMounts();
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();

    let held = chatPaneSpy.mock.calls.at(-1)![0].queuedItems[0];
    await act(async () => { chatPaneSpy.mock.calls.at(-1)![0].onSendQueuedNow(held.id); });
    await waitFor(() => expect(checkedWorkspaceIds).toHaveLength(1));
    expect(checkedWorkspaceIds).toEqual([TEAM_WORKSPACE]);
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toHaveLength(1);

    aFunding = 'available';
    invalidateAmrFundingFeedback();
    held = chatPaneSpy.mock.calls.at(-1)![0].queuedItems[0];
    await act(async () => { chatPaneSpy.mock.calls.at(-1)![0].onSendQueuedNow(held.id); });
    await waitFor(() => expect(mockedStreamViaDaemon).toHaveBeenCalledTimes(1));
    expect(checkedWorkspaceIds).toEqual([TEAM_WORKSPACE, TEAM_WORKSPACE]);
    expect(mockedStreamViaDaemon.mock.calls[0]![0].workspaceContext?.workspaceId).toBe(TEAM_WORKSPACE);
  });

  it.each(['text and attachment', 'attachment only'] as const)('restores real composer %s after a refusal and does not duplicate a rapid Send', async (payload) => {
    useRealComposer.value = true;
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        const query = new URL(url, 'http://localhost').searchParams;
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          modelId: query.get('modelId'), generatedAt: new Date().toISOString(), fundingCheck: 'insufficient', balanceUsd: '0',
        } }));
      }
      return new Response('{}');
    }));
    renderProjectView({ project: { ...project(), pendingPrompt: null } as never });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    await flushMounts();
    if (payload === 'text and attachment') await typeAndSettle('preserve text and file');
    act(() => window.dispatchEvent(new CustomEvent(STAGE_ATTACHMENT_EVENT, {
      detail: { attachments: [{ path: 'design.png', name: 'design.png', kind: 'image' }] },
    })));
    expect(screen.getByRole('button', { name: 'chat.attachments.preview' })).toBeTruthy();
    const submit = screen.getByTestId('chat-send');
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByTestId('chat-send-pending')).toBeNull());
    await waitFor(() => expect(composerText().trim()).toBe(payload === 'text and attachment' ? 'preserve text and file' : ''));
    expect(screen.getByRole('button', { name: 'chat.attachments.preview' })).toBeTruthy();
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems ?? []).toHaveLength(0);
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes('/api/workspace/billing/preflight?'))).toHaveLength(1);
  });

  it.each(['model', 'workspace', 'account', 'stop', 'unmount'] as const)('never starts a run when %s changes while the exact funding check is pending', async (change) => {
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    let resolve!: (value: Response) => void;
    let requestModel: string | null = null;
    const fetchFunding = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        requestModel = new URL(url, 'http://localhost').searchParams.get('modelId');
        fetchFunding();
        return new Promise<Response>((settle) => { resolve = settle; });
      }
      return new Response('{}');
    }));
    const view = renderProjectView({ project: { ...project(), pendingPrompt: null } as never });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    let pending!: Promise<unknown>;
    act(() => { pending = chatPaneSpy.mock.calls.at(-1)![0].onSend('pending draft', [], []); });
    await waitFor(() => expect(fetchFunding).toHaveBeenCalledTimes(1));
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    if (change === 'model') view.rerender(projectViewElement({ project: { ...project(), pendingPrompt: null } as never, config: { ...config, agentModels: { amr: { model: 'different-model' } } } }));
    if (change === 'workspace') {
      const context = { ...CALLER_CONTEXT, workspaceId: 'other-workspace' };
      workspaceScopeMocks.projectScope = resolvedTeamScope(context);
      workspaceScopeMocks.ambientContext = context;
      view.rerender(projectViewElement({ project: { ...project(), pendingPrompt: null, workspaceId: 'other-workspace' } as never }));
    }
    if (change === 'account') advanceWorkspaceAccountGeneration('new-account');
    if (change === 'stop') act(() => chatPaneSpy.mock.calls.at(-1)![0].onStop());
    if (change === 'unmount') view.unmount();
    await act(async () => {
      resolve(new Response(JSON.stringify({ preflight: {
        schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
        modelId: requestModel, generatedAt: new Date().toISOString(), fundingCheck: 'available', balanceUsd: '10',
      } })));
      await pending;
    });
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
  });

  it.each(['unknown', 'unavailable'] as const)('handles legacy unknown and service unavailability independently (%s)', async (funding) => {
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          modelId: null, generatedAt: new Date().toISOString(), fundingCheck: 'unknown',
        } }), { status: funding === 'unavailable' ? 503 : 200 });
      }
      return new Response('{}');
    }));
    renderProjectView({ project: { ...project(), pendingPrompt: null } as never });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    await act(async () => { await chatPaneSpy.mock.calls.at(-1)![0].onSend('backend decides', [], []); });
    expect(mockedStreamViaDaemon).toHaveBeenCalledTimes(funding === 'unavailable' ? 0 : 1);
    if (funding === 'unavailable') expect(chatPaneSpy.mock.calls.at(-1)![0].error).toBe('home.amrGateUnavailable');
  });

  it('does not POST /api/runs on a real transport path until a fresh manual retry is funded; backend rejection remains authoritative', async () => {
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    const actualDaemon = await vi.importActual<typeof import('../../src/providers/daemon')>('../../src/providers/daemon');
    const backendRejections = vi.fn();
    mockedStreamViaDaemon.mockImplementation((options) => actualDaemon.streamViaDaemon({
      ...options,
      handlers: { ...options.handlers, onError: (error) => {
        backendRejections(error);
        return options.handlers.onError(error);
      } },
    }));
    const posts: Array<{ body: Record<string, unknown>; headers: Headers }> = [];
    let funding = 'insufficient';
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          modelId: null, generatedAt: new Date().toISOString(), fundingCheck: funding, balanceUsd: funding === 'available' ? '10' : '0',
        } }));
      }
      if (url === '/api/runs' && init?.method === 'POST') {
        posts.push({ body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
        return new Response(JSON.stringify({ error: { code: 'AMR_INSUFFICIENT_BALANCE', message: 'authoritative backend refusal' } }), { status: 409 });
      }
      return new Response('{}');
    }));
    renderProjectView({ project: { ...project(), pendingPrompt: null } as never });
    await waitFor(() => expect(screen.getByTestId('normal-send')).not.toBeDisabled());
    let outcome: unknown;
    await act(async () => { outcome = await chatPaneSpy.mock.calls.at(-1)![0].onSend('HTTP draft', [{ path: 'design.png', name: 'design.png', kind: 'image' }], []); });
    expect(outcome).toBe('restore-draft');
    expect(posts).toHaveLength(0);
    funding = 'available';
    invalidateAmrFundingFeedback();
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
    await act(async () => { await chatPaneSpy.mock.calls.at(-1)![0].onSend('HTTP draft', [{ path: 'design.png', name: 'design.png', kind: 'image' }], []); });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.body).toMatchObject({ currentPrompt: 'HTTP draft', attachments: ['design.png'], projectId: PROJECT_ID });
    expect(posts[0]!.headers.get('x-od-workspace-id')).toBe(TEAM_WORKSPACE);
    expect(posts[0]!.headers.get('x-od-workspace-member-id')).toBe(TEAM_MEMBER);
    await waitFor(() => expect(backendRejections).toHaveBeenCalledWith(expect.objectContaining({ code: 'AMR_INSUFFICIENT_BALANCE' })));
    mockedStreamViaDaemon.mockImplementation(async () => undefined);
  });

  it('a Home sign-in witness cannot bypass funding; the existing held payload requires manual retry after recovery', async () => {
    workspaceScopeMocks.projectScope = resolvedTeamScope(CALLER_CONTEXT);
    window.sessionStorage.setItem(`od:auto-send-first:${PROJECT_ID}`, '1');
    window.sessionStorage.setItem(`od:auto-send-amr-gate-witness:${PROJECT_ID}`, JSON.stringify({
      workspaceType: 'team', workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
    }));
    const reads = vi.fn();
    let funding = 'insufficient';
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/workspace/billing/preflight?')) {
        reads();
        return new Response(JSON.stringify({ preflight: {
          schemaVersion: 1, workspaceId: TEAM_WORKSPACE, workspaceMemberId: TEAM_MEMBER,
          modelId: null, generatedAt: new Date().toISOString(), fundingCheck: funding, balanceUsd: '0',
        } }));
      }
      return new Response('{}');
    }));
    renderProjectView();
    await waitFor(() => expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toEqual([expect.objectContaining({ prompt: SEED_PROMPT })]));
    expect(reads).toHaveBeenCalledTimes(1);
    expect(mockedCheckAmrBalanceGate).not.toHaveBeenCalled();
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    funding = 'available';
    invalidateAmrFundingFeedback();
    await act(async () => { await Promise.resolve(); });
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
    expect(chatPaneSpy.mock.calls.at(-1)![0].queuedItems).toEqual([expect.objectContaining({ prompt: SEED_PROMPT })]);
  });

  // 空钱包但硬拦让了位(T55:档次读不出来,由 Vela 入场兜底)。让位只说「不拦」,
  // 余额确实是 $0,卡照出;弹窗不出,因为这一次发送并没有被挡住。
  //
  // ⚠️ 这一条**不是**原来那条「告警档」。告警档(余额 > 0 但低于某条线)已由产品
  // 2026-09-07 整档撤掉(T66),判定层不再产生它 —— 那一档的呈现红测在
  // `tests/components/t66-low-balance-tier-retired.test.tsx`。
  it('空钱包让位:不弹窗,出卡片,而且这一次发送照常跑完', async () => {
    await sendOnce({ kind: 'empty_not_blocked', snapshot: snapshot('0') });

    await waitFor(() =>
      expect(screen.getByTestId('amr-balance-card-prop').textContent).toBe('0'),
    );
    expect(screen.queryByTestId('amr-balance-dialog')).toBeNull();
    // D4 不阻塞:让位那一档不该把这次发送吊在半空。
    await waitFor(() => expect(mockedStreamViaDaemon).toHaveBeenCalled());
  });

  // 拦截档:弹窗保留,同时也要出卡片。这里的身份是**非 Max · owner**,
  // 那一组的弹窗正是 `AmrBalanceDialog`(规格 §6.V 第一行)。
  it('拦截档:弹窗和卡片同时出', async () => {
    await sendOnce({
      kind: 'hard',
      reason: 'insufficient',
      snapshot: snapshot('0'),
    });

    await waitFor(() => expect(screen.getByTestId('amr-balance-dialog')).toBeTruthy());
    expect(screen.getByTestId('amr-balance-card-prop').textContent).toBe('0');
    // 拦截就是拦截 —— 这一次发送不该跑起来。
    expect(mockedStreamViaDaemon).not.toHaveBeenCalled();
  });

  it('放行时既不弹窗也不出卡', async () => {
    await sendOnce({ kind: 'allow' });

    await waitFor(() => expect(mockedStreamViaDaemon).toHaveBeenCalled());
    expect(screen.getByTestId('amr-balance-card-prop').textContent).toBe('none');
    expect(screen.queryByTestId('amr-low-balance-dialog')).toBeNull();
    expect(screen.queryByTestId('amr-balance-dialog')).toBeNull();
  });

  // 已定口径「付费档余额 0 = 不限量,不拦」(#7190)属于**判定**那一层。
  // 这次只改呈现,所以这里钉的是:新加的卡**自己不拦人** —— 判定放行的时候,
  // 卡不出现、发送也不被它挡住。
  it('新加的卡不会把判定放行的付费用户重新拦回去', async () => {
    await sendOnce({ kind: 'allow' });

    await waitFor(() => expect(mockedStreamViaDaemon).toHaveBeenCalled());
    expect(screen.queryByTestId('amr-balance-dialog')).toBeNull();
    expect(screen.getByTestId('amr-balance-card-prop').textContent).toBe('none');
  });

  /*
   * 红测(T61 · 接线那一半):**这份读数是替哪一轮取的。**
   *
   * `ChatPane` 那一页(`tests/components/chat/t61-balance-card-turn-archive.test.tsx`)
   * 断言的是「有主的读数怎么画」。这一页断言的是它的上游:`ProjectView` 要把
   * **主是谁**一起交出去,否则卡就退回流水末尾,T61 ②「不随新一轮移动」失效。
   */
  it('空钱包让位:读数锚在这一次要跑的那一轮上', async () => {
    await sendOnce({ kind: 'empty_not_blocked', snapshot: snapshot('0') });

    await waitFor(() =>
      expect(screen.getByTestId('amr-balance-card-prop').textContent).toBe('0'),
    );
    const anchor = screen.getByTestId('amr-balance-anchor-prop').textContent;
    expect(anchor).not.toBe('none');
    // 指的就是这一轮那条助手消息,不是别的哪一条。
    expect(anchor).toBe(screen.getByTestId('last-assistant-id').textContent);
  });

  it('拦截档:没有轮次可锚 —— 那一轮已经被收回了', async () => {
    await sendOnce({
      kind: 'hard',
      reason: 'insufficient',
      snapshot: snapshot('0'),
    });

    await waitFor(() => expect(screen.getByTestId('amr-balance-dialog')).toBeTruthy());
    expect(screen.getByTestId('amr-balance-card-prop').textContent).toBe('0');
    // 收回之后流水里根本没有这一轮 —— 锚点必须是空的,读数才落得回流水末尾。
    expect(screen.getByTestId('amr-balance-anchor-prop').textContent).toBe('none');
  });

  /*
   * 「放行时锚点也一起撤掉」**故意没有单独的用例**:读数和锚点装在同一条 state
   * 里(`ProjectView.amrBalanceCard`),放行那一档只有一句 `setAmrBalanceCard(null)`,
   * 没有「只撤一半」这种写法可写。写一条只能写成永远绿的断言,那不是证据。
   * 上面「放行时既不弹窗也不出卡」已经覆盖放行那一档的可见行为。
   */
});
