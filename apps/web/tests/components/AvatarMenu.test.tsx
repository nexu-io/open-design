// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildWorkspacePermissions,
  type WorkspaceBillingResponse,
  type WorkspaceCollabContext,
} from '@open-design/contracts';

import { workspaceBillingSummaryForContext } from '../../src/collab/useWorkspaceContext';
import { AvatarMenu } from '../../src/components/AvatarMenu';
import { providerModelsCacheKey } from '../../src/components/providerModelsCache';
import type { ProjectWorkspaceScopeState } from '../../src/collab/useProjectWorkspaceScope';
import type { AgentInfo, AppConfig, ExecMode } from '../../src/types';

const { openExternalUrlMock } = vi.hoisted(() => ({
  openExternalUrlMock: vi.fn<(url: string) => Promise<boolean>>(),
}));

vi.mock('../../src/i18n', () => ({
  useT: () => (key: string) => key,
}));

vi.mock('../../src/providers/registry', () => ({
  openExternalUrl: openExternalUrlMock,
}));


function personalWorkspaceContext(
  overrides: Partial<WorkspaceCollabContext> = {},
): WorkspaceCollabContext {
  return {
    workspaceId: 'ws-personal',
    workspaceType: 'personal',
    workspaceMemberId: 'wm-1',
    role: 'owner',
    memberStatus: 'active',
    lifecycleState: 'active',
    billingState: 'active',
    planId: null,
    providerMode: 'personal_byok',
    seatSummary: { seatLimit: 1, usedSeats: 1, availableSeats: 0, isSeatFull: false },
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
    ...overrides,
  } as WorkspaceCollabContext;
}

// A team MEMBER (not owner/admin) — `canManageBilling` folds in role, so this
// is the "cannot act on billing" case the upgrade entry must hide for.
function teamMemberWorkspaceContext(
  overrides: Partial<WorkspaceCollabContext> = {},
): WorkspaceCollabContext {
  return {
    ...personalWorkspaceContext(),
    workspaceId: 'ws-team',
    workspaceType: 'team',
    role: 'member',
    teamId: 'team-1',
    teamName: 'OD Feature Team',
    permissions: {
      canManageMembers: false,
      canManageBilling: false,
      canInviteMembers: false,
      canManageAutoRecharge: false,
      canShareProjects: true,
      canWriteSyncedFiles: true,
      canViewWorkspaceSettings: true,
      canManageSharedResources: false,
    },
    ...overrides,
  } as WorkspaceCollabContext;
}

function workspaceContextResponse(context: WorkspaceCollabContext | null) {
  return new Response(JSON.stringify({ context }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function workspaceSnapshot(
  workspaceId: string,
  workspaceMemberId: string,
  planId: string,
  balanceUsd: string,
) {
  return {
    schemaVersion: 1,
    workspaceId,
    workspaceMemberId,
    billingScopeVersion: 2,
    billing: {
      billingState: 'active',
      planId,
    },
    wallet: {
      balanceUsd,
      expiresAt: null,
      updatedAt: '2026-07-27T00:00:00.000Z',
    },
    revisions: {
      billing: 'billing-1',
      wallet: 'wallet-1',
    },
  };
}

const codexAgent: AgentInfo = {
  id: 'codex',
  name: 'Codex CLI',
  bin: 'codex',
  available: true,
  version: '0.134.0',
  models: [{ id: 'default', label: 'Default (CLI config)' }],
  reasoningOptions: [
    { id: 'default', label: 'Default' },
    { id: 'high', label: 'High' },
  ],
};

const claudeAgent: AgentInfo = {
  id: 'claude',
  name: 'Claude Code',
  bin: 'claude',
  available: true,
  version: '2.1.131',
  models: [
    { id: 'default', label: 'Default (CLI config)' },
    { id: 'sonnet', label: 'Sonnet (alias)' },
  ],
};

const deepSeekHarnessAgent: AgentInfo = {
  id: 'deepseek-harness',
  name: 'DeepSeek Harness',
  bin: 'dsh',
  available: true,
  version: '0.1.0-rc.6',
  models: [
    {
      id: 'deepseek/deepseek-v4-flash',
      label: 'DeepSeek-V4-Flash · DeepSeek',
      reasoningOptions: [
        { id: 'off', label: 'Off' },
        { id: 'high', label: 'High', default: true },
        { id: 'max', label: 'Max' },
      ],
    },
  ],
};

const baseConfig: AppConfig = {
  mode: 'daemon',
  apiKey: '',
  apiProtocol: 'anthropic',
  apiVersion: '',
  baseUrl: 'https://api.anthropic.com',
  apiProviderBaseUrl: 'https://api.anthropic.com',
  apiProtocolConfigs: {},
  model: 'claude-sonnet-4-5',
  agentId: 'codex',
  skillId: null,
  designSystemId: null,
  onboardingCompleted: true,
  mediaProviders: {},
  agentModels: { codex: { model: 'default', reasoning: 'default' } },
  agentCliEnv: {},
};

type EventSourceListener = (event: unknown) => void;
class MockAvatarEventSource {
  static instances: MockAvatarEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, Set<EventSourceListener>>();

  constructor(readonly url: string) {
    MockAvatarEventSource.instances.push(this);
  }

  addEventListener(name: string, listener: EventSourceListener): void {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(listener);
  }

  removeEventListener(name: string, listener: EventSourceListener): void {
    this.listeners.get(name)?.delete(listener);
  }

  dispatch(name: string, data: unknown): void {
    for (const listener of this.listeners.get(name) ?? []) {
      listener({ data: JSON.stringify(data) });
    }
  }

  close(): void {}
}

type ModeChangeHandler = (mode: ExecMode) => void;
type AgentChangeHandler = (id: string) => void;
type AgentModelChangeHandler = (
  id: string,
  choice: { model?: string; reasoning?: string },
) => void;
type VoidHandler = () => void;
type OpenSettingsHandler = (section?: 'execution') => void;

function renderMenu({
  config = baseConfig,
  agents = [codexAgent, claudeAgent],
  daemonLive = true,
  onModeChange = vi.fn<ModeChangeHandler>(),
  onAgentChange = vi.fn<AgentChangeHandler>(),
  onAgentModelChange = vi.fn<AgentModelChangeHandler>(),
  onOpenSettings = vi.fn<OpenSettingsHandler>(),
  onRefreshAgents = vi.fn<VoidHandler>(),
  projectWorkspaceScope,
}: {
  config?: AppConfig;
  agents?: AgentInfo[];
  daemonLive?: boolean;
  onModeChange?: ReturnType<typeof vi.fn<ModeChangeHandler>>;
  onAgentChange?: ReturnType<typeof vi.fn<AgentChangeHandler>>;
  onAgentModelChange?: ReturnType<typeof vi.fn<AgentModelChangeHandler>>;
  onOpenSettings?: ReturnType<typeof vi.fn<OpenSettingsHandler>>;
  onRefreshAgents?: ReturnType<typeof vi.fn<VoidHandler>>;
  projectWorkspaceScope?: ProjectWorkspaceScopeState;
} = {}) {
  render(
    <AvatarMenu
      config={config}
      agents={agents}
      daemonLive={daemonLive}
      onModeChange={onModeChange}
      onAgentChange={onAgentChange}
      onAgentModelChange={onAgentModelChange}
      onOpenSettings={onOpenSettings}
      onRefreshAgents={onRefreshAgents}
      projectWorkspaceScope={projectWorkspaceScope}
    />,
  );
  return {
    onModeChange,
    onAgentChange,
    onAgentModelChange,
    onOpenSettings,
    onRefreshAgents,
  };
}

function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'avatar.title' }));
  return screen.getByRole('dialog', { name: 'avatar.title' });
}

