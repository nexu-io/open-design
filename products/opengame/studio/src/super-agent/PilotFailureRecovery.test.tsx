// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import { buildAutoSendTurnPayload } from './optimisticHandoff';
import { I18nProvider } from '../i18n/I18n';
import * as availability from '../gameHostBoundary/availability';
import { closeMonetizationGate } from '../motion/monetization/monetizationGateBus';
import * as trackingV2 from '../motion/trackingV2';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { ExecutionTimeline } from './ExecutionTimeline';

vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ state: 'signed-out', consoleUrl: '' })) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  closeMonetizationGate();
});

const timelineCallbacks = {
  onOpenArtifactId: () => {},
  onPreviewAttachment: () => {},
  onCopyText: () => {},
  onApprove: () => {},
};

async function renderTimeline(ui: React.ReactNode) {
  if (!container) container = document.body.appendChild(document.createElement('div'));
  if (!root) root = createRoot(container);
  await act(async () => {
    root!.render(<I18nProvider initialLocale="en">{ui}</I18nProvider>);
  });
}

describe('Pilot failure recovery cards (OPEND-8683)', () => {
  it('renders choose_model without paywall copy even when billing is disabled and offers 1-click switch & retry', async () => {
    const openSubscriptionSettings = vi.fn();
    const onChooseModel = vi.fn();
    const onRecoverTurn = vi.fn();
    const chat: SuperAgentChat = {
      id: 'chat-unavailable',
      title: 'Unavailable model test',
      state: 'failed',
      error: 'The selected cloud model is unavailable. Choose another model.',
      pilotFailure: { code: 'model_unavailable', canContinue: false, guidance: 'choose_model' },
      createdAt: 1,
      updatedAt: 2,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Design a landing page', createdAt: 1 },
      ],
    };

    const billing = vi.spyOn(availability, 'useGameBillingAvailable').mockReturnValue(false);
    const viewedSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed');
    const clickedSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    try {
      await renderTimeline(
        <WorkspaceChromeContext.Provider value={{ openSubscriptionSettings } as WorkspaceChrome}>
          <ExecutionTimeline
            {...timelineCallbacks}
            chat={chat}
            busy={false}
            sending={false}
            onChooseModel={onChooseModel}
            fallbackCloudModel={{ id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash' }}
            onRecoverTurn={onRecoverTurn}
          />
        </WorkspaceChromeContext.Provider>,
      );

      const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="choose_model"]');
      expect(card).not.toBeNull();
      expect(card!.textContent).toContain('Selected model unavailable');
      expect(card!.textContent).not.toContain('Upgrade plan');
      expect(
        viewedSpy.mock.calls.filter(([payload]) => payload.area === 'entitlement_gate'),
      ).toHaveLength(0);
      const buttons = [...card!.querySelectorAll('button')];
      expect(buttons.map(btn => btn.textContent)).toEqual([
        'Switch to DeepSeek V4.1 Flash & retry',
      ]);
      buttons[0]!.click();
      expect(onRecoverTurn).toHaveBeenCalledWith('retry', 'deepseek/deepseek-v4.1-flash');
      expect(clickedSpy).toHaveBeenCalledWith(
        {
          page: 'chat',
          area: 'chat_action_card',
          element: 'retry_task',
        },
        { studio: 'super_agent' },
      );
      expect(openSubscriptionSettings).not.toHaveBeenCalled();
    } finally {
      viewedSpy.mockRestore();
      clickedSpy.mockRestore();
      billing.mockRestore();
    }
  });

  it.each(['RATE_LIMITED', 'MODEL_ERROR'] as const)('retries %s on the same model and resumes visible progress', async errorCode => {
    const onRecoverTurn = vi.fn();
    const onContinue = vi.fn();
    const clicked = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    const viewed = vi.spyOn(trackingV2, 'trackV2ElementViewed');
    const user = { id: 'u1', role: 'user' as const, text: 'Build a puzzle game', createdAt: 1 };
    try {
      for (const text of ['', '   ', 'Created the board']) {
        const chat: SuperAgentChat = {
          id: 'failed-turn', title: 'Puzzle', state: 'failed', errorCode,
          error: 'The cloud Agent could not finish this message. Try again.',
          createdAt: 1, updatedAt: 2, artifacts: [], approvals: [],
          messages: text ? [user, { id: 'a1', role: 'assistant', text, createdAt: 2 }] : [user],
        };
        await renderTimeline(
          <ExecutionTimeline
            {...timelineCallbacks}
            chat={chat}
            busy={false}
            sending={false}
            onContinue={onContinue}
            fallbackCloudModel={{ id: 'vela/flash', label: 'Flash' }}
            onRecoverTurn={onRecoverTurn}
          />,
        );
        expect(viewed.mock.calls.filter(([event]) => event.area === 'entitlement_gate')).toHaveLength(0);
        const buttons = container!.querySelectorAll<HTMLButtonElement>('.om-sa-error-card button');
        expect(buttons).toHaveLength(1);
        expect(onRecoverTurn).not.toHaveBeenCalled();
        buttons[0]!.click();
        expect(onRecoverTurn).toHaveBeenCalledExactlyOnceWith(text.trim() ? 'continue' : 'retry');
        expect(onContinue).not.toHaveBeenCalled();
        expect(clicked).toHaveBeenCalledExactlyOnceWith(
          { page: 'chat', area: 'chat_action_card', element: 'retry_task' },
          { studio: 'super_agent' },
        );
        clicked.mockClear();
        onRecoverTurn.mockClear();
      }
    } finally {
      clicked.mockRestore();
      viewed.mockRestore();
    }
  });

  it('opens the picker without resending if no alternative is known', async () => {
    const onChooseModel = vi.fn();
    const onRecoverTurn = vi.fn();
    const chat: SuperAgentChat = {
      id: 'no-alternative', title: 'Unavailable', state: 'failed',
      pilotFailure: { code: 'model_unavailable', canContinue: false, guidance: 'choose_model' },
      messages: [], createdAt: 1, updatedAt: 2, artifacts: [], approvals: [],
    };
    await renderTimeline(
      <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false}
        onChooseModel={onChooseModel} onRecoverTurn={onRecoverTurn} />,
    );
    const buttons = container!.querySelectorAll<HTMLButtonElement>('[data-kind="choose_model"] button');
    expect(buttons).toHaveLength(1);
    buttons[0]!.click();
    expect(onChooseModel).toHaveBeenCalledOnce();
    expect(onRecoverTurn).not.toHaveBeenCalled();
  });

  it('does not overwrite or clear local chat models when buildAutoSendTurnPayload reuses an unstarted non-Pilot chat', () => {
    const localReuse = {
      id: 'local-chat',
      title: 'Local chat',
      engine: 'codex' as const,
      model: 'gpt-5.4',
      permissionMode: 'auto' as const,
      state: 'idle' as const,
      createdAt: 1,
      updatedAt: 1,
      messages: [],
      artifacts: [],
      approvals: [],
    };
    const localResult = buildAutoSendTurnPayload({
      payload: { prompt: 'Run local build', autoSend: true },
      handoffAttachments: [],
      reuse: localReuse,
      existingChatId: 'local-chat',
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: 'pilot', reasoning: 'default' },
      turnModel: 'deepseek/deepseek-v4.1-flash',
      permissionMode: 'auto',
    });
    expect(localResult.turn.model).toBeUndefined();

    const pilotReuse = { ...localReuse, id: 'pilot-chat', runtimeId: PILOT_RUNTIME_ID, engine: 'pilot' as const };
    const pilotResult = buildAutoSendTurnPayload({
      payload: { prompt: 'Run pilot build', autoSend: true },
      handoffAttachments: [],
      reuse: pilotReuse,
      existingChatId: 'pilot-chat',
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: 'pilot', reasoning: 'default' },
      turnModel: 'deepseek/deepseek-v4.1-flash',
      permissionMode: 'auto',
    });
    expect(pilotResult.turn.model).toBe('deepseek/deepseek-v4.1-flash');
  });
});
