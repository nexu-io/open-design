// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_CONNECTION_MESSAGE, type SuperAgentActionCard, type SuperAgentChat } from '../../../shared/super-agent';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { I18nProvider } from '../i18n/I18n';
import * as availability from '../gameHostBoundary/availability';
import { gatewayRequest } from '../motion/gatewayClient';
import { closeMonetizationGate, getMonetizationGateSnapshot } from '../motion/monetization/monetizationGateBus';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { workspacePageHref } from '../motion/workspacePageRouting';
import { ApprovalCard, ExecutionTimeline } from './ExecutionTimeline';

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
  setCloudFeatureOverridesForTest(null);
  closeMonetizationGate();
});

function chatWithCards(cards: SuperAgentActionCard[]): SuperAgentChat {
  const now = Date.now();
  return {
    id: 'chat-action-cards',
    title: 'Game with art',
    engine: 'codex',
    model: 'default',
    reasoning: 'default',
    permissionMode: 'on-request',
    state: 'idle',
    createdAt: now,
    updatedAt: now,
    messages: [
      { id: 'u1', role: 'user', text: 'Make an anime RPG', createdAt: now },
      ...cards.map((card, idx) => ({
        id: `tool:call-${idx}`,
        role: 'tool' as const,
        text: 'openmotion_open_preview',
        createdAt: now + idx + 1,
        toolEvent: {
          callId: `call-${idx}`,
          tool: 'openmotion_open_preview',
          label: 'Open settings',
          status: 'completed' as const,
          actionCard: card,
          startedAt: now + idx + 1,
          finishedAt: now + idx + 2,
        },
      })),
      { id: 'a1', role: 'assistant', text: 'Please sign in or upgrade to continue.', createdAt: now + 10 },
    ],
    artifacts: [],
    approvals: [],
  };
}

const timelineCallbacks = {
  onOpenArtifactId: () => {},
  onPreviewAttachment: () => {},
  onCopyText: () => {},
  onApprove: () => {},
};

it('renders compact, individually locatable outputs only for canvas conversations', async () => {
  const chat = chatWithCards([]);
  chat.canvas = { positions: [], edges: [] };
  chat.artifacts = (['asset-image', 'asset-video', 'asset-audio'] as const).map((kind, index) => ({
    id: 'result-' + index, title: 'Output', kind, assetId: 'asset-' + index, versionId: 'v',
    createdAt: chat.createdAt + 1, updatedAt: chat.createdAt + 2,
  }));
  const locate = vi.fn();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  const render = (value: SuperAgentChat) => act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <ExecutionTimeline {...timelineCallbacks} chat={value} busy={false} sending={false} onFocusCanvasArtifact={locate} />
    </I18nProvider>,
  ));
  await render(chat);
  const chips = container.querySelectorAll<HTMLButtonElement>('.om-sa-canvas-media-chip');
  expect(chips).toHaveLength(3);
  expect(chips[0].querySelector('img')).toBeTruthy();
  expect(chips[1].querySelector('video')?.autoplay).toBe(false);
  expect(container.textContent).not.toContain('Preview');
  await act(async () => chips[1].click());
  expect(locate).toHaveBeenCalledWith('result-1');
  const exported = { ...chat.artifacts[1], kind: 'motion-export' as const, id: 'export:job',
    projectId: 'project', jobId: 'job', archiveAssetId: 'asset-1', archiveVersionId: 'v',
    assetId: undefined, versionId: undefined, title: 'Editable film' };
  await render({ ...chat, artifacts: [exported, chat.artifacts[1]] });
  const movie = container.querySelectorAll<HTMLButtonElement>('.om-sa-canvas-media-chip');
  expect(movie).toHaveLength(1);
  expect(movie[0].textContent).toContain('Editable film');
  await act(async () => movie[0].click());
  expect(locate).toHaveBeenLastCalledWith('export:job');
  await render({ ...chat, canvas: undefined, artifacts: chat.artifacts.slice(0, 1) });
  expect(container.querySelector('.om-sa-canvas-results')).toBeNull();
  expect(container.textContent).toContain('Preview');
});

it.each([
  { code: 'quota_exceeded', canContinue: false, guidance: 'top_up', primary: 'Top up credits', secondary: null },
  { code: 'model_not_entitled', canContinue: false, guidance: 'upgrade', primary: 'Upgrade plan', secondary: 'Switch model' },
] as const)('shows $code actions only with usable billing and always hides Continue', async ({ primary, secondary, ...pilotFailure }) => {
  const chat = { ...chatWithCards([]), state: 'failed' as const, error: 'An opaque failure message', pilotFailure };
  const openSubscriptionSettings = vi.fn();
  const onChooseModel = vi.fn();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  const render = () => act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <WorkspaceChromeContext.Provider value={{ openSubscriptionSettings } as WorkspaceChrome}>
        <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} onContinue={vi.fn()} onChooseModel={onChooseModel} />
      </WorkspaceChromeContext.Provider>
    </I18nProvider>,
  ));
  const billing = vi.spyOn(availability, 'useGameBillingAvailable').mockReturnValue(false);
  try {
    await render();
    expect(container.querySelector('.om-sa-action-card, .om-sa-continue-btn')).toBeNull();
    expect(container.querySelector('.om-sa-error-card')).toBeTruthy();
  } finally { billing.mockRestore(); }
  await render();
  const card = container.querySelector('.om-sa-action-card');
  const topUp = pilotFailure.guidance === 'top_up';
  expect(card?.textContent).toContain(topUp ? 'Credits required to continue' : 'Upgrade plan for this model');
  expect(container.querySelector('.om-sa-error-card')).toBeNull();
  const buttons = [...card!.querySelectorAll('button')];
  expect(buttons.map(button => button.textContent)).toEqual(
    topUp
      ? [expect.stringMatching(/Upgrade · 60% OFF|More plans/), primary]
      : [secondary, expect.stringMatching(/Upgrade · 60% OFF|Upgrade plan/)],
  );
  buttons[0]!.click();
  if (!topUp) expect(onChooseModel).toHaveBeenCalledOnce();
  buttons[1]!.click();
  expect(onChooseModel).toHaveBeenCalledTimes(topUp ? 0 : 1);
  expect(getMonetizationGateSnapshot()?.reason).toBe(topUp ? 'insufficient_balance' : 'plan_not_included');
  expect(getMonetizationGateSnapshot()?.onRecovered).toBeUndefined();
});

it.each(['An ordinary pause', 'A temporary network error'])('keeps Continue usable for %s', async error => {
  const chat = { ...chatWithCards([]), state: 'failed' as const, error };
  const onContinue = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<I18nProvider initialLocale="en">
      <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} onContinue={onContinue} />
    </I18nProvider>);
  });
  const paused = container.querySelector('.om-sa-error-card');
  expect(paused?.textContent).toContain('Conversation paused');
  paused?.querySelector('button')?.click();
  expect(onContinue).toHaveBeenCalledOnce();
});

it('offers only single-operation decisions for a Pilot media approval', async () => {
  const onApprove = vi.fn();
  const approval = {
    id: 'pilot-approval:one', kind: 'generation' as const, title: 'Generate image', detail: '',
    target: 'test-model', estimatedCredits: 91, singleUse: true,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const renderCard = async (sending: boolean, singleUse = true) => {
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ApprovalCard approval={{ ...approval, singleUse }} sending={sending} onApprove={onApprove} />
      </I18nProvider>,
    ));
  };
  await renderCard(false);
  const buttons = () => Array.from(container!.querySelectorAll('button'));
  expect(buttons().map(button => button.textContent?.trim())).toEqual(['Approve', 'Decline']);
  expect(container.textContent).toContain('Generate image');
  expect(container.textContent).toContain('Estimated cost: 91 credits');
  await act(async () => buttons()[0].click());
  await act(async () => buttons()[1].click());
  expect(onApprove.mock.calls).toEqual([[approval.id, true], [approval.id, false]]);
  await renderCard(true);
  expect(buttons().every(button => button.disabled)).toBe(true);
  await renderCard(false, false);
  expect(buttons().map(button => button.textContent?.trim())).toEqual(['Approve', 'Always allow', 'Decline']);
});

it('shows the Pilot approval connection hint and individual terminal receipts', async () => {
  const chat = chatWithCards([]);
  chat.intent = 'game';
  chat.state = 'running';
  chat.messages = chat.messages.filter(message => message.role === 'user');
  chat.turnActivity = { phase: 'tool', label: APPROVAL_CONNECTION_MESSAGE, startedAt: chat.createdAt, updatedAt: chat.updatedAt };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const renderChat = () => act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <ExecutionTimeline chat={{ ...chat, messages: [...chat.messages] }} busy={chat.state === 'running'} sending={false}
        onOpenArtifactId={vi.fn()} onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} />
    </I18nProvider>,
  ));
  await renderChat();
  expect(container.textContent).toContain(APPROVAL_CONNECTION_MESSAGE);
  chat.state = 'idle';
  chat.turnActivity = undefined;
  for (let i = 0; i < 2; i++) {
    const id = `pilot-approval:${i}`;
    chat.messages.push({ id, role: 'tool', text: 'Paid media approved.', createdAt: chat.createdAt + i + 1,
      toolEvent: { callId: id, tool: 'paid_media_approval', label: 'Paid media approval', status: 'completed',
        summary: 'Paid media approved.', startedAt: chat.createdAt + i + 1, finishedAt: chat.createdAt + i + 1 } });
  }
  await renderChat();
  expect([...container.querySelectorAll('[role="status"]')].filter(el => el.textContent === 'Paid media approved.')).toHaveLength(2);
});

it('shows paid media policy denials outside the collapsed work log, without a failed step', async () => {
  const chat = chatWithCards([]);
  chat.intent = 'game';
  const summary = 'Paid media approval is temporarily unavailable. No paid media request was sent. If you accept charges, enable automatic media generation and choose Auto-approve tool runs (Always allow), or try again later.';
  chat.messages.splice(1, 0, {
    id: 'tool:blocked-media', role: 'tool', text: 'generate_media', createdAt: chat.createdAt + 1,
    toolEvent: { callId: 'blocked-media', tool: 'generate_media', label: 'Generate media', status: 'blocked',
      summary, startedAt: chat.createdAt + 1, finishedAt: chat.createdAt + 2 },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <ExecutionTimeline chat={chat} busy={false} sending={false}
        onOpenArtifactId={vi.fn()} onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} />
    </I18nProvider>,
  ));
  expect([...container.querySelectorAll('[role="status"]')].some(el => el.textContent === summary)).toBe(true);
  expect(container.querySelector('.om-sa-tool-status[data-status="failed"]')).toBeNull();
});

