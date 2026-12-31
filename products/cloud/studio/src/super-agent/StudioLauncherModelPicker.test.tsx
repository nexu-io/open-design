// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { LocalAgent } from '../../../shared/local-agents';
import { I18nProvider } from '../i18n/I18n';
import type { AgentSelection } from './ConversationStream';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockState = vi.hoisted(() => ({
  runtimesDir: null as { defaultRuntimeId?: string | null; localDirectAvailable?: boolean; runtimes: AgentRuntimeInfo[] } | null,
  runtimesLoading: false,
  agentDir: null as { agents: LocalAgent[]; default: { agent: string; model?: string; reasoning?: string } | null } | null,
  cloudGuest: false,
  cloudAccountEpoch: 0,
  externalAgentSetup: true,
  lastCloudModel: 'cloud-last-model' as string | null,
  pickerOnChange: null as ((next: AgentSelection) => void) | null,
}));

vi.mock('../motion/useAgentRuntimes', () => ({
  useAgentRuntimes: () => ({
    data: mockState.runtimesDir,
    loading: mockState.runtimesLoading,
    refresh: vi.fn(),
  }),
  openAgentRuntimesSettings: vi.fn(),
}));

vi.mock('../motion/useLocalAgents', () => ({
  useLocalAgents: () => ({
    data: mockState.agentDir,
  }),
  openAgentSettings: vi.fn(),
}));

vi.mock('../utils/cloudFeatures', () => ({
  useExternalAgentSetupAvailable: () => mockState.externalAgentSetup,
}));

vi.mock('../utils/cloudRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../utils/cloudRuntime')>();
  return {
    ...actual,
    useCloudAccountEpoch: () => mockState.cloudAccountEpoch,
    useIsKnownCloudGuest: () => mockState.cloudGuest,
  };
});

vi.mock('../utils/superAgentPreferences', () => ({
  loadLastCloudModel: vi.fn(async () => mockState.lastCloudModel),
  saveLastCloudModel: vi.fn(),
}));

vi.mock('./AgentModelPicker', () => ({
  AgentModelPicker: (props: {
    selection: AgentSelection;
    activeRuntime?: AgentRuntimeInfo;
    onChangeSelection: (next: AgentSelection) => void;
  }) => {
    mockState.pickerOnChange = props.onChangeSelection;
    return (
      <div
        data-mock-agent-picker=""
        data-runtime-id={props.selection.runtimeId ?? ''}
        data-active-runtime-id={props.activeRuntime?.id ?? ''}
        data-engine={props.selection.engine}
        data-model={props.selection.model}
      />
    );
  },
}));

import { StudioLauncherModelPicker } from './StudioLauncherModelPicker';
import {
  resetDesktopLocalAgentForTest,
  setDesktopLocalAgentStateForTest,
  type LocalAgentBootstrapSnapshot,
} from '../local-agent/desktopLocalAgentClient';
import {
  DESKTOP_LOCAL_RUNTIME_ID,
  resetRememberedComposerSelectionForTest,
  saveRememberedComposerSelection,
} from '../local-agent/desktopLocalAgentRuntime';

const PILOT_RUNTIME: AgentRuntimeInfo = {
  id: PILOT_RUNTIME_ID,
  kind: 'remote-service',
  name: 'Cloud',
  status: 'online',
  agents: [
    {
      id: PILOT_AGENT_ID,
      label: 'Cloud',
      bin: PILOT_AGENT_ID,
      icon: 'cloud',
      website: '',
      installed: true,
      auth: 'signed-in',
      models: [
        { id: 'cloud-default-model', label: 'Default Cloud', default: true },
        { id: 'cloud-last-model', label: 'Last Cloud' },
        { id: 'cloud-picked-model', label: 'Picked Cloud' },
      ],
    },
  ],
  runnableAgentIds: [PILOT_AGENT_ID],
};