describe('AvatarMenu', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    vi.clearAllMocks();
    MockAvatarEventSource.instances = [];
  });

  // The composer popover is a one-decision surface: pick the model for the
  // active agent. Execution mode, which CLI agent runs, PATH rescan, reasoning
  // effort and the BYOK model are configuration, and live in
  // Settings → Execution. Keeping them out is what makes the popover compact.
  it('keeps execution configuration out of the composer popover', () => {
    const onOpenSettings = vi.fn<OpenSettingsHandler>();
    const onRefreshAgents = vi.fn<VoidHandler>();
    renderMenu({ daemonLive: false, onOpenSettings, onRefreshAgents });

    openMenu();

    // The execution console itself is gone from this popover per #5517: no mode
    // switch, no CLI list, no PATH rescan.
    expect(screen.queryByRole('button', { name: /avatar.useLocal/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /avatar.useApi/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'avatar.rescan' })).toBeNull();
    expect(onRefreshAgents).not.toHaveBeenCalled();

    // …but the link OUT to it must stay. #5517 has no such entry, and it also
    // never moved CLI switching out of this popover — we did, so without this
    // the place switching moved TO is unreachable from where it used to be.
    const openSettings = screen.getByTestId('avatar-open-execution-settings');
    expect(openSettings).toBeTruthy();
    fireEvent.click(openSettings);
    expect(onOpenSettings).toHaveBeenCalledWith('execution');
  });

  // Product decision (2026-07-24): the popover is a model picker only. The
  // OpenDesign account row — plan badge, balance, upgrade/console links —
  // was removed entirely (account/billing surfaces live in the nav rail and
  // Settings), so none of it may render even with a fully signed-in AMR
  // status. This is the guard for that invariant.
  it('never renders the account row, plan badge or balance in the popover', async () => {
    const amrAgent: AgentInfo = {
      id: 'amr',
      name: 'OpenDesign AMR',
      bin: 'vela',
      available: true,
      models: [{ id: 'default', label: 'Default (CLI config)' }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url === '/api/integrations/vela/status') {
        return new Response(
          JSON.stringify({
            loggedIn: true,
            loginInFlight: false,
            profile: 'test',
            user: { id: 'u1', email: 'a@b.c' },
            account: { plan: 'plus', balanceUsd: '247.5087' },
            configPath: '/Users/test/.amr/config.json',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // baseConfig runs Codex, with AMR installed and available.
    renderMenu({ agents: [codexAgent, claudeAgent, amrAgent] });
    const menu = openMenu();

    // Let the status fetch land so a late render cannot sneak the row back in.
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId('avatar-agent-option-amr')).toBeNull();
    expect(menu.querySelectorAll('[data-testid^="avatar-agent-option-"]')).toHaveLength(0);
    expect(within(menu).queryByText('Plus')).toBeNull();
    expect(menu.textContent).not.toContain('$247.51');
    expect(screen.queryByRole('link', { name: 'settings.amrUpgrade' })).toBeNull();
  });

  it('changes reasoning effort from the composer popover', () => {
    const { onAgentModelChange } = renderMenu({
      config: {
        ...baseConfig,
        agentId: 'deepseek-harness',
        agentModels: {
          'deepseek-harness': {
            model: 'deepseek/deepseek-v4-flash',
            reasoning: 'high',
          },
        },
      },
      agents: [deepSeekHarnessAgent],
    });

    const menu = openMenu();
    const reasoningSelect = within(menu).getByLabelText(
      'avatar.reasoningLabel',
    );
    expect(reasoningSelect).toHaveValue('high');
    expect(
      within(reasoningSelect).getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['Off', 'High', 'Max']);

    fireEvent.change(reasoningSelect, { target: { value: 'max' } });

    expect(onAgentModelChange).toHaveBeenCalledWith('deepseek-harness', {
      reasoning: 'max',
    });
  });

  it('selects a model from the inline list and dismisses the popover', () => {
    const { onAgentModelChange } = renderMenu({
      config: { ...baseConfig, agentId: 'claude' },
      agents: [codexAgent, claudeAgent],
    });

    openMenu();
    const list = screen.getByTestId('avatar-model-list');
    const options = within(list).getAllByRole('radio');
    expect(options.map((o) => o.textContent)).toEqual([
      'Default (CLI config)',
      'Sonnet (alias)',
    ]);

    fireEvent.click(options[1]!);

    expect(onAgentModelChange).toHaveBeenCalledWith('claude', { model: 'sonnet' });
    expect(screen.queryByRole('dialog', { name: 'avatar.title' })).toBeNull();
  });

  it('exposes the full model name on hover for same-prefix long ids', () => {
    // The composer popover ellipsises long model ids, so two OpenRouter
    // variants sharing a prefix read identically. The shared `openrouter/`
    // context is dropped from the visible label — the row must still be
    // findable by what it shows — and each row names the exact model it would
    // select on hover.
    const openrouterAgent: AgentInfo = {
      id: 'codex',
      name: 'Codex CLI',
      bin: 'codex',
      available: true,
      version: '0.134.0',
      models: [
        {
          id: 'openrouter/google/gemini-2.5-pro-preview-06-05',
          label: 'openrouter/google/gemini-2.5-pro-preview-06-05',
        },
        {
          id: 'openrouter/google/gemini-2.5-pro-preview-05-06',
          label: 'openrouter/google/gemini-2.5-pro-preview-05-06',
        },
      ],
    };
    renderMenu({
      config: { ...baseConfig, agentId: 'codex' },
      agents: [openrouterAgent],
    });

    openMenu();
    const list = screen.getByTestId('avatar-model-list');
    for (const model of openrouterAgent.models ?? []) {
      const displayed = model.label.slice('openrouter/'.length);
      const row = within(list).getByRole('radio', { name: displayed });
      expect(row).not.toHaveTextContent('openrouter/');
      expect(row.getAttribute('title')).toBe(model.label);
    }
  });

  it('keeps a custom saved model visible when it is not in the declared agent model list', () => {
    renderMenu({
      config: {
        ...baseConfig,
        agentModels: { codex: { model: 'custom-codex-model', reasoning: 'default' } },
      },
    });

    openMenu();
    // The model picker is an always-expanded radio list. A custom saved model
    // that isn't in the agent's declared list is appended as an extra option so
    // it stays visible and checked instead of silently dropping.
    const list = screen.getByTestId('avatar-model-list');
    const custom = within(list).getByRole('radio', { name: /custom-codex-model/i });
    expect(custom.getAttribute('aria-checked')).toBe('true');
  });

  it('fails closed for a locked model when the project scope is unavailable', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url === '/api/integrations/vela/status') {
        return new Response(JSON.stringify({
          loggedIn: true,
          loginInFlight: false,
          profile: 'feature-test',
          user: { id: 'u1', email: 'a@b.c' },
          account: { plan: 'plus', balanceUsd: '247.5087' },
          configPath: '/Users/test/.amr/config.json',
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/workspace/context') {
        return workspaceContextResponse(personalWorkspaceContext({
          workspaceId: 'workspace-ambient',
        }));
      }
      return new Response('{}', { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);
    openExternalUrlMock.mockResolvedValue(true);

    const { onAgentModelChange } = renderMenu({
      config: {
        ...baseConfig,
        agentId: 'amr',
        agentCliEnv: { amr: { OPEN_DESIGN_AMR_PROFILE: 'feature-test' } },
      },
      projectWorkspaceScope: {
        loading: false,
        scope: {
          kind: 'unavailable',
          projectId: 'project-a',
          workspaceId: 'workspace-a',
          visibility: 'personal',
          context: null,
        },
      },
      agents: [
        {
          id: 'amr',
          name: 'OpenDesign AMR',
          bin: 'vela',
          available: true,
          models: [
            { id: 'free-model', label: 'Free model', enabled: true },
            { id: 'paid-model', label: 'Paid model', enabled: false },
          ],
        },
      ],
    });

    openMenu();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/integrations/vela/status',
        expect.anything(),
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText('Plus')).toBeNull();
    const list = screen.getByTestId('avatar-model-list');
    const locked = within(list).getByRole('radio', { name: /Paid model/i });
    expect(locked.getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(locked);

    expect(onAgentModelChange).not.toHaveBeenCalled();
    await act(async () => {
      await Promise.resolve();
    });
    expect(openExternalUrlMock).not.toHaveBeenCalled();
    expect(screen.queryByText('$247.51')).toBeNull();
    expect(screen.queryByRole('link', {
      name: 'settings.amrUpgrade',
    })).toBeNull();
    expect(screen.queryByRole('button', {
      name: /settings\.amrBalance/,
    })).toBeNull();
  });

  it('does not borrow account money for an unbound project', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (input.toString() === '/api/integrations/vela/status') {
        return new Response(JSON.stringify({
          loggedIn: true,
          loginInFlight: false,
          profile: 'feature-test',
          user: { id: 'u1', email: 'a@b.c' },
          account: { plan: 'plus', balanceUsd: '247.5087' },
          configPath: '/Users/test/.amr/config.json',
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderMenu({
      config: { ...baseConfig, agentId: 'amr' },
      projectWorkspaceScope: {
        loading: false,
        scope: {
          kind: 'unbound',
          projectId: 'project-a',
          workspaceId: null,
          context: null,
        },
      },
      agents: [{
        id: 'amr',
        name: 'OpenDesign AMR',
        bin: 'vela',
        available: true,
        models: [{ id: 'default', label: 'Default (CLI config)' }],
      }],
    });

    openMenu();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/integrations/vela/status',
        expect.anything(),
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText('Plus')).toBeNull();
    expect(screen.queryByText('$247.51')).toBeNull();
    expect(screen.queryByRole('button', {
      name: /settings\.amrBalance/,
    })).toBeNull();
    expect(screen.queryByRole('link', {
      name: 'settings.amrUpgrade',
    })).toBeNull();
  });

  it('lets the user switch the BYOK model from the composer popover', () => {
    // Regression (#6142): in BYOK mode the composer popover collapsed the
    // model area into a read-only box showing the current model, so switching
    // BYOK models from the composer became impossible. The popover is the
    // model picker for the ACTIVE execution mode — in BYOK mode that means a
    // selectable provider-catalogue list writing through onApiModelChange,
    // exactly like the daemon-mode list writes through onAgentModelChange.
    const onApiModelChange = vi.fn<(model: string) => void>();
    render(
      <AvatarMenu
        config={{
          ...baseConfig,
          mode: 'api',
          apiProtocol: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          apiProviderBaseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test',
          model: 'gpt-4o',
        }}
        agents={[codexAgent, claudeAgent]}
        daemonLive={true}
        onModeChange={vi.fn()}
        onAgentChange={vi.fn()}
        onAgentModelChange={vi.fn()}
        onApiModelChange={onApiModelChange}
        providerModelsCache={{
          [providerModelsCacheKey('openai', 'https://api.openai.com/v1', 'sk-test', '')]: [
            { id: 'gpt-4o', label: 'gpt-4o' },
            { id: 'gpt-4o-mini', label: 'gpt-4o-mini' },
            { id: 'gpt-5.5', label: 'gpt-5.5' },
          ],
        }}
        onOpenSettings={vi.fn()}
        onRefreshAgents={vi.fn()}
      />,
    );

    const menu = openMenu();
    // The current model reads as the checked option, not as a dead-end box.
    const current = within(menu).getByRole('radio', { name: 'gpt-4o' });
    expect(current.getAttribute('aria-checked')).toBe('true');
    // BYOK rows ellipsise the same way; the full id stays reachable on hover.
    expect(current.getAttribute('title')).toBe('gpt-4o');
    expect(
      within(menu).getByRole('radio', { name: 'gpt-5.5' }).getAttribute('title'),
    ).toBe('gpt-5.5');

    fireEvent.click(within(menu).getByRole('radio', { name: 'gpt-5.5' }));
    expect(onApiModelChange).toHaveBeenCalledWith('gpt-5.5');
    expect(screen.queryByRole('dialog', { name: 'avatar.title' })).toBeNull();
  });

  /*
   * The daemon's project scope route (`GET /api/projects/:id/workspace-scope`)
   * has exactly one branch, and it hardcodes `role: 'member'` for every caller —
   * that placeholder IS the read-only implementation and it is deliberately
   * resolved without the membership directory. So a project-page context can
   * never carry the real role, and asking IT whether the viewer may reach a
   * billing entrance demotes a workspace owner to a member.
   *
   * Consequence for this surface: `openAmrUpgrade` returned early, so a
   * plan-gated model still rendered its "upgrade to use this" tooltip and did
   * absolutely nothing when clicked. Only owners/admins ever saw it.
   */
  function projectScopeContext(
    overrides: Partial<WorkspaceCollabContext> = {},
  ): WorkspaceCollabContext {
    return {
      ...teamMemberWorkspaceContext({
        workspaceId: 'workspace-a',
        workspaceMemberId: 'member-a',
      }),
      // Whatever the caller's real role is, this is what the daemon answers.
      role: 'member',
      permissions: buildWorkspacePermissions({
        role: 'member',
        lifecycleState: 'active',
        memberStatus: 'active',
      }),
      ...overrides,
    } as WorkspaceCollabContext;
  }

  function stubLockedModelFetch(options: {
    ambientContext?: WorkspaceCollabContext | null;
    workspaceId: string;
    personalMembershipTier?: string;
  }) {
    const billingUrl = `/api/workspace/billing?scope=workspace&workspaceId=${options.workspaceId}`;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url === '/api/integrations/vela/status') {
        return new Response(JSON.stringify({
          loggedIn: true,
          loginInFlight: false,
          profile: 'feature-test',
          user: { id: 'u1', email: 'a@b.c' },
          account: { plan: 'max', balanceUsd: '9.12' },
          configPath: '/Users/test/.amr/config.json',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url === '/api/workspace/directory') {
        // The ambient context is only resolved for a workspace this account is
        // actually a member of, so the directory has to name it first.
        const ambient = options.ambientContext;
        return new Response(JSON.stringify({
          items: ambient
            ? [{
                workspaceId: ambient.workspaceId,
                workspaceName: ambient.workspaceId,
                workspaceType: ambient.workspaceType,
                workspaceMemberId: ambient.workspaceMemberId,
                role: ambient.role,
                memberStatus: ambient.memberStatus,
                lifecycleState: ambient.lifecycleState,
              }]
            : [],
          activeWorkspaceId: ambient?.workspaceId ?? null,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url === '/api/workspace/context') {
        return workspaceContextResponse(options.ambientContext ?? null);
      }
      if (url === billingUrl || url === `${billingUrl}&includePreflight=1`) {
        return new Response(JSON.stringify({
          summary: options.personalMembershipTier
            ? { membershipTier: options.personalMembershipTier }
            : null,
          workspaceBalance: {
            billingScopeVersion: 2,
            workspaceId: options.workspaceId,
            workspaceMemberId: 'member-a',
            balanceUsd: '9.12',
            expiresAt: null,
            updatedAt: '2026-07-27T00:00:00.000Z',
          },
          workspaceSnapshot: options.personalMembershipTier
            ? null
            : workspaceSnapshot(options.workspaceId, 'member-a', 'team_pro', '9.12'),
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 202 });
    }));
  }

  function renderLockedModelMenu(scopeContext: WorkspaceCollabContext) {
    return renderMenu({
      config: {
        ...baseConfig,
        agentId: 'amr',
        agentCliEnv: { amr: { OPEN_DESIGN_AMR_PROFILE: 'feature-test' } },
      },
      projectWorkspaceScope: {
        loading: false,
        scope: {
          kind: scopeContext.workspaceType === 'team' ? 'team' : 'personal',
          projectId: 'project-a',
          workspaceId: scopeContext.workspaceId,
          visibility: 'personal',
          context: scopeContext,
        } as ProjectWorkspaceScopeState['scope'],
      },
      agents: [{
        id: 'amr',
        name: 'OpenDesign AMR',
        bin: 'vela',
        available: true,
        models: [{ id: 'paid-model', label: 'Paid model', enabled: false }],
      }],
    });
  }

  it('routes a locked model for the team owner the project scope reports as a member', async () => {
    stubLockedModelFetch({
      workspaceId: 'workspace-a',
      // The shell's authority for the very same workspace + member, which is the
      // only place the real role exists.
      ambientContext: teamMemberWorkspaceContext({
        workspaceId: 'workspace-a',
        workspaceMemberId: 'member-a',
        role: 'owner',
        permissions: buildWorkspacePermissions({
          role: 'owner',
          lifecycleState: 'active',
          memberStatus: 'active',
        }),
      }),
    });
    openExternalUrlMock.mockResolvedValue(true);

    const { onAgentModelChange } = renderLockedModelMenu(projectScopeContext());

    openMenu();
    // The popover no longer renders an upgrade link (the account row is
    // retired), so synchronize on the routing outcome itself: openAmrUpgrade
    // fails closed until the async account + billing scope land, so retry the
    // locked-model click until the route actually fires.
    await waitFor(() => {
      fireEvent.click(screen.getByRole('radio', { name: /Paid model/i }));
      expect(openExternalUrlMock).toHaveBeenCalled();
    });

    expect(onAgentModelChange).not.toHaveBeenCalled();
    const target = new URL(openExternalUrlMock.mock.calls[0]![0]);
    // T54: the account-menu upgrade lands on the console plan surface, pinned
    // to the workspace whose model was locked. The pin matters — vela reads
    // `workspaceId` off the query (`apps/web/src/lib/workspace-selector.ts`),
    // so without it the plan dialog would open against whichever workspace
    // vela's account-level "active workspace" happens to be.
    expect(target.origin + target.pathname).toBe(
      'https://open-design.ai/cloud/dashboard',
    );
    expect(target.searchParams.get('workspaceId')).toBe('workspace-a');
    expect(target.searchParams.get('billing')).toBe('plan');
  });

  // The gate that must NOT be relaxed: a plain team member still cannot spend
  // the team's money, and the shell says so.
  it('leaves a locked model inert for a plain team member', async () => {
    stubLockedModelFetch({
      workspaceId: 'workspace-a',
      ambientContext: teamMemberWorkspaceContext({
        workspaceId: 'workspace-a',
        workspaceMemberId: 'member-a',
      }),
    });
    openExternalUrlMock.mockResolvedValue(true);

    const { onAgentModelChange } = renderLockedModelMenu(projectScopeContext());

    openMenu();
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /Paid model/i })).toBeTruthy());
    await act(async () => { await Promise.resolve(); });
    const row = screen.getByRole('radio', { name: /Paid model/i });
    expect(row).toHaveAttribute('title', 'chat.runError.title.modelUnavailable');
    fireEvent.click(row);
    await act(async () => { await Promise.resolve(); });

    expect(onAgentModelChange).not.toHaveBeenCalled();
    expect(openExternalUrlMock).not.toHaveBeenCalled();
  });

  /*
   * `canManageBilling` is a TEAM question — who may spend money that is not only
   * theirs. A personal workspace has no second member, so the answer must always
   * be "you may". This surface asked `canManageBilling` directly instead of
   * `canReachWorkspaceBillingEntrance`, and the comment above the line claimed
   * personal workspaces were unaffected. They were affected from the day it
   * landed: on a project page the scope placeholder makes `canManageBilling`
   * false for a personal workspace too.
   */
  it('routes a locked model on a personal-workspace project', async () => {
    stubLockedModelFetch({
      workspaceId: 'workspace-a',
      personalMembershipTier: 'plus',
      // No shell authority at all — a personal workspace must not need one.
      ambientContext: null,
    });
    openExternalUrlMock.mockResolvedValue(true);

    const { onAgentModelChange } = renderLockedModelMenu(projectScopeContext({
      workspaceType: 'personal',
      teamId: undefined,
      teamName: undefined,
    }));

    openMenu();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('radio', { name: /Paid model/i }));
      expect(openExternalUrlMock).toHaveBeenCalled();
    });
    expect(onAgentModelChange).not.toHaveBeenCalled();
    expect(new URL(openExternalUrlMock.mock.calls[0]![0]).searchParams.get('workspaceId'))
      .toBe('workspace-a');
  });

  /*
   * A team workspace whose exact billing SNAPSHOT is missing.
   *
   * The daemon spreads `workspaceSnapshot` into the response only when it can
   * authorize one for the requested workspace + member
   * (`apps/daemon/src/routes/collab-context.ts`), so production omits the KEY —
   * it never sends `workspaceSnapshot: null`. Three real paths reach that shape:
   * A answering 409 `billing_workspace_snapshot_unsupported` while
   * `/wallet/balance` still answers 200; a rolling deploy leaving an old API pod
   * that 404/405s the snapshot route; and a local vela CLI old enough to reject
   * `--workspace-id`. Fixtures that hand this surface a snapshot cannot see any
   * of them, which is why this one omits the key.
   */
  function teamBillingResponseBody(options: {
    workspaceId: string;
    accountMembershipTier: string;
    /**
     * Omit to model the missing-snapshot shape. `planId: null` +
     * `billingState: 'free'` is how B reports a team workspace nobody has
     * subscribed yet.
     */
    snapshot?: { planId: string | null; billingState: 'active' | 'free' };
  }) {
    return {
      // ACCOUNT-scoped read: the contract pins its workspaceId to null.
      summary: { membershipTier: options.accountMembershipTier },
      workspaceBalance: {
        billingScopeVersion: 2,
        workspaceId: options.workspaceId,
        workspaceMemberId: 'member-a',
        balanceUsd: '9.12',
        expiresAt: null,
        updatedAt: '2026-07-27T00:00:00.000Z',
      },
      ...(options.snapshot
        ? {
            workspaceSnapshot: {
              ...workspaceSnapshot(
                options.workspaceId,
                'member-a',
                options.snapshot.planId ?? '',
                '9.12',
              ),
              billing: options.snapshot,
            },
          }
        : {}),
    };
  }

  function stubTeamPlanFetch(options: {
    workspaceId: string;
    ambientContext: WorkspaceCollabContext;
    accountMembershipTier: string;
    snapshot?: { planId: string | null; billingState: 'active' | 'free' };
  }) {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      urls.push(url);
      if (url === '/api/integrations/vela/status') {
        return new Response(JSON.stringify({
          loggedIn: true,
          loginInFlight: false,
          profile: 'feature-test',
          user: { id: 'u1', email: 'a@b.c' },
          account: { plan: 'max', balanceUsd: '9.12' },
          configPath: '/Users/test/.amr/config.json',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url === '/api/workspace/directory') {
        const ambient = options.ambientContext;
        return new Response(JSON.stringify({
          items: [{
            workspaceId: ambient.workspaceId,
            workspaceName: ambient.workspaceId,
            workspaceType: ambient.workspaceType,
            workspaceMemberId: ambient.workspaceMemberId,
            role: ambient.role,
            memberStatus: ambient.memberStatus,
            lifecycleState: ambient.lifecycleState,
          }],
          activeWorkspaceId: ambient.workspaceId,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url === '/api/workspace/context') {
        return workspaceContextResponse(options.ambientContext);
      }
      if (url === `/api/workspace/billing?scope=workspace&workspaceId=${options.workspaceId}`) {
        return new Response(JSON.stringify(teamBillingResponseBody(options)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, urls };
  }

  function teamOwnerAmbientContext() {
    return teamMemberWorkspaceContext({
      workspaceId: 'workspace-a',
      workspaceMemberId: 'member-a',
      role: 'owner',
      permissions: buildWorkspacePermissions({
        role: 'owner',
        lifecycleState: 'active',
        memberStatus: 'active',
      }),
    });
  }

  /*
   * Static control against a blanket rewrite.
   *
   * The two tiers deliberately disagree AND point opposite ways: the
   * snapshot says `team_max` (the top tier — nothing left to upgrade to,
   * so the entry must stay closed) while the account says `team_pro`
   * (upgradeable, so the entry would open). Whatever the tier is read
   * through, the snapshot must keep outranking the account fallback; a
   * change that let the account tier win anywhere turns this green case red.
   */
  it('keeps the exact snapshot outranking the account tier when the snapshot is present', async () => {
    stubTeamPlanFetch({
      workspaceId: 'workspace-a',
      ambientContext: teamOwnerAmbientContext(),
      accountMembershipTier: 'team_pro',
      snapshot: { planId: 'team_max', billingState: 'active' },
    });
    openExternalUrlMock.mockResolvedValue(true);

    const { onAgentModelChange } = renderLockedModelMenu(projectScopeContext());

    openMenu();
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /Paid model/i })).toBeTruthy());
    for (let i = 0; i < 8; i += 1) {
      await act(async () => { await Promise.resolve(); });
    }
    fireEvent.click(screen.getByRole('radio', { name: /Paid model/i }));
    await act(async () => { await Promise.resolve(); });

    expect(onAgentModelChange).not.toHaveBeenCalled();
    expect(openExternalUrlMock).not.toHaveBeenCalled();
  });

  /*
   * The same defect, reached from the other side, and the one BEHAVIOUR CHANGE
   * this fix makes while the snapshot is present.
   *
   * B reports a team workspace nobody has subscribed as `billingState: 'free'`
   * with a null `planId`. Reading `planId` raw turned that positive "free" into
   * `null` — an UNKNOWN tier — and `canUpgradeVelaPlan(null)` is false, so the
   * owner of a free team could not reach the plans page from a locked model
   * either. The projection normalizes that state to the tier `'free'`, which is
   * both known and upgradeable, so the entry opens.
   */
  it('opens the upgrade entry for an unsubscribed team the snapshot reports as free', async () => {
    stubTeamPlanFetch({
      workspaceId: 'workspace-a',
      ambientContext: teamOwnerAmbientContext(),
      accountMembershipTier: '',
      snapshot: { planId: null, billingState: 'free' },
    });
    openExternalUrlMock.mockResolvedValue(true);

    renderLockedModelMenu(projectScopeContext());

    openMenu();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('radio', { name: /Paid model/i }));
      expect(openExternalUrlMock).toHaveBeenCalled();
    });
    expect(new URL(openExternalUrlMock.mock.calls[0]![0]).searchParams.get('workspaceId'))
      .toBe('workspace-a');
  });

  /*
   * The defect. A team OWNER on a paid team, whose snapshot did not come back,
   * clicks a plan-gated model and nothing happens at all — the tier resolved to
   * null, `canUpgradeVelaPlan(null)` is false, and that veto lands BEFORE the
   * billing-entrance check that would have said yes.
   *
   * `workspaceBillingSummaryForContext` already carries the approved fallback
   * for exactly this shape (a TEAM-namespaced account tier may stand in for a
   * missing team snapshot; a personal tier may not). Reading the raw snapshot
   * here walked around it.
   */
  it('falls back to the team-namespaced account tier when the snapshot is missing', async () => {
    const { urls } = stubTeamPlanFetch({
      workspaceId: 'workspace-a',
      ambientContext: teamOwnerAmbientContext(),
      accountMembershipTier: 'team_pro',
    });
    openExternalUrlMock.mockResolvedValue(true);

    const { onAgentModelChange } = renderLockedModelMenu(projectScopeContext());

    openMenu();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('radio', { name: /Paid model/i }));
      expect(openExternalUrlMock).toHaveBeenCalled();
    });

    expect(onAgentModelChange).not.toHaveBeenCalled();
    const target = new URL(openExternalUrlMock.mock.calls[0]![0]);
    expect(target.origin + target.pathname).toBe('https://open-design.ai/cloud/dashboard');
    expect(target.searchParams.get('workspaceId')).toBe('workspace-a');
    expect(target.searchParams.get('billing')).toBe('plan');

    // The tier now comes from data this popover already fetched. Reading it
    // must not have added a request of its own — the endpoints below are
    // exactly the ones the popover already talked to. (The billing-interest
    // registration carries a per-mount id, so it is normalized before the
    // comparison; everything else is compared literally, on purpose, so a new
    // network dependency on this path cannot slip in unremarked.)
    const requested = [...new Set(urls.map((url) =>
      url.replace(/\/api\/workspace\/billing\/interests\/[^/?]+$/, '/api/workspace/billing/interests/:id'),
    ))].sort();
    expect(requested).toEqual([
      '/api/integrations/vela/status',
      '/api/workspace/billing/interests/:id',
      '/api/workspace/billing?scope=workspace&workspaceId=workspace-a',
      '/api/workspace/context',
      '/api/workspace/directory',
    ]);
  });

  /*
   * The property the user asked for by name: the corrected identity must be the
   * FIRST thing painted, not a late correction of a wrong one. So the tier
   * projection may not be an async hop.
   *
   * Instrument: a `fetch` that throws if it is touched at all. The projection
   * still answers, on the calling frame, from the response the component
   * already holds — no request, no await, nothing to wait out.
   */
  it('resolves the fallback tier synchronously, without touching the network', () => {
    const throwingFetch = vi.fn(() => {
      throw new Error('resolving the workspace plan tier must not fetch');
    });
    vi.stubGlobal('fetch', throwingFetch);

    const response = teamBillingResponseBody({
      workspaceId: 'workspace-a',
      accountMembershipTier: 'team_pro',
    }) as unknown as WorkspaceBillingResponse;
    expect('workspaceSnapshot' in response).toBe(false);

    const summary = workspaceBillingSummaryForContext(
      response,
      teamOwnerAmbientContext(),
    );

    expect(summary?.membershipTier).toBe('team_pro');
    expect(throwingFetch).not.toHaveBeenCalled();
  });

});

// The composer popover lives in project details too (ProjectView composer
// footer). Its model list is the same capped, ellipsised list as the Home
// chip, so it must offer the same id/label filter.
describe('AvatarMenu — model list search', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    vi.clearAllMocks();
    MockAvatarEventSource.instances = [];
  });

  /** Same report catalog shape: one provider prefix shared by every row. */
  const opencodeAgent: AgentInfo = {
    id: 'opencode',
    name: 'OpenCode',
    bin: 'opencode',
    available: true,
    version: '1.0.0',
    models: [
      { id: 'default', label: 'Default (CLI config)' },
      { id: 'opencode-go/claude-haiku-5-5', label: 'opencode-go/claude-haiku-5-5' },
      { id: 'opencode-go/deepseek-v4-flash', label: 'opencode-go/deepseek-v4-flash' },
      { id: 'opencode-go/deepseek-v4-pro', label: 'opencode-go/deepseek-v4-pro' },
      { id: 'opencode-go/deepseek-v4.1-flash', label: 'opencode-go/deepseek-v4.1-flash' },
      { id: 'opencode-go/glm-5.3', label: 'opencode-go/glm-5.3' },
    ],
  };

  function opencodeConfig(): AppConfig {
    return {
      ...baseConfig,
      agentId: 'opencode',
      agentModels: { opencode: { model: 'default' } },
    };
  }

  it('filters the composer model list and applies a filtered pick', () => {
    const onAgentModelChange = vi.fn<AgentModelChangeHandler>();
    renderMenu({
      agents: [opencodeAgent],
      config: opencodeConfig(),
      onAgentModelChange,
    });
    openMenu();

    fireEvent.change(screen.getByTestId('avatar-model-search'), {
      target: { value: 'v4.1' },
    });

    const row = screen.getByTestId(
      'avatar-model-option-opencode-go/deepseek-v4.1-flash',
    );
    // The shared provider prefix is context, not identity — dropped so the
    // ellipsised row keeps the distinguishing half.
    expect(row).toHaveTextContent('deepseek-v4.1-flash');
    expect(row).not.toHaveTextContent('opencode-go');
    expect(
      screen.queryByTestId('avatar-model-option-opencode-go/deepseek-v4-pro'),
    ).toBeNull();

    fireEvent.click(row);
    expect(onAgentModelChange).toHaveBeenCalledWith('opencode', {
      model: 'opencode-go/deepseek-v4.1-flash',
      serviceTier: undefined,
    });
  });

  it('shows the empty state when nothing matches and resets the query on reopen', () => {
    renderMenu({ agents: [opencodeAgent], config: opencodeConfig() });
    openMenu();

    fireEvent.change(screen.getByTestId('avatar-model-search'), {
      target: { value: 'zzz-no-such-model' },
    });
    expect(screen.getByTestId('avatar-model-empty')).toBeTruthy();
    expect(
      screen.queryByTestId('avatar-model-option-opencode-go/deepseek-v4-pro'),
    ).toBeNull();

    // Close and reopen: the filter is per-open.
    fireEvent.click(screen.getByRole('button', { name: 'avatar.title' }));
    fireEvent.click(screen.getByRole('button', { name: 'avatar.title' }));

    expect(
      (screen.getByTestId('avatar-model-search') as HTMLInputElement).value,
    ).toBe('');
    expect(
      screen.getByTestId('avatar-model-option-opencode-go/deepseek-v4-pro'),
    ).toBeTruthy();
  });
});
