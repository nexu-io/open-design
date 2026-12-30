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
    onChangeSelection: (next: AgentSelection) => void;
  }) => {
    mockState.pickerOnChange = props.onChangeSelection;
    return (
      <div
        data-mock-agent-picker=""
        data-runtime-id={props.selection.runtimeId ?? ''}
        data-engine={props.selection.engine}
        data-model={props.selection.model}
      />
    );
  },
}));

import { StudioLauncherModelPicker } from './StudioLauncherModelPicker';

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
});