describe('StudioLauncherModelPicker', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockState.runtimesDir = null;
    mockState.runtimesLoading = false;
    mockState.agentDir = null;
    mockState.cloudGuest = false;
    mockState.cloudAccountEpoch = 0;
    mockState.externalAgentSetup = true;
    mockState.lastCloudModel = 'cloud-last-model';
    mockState.pickerOnChange = null;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    resetRememberedComposerSelectionForTest();
    resetDesktopLocalAgentForTest();
    vi.clearAllMocks();
  });

  it('does not emit an agentSelection override before settlement or when the user has not picked a model', async () => {
    const onSelectionChange = vi.fn();

    // Stage 1: agentDir resolves BEFORE runtimesDir.
    mockState.agentDir = {
      agents: [
        {
          id: 'codex',
          label: 'Codex',
          bin: 'codex',
          icon: 'codex',
          website: '',
          installed: true,
          auth: 'signed-in',
          models: [],
        },
      ],
      default: { agent: 'codex', model: 'default', reasoning: 'default' },
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    // Must never emit a premature non-null override when only agentDir loaded.
    expect(onSelectionChange.mock.calls.every(([sel]) => sel === null)).toBe(true);

    // Stage 2: runtimesDir + lastCloudModel settle, still without explicit user pick.
    mockState.runtimesDir = {
      defaultRuntimeId: PILOT_RUNTIME_ID,
      localDirectAvailable: false,
      runtimes: [PILOT_RUNTIME],
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const picker = host.querySelector('[data-mock-agent-picker]')!;
    expect(picker.getAttribute('data-runtime-id')).toBe(PILOT_RUNTIME_ID);
    expect(picker.getAttribute('data-model')).toBe('cloud-last-model');
    // Still no explicit user pick -> onSelectionChange must remain null so Super Agent preserves default resolution.
    expect(onSelectionChange.mock.calls.every(([sel]) => sel === null)).toBe(true);
  });

  it('passes the restored and explicitly selected cloud model to Odi direct turns', async () => {
    mockState.runtimesDir = { runtimes: [PILOT_RUNTIME], defaultRuntimeId: PILOT_RUNTIME_ID };
    const onSelectionChange = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active studioId="odi" onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'cloud-last-model' }));
    await act(async () => {
      mockState.pickerOnChange?.({
        runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'cloud-picked-model', reasoning: 'default',
      });
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'cloud-picked-model' }));
    await act(async () => {
      mockState.pickerOnChange?.({
        runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'default', reasoning: 'default',
      });
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  });

  it('keeps the Odi trigger and outgoing model in sync after a completed catalog refresh', async () => {
    const onSelectionChange = vi.fn();
    const renderCatalog = async (models: LocalAgent['models'], loading = false) => {
      mockState.runtimesLoading = loading;
      mockState.runtimesDir = { runtimes: [{ ...PILOT_RUNTIME, agents: [{ ...PILOT_RUNTIME.agents[0]!, models }] }] };
      await act(async () => root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active studioId="odi" onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      ));
    };
    const restored = { id: 'provider/restored', label: 'Restored' };
    const chosen = { id: 'provider/picked', label: 'Picked' };
    const fallback = { id: 'provider/fallback', label: 'Fallback', default: true };
    mockState.lastCloudModel = restored.id;
    const trigger = () => host.querySelector('[data-mock-agent-picker]')?.getAttribute('data-model');
    await renderCatalog([restored, chosen, fallback]);
    expect(trigger()).toBe(restored.id);
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ model: restored.id }));
    await act(async () => mockState.pickerOnChange?.({
      runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: chosen.id, reasoning: 'default',
    }));
    await renderCatalog([fallback], true);
    expect(trigger()).toBe(chosen.id);
    await renderCatalog([fallback]);
    expect(trigger()).toBe(fallback.id);
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ model: fallback.id }));
    await renderCatalog([]);
    expect(trigger()).toBe('default');
    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  });

  it('emits an explicit agentSelection only after user selection and resets to null on account change', async () => {
    const onSelectionChange = vi.fn();
    mockState.runtimesDir = {
      defaultRuntimeId: PILOT_RUNTIME_ID,
      localDirectAvailable: false,
      runtimes: [PILOT_RUNTIME],
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onSelectionChange).toHaveBeenLastCalledWith(null);

    const explicitPick: AgentSelection = {
      runtimeId: PILOT_RUNTIME_ID,
      engine: PILOT_AGENT_ID,
      model: 'cloud-picked-model',
      reasoning: 'default',
    };

    await act(async () => {
      mockState.pickerOnChange?.(explicitPick);
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith(explicitPick);

    // Account epoch change clears userPicked and emits null again.
    mockState.cloudAccountEpoch = 1;
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  });

  it('remembers Desktop Local Agent and explicit cloud selections across studio route remounts without flashing back to default', async () => {
    const localSnapshot: LocalAgentBootstrapSnapshot = {
      protocolVersion: '1',
      providers: [
        {
          id: 'codex',
          label: 'Codex CLI',
          installed: true,
          authStatus: 'ready',
          models: [{ id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' }],
        },
        {
          id: 'claude',
          label: 'Claude Code',
          installed: true,
          authStatus: 'ready',
          models: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
        },
      ],
      textProviders: [],
      multimodalProviders: [],
      mcp: { connected: true, serverUrl: 'https://apps.open-design.ai/mcp', scope: 'read', expiresAtMs: null, toolCount: 20 },
      legacyDetected: false,
    };
    setDesktopLocalAgentStateForTest({
      available: true,
      connecting: false,
      error: null,
      snapshot: localSnapshot,
    });
    mockState.runtimesDir = {
      defaultRuntimeId: PILOT_RUNTIME_ID,
      localDirectAvailable: false,
      runtimes: [PILOT_RUNTIME],
    };

    const onSelectionChange1 = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange1} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const codexPick: AgentSelection = {
      runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
      engine: 'codex',
      model: 'gpt-5.3-codex',
      reasoning: 'default',
    };
    await act(async () => {
      mockState.pickerOnChange?.(codexPick);
    });
    expect(onSelectionChange1).toHaveBeenLastCalledWith(codexPick);

    // Simulate leaving Marketing studio (unmount) and navigating back (fresh mount).
    await act(async () => {
      root.unmount();
    });
    root = createRoot(host);
    const onSelectionChange2 = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange2} />
        </I18nProvider>,
      );
    });

    // Frame 1 immediately restores Codex CLI and passes it to the composer without falling back to cloud default.
    const remounted = host.querySelector('[data-mock-agent-picker]')!;
    expect(remounted.getAttribute('data-runtime-id')).toBe(DESKTOP_LOCAL_RUNTIME_ID);
    expect(remounted.getAttribute('data-engine')).toBe('codex');
    expect(remounted.getAttribute('data-model')).toBe('gpt-5.3-codex');
    expect(onSelectionChange2).toHaveBeenLastCalledWith(codexPick);

    // Switching selection in another studio (e.g. Design Studio) live-syncs mounted launcher pickers.
    const claudePick: AgentSelection = {
      runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
      engine: 'claude',
      model: 'claude-sonnet-4-5',
      reasoning: 'default',
    };
    await act(async () => {
      saveRememberedComposerSelection(claudePick);
    });
    expect(remounted.getAttribute('data-engine')).toBe('claude');
    expect(remounted.getAttribute('data-model')).toBe('claude-sonnet-4-5');
    expect(onSelectionChange2).toHaveBeenLastCalledWith(claudePick);
  });

  it('shows Cloud offline instead of auto-selecting Local Agent when the cloud catalog is unavailable, then recovers to Cloud', async () => {
    const localSnapshot: LocalAgentBootstrapSnapshot = {
      protocolVersion: '1',
      providers: [
        {
          id: 'claude',
          label: 'Claude Code',
          installed: true,
          authStatus: 'ready',
          models: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
        },
      ],
      textProviders: [],
      multimodalProviders: [],
      mcp: { connected: false, serverUrl: 'https://apps.open-design.ai/mcp', scope: null, expiresAtMs: null, toolCount: null },
      legacyDetected: false,
    };
    setDesktopLocalAgentStateForTest({
      available: true,
      connecting: false,
      error: null,
      snapshot: localSnapshot,
    });
    const onSelectionChange = vi.fn();
    mockState.runtimesDir = {
      defaultRuntimeId: PILOT_RUNTIME_ID,
      localDirectAvailable: false,
      runtimes: [{ ...PILOT_RUNTIME, status: 'offline', runnableAgentIds: [] }],
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const offlinePicker = host.querySelector('[data-mock-agent-picker]')!;
    expect(offlinePicker.getAttribute('data-runtime-id')).not.toBe(DESKTOP_LOCAL_RUNTIME_ID);
    expect(offlinePicker.getAttribute('data-active-runtime-id')).toBe(PILOT_RUNTIME_ID);
    expect(onSelectionChange.mock.calls.every(([sel]) => sel === null || sel.runtimeId !== DESKTOP_LOCAL_RUNTIME_ID)).toBe(true);

    mockState.runtimesDir = {
      defaultRuntimeId: PILOT_RUNTIME_ID,
      localDirectAvailable: false,
      runtimes: [PILOT_RUNTIME],
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioLauncherModelPicker active onSelectionChange={onSelectionChange} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const recoveredPicker = host.querySelector('[data-mock-agent-picker]')!;
    expect(recoveredPicker.getAttribute('data-runtime-id')).toBe(PILOT_RUNTIME_ID);
    expect(recoveredPicker.getAttribute('data-active-runtime-id')).toBe(PILOT_RUNTIME_ID);
    expect(recoveredPicker.getAttribute('data-model')).toBe('cloud-last-model');
    expect(onSelectionChange.mock.calls.every(([sel]) => sel === null || sel.runtimeId !== DESKTOP_LOCAL_RUNTIME_ID)).toBe(true);
  });
});