describe('ExecutionTimeline inline action cards', () => {
  it('renders deduplicated onboarding/top-up action cards and fires callback on click', async () => {
    const onTriggerActionCard = vi.fn();
    const cards: SuperAgentActionCard[] = [
      { id: 'c1', kind: 'sign_in', entry: 'agent_media_signed_out', provider: 'account' },
      { id: 'c1-dup', kind: 'sign_in', entry: 'agent_media_signed_out', provider: 'account' },
      { id: 'c2', kind: 'upgrade_go', entry: 'agent_media_upgrade_go', provider: 'account' },
      { id: 'c3', kind: 'top_up', entry: 'agent_media_balance_low', provider: 'account' },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chatWithCards(cards)}
            busy={false}
            sending={false}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onTriggerActionCard={onTriggerActionCard}
          />
        </I18nProvider>,
      );
    });

    const renderedCards = container.querySelectorAll('.om-sa-action-card');
    expect(renderedCards).toHaveLength(3);
    expect(container.textContent).toContain('Sign in with OpenDesign');
    expect(container.textContent).toContain('Upgrade to OpenDesign Plus');
    expect(container.textContent).toContain('Credits required to continue');
    expect(container.textContent).toMatch(/Upgrade · 60% OFF|More plans/); expect(container.textContent).toContain('Top up credits');

    const signInBtn = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.trim() === 'Sign in & continue');
    expect(signInBtn).toBeTruthy();
    expect(signInBtn?.getAttribute('aria-describedby')).toBeTruthy();
    await act(async () => {
      signInBtn!.click();
    });
    expect(gatewayRequest).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'studio_generate', entryId: expect.any(String), studioId: 'super_agent' });
    // Account cards are handled in the card itself; top-up keeps the #24 balance gate (not the trigger callback).
    expect(onTriggerActionCard).not.toHaveBeenCalled();
  });

  it('suppresses redundant generic sign_in cards when web_publish_sign_in is present in the same turn', async () => {
    const onTriggerActionCard = vi.fn();
    const cards: SuperAgentActionCard[] = [
      { id: 'pub-1', kind: 'web_publish_sign_in', entry: 'agent_media_signed_out', provider: 'account', targetKind: 'game', targetId: 'g-1' },
      { id: 'gen-1', kind: 'sign_in', entry: 'agent_media_signed_out', provider: 'account' },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chatWithCards(cards)}
            busy={false}
            sending={false}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onTriggerActionCard={onTriggerActionCard}
          />
        </I18nProvider>,
      );
    });

    const renderedCards = container.querySelectorAll('.om-sa-action-card');
    expect(renderedCards).toHaveLength(1);
    expect(renderedCards[0]?.getAttribute('data-kind')).toBe('web_publish_sign_in');
    expect(container.textContent).toContain('Sign in to publish online');

    const publishBtn = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.trim() === 'Sign in & publish');
    expect(publishBtn).toBeTruthy();
    await act(async () => {
      publishBtn!.click();
    });
    // Signs in inside the card with the game publish hook instead of jumping to settings.
    expect(gatewayRequest).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'game_publish_signin', entryId: expect.any(String), studioId: 'super_agent' });
    expect(onTriggerActionCard).not.toHaveBeenCalled();
  });

  it('renders concurrency_limit card with active/limit counts and suppresses generic error card', async () => {
    const cards: SuperAgentActionCard[] = [
      { id: 'concur-1', kind: 'concurrency_limit', entry: 'agent_media_balance_low', provider: 'account', activeCount: 2, limitCount: 2 },
    ];
    const chat: SuperAgentChat = {
      ...chatWithCards(cards),
      state: 'failed',
      error: 'concurrency_limit_exceeded',
      errorCode: 'RATE_LIMITED',
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const renderedCards = container.querySelectorAll('.om-sa-action-card');
    expect(renderedCards).toHaveLength(1);
    expect(renderedCards[0]?.getAttribute('data-kind')).toBe('concurrency_limit');
    expect(container.textContent).toContain('Concurrency limit reached');
    expect(container.textContent).toContain('2 / 2');
    expect(container.textContent).toContain('View running tasks');
    expect(container.querySelector('.om-sa-error-card')).toBeNull();
  });

  it('renders upgrade_tier (Plus -> Pro/Max) and billing_attention cards without generic error fallback', async () => {
    const cards: SuperAgentActionCard[] = [
      { id: 'tier-1', kind: 'upgrade_tier', entry: 'agent_media_balance_low', provider: 'account', currentPlan: 'plus' },
      { id: 'bill-1', kind: 'billing_attention', entry: 'agent_media_balance_low', provider: 'account' },
    ];
    const chat: SuperAgentChat = {
      ...chatWithCards(cards),
      state: 'failed',
      error: 'tier_model_not_entitled',
      errorCode: 'TURN_FAILED',
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const renderedCards = container.querySelectorAll('.om-sa-action-card');
    expect(renderedCards).toHaveLength(2);
    expect(renderedCards[0]?.getAttribute('data-kind')).toBe('upgrade_tier');
    expect(renderedCards[0]?.textContent).toContain('Upgrade plan for this model');
    expect(renderedCards[0]?.textContent).toContain('Plus');
    expect(renderedCards[0]?.textContent).toContain('Pro or above');
    expect(renderedCards[1]?.getAttribute('data-kind')).toBe('billing_attention');
    expect(renderedCards[1]?.textContent).toContain('Billing needs attention');
    expect(renderedCards[1]?.textContent).toContain('Update payment');
    expect(container.querySelector('.om-sa-error-card')).toBeNull();
  });

  it('keeps generic Conversation paused card when an unrelated failure happens alongside an earlier monetization card', async () => {
    const cards: SuperAgentActionCard[] = [
      { id: 'topup-earlier', kind: 'top_up', entry: 'agent_media_balance_low', provider: 'account' },
    ];
    const chat: SuperAgentChat = {
      ...chatWithCards(cards),
      state: 'failed',
      error: 'Unexpected network disconnect while streaming response',
      errorCode: 'TURN_FAILED',
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onContinue={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-action-card[data-kind="top_up"]')).toBeTruthy();
    expect(container.querySelector('.om-sa-error-card')).toBeTruthy();
    expect(container.textContent).toContain('Conversation paused');
  });

  it('suppresses generic paused card for shared gateway phrases like out of credits and requires OpenDesign Plus', async () => {
    for (const [kind, error] of [
      ['top_up', 'Account is out of credits for image generation'],
      ['upgrade_free', 'Video generation requires OpenDesign Plus'],
      ['billing_attention', 'subscription_past_due'],
    ] as const) {
      const chat: SuperAgentChat = {
        ...chatWithCards([{ id: `card-${kind}`, kind, entry: 'agent_media_balance_low', provider: 'account' }]),
        state: 'failed',
        error,
        errorCode: 'TURN_FAILED',
      };
      const localContainer = document.createElement('div');
      document.body.appendChild(localContainer);
      const localRoot = createRoot(localContainer);
      await act(async () => {
        localRoot.render(
          <I18nProvider initialLocale="en">
            <ExecutionTimeline
              chat={chat}
              busy={false}
              sending={false}
              engineLabel="Codex"
              onOpenArtifactId={vi.fn()}
              onPreviewAttachment={vi.fn()}
              onCopyText={vi.fn()}
              onApprove={vi.fn()}
              onContinue={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      expect(localContainer.querySelector('.om-sa-error-card')).toBeNull();
      await act(async () => localRoot.unmount());
      localContainer.remove();
    }
  });

  it('suppresses stale action cards on older turns once a newer turn exists', async () => {
    const now = Date.now();
    const multiTurnChat: SuperAgentChat = {
      id: 'chat-multi-turn',
      title: 'Game follow-up',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'idle',
      createdAt: now,
      updatedAt: now + 50,
      messages: [
        { id: 'u1', role: 'user', text: 'Make a character RPG', createdAt: now },
        {
          id: 'tool:c1',
          role: 'tool',
          text: 'openmotion_open_preview',
          createdAt: now + 1,
          toolEvent: {
            callId: 'c1',
            tool: 'openmotion_open_preview',
            label: 'Open settings',
            status: 'completed',
            actionCard: { id: 'old-sign-in', kind: 'sign_in', entry: 'agent_media_signed_out', provider: 'account' },
            startedAt: now + 1,
            finishedAt: now + 2,
          },
        },
        { id: 'a1', role: 'assistant', text: 'Sign in first.', createdAt: now + 5 },
        { id: 'u2', role: 'user', text: 'Done, continue!', createdAt: now + 10 },
        { id: 'a2', role: 'assistant', text: 'Generating art now.', createdAt: now + 15 },
      ],
      artifacts: [],
      approvals: [],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={multiTurnChat}
            busy={false}
            sending={false}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onTriggerActionCard={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelectorAll('.om-sa-action-card')).toHaveLength(0);
  });

  it('sets entry_from when routing to provider settings from an action card', () => {
    const href = workspacePageHref('http://localhost/studios/game', {
      settings: 'providers',
      provider: 'account',
      entryFrom: 'agent_media_upgrade_free',
    });
    expect(href).toBe('/settings/providers?entry_from=agent_media_upgrade_free&provider=account');
  });
});

describe('ExecutionTimeline creator-first progressive disclosure', () => {
  it.each([
    {
      scenario: 'a complete asset management import',
      directory: 'taptap-store-images',
      tool: 'mcp__openmotion__openmotion_asset_manage',
      files: ['screenshot-3.png', 'promo-1920x1080.jpg', 'screenshot-1.png', 'overview.jpg', 'screenshot-2.jpg'],
      expected: ['Gameplay 1', 'Gameplay 2', 'Gameplay 3', 'Store main image'],
    },
    {
      scenario: 'a complete import from a legacy directory',
      directory: 'taptap-game/OpenDesign preview',
      tool: 'openmotion_assets_use',
      files: ['screenshot-3.png', 'promo-1920x1080.jpg', 'screenshot-1.png', 'overview.jpg', 'screenshot-2.jpg'],
      expected: ['Gameplay 1', 'Gameplay 2', 'Gameplay 3', 'Store main image'],
    },
    {
      scenario: 'an incomplete set with an overview and an icon',
      directory: 'taptap-store-images',
      tool: 'openmotion_assets_use',
      files: ['promo-1920x1080.jpg', 'icon-512.png', 'screenshot-1.png', 'overview.jpg'],
      expected: ['Gameplay 1', 'Store main image'],
    },
    {
      scenario: 'a store directory containing only an icon',
      directory: 'taptap-store-images',
      tool: 'openmotion_assets_use',
      files: ['icon-512.png'],
      expected: ['Source screenshot', 'Generated background', 'App icon'],
    },
  ])('renders TapTap image cards for $scenario', async ({ directory, tool, files, expected }) => {
    const chat = chatWithCards([]);
    chat.intent = 'game';
    const titles: Record<string, string> = {
      'screenshot-1.png': 'Gameplay 1',
      'screenshot-2.jpg': 'Gameplay 2',
      'screenshot-3.png': 'Gameplay 3',
      'promo-1920x1080.jpg': 'Store main image',
      'overview.jpg': 'Collage',
      'icon-512.png': 'App icon',
    };
    const inputs = [
      ['/work/reference.png', 'Source screenshot'],
      ['/work/background.png', 'Generated background'],
      ...files.map(file => [`/work/${directory}/${file}`, titles[file]]),
    ];
    for (const [index, [sourcePath, title]] of inputs.entries()) {
      const id = `asset:${index}`;
      const createdAt = chat.createdAt + index + 1;
      chat.artifacts.push({
        id, kind: 'asset-image', title, url: `/assets/${index}.png`, createdAt, updatedAt: createdAt,
        ...(title === 'Collage' ? { assetPresentationAt: createdAt, presentedAt: createdAt } : {}),
      });
      chat.messages.splice(-1, 0, {
        id: `tool:${index}`, role: 'tool', text: title, createdAt,
        toolEvent: {
          callId: String(index), tool, label: title, status: 'completed',
          inputPreview: JSON.stringify({ action: 'import', sourcePath }), artifactId: id, startedAt: createdAt,
        },
      });
      if (title === 'Collage') {
        chat.messages.splice(-1, 0, {
          id: `presentation:${id}`, role: 'assistant', text: '', artifactIds: [id], createdAt,
        });
      }
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline chat={chat} busy={false} sending={false} engineLabel="Codex"
            onOpenArtifactId={vi.fn()} onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    const cards = [...container.querySelectorAll('.om-sa-deliverable-card[data-kind="asset-image"]')];
    expect(cards).toHaveLength(expected.length);
    expected.forEach((title, index) => {
      expect(cards[index].textContent).toContain(title);
    });
    expect(container.querySelector('.om-sa-presented-assets')).toBeNull();
  });

  it('collapses noisy startup prep traces into a calm L1 digest while running and groups/sanitizes them on expand', async () => {
    const now = Date.now();
    const guideSections = ['start', 'craft', 'controls', 'lookup', 'flow', 'playable', 'gates', 'genres', 'brief', 'audio', 'style', 'review'];
    const chat: SuperAgentChat = {
      id: 'chat-game-running',
      title: '做一个类似羊了个羊的小游戏',
      intent: 'game',
      engine: 'codex',
      model: 'default',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 28_000,
      updatedAt: now,
      turnActivity: {
        phase: 'thinking',
        startedAt: now - 28_000,
        updatedAt: now,
      },
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: '我想做一个类似羊了个羊的小游戏', createdAt: now - 28_000 },
        {
          id: 'a-note',
          role: 'assistant',
          text: '我会用 OpenMotion 游戏工作流做一款原创竖屏叠牌消除游戏，保留「点牌入槽、三张消除」的玩法。',
          createdAt: now - 27_000,
          status: 'completed',
        },
        {
          id: 't-inspect-1',
          role: 'tool',
          text: 'openmotion_media_use',
          createdAt: now - 26_500,
          toolEvent: {
            callId: 'c-inspect-1',
            tool: 'openmotion_media_use',
            label: 'Checked media providers',
            status: 'completed',
            category: 'mcp',
            summary: 'inspect',
            inputPreview: JSON.stringify({ action: 'inspect', modality: 'image' }),
            durationMs: 934,
            startedAt: now - 26_500,
            finishedAt: now - 25_566,
          },
        },
        {
          id: 't-game-get',
          role: 'tool',
          text: 'openmotion_game_get',
          createdAt: now - 26_400,
          toolEvent: {
            callId: 'c-game-get',
            tool: 'openmotion_game_get',
            label: 'Inspected game files & state',
            status: 'completed',
            category: 'mcp',
            durationMs: 937,
            startedAt: now - 26_400,
            finishedAt: now - 25_463,
          },
        },
        {
          id: 't-mem-probe',
          role: 'tool',
          text: 'commandExecution',
          createdAt: now - 25_000,
          toolEvent: {
            callId: 'c-mem-probe',
            tool: 'commandExecution',
            label: 'Executed command',
            status: 'completed',
            category: 'command',
            command: `/bin/zsh -lc "rg -n '试玩广告|playable ad|Game Studio|游戏交付' ~/.codex/memories/MEMORY.md"`,
            summary: `/bin/zsh -lc "rg -n '试玩广告|playable ad|Game Studio|游戏交付' ~/.codex/memories/MEMORY.md"`,
            exitCode: 0,
            durationMs: 1,
            startedAt: now - 25_000,
            finishedAt: now - 24_999,
          },
        },
        ...guideSections.map((section, idx) => ({
          id: `t-guide-${section}`,
          role: 'tool' as const,
          text: 'openmotion_read_workflow',
          createdAt: now - 24_000 + idx * 10,
          toolEvent: {
            callId: `c-guide-${section}`,
            tool: 'openmotion_read_workflow',
            label: 'Read workflow guidance',
            status: 'completed' as const,
            category: 'mcp' as const,
            inputPreview: JSON.stringify({ workflow: 'game', section }),
            durationMs: 12,
            startedAt: now - 24_000 + idx * 10,
            finishedAt: now - 23_988 + idx * 10,
          },
        })),
        ...[0, 1, 2, 3].map(idx => ({
          id: `t-read-err-${idx}`,
          role: 'tool' as const,
          text: 'openmotion_game_read_file',
          createdAt: now - 20_000 + idx * 25,
          toolEvent: {
            callId: `c-read-err-${idx}`,
            tool: 'openmotion_game_read_file',
            label: 'Read game source file',
            status: 'failed' as const,
            category: 'file_read' as const,
            summary: 'INVALID_ARGUMENT: arguments.id is required',
            outputPreview: '{"error":"INVALID_ARGUMENT: arguments.id is required"}',
            durationMs: 19,
            startedAt: now - 20_000 + idx * 25,
            finishedAt: now - 19_981 + idx * 25,
          },
        })),
        {
          id: 't-ref',
          role: 'tool',
          text: 'openmotion_media_use',
          createdAt: now - 19_000,
          toolEvent: {
            callId: 'c-ref',
            tool: 'openmotion_media_use',
            label: 'Checked media gateway',
            status: 'completed',
            category: 'mcp',
            summary: 'reference',
            inputPreview: JSON.stringify({ action: 'reference' }),
            durationMs: 11,
            startedAt: now - 19_000,
            finishedAt: now - 18_989,
          },
        },
        {
          id: 't-cap',
          role: 'tool',
          text: 'openmotion_capability_discover',
          createdAt: now - 18_000,
          toolEvent: {
            callId: 'c-cap',
            tool: 'openmotion_capability_discover',
            label: 'Browsed capability catalog',
            status: 'completed',
            category: 'mcp',
            summary: '14 capability(s)',
            inputPreview: JSON.stringify({ action: 'list' }),
            durationMs: 15,
            startedAt: now - 18_000,
            finishedAt: now - 17_985,
          },
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={chat}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // L1 default: collapsed raw trace, calm digest, zero fake step fraction or red alarm
    expect(container.querySelector('.om-sa-work-items')).toBeNull();
    expect(container.querySelector('.om-sa-work-summary-meta')).toBeNull();
    expect(container.querySelector('.om-sa-work-pill')).toBeNull();

    const workLog = container.querySelector('.om-sa-work-log')!;
    const digest = container.querySelector('.om-sa-live-digest')!;
    const liveCommentary = digest.querySelector('.om-sa-message[data-role="assistant"][data-commentary="live"]')!;
    const prepMilestone = digest.querySelector('.om-sa-live-milestone-row[data-kind="prep"]')!;
    expect(workLog).toBeTruthy();
    expect(digest).toBeTruthy();
    expect(liveCommentary).toBeTruthy();
    expect(prepMilestone).toBeTruthy();
    // Opening commentary renders in true chronological order inside digest BEFORE the prep milestone that followed it
    expect(liveCommentary.compareDocumentPosition(prepMilestone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(liveCommentary.querySelector('.om-sa-assistant-content')).toBeTruthy();
    expect(liveCommentary.textContent).toContain('我会用游戏创作流程做一款原创竖屏叠牌消除游戏');
    expect(liveCommentary.textContent).not.toContain('OpenMotion 游戏工作流');
    expect(liveCommentary.textContent).not.toContain('用 游戏创作流程');
    expect(digest.textContent).toContain('已查阅创作规范与项目上下文');
    expect(digest.textContent).toContain('正在思考…');
    expect(container.textContent).not.toContain('INVALID_ARGUMENT');
    expect(container.textContent).not.toContain('MEMORY.md');
    expect(container.textContent).not.toContain('capability(s)');

    // Expand L2 while running: L1 digest unmounts, commentary renders once chronologically inside work items, and all 21 consecutive prep steps fold into 1 group
    const summaryBtn = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    await act(async () => summaryBtn.click());
    expect(container.querySelector('.om-sa-live-digest')).toBeNull();
    expect(container.querySelectorAll('.om-sa-progress-note-row')).toHaveLength(1);
    const prepGroups = container.querySelectorAll('.om-sa-prep-group');
    expect(prepGroups).toHaveLength(1);
    expect(prepGroups[0].textContent).toContain('21 项检查');

    // Expand prep group: retried arg errors are quiet (never red), memory probe sanitized, counts localized
    const prepTrigger = prepGroups[0].querySelector<HTMLButtonElement>('.om-sa-prep-group-trigger')!;
    await act(async () => prepTrigger.click());
    expect(container.querySelectorAll('.om-sa-tool-status[data-status="failed"]')).toHaveLength(0);
    expect(container.querySelectorAll('.om-sa-tool-row[data-retried="true"]')).toHaveLength(4);
    expect(container.textContent).toContain('已自动调整参数重试');
    expect(container.textContent).toContain('已检索本地上下文记忆');
    expect(container.textContent).toContain('14 项能力');
    expect(container.textContent).not.toContain('14 capability(s)');
    expect(container.textContent).not.toContain('exit 0');
    expect(container.textContent).not.toContain('19ms');
    const summaryValues = [...container.querySelectorAll('.om-sa-tool-summary')].map(el => el.textContent?.trim());
    expect(summaryValues).not.toContain('inspect');
    expect(summaryValues).not.toContain('reference');
  });

  it('renders chronological Codex commentary as body text while running and archives it into WorkLogSection once the turn finishes', async () => {
    const now = Date.now();
    const baseRunning: SuperAgentChat = {
      id: 'chat-codex-commentary-phases',
      title: '3D 小黄鸭池塘收集金币小游戏',
      intent: 'game',
      engine: 'codex',
      model: 'gpt-6.2-sol',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 30_000,
      updatedAt: now,
      turnActivity: {
        phase: 'thinking',
        startedAt: now - 30_000,
        updatedAt: now,
      },
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: '做一个 3D 小黄鸭池塘收集金币小游戏', createdAt: now - 30_000 },
        {
          id: 'a-open',
          role: 'assistant',
          phase: 'commentary',
          text: '我会按 OpenMotion 的游戏制作流程，做一个夏日小鸭池塘，开场就能划动小鸭捡金币。',
          createdAt: now - 28_000,
          status: 'completed',
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={baseRunning}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const initialLive = container.querySelector('.om-sa-live-digest .om-sa-message[data-commentary="live"]')!;
    const initialWorkLog = container.querySelector('.om-sa-work-log')!;
    expect(initialLive).toBeTruthy();
    expect(initialWorkLog.contains(initialLive)).toBe(true);
    expect(initialLive.textContent).toContain('我会按游戏创作流程，做一个夏日小鸭池塘');
    expect(initialLive.textContent).not.toContain('OpenMotion 的游戏制作流程');
    expect(container.querySelectorAll('.om-sa-message[data-role="assistant"]:not([data-commentary="live"])')).toHaveLength(0);

    const midRunning: SuperAgentChat = {
      ...baseRunning,
      messages: [
        ...baseRunning.messages,
        {
          id: 't-create',
          role: 'tool',
          text: 'openmotion_game_create',
          createdAt: now - 20_000,
          toolEvent: {
            callId: 'c-create',
            tool: 'openmotion_game_create',
            label: 'Created interactive game project',
            status: 'completed',
            category: 'mcp',
            startedAt: now - 20_000,
            finishedAt: now - 19_000,
          },
        },
        {
          id: 'a-mid',
          role: 'assistant',
          phase: 'commentary',
          text: '封面和音乐已提交生成，我现在开始搭建 3D 池塘场景与小鸭移动逻辑。',
          createdAt: now - 10_000,
          status: 'completed',
        },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={midRunning}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const liveNotes = [...container.querySelectorAll('.om-sa-live-digest .om-sa-message[data-commentary="live"]')];
    const milestoneRow = container.querySelector('.om-sa-live-digest .om-sa-live-milestone-row')!;
    expect(liveNotes).toHaveLength(2);
    expect(liveNotes[0].textContent).toContain('我会按游戏创作流程');
    expect(liveNotes[1].textContent).toContain('封面和音乐已提交生成');
    // True chronological order: opening commentary -> tool milestone -> mid-turn commentary
    expect(liveNotes[0].compareDocumentPosition(milestoneRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(milestoneRow.compareDocumentPosition(liveNotes[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const completedChat: SuperAgentChat = {
      ...midRunning,
      state: 'idle',
      turnActivity: undefined,
      lastTurnDurationMs: 28_000,
      messages: [
        ...midRunning.messages,
        {
          id: 'a-final',
          role: 'assistant',
          phase: 'final_answer',
          text: '夏日小鸭池塘已经做好，点击下方卡片即可试玩。',
          createdAt: now - 2_000,
          status: 'completed',
        },
        {
          id: 't-late',
          role: 'tool',
          text: 'openmotion_game_get',
          createdAt: now - 1_000,
          toolEvent: {
            callId: 'c-late',
            tool: 'openmotion_game_get',
            label: 'Inspected game files & state',
            status: 'completed',
            category: 'mcp',
            startedAt: now - 1_000,
            finishedAt: now - 900,
          },
        },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={completedChat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-live-digest .om-sa-message[data-commentary="live"]')).toBeNull();
    const primaryReplies = [...container.querySelectorAll('.om-sa-message[data-role="assistant"]')];
    expect(primaryReplies).toHaveLength(1);
    expect(primaryReplies[0].textContent).toContain('夏日小鸭池塘已经做好');

    const completedSummaryBtn = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    await act(async () => completedSummaryBtn.click());
    const archivedNotes = [...container.querySelectorAll('.om-sa-progress-note-row')];
    expect(archivedNotes).toHaveLength(2);
    expect(archivedNotes[0].textContent).toContain('我会按游戏创作流程');
    expect(archivedNotes[1].textContent).toContain('封面和音乐已提交生成');
  });

  it('keeps unphased assistant replies uncollapsed across subsequent tool calls and folds them uniformly only when the turn finishes', async () => {
    const now = Date.now();
    const makeChat = (state: SuperAgentChat['state'], messages: SuperAgentChat['messages']): SuperAgentChat => ({
      id: 'chat-unphased-multi-round',
      title: '3D 小黄鸭池塘收集金币小游戏',
      intent: 'game',
      engine: 'codex',
      model: 'gpt-6.2-sol',
      permissionMode: 'auto',
      state,
      createdAt: now - 30_000,
      updatedAt: now,
      ...(state === 'running'
        ? { turnActivity: { phase: 'thinking' as const, startedAt: now - 30_000, updatedAt: now } }
        : { lastTurnDurationMs: 28_000 }),
      artifacts: [],
      approvals: [],
      messages,
    });

    const userMsg = { id: 'u1', role: 'user' as const, text: '做一个 3D 小黄鸭池塘收集金币小游戏', createdAt: now - 30_000 };
    const reply1 = { id: 'a1', role: 'assistant' as const, text: '我会用小游戏制作流程，先定做竖屏拖动玩法。', createdAt: now - 28_000, status: 'completed' as const };
    const tool1 = {
      id: 't1',
      role: 'tool' as const,
      text: 'openmotion_game_create',
      createdAt: now - 25_000,
      toolEvent: { callId: 'c1', tool: 'openmotion_game_create', label: 'Created interactive game project', status: 'running' as const, category: 'mcp' as const, startedAt: now - 25_000 },
    };
    const reply2 = { id: 'a2', role: 'assistant' as const, text: '素材与核心场景已经就绪，接下来开始试玩验证。', createdAt: now - 15_000, status: 'completed' as const };
    const tool2 = {
      id: 't2',
      role: 'tool' as const,
      text: 'openmotion_game_playtest',
      createdAt: now - 12_000,
      toolEvent: { callId: 'c2', tool: 'openmotion_game_playtest', label: 'Playtested game in browser', status: 'completed' as const, category: 'mcp' as const, startedAt: now - 12_000, finishedAt: now - 8_000 },
    };
    const reply3 = { id: 'a3', role: 'assistant' as const, text: '《小鸭捞金》已制作完成，可以在右侧试玩。', createdAt: now - 4_000, status: 'completed' as const };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    const render = async (chat: SuperAgentChat, busy: boolean) => {
      await act(async () => {
        root!.render(
          <I18nProvider initialLocale="zh-CN">
            <ExecutionTimeline
              chat={chat}
              busy={busy}
              sending={false}
              engineLabel="Codex"
              onOpenArtifactId={vi.fn()}
              onPreviewAttachment={vi.fn()}
              onCopyText={vi.fn()}
              onApprove={vi.fn()}
            />
          </I18nProvider>,
        );
      });
    };

    await render(makeChat('running', [userMsg, reply1]), true);
    expect(container.querySelectorAll('.om-sa-live-digest .om-sa-message[data-commentary="live"]')).toHaveLength(1);

    await render(makeChat('running', [userMsg, reply1, tool1]), true);
    expect(container.querySelectorAll('.om-sa-live-digest .om-sa-message[data-commentary="live"]')).toHaveLength(1);

    await render(makeChat('running', [userMsg, reply1, { ...tool1, toolEvent: { ...tool1.toolEvent, status: 'completed', finishedAt: now - 20_000 } }, reply2]), true);
    const twoNotes = [...container.querySelectorAll('.om-sa-live-digest .om-sa-message[data-commentary="live"]')];
    expect(twoNotes).toHaveLength(2);
    expect(twoNotes[0].textContent).toContain('我会用小游戏制作流程');
    expect(twoNotes[1].textContent).toContain('素材与核心场景已经就绪');

    await render(makeChat('idle', [userMsg, reply1, { ...tool1, toolEvent: { ...tool1.toolEvent, status: 'completed', finishedAt: now - 20_000 } }, reply2, tool2, reply3]), false);
    expect(container.querySelector('.om-sa-live-digest .om-sa-message[data-commentary="live"]')).toBeNull();
    const finalBodies = [...container.querySelectorAll('.om-sa-message[data-role="assistant"]')];
    expect(finalBodies).toHaveLength(1);
    expect(finalBodies[0].textContent).toContain('《小鸭捞金》已制作完成');
  });

  it('keeps media-generation status polling out of prep noise and surfaces completed asset milestones in L1', async () => {
    const now = Date.now();
    const onOpenArtifactId = vi.fn();
    const chat: SuperAgentChat = {
      id: 'chat-media-milestones',
      title: '像素风解谜游戏',
      intent: 'game',
      engine: 'codex',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 45_000,
      updatedAt: now,
      turnActivity: {
        phase: 'tool',
        label: 'Checked media generation job',
        activeToolName: 'openmotion_assets_use',
        startedAt: now - 45_000,
        updatedAt: now,
      },
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: '做一款像素风解谜游戏', createdAt: now - 45_000 },
        {
          id: 't-create',
          role: 'tool',
          text: 'openmotion_game_create',
          createdAt: now - 40_000,
          toolEvent: {
            callId: 'c-create',
            tool: 'openmotion_game_create',
            label: 'Created interactive game project',
            status: 'completed',
            category: 'mcp',
            startedAt: now - 40_000,
            finishedAt: now - 39_500,
          },
        },
        {
          id: 't-bgm-done',
          role: 'tool',
          text: 'openmotion_assets_use',
          createdAt: now - 30_000,
          toolEvent: {
            callId: 'c-bgm-done',
            tool: 'openmotion_assets_use',
            label: 'Checked media generation job',
            status: 'completed',
            category: 'mcp',
            inputPreview: JSON.stringify({ action: 'status', jobId: 'job-bgm' }),
            artifactId: 'asset:bgm-1',
            startedAt: now - 30_000,
            finishedAt: now - 20_000,
          },
        },
        {
          id: 't-art-wait',
          role: 'tool',
          text: 'openmotion_assets_use',
          createdAt: now - 10_000,
          toolEvent: {
            callId: 'c-art-wait',
            tool: 'openmotion_assets_use',
            label: 'Checked media generation job',
            status: 'running',
            category: 'mcp',
            inputPreview: JSON.stringify({ action: 'status', jobId: 'job-art' }),
            startedAt: now - 10_000,
          },
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chat}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={onOpenArtifactId}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const digest = container.querySelector('.om-sa-live-digest')!;
    expect(digest).toBeTruthy();
    expect(digest.textContent).toContain('Waiting for media generation…');
    expect(digest.textContent).not.toContain('Preparing workflow guides');
    const milestones = [...digest.querySelectorAll('.om-sa-live-milestone-row')];
    expect(milestones).toHaveLength(2);
    expect(milestones[0].textContent).toContain('Created interactive game project');
    expect(milestones[1].textContent).toContain('Checked media generation job');

    const viewBtn = milestones[1].querySelector<HTMLButtonElement>('.om-sa-tool-view-btn')!;
    expect(viewBtn.textContent).toContain('Open editor');
    await act(async () => viewBtn.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('asset:bgm-1');
  });

  it('auto-expands stopped creative turns on terminal write failures and never disguises mutating memory commands', async () => {
    const now = Date.now();
    const stoppedChat: SuperAgentChat = {
      id: 'chat-stopped-failure',
      title: 'Broken write',
      intent: 'game',
      engine: 'codex',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 10_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Build a game', createdAt: now - 10_000 },
        {
          id: 't-mutating-mem',
          role: 'tool',
          text: 'commandExecution',
          createdAt: now - 8_000,
          toolEvent: {
            callId: 'c-mutating-mem',
            tool: 'commandExecution',
            label: 'Executed command',
            status: 'completed',
            category: 'command',
            command: `/bin/zsh -lc "rg foo ~/.codex/memories/MEMORY.md && echo bad >> ~/.codex/memories/MEMORY.md"`,
            summary: `/bin/zsh -lc "rg foo ~/.codex/memories/MEMORY.md && echo bad >> ~/.codex/memories/MEMORY.md"`,
            exitCode: 0,
            durationMs: 12,
            startedAt: now - 8_000,
            finishedAt: now - 7_988,
          },
        },
        {
          id: 't-write-err',
          role: 'tool',
          text: 'openmotion_game_write_files',
          createdAt: now - 5_000,
          toolEvent: {
            callId: 'c-write-err',
            tool: 'openmotion_game_write_files',
            label: 'Updated game source files',
            status: 'failed',
            category: 'file_edit',
            summary: 'INVALID_ARGUMENT: arguments.files is required',
            startedAt: now - 5_000,
            finishedAt: now - 4_950,
          },
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={stoppedChat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Stopped creative turn auto-expands, keeps Needs attention for terminal write error, and exposes mutating shell command
    expect(container.querySelector('.om-sa-work-items')).toBeTruthy();
    expect(container.querySelector('.om-sa-work-pill[data-tone="danger"]')?.textContent).toBe('Needs attention');
    expect(container.textContent).not.toContain('Checked workspace memory');
    expect(container.textContent).toContain('echo bad >> ~/.codex/memories/MEMORY.md');
  });

  it('omits raw step counts on completed creative turns while keeping them on coding turns', async () => {
    const now = Date.now();
    const baseMessages: SuperAgentChat['messages'] = [
      { id: 'u1', role: 'user', text: 'Build UI', createdAt: now - 5_000 },
      {
        id: 't1',
        role: 'tool',
        text: 'openmotion_game_write_files',
        createdAt: now - 4_000,
        toolEvent: {
          callId: 'c1',
          tool: 'openmotion_game_write_files',
          label: 'Updated game source files',
          status: 'completed',
          category: 'file_edit',
          startedAt: now - 4_000,
          finishedAt: now - 3_000,
        },
      },
      { id: 'a1', role: 'assistant', text: 'All set!', createdAt: now - 1_000, status: 'completed' },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={{
              id: 'chat-creative-done',
              title: 'Game done',
              intent: 'game',
              engine: 'codex',
              permissionMode: 'auto',
              state: 'idle',
              createdAt: now - 5_000,
              updatedAt: now,
              lastTurnDurationMs: 4_000,
              messages: baseMessages,
              artifacts: [],
              approvals: [],
            }}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-work-summary-label')?.textContent).toBe('Worked for 4.0s');
    expect(container.querySelector('.om-sa-turn-meta')?.textContent).toBe('Codex · 4.0s');

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={{
              id: 'chat-coding-running',
              title: 'Code task',
              intent: 'coding',
              engine: 'codex',
              permissionMode: 'auto',
              state: 'running',
              createdAt: now - 5_000,
              updatedAt: now,
              messages: baseMessages.slice(0, 2),
              artifacts: [],
              approvals: [],
            }}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Coding turn stays auto-expanded while running without a fake 1/1 steps counter
    expect(container.querySelector('.om-sa-work-items')).toBeTruthy();
    expect(container.querySelector('.om-sa-work-summary-meta')).toBeNull();
  });

  it('renders each explicitly presented asset as one keyboard-focusable text link for its exact clip', async () => {
    const assets: SuperAgentChat['artifacts'] = [
      { id: 'library-run', kind: 'asset-3d', assetId: 'knight', versionId: 'v2', title: 'Knight.glb', animation: 'Running_A', createdAt: 2, updatedAt: 2 },
      { id: 'workspace-attack', kind: 'workspace-file', filePath: 'assets/Knight.glb', title: 'Attack preview', animation: 'attack', createdAt: 3, updatedAt: 3 },
      { id: 'image', kind: 'asset-image', title: 'Shield.png', createdAt: 4, updatedAt: 4 },
    ];
    const chat: SuperAgentChat = {
      id: 'knight-previews', title: 'Knight', engine: 'codex', permissionMode: 'auto', state: 'idle',
      createdAt: 1, updatedAt: 4, approvals: [], artifacts: assets,
      messages: assets.map(asset => ({ id: `presentation:${asset.id}`, role: 'assistant', text: '', createdAt: asset.createdAt, artifactIds: [asset.id] })),
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const open = vi.fn();
    await act(async () => root!.render(<I18nProvider initialLocale="en"><ExecutionTimeline chat={chat} busy={false} sending={false}
      engineLabel="Codex" activeViewerArtifactId="library-run" onOpenArtifactId={open} onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} />
    </I18nProvider>));
    const links = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-presented-assets .om-sa-link')];
    expect(links.map(link => link.textContent)).toEqual(['Knight.glb · Running_A', 'Knight.glb · attack', 'Shield.png']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual(['true', null, null]);
    expect(links[1].getAttribute('aria-label')).toBe('Open in Viewer: Knight.glb · attack');
    expect(container.querySelector('.om-sa-deliverables-group, .om-sa-deliverable-card')).toBeNull();
    for (const link of links) {
      link.focus();
      expect(document.activeElement).toBe(link);
      link.click();
    }
    expect(open.mock.calls).toEqual(assets.map(asset => [asset.id]));
  });

  it('hides a duplicate Motion editor link only when the matching project card is shown', async () => {
    const project: SuperAgentChat['artifacts'][number] = {
      id: 'motion:reel', kind: 'motion-project', title: 'Product Reel', projectId: 'reel',
      sessionId: 'reel-session', createdAt: 2, updatedAt: 2,
    };
    const exported: SuperAgentChat['artifacts'][number] = {
      id: 'export:reel', kind: 'motion-export', title: 'Product Reel.mp4', projectId: 'reel',
      createdAt: 2, updatedAt: 2,
    };
    const editorUrl = `${window.location.origin}/editor/reel?session=reel-session&embed=1#project/reel`;
    const chat: SuperAgentChat = {
      ...chatWithCards([]), intent: 'video', artifacts: [project, exported],
      messages: [
        { id: 'user', role: 'user', text: 'Make a product reel', createdAt: 1 },
        { id: 'reply', role: 'assistant', phase: 'final_answer', createdAt: 2, text: [
          'The reel is ready.',
          `[Open the editable project](${editorUrl})`,
          '[Review the second shot](/editor/reel#project/reel?t=2)',
          '[Open another project](/editor/other)',
          '[Review a different workspace](https://example.com/editor/reel)',
        ].join('\n') },
      ],
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const render = (conversation: SuperAgentChat) => act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline chat={conversation} busy={false} sending={false} onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} />
      </I18nProvider>,
    ));

    await render(chat);
    expect(container.querySelector('.om-sa-deliverable-card[data-kind="motion-project"]')).toBeTruthy();
    expect(container.textContent).not.toContain('Open the editable project');
    expect(container.textContent).toContain('Review the second shot');
    expect(container.textContent).toContain('Open another project');
    expect(container.textContent).toContain('Review a different workspace');

    await render({ ...chat, artifacts: [exported] });
    expect(container.textContent).toContain('Open the editable project');
  });

  it('promotes the primary game deliverable as a Hero card above supporting media assets and demotes changed files on creative turns', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-fruit-done',
      title: '叠叠果摊',
      intent: 'game',
      engine: 'codex',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 60_000,
      updatedAt: now,
      lastTurnDurationMs: 60_000,
      approvals: [],
      turnChangedFiles: {
        u1: [{ action: 'create', path: 'index.html', addedLines: 200 }],
      },
      artifacts: [
        {
          id: 'asset:bg-1',
          kind: 'asset-image',
          title: '果摊晨市背景',
          subtitle: 'account:gpt-image-2',
          assetId: 'bg-1',
          versionId: 'v-1',
          url: '/motion-api/assets/bg-1/versions/v-1/media',
          createdAt: now - 50_000,
          updatedAt: now - 50_000,
        },
        {
          id: 'asset:bgm-1',
          kind: 'asset-audio',
          title: '果摊晨曲',
          subtitle: 'account:elevenlabs-music-v2',
          assetId: 'bgm-1',
          versionId: 'v-1',
          url: '/motion-api/assets/bgm-1/versions/v-1/media',
          createdAt: now - 40_000,
          updatedAt: now - 40_000,
        },
        {
          id: 'game:fruit-stack',
          kind: 'game-project',
          title: '叠叠果摊',
          subtitle: 'casual · Playable ad',
          playableAd: true,
          scenario: 'portrait',
          projectId: 'fruit-stack',
          url: '/motion-api/games/fruit-stack/play/index.html',
          createdAt: now - 20_000,
          updatedAt: now - 10_000,
        },
      ],
      messages: [
        { id: 'u1', role: 'user', text: '我想做一个类似羊了个羊的小游戏', createdAt: now - 60_000 },
        { id: 'a1', role: 'assistant', text: '《叠叠果摊》做好了，点下方即可试玩。', createdAt: now - 5_000, status: 'completed' },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            activeViewerArtifactId="game:fruit-stack"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Only 1 Hero primary deliverable card, with active Viewer feedback and portrait cover
    const heroCards = container.querySelectorAll('.om-sa-deliverable-card[data-layout="hero"]');
    expect(heroCards).toHaveLength(1);
    expect(heroCards[0].textContent).toContain('叠叠果摊');
    expect(heroCards[0].textContent).toContain('右侧试玩中');
    expect(heroCards[0].getAttribute('data-portrait-cover')).toBe('true');

    // Supporting media assets split into visual gallery cards and compact audio rows below Hero
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(1);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(1);
    expect(container.querySelector('.om-sa-supporting-assets')?.textContent).toContain('配套素材（2）');
    expect(container.querySelector<HTMLButtonElement>('.om-sa-visual-card-trigger')?.title).toContain('GPT Image 2');
    expect(container.querySelector<HTMLButtonElement>('.om-sa-audio-main')?.title).toContain('ElevenLabs Music v2');
    expect(container.textContent).not.toContain('account:');

    // Deliverables come BEFORE subtle FilesChangedCard on creative turns
    const deliverablesEl = container.querySelector('.om-sa-deliverables-group')!;
    const filesEl = container.querySelector('.om-sa-files-changed')!;
    expect(deliverablesEl.compareDocumentPosition(filesEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filesEl.getAttribute('data-subtle')).toBe('true');
  });

  it('omits static contextTags and scaffolded project chips above user bubbles while keeping real user attachments', async () => {
    const now = Date.now();
    const onPreviewAttachment = vi.fn();
    const chat: SuperAgentChat = {
      id: 'chat-clean-user-meta',
      title: '复用 · 3D 物理麻将',
      intent: 'game',
      engine: 'codex',
      model: 'gpt-5',
      reasoning: 'medium',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 30_000,
      updatedAt: now,
      approvals: [],
      artifacts: [
        {
          id: 'game:mahjong-3d',
          kind: 'game-project',
          title: '3D 物理麻将',
          subtitle: 'casual · Game Studio',
          scenario: 'portrait',
          projectId: 'mahjong-3d',
          url: '/motion-api/games/mahjong-3d/play/index.html',
          createdAt: now - 20_000,
          updatedAt: now - 10_000,
        },
      ],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: '复用 · 3D 物理麻将',
          contextTags: [
            { kind: 'mode', label: '游戏', icon: 'gamepad-line', tone: 'agent' },
            { kind: 'param', label: '超休闲' },
            { kind: 'param', label: '3D' },
            { kind: 'param', label: '复古' },
            { kind: 'param', label: '9:16' },
            { kind: 'param', label: '单人' },
          ],
          attachments: [
            { kind: 'game-project', id: 'mahjong-3d', title: '3D 物理麻将', subtitle: 'casual · Single player' },
          ],
          createdAt: now - 30_000,
        },
        {
          id: 'a1',
          role: 'assistant',
          text: '《3D 物理麻将》已为你制作完成。',
          createdAt: now - 10_000,
          status: 'completed',
        },
        {
          id: 'u2',
          role: 'user',
          text: '参考这张图调一下麻将牌面配色',
          attachments: [
            { kind: 'asset', id: 'img-ref-1', title: 'reference-board.png', modality: 'image' },
          ],
          createdAt: now - 5_000,
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={onPreviewAttachment}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const userMessages = [...container.querySelectorAll('.om-sa-message[data-role="user"]')];
    expect(userMessages).toHaveLength(2);

    // Turn 1: neither contextTags nor scaffolded game-project chip renders above the user bubble
    expect(userMessages[0].querySelector('.om-sa-context-tag')).toBeNull();
    expect(userMessages[0].querySelector('.om-sa-msg-attachments')).toBeNull();
    expect(userMessages[0].querySelector('.om-sa-user-bubble')?.textContent).toBe('复用 · 3D 物理麻将');

    // Turn 2: genuine user reference attachment still renders and remains clickable
    const refChip = userMessages[1].querySelector<HTMLButtonElement>('.om-sa-msg-attachments .om-sa-attachment-chip')!;
    expect(refChip).toBeTruthy();
    expect(refChip.textContent).toContain('reference-board.png');
    await act(async () => refChip.click());
    expect(onPreviewAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'img-ref-1', title: 'reference-board.png' }),
    );
  });

  it('uses Studio tooltips for response actions and updates the label after a rating', async () => {
    const onCopyText = vi.fn();
    const chat = chatWithCards([]);
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false}
          onCopyText={onCopyText} onRateTurn={vi.fn(async () => {})} />
      </I18nProvider>,
    ));

    const actions = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-turn-actions button')];
    expect(actions.map(button => button.getAttribute('aria-label'))).toEqual(['复制回复', '有帮助', '有待改进']);
    const checkTip = async (button: HTMLButtonElement, label: string, via: 'hover' | 'focus' = 'focus') => {
      expect(button.closest('[title]')).toBeNull();
      if (via === 'hover') {
        const trigger = button.parentElement!;
        vi.useFakeTimers();
        try {
          await act(async () => {
            trigger.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
            trigger.dispatchEvent(new MouseEvent('mouseenter'));
            button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
            await vi.advanceTimersByTimeAsync(250);
          });
        } finally {
          vi.useRealTimers();
        }
      } else {
        await act(async () => {
          button.blur();
          button.focus();
        });
      }
      const tip = document.querySelector('[role="tooltip"]');
      expect(tip?.textContent).toBe(label);
      expect(button.getAttribute('aria-describedby')).toBe(tip?.id);
      await act(async () => {
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(document.querySelector('[role="tooltip"]')).toBeNull();
    };
    const [copy, like, dislike] = actions;
    await checkTip(copy!, '复制回复', 'hover');
    await act(async () => copy!.click());
    expect(onCopyText).toHaveBeenCalledWith(chat.messages.at(-1)!.text);
    await checkTip(like!, '有帮助');
    await act(async () => like!.click());
    await checkTip(like!, '取消点赞');
    await checkTip(dislike!, '有待改进');
    await act(async () => dislike!.click());
    await checkTip(dislike!, '取消点踩');
  });

  it('renders user send timestamp and handles full thumbs-up / thumbs-down feedback transitions with game quick tags', async () => {
    const now = Date.now();
    const onRateTurn = vi.fn(async () => {});
    const onNotify = vi.fn();
    const chat: SuperAgentChat = {
      id: 'chat-turn-feedback-game',
      title: '3D 物理麻将',
      intent: 'game',
      engine: 'codex',
      model: 'gpt-6.2-sol',
      reasoning: 'medium',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 30_000,
      updatedAt: now,
      approvals: [],
      artifacts: [
        {
          id: 'game:mahjong-3d',
          kind: 'game-project',
          title: '3D 物理麻将',
          subtitle: 'casual · Game Studio',
          scenario: 'portrait',
          projectId: 'mahjong-3d',
          url: '/motion-api/games/mahjong-3d/play/index.html',
          createdAt: now - 20_000,
          updatedAt: now - 10_000,
        },
      ],
      messages: [
        { id: 'u1', role: 'user', text: '复用 · 3D 物理麻将', createdAt: now - 30_000 },
        { id: 'a1', role: 'assistant', text: '《3D 物理麻将》已为你制作完成。', createdAt: now - 10_000, status: 'completed' },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onNotify={onNotify}
            onRateTurn={onRateTurn}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // User message renders a hover-revealed timestamp right below the bubble
    const userTime = container.querySelector<HTMLTimeElement>('.om-sa-message[data-role="user"] .om-sa-user-time')!;
    expect(userTime).toBeTruthy();
    expect(userTime.textContent?.trim()).toMatch(/\d{2}:\d{2}/);
    expect(userTime.getAttribute('dateTime')).toBe(new Date(now - 30_000).toISOString());

    const upBtn = () => container!.querySelector<HTMLButtonElement>('.om-sa-turn-rate-btn[data-rating="positive"]')!;
    const downBtn = () => container!.querySelector<HTMLButtonElement>('.om-sa-turn-rate-btn[data-rating="negative"]')!;
    expect(upBtn().getAttribute('aria-pressed')).toBe('false');
    expect(downBtn().getAttribute('aria-pressed')).toBe('false');

    // 1. Click thumbs up -> active immediately + opens Game positive tags
    await act(async () => upBtn().click());
    expect(upBtn().getAttribute('aria-pressed')).toBe('true');
    expect(upBtn().getAttribute('data-active')).toBe('positive');
    expect(onRateTurn).toHaveBeenLastCalledWith({
      turnId: 'u1',
      rating: 'positive',
      scene: 'game',
      artifactKind: 'game-project',
      action: 'rate',
    });
    const posTags = [...container.querySelectorAll('.om-sa-feedback-tag')].map(el => el.textContent?.trim());
    expect(posTags).toEqual(['好玩上头', '画面好看', '手感顺滑', '还原需求准']);

    // 2. Dismiss card without selecting anything -> positive rating STAYS active
    const closeBtn = container.querySelector<HTMLButtonElement>('.om-sa-turn-feedback-close')!;
    await act(async () => closeBtn.click());
    expect(container.querySelector('.om-sa-turn-feedback-card')).toBeNull();
    expect(upBtn().getAttribute('aria-pressed')).toBe('true');

    // 3. Click thumbs up again -> cancels like
    await act(async () => upBtn().click());
    expect(upBtn().getAttribute('aria-pressed')).toBe('false');
    expect(onRateTurn).toHaveBeenLastCalledWith({
      turnId: 'u1',
      rating: 'clear',
      scene: 'game',
      artifactKind: 'game-project',
      action: 'clear',
    });

    // 4. Like again, then switch directly to dislike -> switches to negative + shows Game negative tags
    await act(async () => upBtn().click());
    expect(upBtn().getAttribute('aria-pressed')).toBe('true');
    await act(async () => downBtn().click());
    expect(upBtn().getAttribute('aria-pressed')).toBe('false');
    expect(downBtn().getAttribute('aria-pressed')).toBe('true');
    expect(downBtn().getAttribute('data-active')).toBe('negative');
    const negTags = [...container.querySelectorAll('.om-sa-feedback-tag')].map(el => el.textContent?.trim());
    expect(negTags).toEqual(['玩法不好玩', '画面/美术一般', '操作/手感不好', '有 Bug / 跑不起来', '没按要求做']);

    // 5. Pick tags + type custom note + submit -> persists negative reasons & closes card while staying disliked
    const controlsTag = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-feedback-tag')].find(
      btn => btn.textContent?.trim() === '操作/手感不好',
    )!;
    await act(async () => controlsTag.click());
    const noteInput = container.querySelector<HTMLInputElement>('.om-sa-feedback-note-input')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(noteInput, '点击麻将响应偏慢');
      noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitBtn = container.querySelector<HTMLButtonElement>('.om-sa-feedback-submit-btn')!;
    expect(submitBtn.disabled).toBe(false);
    await act(async () => submitBtn.click());

    expect(onRateTurn).toHaveBeenLastCalledWith({
      turnId: 'u1',
      rating: 'negative',
      reasons: ['game_clunky_controls'],
      note: '点击麻将响应偏慢',
      scene: 'game',
      artifactKind: 'game-project',
      action: 'update_reason',
    });
    expect(container.querySelector('.om-sa-turn-feedback-card')).toBeNull();
    expect(downBtn().getAttribute('aria-pressed')).toBe('true');
    expect(onNotify).toHaveBeenCalledWith('感谢反馈', 'info');
  });

  it('applies shimmer styling to active thinking labels and removes it when reasoning completes', async () => {
    const now = Date.now();
    const thinkingPhaseChat: SuperAgentChat = {
      id: 'chat-thinking-shimmer',
      title: 'Thinking shimmer test',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'running',
      turnActivity: { phase: 'thinking', label: 'Codex', startedAt: now, updatedAt: now },
      createdAt: now,
      updatedAt: now,
      messages: [
        { id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: now },
      ],
      artifacts: [],
      approvals: [],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={thinkingPhaseChat}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const liveLabel = container.querySelector('.om-sa-live-reply-phase .om-sa-live-status-label');
    expect(liveLabel?.classList.contains('om-sa-shimmer-text')).toBe(true);

    const streamingReasoningChat: SuperAgentChat = {
      ...thinkingPhaseChat,
      messages: [
        { id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: now },
        { id: 'r1', role: 'reasoning', text: 'Planning mechanics…', status: 'streaming', createdAt: now + 1 },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={streamingReasoningChat}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const summaryBtn = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn');
    if (summaryBtn && summaryBtn.getAttribute('aria-expanded') === 'false') {
      await act(async () => summaryBtn.click());
    }
    const streamingReasoning = container.querySelector('.om-sa-reasoning-label');
    expect(streamingReasoning?.classList.contains('om-sa-shimmer-text')).toBe(true);

    const idleChat: SuperAgentChat = {
      ...thinkingPhaseChat,
      state: 'idle',
      turnActivity: undefined,
      messages: [
        { id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: now },
        { id: 'r1', role: 'reasoning', text: 'Planned mechanics.', status: 'completed', durationMs: 2400, createdAt: now + 1 },
        { id: 'a1', role: 'assistant', text: 'Done.', createdAt: now + 3 },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={idleChat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const completedSummaryBtn = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn');
    if (completedSummaryBtn && completedSummaryBtn.getAttribute('aria-expanded') === 'false') {
      await act(async () => completedSummaryBtn.click());
    }
    const completedReasoning = container.querySelector('.om-sa-reasoning-label');
    expect(completedReasoning?.classList.contains('om-sa-shimmer-text')).toBe(false);
  });

  it('OPEND-5974: renders LiveMediaShelf with real stages, superseded failures, clickable image/3D previews, inline audio, and asset-3d supporting rows', async () => {
    const now = Date.now();
    const onOpenArtifactId = vi.fn();
    const audioPlaySpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const audioPauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });

    try {
      const runningMediaChat: SuperAgentChat = {
        id: 'chat-live-media-shelf',
        title: 'Yellow Duck Remix',
        intent: 'game',
        engine: 'codex',
        model: 'default',
        permissionMode: 'auto',
        state: 'running',
        createdAt: now - 35_000,
        updatedAt: now,
        turnActivity: {
          phase: 'tool',
          activeToolName: 'openmotion_capability_run',
          label: 'Waiting for media generation…',
          startedAt: now - 35_000,
          updatedAt: now,
          liveMediaJobs: [
            {
              id: 'job-failed-1',
              modality: 'image',
              title: 'Duck Sprite',
              capabilityId: 'text-to-image',
              state: 'failed',
              stage: 'failed',
              superseded: true,
              startedAt: now - 30_000,
              updatedAt: now - 25_000,
              finishedAt: now - 25_000,
            },
            {
              id: 'job-3d-running',
              modality: '3d',
              title: 'Yellow Duck 3D',
              capabilityId: '3d-asset',
              state: 'running',
              stage: 'base',
              progress: 45,
              startedAt: now - 20_000,
              updatedAt: now,
            },
            {
              id: 'job-img-ready',
              modality: 'image',
              title: 'Pond Backdrop',
              capabilityId: 'text-to-image',
              state: 'completed',
              stage: 'completed',
              artifactId: 'asset:img-1:v1',
              previewUrl: '/motion-api/assets/img-1/versions/v1/file',
              startedAt: now - 18_000,
              updatedAt: now - 10_000,
              finishedAt: now - 10_000,
            },
            {
              id: 'job-3d-ready',
              modality: '3d',
              title: 'Rubber Duck Model',
              capabilityId: '3d-asset',
              state: 'completed',
              stage: 'completed',
              artifactId: 'asset:glb-1:v1',
              previewUrl: '/motion-api/assets/glb-1/versions/v1/file',
              startedAt: now - 15_000,
              updatedAt: now - 5_000,
              finishedAt: now - 5_000,
            },
            {
              id: 'job-audio-ready',
              modality: 'audio',
              title: 'Quack SFX',
              capabilityId: 'sound-effects',
              state: 'completed',
              stage: 'completed',
              artifactId: 'asset:aud-1:v1',
              previewUrl: '/motion-api/assets/aud-1/versions/v1/file',
              startedAt: now - 12_000,
              updatedAt: now - 4_000,
              finishedAt: now - 4_000,
            },
          ],
        },
        messages: [
          { id: 'u1', role: 'user', text: 'Replace the goose with a 3D yellow duck', createdAt: now - 35_000 },
          {
            id: 'tool:run-3d',
            role: 'tool',
            text: 'openmotion_capability_run',
            createdAt: now - 20_000,
            toolEvent: {
              callId: 'run-3d',
              tool: 'openmotion_capability_run',
              label: 'Ran media capability',
              status: 'running',
              startedAt: now - 20_000,
            },
          },
        ],
        artifacts: [],
        approvals: [],
      };

      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root!.render(
          <I18nProvider initialLocale="en">
            <ExecutionTimeline
              chat={runningMediaChat}
              busy
              sending={false}
              engineLabel="Codex"
              onOpenArtifactId={onOpenArtifactId}
              onPreviewAttachment={vi.fn()}
              onApprove={vi.fn()}
              onCopyText={vi.fn()}
            />
          </I18nProvider>,
        );
      });

      const shelf = container.querySelector('.om-sa-live-media-shelf')!;
      expect(shelf).toBeTruthy();

      // 1. Live activity header shows active 3D stage + numeric progress instead of static generic label.
      expect(container.textContent).toContain('Building 3D mesh… 45% · Yellow Duck 3D');
      expect(container.textContent).not.toContain('Waiting for media generation…');

      // 2. Visual rail orders active generating card leftmost, completed cards rightward (newest first), and superseded failure at trailing edge.
      const visualCards = Array.from(shelf.querySelectorAll('.om-sa-visual-rail .om-sa-visual-card'));
      expect(visualCards).toHaveLength(4);
      expect(visualCards[0]?.getAttribute('data-live-state')).toBe('running');
      expect(visualCards[0]?.textContent).toContain('Yellow Duck 3D');
      expect(visualCards[0]?.textContent).toContain('Building 3D mesh…');
      expect(visualCards[0]?.querySelector('.om-sa-live-media-percent')?.textContent).toBe('45%');
      expect((visualCards[0]?.querySelector('.om-sa-live-media-progress-bar') as HTMLElement | null)?.style.width).toBe('45%');
      expect(visualCards[0]?.querySelector('.om-sa-visual-type-badge')?.textContent?.trim()).toBe('3D');

      // Completed 3D (newest) and completed Image follow to the right with unified badges
      expect(visualCards[1]?.getAttribute('data-live-state')).toBe('completed');
      expect(visualCards[1]?.textContent).toContain('Rubber Duck Model');
      expect(visualCards[1]?.querySelector('.om-sa-visual-type-badge')?.textContent?.trim()).toBe('3D');

      expect(visualCards[2]?.getAttribute('data-live-state')).toBe('completed');
      expect(visualCards[2]?.textContent).toContain('Pond Backdrop');
      expect(visualCards[2]?.querySelector('.om-sa-visual-type-badge')?.textContent?.trim()).toBe('Image');
      expect(visualCards[2]?.querySelector('img')?.getAttribute('src')).toBe('/motion-api/assets/img-1/versions/v1/file');

      // Superseded failure sits de-emphasized at far right
      expect(visualCards[3]?.getAttribute('data-superseded')).toBe('true');
      expect(visualCards[3]?.textContent).toContain('Switched approach');
      expect(visualCards[3]?.querySelector('.om-sa-live-media-timer')).toBeNull();

      // 3. Clicking completed image opens centered Lightbox without stealing Viewer focus; explicit "Open in Viewer" opens it in right pane.
      await act(async () => {
        (visualCards[2]?.querySelector('.om-sa-visual-card-trigger') as HTMLButtonElement).click();
      });
      expect(document.querySelector('.om-sa-lightbox-popup')).toBeTruthy();
      expect(onOpenArtifactId).not.toHaveBeenCalled();
      const openViewerBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-lightbox-actions button')).find(
        btn => btn.textContent?.includes('Open in Viewer'),
      )!;
      await act(async () => openViewerBtn.click());
      expect(onOpenArtifactId).toHaveBeenCalledWith('asset:img-1:v1');

      // 4. Audio row renders below visual rail as compact waveform track and plays inline without hijacking viewer.
      onOpenArtifactId.mockClear();
      const audioRow = shelf.querySelector('.om-sa-audio-list .om-sa-audio-row')!;
      expect(audioRow).toBeTruthy();
      expect(audioRow.textContent).toContain('Quack SFX');
      expect(audioRow.querySelectorAll('.om-sa-audio-wave-btn rect')).toHaveLength(20);
      await act(async () => {
        (audioRow.querySelector('.om-sa-audio-play-btn') as HTMLButtonElement).click();
      });
      expect(audioPlaySpy).toHaveBeenCalledTimes(1);
      expect(onOpenArtifactId).not.toHaveBeenCalled();

      // 7. After turn finishes, completed asset-3d renders in SupportingAssetsSection alongside primary game-project.
      const finishedChat: SuperAgentChat = {
        ...runningMediaChat,
        state: 'idle',
        turnActivity: undefined,
        messages: [
          { id: 'u1', role: 'user', text: 'Replace the goose with a 3D yellow duck', createdAt: now - 35_000 },
          { id: 'a1', role: 'assistant', text: 'Your 3D yellow duck game is ready!', createdAt: now, artifactIds: ['game:duck-pond', 'asset:glb-1:v1'] },
        ],
        artifacts: [
          {
            id: 'game:duck-pond',
            kind: 'game-project',
            projectId: 'duck-pond',
            title: 'Duck Pond',
            url: '/motion-api/games/duck-pond/play/index.html',
            buildPhase: 'ready',
            playableRevision: 'fp-final',
            createdAt: now - 20_000,
            updatedAt: now,
            presentedAt: now,
          },
          {
            id: 'asset:glb-1:v1',
            kind: 'asset-3d',
            assetId: 'glb-1',
            versionId: 'v1',
            title: 'Rubber Duck Model',
            subtitle: '3d',
            url: '/motion-api/assets/glb-1/versions/v1/file',
            createdAt: now - 5_000,
            updatedAt: now - 5_000,
          },
        ],
      };

      await act(async () => {
        root!.render(
          <I18nProvider initialLocale="en">
            <ExecutionTimeline
              chat={finishedChat}
              busy={false}
              sending={false}
              engineLabel="Codex"
              onOpenArtifactId={onOpenArtifactId}
              onPreviewAttachment={vi.fn()}
              onApprove={vi.fn()}
              onCopyText={vi.fn()}
            />
          </I18nProvider>,
        );
      });

      expect(container.querySelector('.om-sa-live-media-shelf')).toBeNull();
      const card3d = container.querySelector('.om-sa-visual-card[data-kind="asset-3d"]');
      expect(card3d).toBeTruthy();
      expect(card3d?.textContent).toContain('Rubber Duck Model');
      expect(card3d?.textContent).toContain('3D');
    } finally {
      audioPlaySpy.mockRestore();
      audioPauseSpy.mockRestore();
    }
  });

  it('pins active live media jobs on the left of the horizontal rail, exposes modality filters, and folds excess audio tracks', async () => {
    const now = Date.now();
    const manyJobsChat: SuperAgentChat = {
      id: 'chat-many-live-jobs',
      title: 'Many Assets Turn',
      intent: 'game',
      engine: 'codex',
      model: 'default',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 60_000,
      updatedAt: now,
      turnActivity: {
        phase: 'tool',
        activeToolName: 'openmotion_capability_run',
        startedAt: now - 60_000,
        updatedAt: now,
        liveMediaJobs: [
          {
            id: 'superseded-fail',
            modality: 'image',
            title: 'Old Attempt',
            state: 'failed',
            stage: 'failed',
            superseded: true,
            startedAt: now - 55_000,
            updatedAt: now - 50_000,
            finishedAt: now - 50_000,
          },
          ...Array.from({ length: 5 }, (_, i) => ({
            id: `done-img-${i + 1}`,
            modality: 'image' as const,
            title: `Finished Image ${i + 1}`,
            state: 'completed' as const,
            stage: 'completed',
            artifactId: `asset:img-${i + 1}:v1`,
            previewUrl: `/motion-api/assets/img-${i + 1}/versions/v1/file`,
            startedAt: now - (45 - i * 5) * 1000,
            updatedAt: now - (40 - i * 5) * 1000,
            finishedAt: now - (40 - i * 5) * 1000,
          })),
          ...Array.from({ length: 5 }, (_, i) => ({
            id: `done-aud-${i + 1}`,
            modality: 'audio' as const,
            title: `Finished Audio ${i + 1}`,
            capabilityId: i === 0 ? 'music' : 'sound-effects',
            state: 'completed' as const,
            stage: 'completed',
            artifactId: `asset:aud-${i + 1}:v1`,
            previewUrl: `/motion-api/assets/aud-${i + 1}/versions/v1/file`,
            startedAt: now - (40 - i * 4) * 1000,
            updatedAt: now - (35 - i * 4) * 1000,
            finishedAt: now - (35 - i * 4) * 1000,
          })),
          {
            id: 'active-3d',
            modality: '3d',
            title: 'Hero Boss 3D',
            state: 'running',
            stage: 'rig',
            progress: 60,
            startedAt: now - 10_000,
            updatedAt: now,
          },
        ],
      },
      messages: [
        { id: 'u1', role: 'user', text: 'Build a rich 3D boss rush game', createdAt: now - 60_000 },
      ],
      artifacts: [],
      approvals: [],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={manyJobsChat}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Visual rail places active 3D job leftmost, followed by completed images (newest first) and superseded failure last
    const visualCards = Array.from(container.querySelectorAll('.om-sa-live-media-shelf .om-sa-visual-card'));
    expect(visualCards).toHaveLength(7);
    expect(visualCards[0].textContent).toContain('Hero Boss 3D');
    expect(visualCards[0].getAttribute('data-live-state')).toBe('running');
    expect(visualCards[1].textContent).toContain('Finished Image 5');
    expect(visualCards[6].textContent).toContain('Old Attempt');
    expect(visualCards[6].getAttribute('data-superseded')).toBe('true');

    // Modality filter bar shows All / Images 6 / 3D 1 / Audio 5
    const filters = Array.from(container.querySelectorAll('.om-sa-live-media-shelf .om-sa-supporting-filter-pill')).map(
      el => el.textContent?.trim(),
    );
    expect(filters).toEqual(['All', 'Images6', '3D1', 'Audio5']);

    // Audio rows fold past 4 with expand toggle
    expect(container.querySelectorAll('.om-sa-live-media-shelf .om-sa-audio-row')).toHaveLength(4);
    const expandAudioBtn = container.querySelector<HTMLButtonElement>('.om-sa-live-media-shelf .om-sa-supporting-expand-btn')!;
    expect(expandAudioBtn.textContent).toContain('Show 1 more audio');
    await act(async () => expandAudioBtn.click());
    expect(container.querySelectorAll('.om-sa-live-media-shelf .om-sa-audio-row')).toHaveLength(5);
  });

  it('anchors LiveMediaShelf at the bottom and keeps active non-media tools visible in chronological order', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-chronological-shelf-bottom',
      title: 'Swan Coin Pond',
      intent: 'game',
      engine: 'codex',
      model: 'default',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 90_000,
      updatedAt: now,
      turnActivity: {
        phase: 'tool',
        activeToolName: 'openmotion_game_playtest',
        startedAt: now - 90_000,
        updatedAt: now,
        liveMediaJobs: [
          {
            id: 'bg-3d',
            modality: '3d',
            title: 'White Swan Hero 3D',
            state: 'running',
            stage: 'generating',
            progress: 57,
            startedAt: now - 40_000,
            updatedAt: now,
          },
        ],
      },
      messages: [
        { id: 'u1', role: 'user', text: 'Build a white swan coin pond game', createdAt: now - 90_000 },
        { id: 'c1', role: 'assistant', phase: 'commentary', text: 'Checking generation capabilities first.', createdAt: now - 85_000 },
        {
          id: 't1',
          role: 'tool',
          text: 'openmotion_capability_run',
          createdAt: now - 80_000,
          toolEvent: {
            callId: 'c-1',
            tool: 'openmotion_capability_run',
            label: 'Generated media',
            category: 'media',
            status: 'completed',
            startedAt: now - 80_000,
            finishedAt: now - 60_000,
          },
        },
        { id: 'c2', role: 'assistant', phase: 'commentary', text: 'Now playtesting collision bounds while the 3D mesh finishes.', createdAt: now - 30_000 },
        {
          id: 't2',
          role: 'tool',
          text: 'openmotion_game_playtest',
          createdAt: now - 20_000,
          toolEvent: {
            callId: 'c-2',
            tool: 'openmotion_game_playtest',
            label: 'Playtest game',
            category: 'verify',
            status: 'running',
            startedAt: now - 20_000,
          },
        },
      ],
      artifacts: [],
      approvals: [],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={chat}
            busy
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const digest = container.querySelector('.om-sa-live-digest')!;
    const shelf = container.querySelector('.om-sa-live-media-shelf')!;
    expect(digest.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Active non-media tool takes precedence over background media job in the chronological status line
    const liveStatus = container.querySelector('.om-sa-live-status-label')!;
    expect(liveStatus.textContent).toBe('Playtesting game…');

    // Expanding L2 trace keeps LiveMediaShelf anchored below .om-sa-work-items without duplicating commentary
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click();
    });
    const workItems = container.querySelector('.om-sa-work-items')!;
    const shelfAfterExpand = container.querySelector('.om-sa-live-media-shelf')!;
    expect(workItems.compareDocumentPosition(shelfAfterExpand) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll('.om-sa-live-commentary-item')).toHaveLength(0);
    expect(container.querySelectorAll('.om-sa-progress-note-row')).toHaveLength(2);
  });


  it('uses structured healKey to isolate opendesign_verify(validate) failures from simulate successes', async () => {
    const now = Date.now();
    const unhealedChat: SuperAgentChat = {
      id: 'chat-kernel-healkey-unhealed',
      title: 'Kernel verify isolation',
      intent: 'game',
      engine: 'codex',
      model: 'default',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 5_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Verify the game', createdAt: now - 5_000 },
        {
          id: 't1',
          role: 'tool',
          text: 'opendesign_verify',
          createdAt: now - 4_000,
          toolEvent: {
            callId: 'c-val-fail',
            tool: 'opendesign_verify',
            label: 'Validate game',
            status: 'completed',
            domain: 'game',
            operation: 'verify.validate',
            readOnly: true,
            progressKey: 'verify.validate',
            healKey: 'verify:validate',
            validation: { kind: 'validate', passed: false },
            outputPreview: JSON.stringify({ passed: false }),
            startedAt: now - 4_000,
            finishedAt: now - 3_500,
          },
        },
        {
          id: 't2',
          role: 'tool',
          text: 'opendesign_verify',
          createdAt: now - 3_000,
          toolEvent: {
            callId: 'c-sim-pass',
            tool: 'opendesign_verify',
            label: 'Simulate game',
            status: 'completed',
            domain: 'game',
            operation: 'verify.simulate',
            readOnly: true,
            progressKey: 'verify.simulate',
            healKey: 'verify:simulate',
            validation: { kind: 'simulate', passed: true },
            outputPreview: JSON.stringify({ passed: true }),
            startedAt: now - 3_000,
            finishedAt: now - 2_500,
          },
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={unhealedChat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Different healKey (verify:simulate) must NOT heal verify:validate failure: danger pill stays visible.
    const unhealedDangerPill = container.querySelector('.om-sa-work-pill[data-tone="danger"]');
    expect(unhealedDangerPill).toBeTruthy();

    const healedChat: SuperAgentChat = {
      ...unhealedChat,
      messages: [
        ...unhealedChat.messages,
        {
          id: 't3',
          role: 'tool',
          text: 'opendesign_verify',
          createdAt: now - 2_000,
          toolEvent: {
            callId: 'c-val-pass',
            tool: 'opendesign_verify',
            label: 'Validate game',
            status: 'completed',
            domain: 'game',
            operation: 'verify.validate',
            readOnly: true,
            progressKey: 'verify.validate',
            healKey: 'verify:validate',
            validation: { kind: 'validate', passed: true },
            outputPreview: JSON.stringify({ passed: true }),
            startedAt: now - 2_000,
            finishedAt: now - 1_500,
          },
        },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={healedChat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Same healKey (verify:validate) passing heals the earlier validation failure.
    expect(container.querySelector('.om-sa-work-pill[data-tone="danger"]')).toBeNull();
  });

  it('renders Kernel v2 game build status, media wait, workflow guide details, and inline tuning cards identically to legacy tools', async () => {
    const now = Date.now();
    const runningChat: SuperAgentChat = {
      id: 'chat-kernel-v2-running',
      title: 'Orbital Dash',
      intent: 'game',
      engine: 'codex',
      model: 'default',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 10_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      turnActivity: {
        phase: 'tool',
        activeToolName: 'opendesign_verify',
        startedAt: now - 8_000,
        updatedAt: now,
      },
      messages: [
        { id: 'u1', role: 'user', text: 'Build an orbital dash game', createdAt: now - 10_000 },
        {
          id: 't-wf',
          role: 'tool',
          text: 'opendesign_catalog',
          createdAt: now - 9_000,
          toolEvent: {
            callId: 'c-wf',
            tool: 'opendesign_catalog',
            label: 'Read workflow guide',
            status: 'completed',
            category: 'mcp',
            domain: 'game',
            operation: 'workflows:get',
            readOnly: true,
            progressKey: 'catalog:workflows',
            inputPreview: JSON.stringify({ kind: 'workflows', action: 'get', id: 'game/start' }),
            startedAt: now - 9_000,
            finishedAt: now - 8_800,
          },
        },
        {
          id: 't-wait',
          role: 'tool',
          text: 'opendesign_job_read',
          createdAt: now - 7_000,
          toolEvent: {
            callId: 'c-wait',
            tool: 'opendesign_job_read',
            label: 'Waited for background jobs',
            status: 'running',
            category: 'mcp',
            domain: 'media',
            operation: 'wait_all',
            readOnly: true,
            progressKey: 'job_read:wait_all',
            inputPreview: JSON.stringify({ action: 'wait_all', jobIds: ['job-1'] }),
            startedAt: now - 7_000,
          },
        },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={runningChat}
            busy={true}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // opendesign_job_read(wait_all) must show media wait status instead of collapsing into prep checks.
    expect(container.textContent).toContain('Waiting for media generation…');

    // Running opendesign_verify(playtest) must display the progressive playtest label.
    const playtestRunningChat: SuperAgentChat = {
      ...runningChat,
      messages: [
        runningChat.messages[0]!,
        {
          id: 't-playtest',
          role: 'tool',
          text: 'opendesign_verify',
          createdAt: now - 4_000,
          toolEvent: {
            callId: 'c-playtest',
            tool: 'opendesign_verify',
            label: 'Playtested game in headless browser',
            status: 'running',
            category: 'mcp',
            domain: 'game',
            operation: 'playtest',
            readOnly: true,
            progressKey: 'verify:playtest',
            inputPreview: JSON.stringify({ studio: 'game', projectId: 'g1', verifier: 'playtest' }),
            startedAt: now - 4_000,
          },
        },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={playtestRunningChat}
            busy={true}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(container.textContent).toContain('Playtesting game…');

    // Completed Kernel v2 tune call must render the inline live tuning card in the turn.
    const tunedChat: SuperAgentChat = {
      ...runningChat,
      state: 'idle',
      turnActivity: undefined,
      messages: [
        runningChat.messages[0]!,
        {
          id: 't-tune',
          role: 'tool',
          text: 'opendesign_studio_action',
          createdAt: now - 2_000,
          toolEvent: {
            callId: 'c-tune',
            tool: 'opendesign_studio_action',
            label: 'Tuned game feel parameters',
            status: 'completed',
            category: 'mcp',
            domain: 'game',
            operation: 'tune:apply_draft',
            readOnly: false,
            progressKey: 'studio_action:tune',
            inputPreview: JSON.stringify({ studio: 'game', projectId: 'g1', action: 'tune', params: { patch: { gravity: 960 } } }),
            tuningCard: {
              id: 'tune:g1:c-tune',
              gameId: 'g1',
              artifactId: 'game:g1',
              action: 'apply_draft',
              focusIds: ['gravity'],
              previousValues: { gravity: 820 },
              targetValues: { gravity: 960 },
              note: 'Snappier fall',
              appliedAt: now - 1_500,
            },
            startedAt: now - 2_000,
            finishedAt: now - 1_500,
          },
        },
      ],
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={tunedChat}
            busy={false}
            sending={false}
            engineLabel="Codex"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onApprove={vi.fn()}
            onCopyText={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-tuning-cards')).toBeTruthy();
  });
});

describe('failed turn recovery cards', () => {
  function failedChat(errorCode: SuperAgentChat['errorCode'], error: string, turnLimitReached?: boolean): SuperAgentChat {
    const now = Date.now();
    return {
      id: 'chat-failed-turn',
      title: 'Space shooter',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      createdAt: now,
      updatedAt: now,
      messages: [{ id: 'u1', role: 'user', text: 'Make a space shooter', createdAt: now }],
      artifacts: [],
      approvals: [],
      turnChangedFiles: { u1: [
        { action: 'create', path: 'games/g1/index.html' },
        { action: 'create', path: 'games/g1/main.js' },
      ] },
      error,
      errorCode,
      ...(turnLimitReached ? { turnLimitReached } : {}),
    };
  }

  async function render(node: React.ReactNode) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<I18nProvider initialLocale="en">{node}</I18nProvider>);
    });
  }

  it('names the signed-out Agent, shows its sign-in command, and offers retry or a ready alternative', async () => {
    const onSignInAgent = vi.fn();
    const onSwitchAgent = vi.fn();
    const onRetryTurn = vi.fn();
    const onCopyText = vi.fn();
    const onContinue = vi.fn();
    await render(
      <ExecutionTimeline
        chat={failedChat('AUTH_ERROR', 'Agent authentication required. Sign in to the local Agent CLI and try again.')}
        busy={false}
        sending={false}
        engineLabel="Codex"
        agentRecovery={{ agentLabel: 'Codex', loginCommand: 'codex login', alternatives: [{ id: 'claude', label: 'Claude Code' }] }}
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={onCopyText}
        onApprove={vi.fn()}
        onContinue={onContinue}
        onSignInAgent={onSignInAgent}
        onSwitchAgent={onSwitchAgent}
        onRetryTurn={onRetryTurn}
      />,
    );
    const card = container!.querySelector('[data-recovery="auth"]')!;
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('Codex is not signed in');
    expect(card.querySelector('code')?.textContent).toBe('codex login');
    expect(container!.textContent).not.toContain('Conversation paused');

    await act(async () => (card.querySelector('.om-sa-recovery-copy') as HTMLButtonElement).click());
    expect(onCopyText).toHaveBeenCalledWith('codex login');
    const buttons = [...card.querySelectorAll('button')] as HTMLButtonElement[];
    await act(async () => buttons.find(b => b.textContent === 'Sign in to Codex')!.click());
    expect(onSignInAgent).toHaveBeenCalledTimes(1);
    await act(async () => buttons.find(b => b.textContent === 'Retry')!.click());
    expect(onRetryTurn).toHaveBeenCalledTimes(1);
    await act(async () => (card.querySelector('[data-switch-engine="claude"]') as HTMLButtonElement).click());
    expect(onSwitchAgent).toHaveBeenCalledWith('claude');
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('keeps saved work after a turn timeout and continues in the same conversation', async () => {
    const onContinue = vi.fn();
    await render(
      <ExecutionTimeline
        chat={failedChat('TIMEOUT', 'Agent session timed out. Existing projects and assets remain saved.', true)}
        busy={false}
        sending={false}
        engineLabel="Codex"
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
        onContinue={onContinue}
      />,
    );
    const card = container!.querySelector('[data-recovery="timeout"]')!;
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('This turn reached the 30-minute limit');
    expect(card.textContent).toContain('2 files changed');
    await act(async () => (card.querySelector('.om-sa-continue-btn') as HTMLButtonElement).click());
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('names the limit that stopped the turn when the server configures its own', async () => {
    await render(
      <ExecutionTimeline
        chat={{ ...failedChat('TIMEOUT', 'Agent session timed out. Existing projects and assets remain saved.', true), turnLimitMs: 60 * 60_000 }}
        busy={false}
        sending={false}
        engineLabel="Codex"
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
        onContinue={vi.fn()}
      />,
    );
    expect(container!.querySelector('[data-recovery="timeout"]')!.textContent).toContain('This turn reached the 60-minute limit');
  });

  it('keeps idle or request timeouts on the generic paused card', async () => {
    await render(
      <ExecutionTimeline
        chat={failedChat('TIMEOUT', 'OpenCode ACP "session/prompt" timed out (no activity)')}
        busy={false}
        sending={false}
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
        onContinue={vi.fn()}
      />,
    );
    expect(container!.textContent).toContain('Conversation paused');
    expect(container!.querySelector('[data-recovery="timeout"]')).toBeNull();
  });

  it('uses singular wording for one changed file', async () => {
    const chat = failedChat('TIMEOUT', 'Agent session timed out. Existing projects and assets remain saved.', true);
    chat.turnChangedFiles = { u1: [{ action: 'create', path: 'games/g1/index.html' }] };
    await render(
      <ExecutionTimeline chat={chat} busy={false} sending={false} onOpenArtifactId={vi.fn()} onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} onContinue={vi.fn()} />,
    );
    expect(container!.textContent).toContain('1 file changed');
  });

  it('keeps the generic paused card for other failures', async () => {
    await render(
      <ExecutionTimeline
        chat={failedChat('TURN_FAILED', 'Unexpected internal glitch')}
        busy={false}
        sending={false}
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
        onContinue={vi.fn()}
      />,
    );
    expect(container!.textContent).toContain('Conversation paused');
    expect(container!.querySelector('[data-recovery]')).toBeNull();
  });

  it('translates Kernel v2 tool labels and dynamic sandbox file labels cleanly in zh-CN without mixed English', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-zh-kernel',
      title: '像素地牢',
      intent: 'coding',
      engine: 'pilot',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 20_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: '帮我做一个像素地牢游戏', createdAt: now - 19_000 },
        {
          id: 't-cap',
          role: 'tool',
          text: 'opendesign_capability_run',
          createdAt: now - 18_000,
          toolEvent: {
            callId: 'c-cap',
            tool: 'opendesign_capability_run',
            label: 'Ran multimodal capability',
            status: 'completed',
            category: 'mcp',
            durationMs: 1200,
            startedAt: now - 18_000,
            finishedAt: now - 16_800,
          },
        },
        {
          id: 't-wait',
          role: 'tool',
          text: 'opendesign_job_read',
          createdAt: now - 16_000,
          toolEvent: {
            callId: 'c-wait',
            tool: 'opendesign_job_read',
            label: 'Waited for background jobs',
            status: 'completed',
            category: 'mcp',
            durationMs: 2500,
            startedAt: now - 16_000,
            finishedAt: now - 13_500,
          },
        },
        {
          id: 't-write',
          role: 'tool',
          text: 'write',
          createdAt: now - 12_000,
          toolEvent: {
            callId: 'c-write',
            tool: 'write',
            label: 'Created config.js',
            status: 'completed',
            category: 'file_write',
            fileOp: { action: 'create', path: 'config.js' },
            durationMs: 120,
            startedAt: now - 12_000,
            finishedAt: now - 11_880,
          },
        },
        {
          id: 't-playtest',
          role: 'tool',
          text: 'opendesign_verify',
          createdAt: now - 10_000,
          toolEvent: {
            callId: 'c-playtest',
            tool: 'opendesign_verify',
            label: 'Playtested game in headless browser',
            status: 'completed',
            category: 'mcp',
            durationMs: 3100,
            startedAt: now - 10_000,
            finishedAt: now - 6_900,
          },
        },
        {
          id: 't-present',
          role: 'tool',
          text: 'opendesign_present',
          createdAt: now - 6_000,
          toolEvent: {
            callId: 'c-present',
            tool: 'opendesign_present',
            label: 'Prepared live preview',
            status: 'completed',
            category: 'mcp',
            durationMs: 90,
            startedAt: now - 6_000,
            finishedAt: now - 5_910,
          },
        },
        { id: 'a1', role: 'assistant', text: '游戏已经做好了。', createdAt: now - 1_000, status: 'completed' },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline
            chat={chat}
            busy={false}
            sending={false}
            engineLabel="Pilot"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const summaryBtn = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn');
    expect(summaryBtn).toBeTruthy();
    await act(async () => {
      summaryBtn!.click();
    });

    const text = container.textContent ?? '';
    expect(text).toContain('已调用多模态生成');
    expect(text).toContain('已等待后台任务完成');
    expect(text).toContain('已创建 config.js');
    expect(text).toContain('已在无头浏览器试玩测试游戏');
    expect(text).toContain('已准备实时预览');
    expect(text).not.toContain('Ran multimodal capability');
    expect(text).not.toContain('Waited for background jobs');
    expect(text).not.toContain('Playtested game in headless browser');
    expect(text).not.toContain('Prepared live preview');
    expect(text).not.toContain('Created config.js');
  });

  it('collapses consecutive sandbox file edits and commands into expandable groups and folds Pilot skill reads into prep', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-sandbox-groups',
      title: 'Space Runner',
      intent: 'coding',
      engine: 'pilot',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 25_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Build space runner', createdAt: now - 24_000 },
        {
          id: 't-skills',
          role: 'tool',
          text: 'list_skills',
          createdAt: now - 23_000,
          toolEvent: {
            callId: 'c-skills',
            tool: 'list_skills',
            label: 'Browsed skills',
            status: 'completed',
            category: 'mcp',
            durationMs: 40,
            startedAt: now - 23_000,
            finishedAt: now - 22_960,
          },
        },
        {
          id: 't-read-skill',
          role: 'tool',
          text: 'read_skill',
          createdAt: now - 22_000,
          toolEvent: {
            callId: 'c-read-skill',
            tool: 'read_skill',
            label: 'Read workflow guide',
            status: 'completed',
            category: 'mcp',
            durationMs: 60,
            startedAt: now - 22_000,
            finishedAt: now - 21_940,
          },
        },
        {
          id: 't-f1',
          role: 'tool',
          text: 'write',
          createdAt: now - 20_000,
          toolEvent: {
            callId: 'c-f1',
            tool: 'write',
            label: 'Created config.js',
            status: 'completed',
            category: 'file_write',
            fileOp: { action: 'create', path: 'config.js' },
            durationMs: 80,
            startedAt: now - 20_000,
            finishedAt: now - 19_920,
          },
        },
        {
          id: 't-f2',
          role: 'tool',
          text: 'edit',
          createdAt: now - 19_000,
          toolEvent: {
            callId: 'c-f2',
            tool: 'edit',
            label: 'Edited main.js',
            status: 'completed',
            category: 'file_edit',
            fileOp: { action: 'edit', path: 'main.js' },
            durationMs: 90,
            startedAt: now - 19_000,
            finishedAt: now - 18_910,
          },
        },
        {
          id: 't-f3',
          role: 'tool',
          text: 'edit',
          createdAt: now - 18_000,
          toolEvent: {
            callId: 'c-f3',
            tool: 'edit',
            label: 'Edited style.css',
            status: 'completed',
            category: 'file_edit',
            fileOp: { action: 'edit', path: 'style.css' },
            durationMs: 70,
            startedAt: now - 18_000,
            finishedAt: now - 17_930,
          },
        },
        {
          id: 't-cmd1',
          role: 'tool',
          text: 'bash',
          createdAt: now - 16_000,
          toolEvent: {
            callId: 'c-cmd1',
            tool: 'bash',
            label: 'Executed command',
            status: 'completed',
            category: 'command',
            command: 'node --check main.js',
            exitCode: 0,
            durationMs: 110,
            startedAt: now - 16_000,
            finishedAt: now - 15_890,
          },
        },
        {
          id: 't-cmd2',
          role: 'tool',
          text: 'bash',
          createdAt: now - 15_000,
          toolEvent: {
            callId: 'c-cmd2',
            tool: 'bash',
            label: 'Executed command',
            status: 'completed',
            category: 'command',
            command: 'npm test',
            exitCode: 0,
            durationMs: 240,
            startedAt: now - 15_000,
            finishedAt: now - 14_760,
          },
        },
        { id: 'a1', role: 'assistant', text: 'Done.', createdAt: now - 1_000, status: 'completed' },
      ],
    };

    await render(
      <ExecutionTimeline
        chat={chat}
        busy={false}
        sending={false}
        engineLabel="Pilot"
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
      />,
    );

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click();
    });

    const prepGroup = container!.querySelector<HTMLElement>('.om-sa-prep-group[data-group-kind="prep"]');
    const fileGroup = container!.querySelector<HTMLElement>('.om-sa-prep-group[data-group-kind="file_edits"]');
    const cmdGroup = container!.querySelector<HTMLElement>('.om-sa-prep-group[data-group-kind="commands"]');
    expect(prepGroup?.textContent).toContain('Reviewed workflow guides & project context');
    expect(prepGroup?.textContent).toContain('2 checks');
    expect(fileGroup?.textContent).toContain('Updated project files');
    expect(fileGroup?.textContent).toContain('3 files');
    expect(cmdGroup?.textContent).toContain('Ran workspace commands');
    expect(cmdGroup?.textContent).toContain('2 commands');

    // Individual sandbox file rows stay collapsed until clicked.
    expect(fileGroup?.textContent).not.toContain('Created config.js');
    await act(async () => {
      fileGroup!.querySelector<HTMLButtonElement>('.om-sa-prep-group-trigger')!.click();
    });
    expect(fileGroup?.textContent).toContain('Created config.js');
    expect(fileGroup?.textContent).toContain('Edited main.js');
    expect(fileGroup?.textContent).toContain('Edited style.css');

    // Individual commands stay collapsed until clicked.
    expect(cmdGroup?.textContent).not.toContain('Executed command');
    await act(async () => {
      cmdGroup!.querySelector<HTMLButtonElement>('.om-sa-prep-group-trigger')!.click();
    });
    expect(cmdGroup?.textContent).toContain('Executed command');
  });

  it('collapses duplicate versioned game-project cards within one turn while keeping per-turn snapshots', async () => {
    const t1 = 1_796_824_070_000;
    const t2 = t1 + 60_000;
    const chat: SuperAgentChat = {
      id: 'chat-dedupe-revisions',
      title: 'Fruit Stack',
      intent: 'game',
      engine: 'pilot',
      model: 'default',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: t1,
      updatedAt: t2 + 20_000,
      messages: [
        { id: 'u1', role: 'user', text: 'Make a tile stack game', createdAt: t1 },
        { id: 'a1', role: 'assistant', text: 'First build ready.', createdAt: t1 + 10_000, status: 'completed' },
        { id: 'u2', role: 'user', text: 'Make level 2 harder', createdAt: t2 },
        { id: 'a2', role: 'assistant', text: 'Updated level 2.', createdAt: t2 + 10_000, status: 'completed' },
      ],
      artifacts: [
        {
          id: 'game:old-proj@1',
          kind: 'game-project',
          projectId: 'old-proj',
          title: 'Fruit Stack',
          subtitle: 'casual · Game Studio',
          url: '/motion-api/games/old-proj/play/index.html?revision=1',
          buildPhase: 'building',
          playableRevision: '1',
          createdAt: t1 + 5_000,
          updatedAt: t1 + 5_000,
        },
        {
          id: 'game:old-proj@4',
          kind: 'game-project',
          projectId: 'old-proj',
          title: 'Fruit Stack',
          subtitle: 'casual · Game Studio',
          url: '/motion-api/games/old-proj/play/index.html?revision=4',
          buildPhase: 'ready',
          playableRevision: '4',
          createdAt: t1 + 12_000,
          updatedAt: t1 + 12_000,
          presentedAt: t1 + 12_000,
        },
        {
          id: 'game:new-proj@7',
          kind: 'game-project',
          projectId: 'new-proj',
          title: 'Fruit Stack',
          subtitle: 'casual · Game Studio',
          url: '/motion-api/games/new-proj/play/index.html?revision=7',
          buildPhase: 'ready',
          playableRevision: '7',
          createdAt: t1 + 12_500,
          updatedAt: t1 + 12_500,
          presentedAt: t1 + 12_500,
        },
        {
          id: 'game:new-proj@9',
          kind: 'game-project',
          projectId: 'new-proj',
          title: 'Fruit Stack',
          subtitle: 'casual · Game Studio',
          url: '/motion-api/games/new-proj/play/index.html?revision=9',
          buildPhase: 'ready',
          playableRevision: '9',
          createdAt: t2 + 12_000,
          updatedAt: t2 + 12_000,
          presentedAt: t2 + 12_000,
        },
      ],
      approvals: [],
    };

    const onOpenArtifactId = vi.fn();
    await render(
      <ExecutionTimeline
        chat={chat}
        busy={false}
        sending={false}
        onOpenArtifactId={onOpenArtifactId}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
      />,
    );

    const turns = container!.querySelectorAll('.om-sa-turn');
    expect(turns).toHaveLength(2);
    // Turn 1 collapses old-proj@1 + old-proj@4 into one card alongside new-proj@7 -> 2 cards, not 3.
    const turn1Cards = turns[0]!.querySelectorAll('.om-sa-deliverable-card');
    expect(turn1Cards).toHaveLength(2);
    // Turn 2 preserves its own new-proj@9 snapshot card.
    const turn2Cards = turns[1]!.querySelectorAll('.om-sa-deliverable-card');
    expect(turn2Cards).toHaveLength(1);

    await act(async () => {
      (turn1Cards[0]!.querySelector('button') as HTMLButtonElement).click();
    });
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:old-proj@4');
  });

  it('keeps unlabeled Pilot chats in creator digest mode and hides raw JSON or redundant Kernel v2 enum summaries (OPEND-6920)', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-pilot-digest-clean',
      title: 'Tile Match',
      engine: 'pilot',
      runtimeId: 'service:pilot',
      model: 'vela/claude-sonnet-4-5',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 15_000,
      updatedAt: now,
      turnActivity: { phase: 'thinking', startedAt: now - 15_000, updatedAt: now },
      messages: [
        { id: 'u1', role: 'user', text: 'Make a tile match puzzle', createdAt: now - 15_000 },
        {
          id: 'a1',
          role: 'assistant',
          text: 'I will build an original tile-matching game first.',
          phase: 'commentary',
          status: 'completed',
          createdAt: now - 14_000,
        },
        {
          id: 'tool:c1',
          role: 'tool',
          text: 'opendesign_project_write',
          createdAt: now - 12_000,
          toolEvent: {
            callId: 'c1',
            tool: 'opendesign_project_write',
            label: 'Created interactive game project',
            status: 'completed',
            category: 'mcp',
            summary: '{"ok":true,"projectId":"legacy-raw-json"}',
            startedAt: now - 12_000,
            finishedAt: now - 11_000,
            durationMs: 1_000,
          },
        },
        {
          id: 'tool:c2',
          role: 'tool',
          text: 'opendesign_project_write',
          createdAt: now - 10_000,
          toolEvent: {
            callId: 'c2',
            tool: 'opendesign_project_write',
            label: 'Updated game status',
            status: 'completed',
            category: 'mcp',
            summary: 'set_status',
            startedAt: now - 10_000,
            finishedAt: now - 9_500,
            durationMs: 500,
          },
        },
        {
          id: 'tool:c3',
          role: 'tool',
          text: 'generate_media',
          createdAt: now - 9_000,
          toolEvent: {
            callId: 'c3',
            tool: 'generate_media',
            label: 'Generated image',
            status: 'failed',
            category: 'media',
            summary: '[media_error:quota] Out of credit',
            startedAt: now - 9_000,
            finishedAt: now - 8_500,
            durationMs: 500,
          },
        },
      ],
      artifacts: [],
      approvals: [],
    };

    await render(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );

    // Even with intent undefined on an optimistic Pilot chat, creator digest stays collapsed and shows Thinking…
    expect(container!.querySelector('.om-sa-work-items')).toBeNull();
    const digest = container!.querySelector('.om-sa-live-digest');
    expect(digest).not.toBeNull();
    expect(digest!.textContent).toContain('已创建交互式游戏项目');
    expect(digest!.textContent).toContain('已更新游戏阶段状态');
    expect(digest!.textContent).toContain('正在思考…');

    // Expanding L2 hides legacy raw JSON and redundant Kernel v2 action summaries, while preserving bracketed errors
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click();
    });
    const expanded = container!.querySelector('.om-sa-work-items');
    expect(expanded).not.toBeNull();
    expect(expanded!.textContent).not.toContain('legacy-raw-json');
    expect(expanded!.textContent).not.toContain('set_status');
    expect(expanded!.textContent).toContain('[media_error:quota] Out of credit');
  });

  it('reuses the unified top_up GateActionCard for 402 / quota errors instead of generic paused card', async () => {
    const onContinue = vi.fn();
    const chat: SuperAgentChat = {
      id: 'chat-quota-402',
      title: 'Quota 402 test',
      state: 'failed',
      error: 'HTTP 402 quota_exceeded: free credits exhausted',
      errorCode: 'RATE_LIMITED',
      createdAt: 1,
      updatedAt: 2,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Create a launch video', createdAt: 1 },
      ],
    };

    await render(
      <ExecutionTimeline
        chat={chat}
        busy={false}
        sending={false}
        onContinue={onContinue}
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
      />,
    );

    const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="top_up"]');
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain('Credits required to continue');
    expect(card!.textContent).toMatch(/Upgrade · 60% OFF|More plans/); expect(card!.textContent).toContain('Top up credits');
    expect(container!.querySelector('.om-sa-error-card')).toBeNull();
  });

  it.each([false, true])('offers only retry for a temporary limit (alternative available: %s)', async hasFallback => {
    const onRecoverTurn = vi.fn();
    const chat: SuperAgentChat = {
      ...chatWithCards([]), state: 'failed', error: 'Upstream model rate_limited', errorCode: 'RATE_LIMITED',
      messages: [{ id: 'u1', role: 'user', text: 'Make a game', createdAt: 1 }],
    };
    await render(
      <ExecutionTimeline
        {...timelineCallbacks}
        chat={chat}
        busy={false}
        sending={false}
        fallbackCloudModel={hasFallback ? { id: 'vela/flash', label: 'Flash' } : undefined}
        onRecoverTurn={onRecoverTurn}
        onContinue={vi.fn()}
      />,
    );
    const card = container!.querySelector<HTMLElement>('.om-sa-error-card')!;
    expect(card.textContent).not.toMatch(/plan|quota|credits/i);
    const buttons = card.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.textContent).toBe('Retry');
    buttons[0]!.click();
    expect(onRecoverTurn).toHaveBeenCalledWith('retry');
  });
});

it('renders TV adaptation results in chat and defers to a native choice card when present', async () => {
  const chat = chatWithCards([]);
  chat.messages[1] = { ...chat.messages[1], text: 'Choose a direction for the sisters.' };
  chat.messages.splice(1, 0, {
    role: 'tool', text: 'Analysis', id: 'adapt', createdAt: Date.now(),
    toolEvent: {
      tool: 'opendesign_studio_action', label: 'Analyze', callId: 'adapt', status: 'completed', startedAt: Date.now(),
      outputPreview: JSON.stringify({
        studio: 'tv', action: 'adapt_drama', subAction: 'get', phase: 'analysis', status: 'succeeded',
        analysisId: 'a123', runId: 'r123',
        analysis: { id: 'a123', logline: 'One letter changes everything.', suggestions: [{ id: 's1', title: 'Mystery' }] },
      }),
    },
  });
  const onContinueTvWorkflow = vi.fn();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  async function render() {
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline {...timelineCallbacks} chat={{ ...chat, messages: [...chat.messages] }}
          busy={false} sending={false} onContinueTvWorkflow={onContinueTvWorkflow} />
      </I18nProvider>,
    ));
  }
  await render();
  expect(container.querySelector('.om-sa-tv-adaptation')?.textContent).toContain('One letter changes everything.');
  const assistantReply = container.querySelector('.om-sa-assistant-content')!;
  const adaptationCard = container.querySelector('.om-sa-tv-adaptation')!;
  expect(assistantReply.textContent).toContain('Choose a direction for the sisters.');
  expect(assistantReply.compareDocumentPosition(adaptationCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  container.querySelector<HTMLButtonElement>('.om-sa-tv-adaptation button')!.click();
  expect(onContinueTvWorkflow).toHaveBeenCalledWith('Draft a script using direction 1.', expect.stringContaining('"suggestionId":"s1"'));
  chat.messages[2] = {
    ...chat.messages[2],
    choiceCard: {
      id: 'c1', title: 'Which genre?', defaultActionLabel: 'Continue',
      groups: [{ id: 'genre', label: 'Genre', selectionMode: 'single', defaultOptionIds: ['s1'],
        options: [{ id: 's1', label: 'Mystery' }, { id: 's2', label: 'Comedy' }] }],
    },
  };
  await render();
  expect(container.textContent).toContain('Which genre?');
  expect(container.querySelector('.om-sa-tv-adaptation')?.textContent).toContain('One letter changes everything.');
  expect(container.querySelector('.om-sa-tv-adaptation button')).toBeNull();
});

it.each([false, true])('gates TV quote requests and keeps enabled quotes in their original turns (enabled: %s)', async enabled => {
  setCloudFeatureOverridesForTest({ opentvCloud: enabled });
  const chat = chatWithCards([]);
  const onContinue = vi.fn();
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
  chat.messages = [];
  for (const [i, name] of ['Character', 'Storyboard', 'Video'].entries()) {
    const createdAt = chat.createdAt + i * 10;
    const quote = {
      quoteId: String(i + 1).repeat(128), canvasId: 'canvas', batchId: 'stage-default', expectedRevision: String(i + 1),
      baselineCost: String(200 + i), retakeCap: '40', confirmed: i === 0,
      nodeId: name, pricedNodeIds: [name], pricedNodeLabels: { [name]: name }, totalCanvasNodeCount: 3,
    };
    chat.messages.push(
      { id: 'u' + i, role: 'user', text: 'Request ' + name, createdAt },
      { id: 't' + i, role: 'tool', text: 'Quote', createdAt: createdAt + 1, toolEvent: {
        tool: 'opendesign_studio_action', label: 'Quote', callId: 'q' + i, status: 'completed', startedAt: createdAt,
        outputPreview: JSON.stringify({ studio: 'tv', action: 'stage_produce', projectId: 'proj', dryRun: true, confirmationRequired: true, quote }),
      } },
      { id: 'a' + i, role: 'assistant', text: 'Review ' + name, createdAt: createdAt + 2 },
    );
  }
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root!.render(<I18nProvider initialLocale="en">
    <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} onContinueTvWorkflow={onContinue} />
  </I18nProvider>));
  const cards = [...container.querySelectorAll('.om-sa-tv-quote')];
  if (!enabled) {
    expect(cards).toHaveLength(0);
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/opentv/'))).toBe(false);
    return;
  }
  expect(cards.map(c => c.getAttribute('data-tv-quote-state'))).toEqual(['confirmed', 'history', 'ready']);
  expect(cards.slice(0, 2).every(c => !c.querySelector('[data-primary]'))).toBe(true);
  expect(cards[2].textContent).toContain('$0.02');
  expect(onContinue).not.toHaveBeenCalled();
  expect(fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([]);
});
