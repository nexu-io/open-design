// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SUPER_AGENT_API, findChoiceCardOriginTurn, summarizeSuperAgentChat, type SuperAgentChat, type SuperAgentChoiceCard } from '../../../shared/super-agent';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { ensureLocaleLoaded, translate } from '../i18n/messages';
import { ChoiceCard, type SuperAgentChoiceCardDraft } from './ChoiceCard';
import { ExecutionTimeline } from './ExecutionTimeline';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';
import { clearSuperAgentCache } from './superAgentClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 15));
  });
}

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearSuperAgentCache();
});

function makeChoiceCard(overrides: Partial<SuperAgentChoiceCard> = {}): SuperAgentChoiceCard {
  return {
    id: 'card-align-1',
    title: 'Pick your game direction',
    subtitle: 'Pre-selected defaults are ready to start immediately.',
    groups: [
      {
        id: 'loop',
        label: 'Core loop',
        selectionMode: 'single',
        options: [
          { id: 'waves', label: 'Arena waves', description: 'Fast escalating waves' },
          { id: 'explore', label: 'Dungeon crawl', description: 'Room-by-room exploration' },
        ],
        defaultOptionIds: ['waves'],
      },
      {
        id: 'extras',
        label: 'Features',
        selectionMode: 'multi',
        options: [
          { id: 'upgrades', label: 'Upgrade draft' },
          { id: 'bosses', label: 'Boss rounds' },
        ],
        defaultOptionIds: ['upgrades'],
      },
    ],
    defaultActionLabel: 'Start with defaults',
    ...overrides,
  };
}

describe('ChoiceCard', () => {
  it('renders ODUI controls with pre-selected defaults, omits retired concept art toggle even on legacy payloads, reports dirty draft, and prevents double-submit', async () => {
    let resolveSubmit!: (ok: boolean) => void;
    const onSubmit = vi.fn(
      () => new Promise<boolean>(resolve => { resolveSubmit = resolve; }),
    );
    const drafts: Array<SuperAgentChoiceCardDraft | null> = [];
    const card = makeChoiceCard({
      conceptArtOption: {
        enabled: true,
        defaultChecked: false,
        label: 'Generate 1 concept art anchor first',
      },
    });

    mount(
      <I18nProvider initialLocale="en">
        <ChoiceCard
          card={card}
          isLatestTurn={true}
          onSubmit={onSubmit}
          onDraftChange={draft => { drafts.push(draft); }}
        />
      </I18nProvider>,
    );
    await flush();

    // Every button must come from shared ODUI Button (zero raw native <button>).
    const buttons = [...container!.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    for (const btn of buttons) {
      expect(btn.getAttribute('data-odui-component')).toBe('button');
    }

    // Retired concept art switch must never render.
    expect(container!.querySelector('[data-choice-concept-art="true"]')).toBeNull();

    // Pre-selected defaults are active on mount and draft starts clean.
    const wavesBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="waves"]')!;
    const exploreBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    const bossesBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="bosses"]')!;
    expect(wavesBtn.getAttribute('aria-checked')).toBe('true');
    expect(exploreBtn.getAttribute('aria-checked')).toBe('false');
    expect(drafts.at(-1)?.isDirty).toBe(false);

    // Clean resting state: single primary CTA ("Start with defaults"), zero reset button.
    expect(container!.querySelector('[data-choice-action="reset"]')).toBeNull();
    expect(container!.querySelector('[data-choice-action="defaults"]')?.textContent).toContain('Start with defaults');

    // Change single-select and add multi-select option.
    await act(async () => {
      exploreBtn.click();
      bossesBtn.click();
    });
    expect(exploreBtn.getAttribute('aria-checked')).toBe('true');
    expect(wavesBtn.getAttribute('aria-checked')).toBe('false');
    expect(bossesBtn.getAttribute('aria-checked')).toBe('true');
    expect(container!.querySelector('[data-choice-action="reset"]')).toBeTruthy();
    expect(drafts.at(-1)).toMatchObject({
      isDirty: true,
      selections: { loop: ['explore'], extras: ['upgrades', 'bosses'] },
    });

    // Rapid double-click on "Confirm & start" MUST submit strictly once.
    const confirmBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="confirm"]')!;
    await act(async () => {
      confirmBtn.click();
      confirmBtn.click();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const callArg = onSubmit.mock.calls[0][0];
    expect(callArg.response).toEqual({
      cardId: 'card-align-1',
      selections: { loop: ['explore'], extras: ['upgrades', 'bosses'] },
      generateConceptArt: false,
      usedDefaults: false,
    });
    expect(callArg.text).toContain('Dungeon crawl');
    expect(callArg.text).toContain('Boss rounds');
    expect(callArg.text).not.toContain('concept art');

    // Resolve submission -> transitions into compact resolved state with zero submit buttons and clears draft.
    await act(async () => {
      resolveSubmit(true);
    });
    await flush();

    const resolved = container!.querySelector('[data-choice-card-resolved="true"]')!;
    expect(resolved).toBeTruthy();
    expect(resolved.textContent).toContain('Direction confirmed');
    expect(resolved.textContent).toContain('Dungeon crawl');
    expect(container!.querySelector('[data-choice-action="confirm"]')).toBeNull();
    expect(drafts.at(-1)).toBeNull();
  });

  it('supports resetting edits back to defaults and 1-click default submit', async () => {
    const onSubmit = vi.fn(async () => true);
    const card = makeChoiceCard();

    mount(
      <I18nProvider initialLocale="en">
        <ChoiceCard card={card} isLatestTurn={true} onSubmit={onSubmit} />
      </I18nProvider>,
    );
    await flush();

    // Edit an option -> quiet Reset appears and primary switches to Confirm; clicking Reset restores defaults cleanly.
    const exploreBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => {
      exploreBtn.click();
    });
    const resetBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="reset"]')!;
    expect(resetBtn).toBeTruthy();
    expect(container!.querySelector('[data-choice-action="confirm"]')).toBeTruthy();

    await act(async () => {
      resetBtn.click();
    });
    expect(container!.querySelector('[data-choice-action="reset"]')).toBeNull();
    const defaultsBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="defaults"]')!;
    await act(async () => {
      defaultsBtn.click();
    });
    await flush();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].response).toEqual({
      cardId: 'card-align-1',
      selections: { loop: ['waves'], extras: ['upgrades'] },
      generateConceptArt: false,
      usedDefaults: true,
    });
    expect(container!.querySelector('[data-choice-card-resolved="true"]')?.textContent).toContain('Started with defaults');
  });

  it('localizes labels in zh-CN and renders superseded state on older turns without submit controls', async () => {
    const card = makeChoiceCard();
    mount(
      <I18nProvider initialLocale="zh-CN">
        <div>
          <ChoiceCard card={card} isLatestTurn={true} onSubmit={vi.fn(async () => true)} />
          <ChoiceCard card={{ ...card, id: 'card-old' }} isLatestTurn={false} onSubmit={vi.fn(async () => true)} />
        </div>
      </I18nProvider>,
    );
    await flush();

    const active = container!.querySelector('[data-choice-card-active="true"]')!;
    expect(active.textContent).toContain('按默认开始');

    // Editing reveals localized Reset and switches primary CTA to Confirm.
    const exploreBtn = active.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => {
      exploreBtn.click();
    });
    expect(active.textContent).toContain('确认并开始');
    expect(active.textContent).toContain('恢复默认');

    const superseded = container!.querySelector('[data-superseded="true"]')!;
    expect(superseded).toBeTruthy();
    expect(superseded.textContent).toContain('已跳过 — 已在对话中继续');
    expect(superseded.querySelector('button')).toBeNull();
  });

  it('renders ChoiceCard inside ExecutionTimeline at the bottom of the Turn 1 assistant message', async () => {
    const now = Date.now();
    const onSubmitChoiceCard = vi.fn(async () => true);
    const chat: SuperAgentChat = {
      id: 'chat-align-1',
      title: 'Cat cafe',
      engine: 'codex',
      permissionMode: 'auto',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Make a cozy cat cafe game',
          createdAt: now,
          interactionTrack: 'creative-align',
          supportsChoiceCard: true,
        },
        {
          id: 'a1',
          role: 'assistant',
          text: 'Pick a quick direction before I build:',
          status: 'completed',
          createdAt: now + 10,
          choiceCard: makeChoiceCard(),
        },
      ],
    };

    mount(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onSubmitChoiceCard={onSubmitChoiceCard}
        />
      </I18nProvider>,
    );
    await flush();

    const assistantArticle = container!.querySelector('article[data-role="assistant"]')!;
    expect(assistantArticle).toBeTruthy();
    expect(assistantArticle.textContent).toContain('Pick a quick direction before I build:');
    const activeCard = assistantArticle.querySelector('[data-choice-card-active="true"]')!;
    expect(activeCard).toBeTruthy();

    const primaryBtn = activeCard.querySelector<HTMLButtonElement>('[data-choice-action="defaults"]')!;
    await act(async () => {
      primaryBtn.click();
    });
    await flush();

    expect(onSubmitChoiceCard).toHaveBeenCalledTimes(1);
    expect(onSubmitChoiceCard.mock.calls[0][0].response.cardId).toBe('card-align-1');
  });

  it('strips streaming partial choice-card fences and renders the streaming placeholder while a Choice Card streams', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-streaming-fence',
      title: 'Lantern glider',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      state: 'running',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Make a lantern glider exploration game',
          createdAt: now,
          interactionTrack: 'creative-align',
          supportsChoiceCard: true,
        },
        {
          id: 'c1',
          role: 'assistant',
          phase: 'commentary',
          status: 'streaming',
          text: 'Preparing your options:\n\n```opendesign-choice-card\n{"id":"leak","title":"Hidden',
          createdAt: now + 5,
        },
        {
          id: 't1',
          role: 'tool',
          text: 'inspect',
          status: 'completed',
          createdAt: now + 10,
          toolEvent: { name: 'opendesign_project_read', status: 'completed' },
        },
        {
          id: 'c2',
          role: 'assistant',
          phase: 'commentary',
          status: 'streaming',
          text: 'Almost ready:\n\n```opendesign-choice',
          choiceCardStreaming: true,
          createdAt: now + 15,
        },
      ],
    };

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={true}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();

    const textContent = container!.textContent ?? '';
    expect(textContent).toContain('Preparing your options:');
    expect(textContent).toContain('Almost ready:');
    expect(textContent).not.toContain('opendesign-choice');
    expect(textContent).not.toContain('"leak"');
    expect(textContent).not.toContain('Hidden');
    const streamingPlaceholder = container!.querySelector('[data-choice-card-streaming="true"]');
    expect(streamingPlaceholder).toBeTruthy();
    expect(streamingPlaceholder?.textContent).toContain('正在整理方向选项…');
  });

  it('preserves originating Turn 1 Studio mode, contextTags, and hiddenInstructions on card submit AND merges dirty card choices when user types in bottom composer', async () => {
    const now = Date.now();
    const chatId = 'chat-choice-mode-preserve';
    const turn1Tags = [
      { kind: 'mode' as const, label: 'Game Studio', tone: 'game' as const },
      { kind: 'param' as const, label: 'Portrait 9:16' },
    ];
    const turn1Chat: SuperAgentChat = {
      id: chatId,
      title: 'Cat cafe',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Make a cozy cat cafe game',
          createdAt: now,
          mode: 'game',
          contextTags: turn1Tags,
          hiddenInstructions: 'Orientation preference: portrait 9:16',
          interactionTrack: 'creative-align',
          supportsChoiceCard: true,
        },
        {
          id: 'a1',
          role: 'assistant',
          text: 'Pick a quick direction before I build:',
          status: 'completed',
          createdAt: now + 10,
          choiceCard: makeChoiceCard(),
        },
      ],
    };

    const capturedTurnPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
        return json({ conversations: [summarizeSuperAgentChat(turn1Chat)] });
      }
      if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
        return json({ conversation: turn1Chat });
      }
      if (url === `${SUPER_AGENT_API}/chats/${chatId}/turn` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        capturedTurnPayloads.push(body);
        return json({ conversation: { ...turn1Chat, state: 'running', interactionTrack: 'direct', supportsChoiceCard: false } });
      }
      if (url.includes('/settings/agents') || url.includes(`${SUPER_AGENT_API}/agents`)) {
        return json({
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }],
        });
      }
      if (url.includes('/agent-runtimes')) {
        return json({
          localDirectAvailable: true,
          defaultRuntimeId: 'local:direct',
          runtimes: [{ id: 'local:direct', kind: 'local-direct', label: 'This computer', status: 'online', runnableAgentIds: ['codex'] }],
        });
      }
      if (url.includes(`${SUPER_AGENT_API}/resources`)) {
        return json({ counts: { projects: 0, assets: 0, games: 0, designs: 0, brandKits: 0 } });
      }
      if (url.includes(`${SUPER_AGENT_API}/preferences`)) {
        return json({ preferences: {} });
      }
      return json({});
    }));

    mount(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();
    await flush();

    const activeCard = container!.querySelector('[data-choice-card-active="true"]');
    expect(activeCard).toBeTruthy();

    // User tweaks an option on the Choice Card, then types an extra note in the bottom composer and sends.
    const exploreBtn = activeCard!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => {
      exploreBtn.click();
    });
    await flush();

    const editor = container!.querySelector<HTMLElement>('.om-sa-composer .om-sa-composer-editor')!;
    expect(editor).toBeTruthy();
    await act(async () => {
      editor.focus();
      await Promise.resolve();
      const doc = editor.ownerDocument;
      const sel = doc.getSelection();
      if (sel) {
        const p = editor.querySelector('p:last-of-type') ?? editor;
        const range = doc.createRange();
        range.setStart(p, p.childNodes.length);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        doc.dispatchEvent(new Event('selectionchange'));
      }
      editor.dispatchEvent(new InputEvent('input', {
        inputType: 'insertText',
        data: 'Add mobile touch controls too',
        bubbles: true,
      }));
      await Promise.resolve();
    });
    await flush();

    const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-send-btn')!;
    expect(sendBtn).toBeTruthy();
    expect(sendBtn.disabled).toBe(false);
    await act(async () => {
      sendBtn.click();
    });
    await flush();

    expect(capturedTurnPayloads).toHaveLength(1);
    expect(capturedTurnPayloads[0]).toMatchObject({
      mode: 'game',
      contextTags: turn1Tags,
      hiddenInstructions: 'Orientation preference: portrait 9:16',
      interactionTrack: 'direct',
      supportsChoiceCard: false,
      choiceCardResponse: {
        cardId: 'card-align-1',
        selections: { loop: ['explore'], extras: ['upgrades'] },
        generateConceptArt: false,
        usedDefaults: false,
      },
    });
    expect(String(capturedTurnPayloads[0].text)).toContain('Add mobile touch controls too');
    expect(String(capturedTurnPayloads[0].text)).toContain('Dungeon crawl');
  });

  it('does NOT attach choiceCardResponse when user skips an untouched Choice Card and sends a fresh prompt from the bottom composer', async () => {
    const now = Date.now();
    const chatId = 'chat-choice-skip-untouched';
    const turn1Chat: SuperAgentChat = {
      id: chatId,
      title: 'Cat cafe',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Make a cozy cat cafe game',
          createdAt: now,
          mode: 'game',
          interactionTrack: 'creative-align',
          supportsChoiceCard: true,
        },
        {
          id: 'a1',
          role: 'assistant',
          text: 'Pick a quick direction before I build:',
          status: 'completed',
          createdAt: now + 10,
          choiceCard: makeChoiceCard(),
        },
      ],
    };

    const capturedTurnPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
        return json({ conversations: [summarizeSuperAgentChat(turn1Chat)] });
      }
      if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
        return json({ conversation: turn1Chat });
      }
      if (url === `${SUPER_AGENT_API}/chats/${chatId}/turn` && init?.method === 'POST') {
        capturedTurnPayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        return json({ conversation: { ...turn1Chat, state: 'running', interactionTrack: 'direct', supportsChoiceCard: false } });
      }
      if (url.includes('/settings/agents')) {
        return json({
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }],
        });
      }
      if (url.includes('/agent-runtimes')) {
        return json({
          localDirectAvailable: true,
          defaultRuntimeId: 'local:direct',
          runtimes: [{ id: 'local:direct', kind: 'local-direct', label: 'This computer', status: 'online', runnableAgentIds: ['codex'] }],
        });
      }
      if (url.includes(`${SUPER_AGENT_API}/resources`)) {
        return json({ counts: { projects: 0, assets: 0, games: 0, designs: 0, brandKits: 0 } });
      }
      if (url.includes(`${SUPER_AGENT_API}/preferences`)) {
        return json({ preferences: {} });
      }
      return json({});
    }));

    mount(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();
    await flush();

    // Do NOT click any option on the card; type a completely different prompt in the bottom composer.
    const editor = container!.querySelector<HTMLElement>('.om-sa-composer .om-sa-composer-editor')!;
    await act(async () => {
      editor.focus();
      await Promise.resolve();
      const doc = editor.ownerDocument;
      const sel = doc.getSelection();
      if (sel) {
        const p = editor.querySelector('p:last-of-type') ?? editor;
        const range = doc.createRange();
        range.setStart(p, p.childNodes.length);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        doc.dispatchEvent(new Event('selectionchange'));
      }
      editor.dispatchEvent(new InputEvent('input', {
        inputType: 'insertText',
        data: 'Actually make a minimalist Tetris clone instead',
        bubbles: true,
      }));
      await Promise.resolve();
    });
    await flush();

    const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => {
      sendBtn.click();
    });
    await flush();

    expect(capturedTurnPayloads).toHaveLength(1);
    expect(capturedTurnPayloads[0].choiceCardResponse).toBeUndefined();
    expect(capturedTurnPayloads[0].text).toBe('Actually make a minimalist Tetris clone instead');
  });

  it('clears a dirty Choice Card draft and refuses to merge it once a newer turn supersedes the card', async () => {
    const now = Date.now();
    const card = makeChoiceCard();
    const turn1Messages: SuperAgentChat['messages'] = [
      {
        id: 'msg-u1',
        role: 'user',
        text: 'Make a game',
        mode: 'game',
        createdAt: now,
      },
      {
        id: 'msg-a1',
        role: 'assistant',
        text: 'Pick a direction:',
        status: 'completed',
        createdAt: now + 10,
        choiceCard: card,
      },
    ];
    const supersededMessages: SuperAgentChat['messages'] = [
      ...turn1Messages,
      {
        id: 'msg-u2',
        role: 'user',
        text: 'External API turn',
        createdAt: now + 20,
      },
      {
        id: 'msg-a2',
        role: 'assistant',
        text: 'Working on external turn.',
        status: 'completed',
        createdAt: now + 30,
      },
    ];

    const drafts: Array<SuperAgentChoiceCardDraft | null> = [];
    const baseChat: SuperAgentChat = {
      id: 'chat-superseded-card',
      title: 'Superseded card test',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: turn1Messages,
    };

    expect(findChoiceCardOriginTurn(turn1Messages, card.id).isLatestTurn).toBe(true);
    expect(findChoiceCardOriginTurn(supersededMessages, card.id).isLatestTurn).toBe(false);

    const onSubmitChoiceCard = vi.fn(async () => true);
    mount(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={baseChat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onSubmitChoiceCard={onSubmitChoiceCard}
          onChoiceCardDraftChange={draft => { drafts.push(draft); }}
        />
      </I18nProvider>,
    );
    await flush();

    // Dirty the card on Turn 1.
    const exploreBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => {
      exploreBtn.click();
    });
    expect(drafts.at(-1)?.isDirty).toBe(true);

    // An external turn arrives so Turn 1 is no longer the latest turn; ChoiceCard must clear the draft.
    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline
            chat={{ ...baseChat, messages: supersededMessages }}
            busy={false}
            sending={false}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onSubmitChoiceCard={onSubmitChoiceCard}
            onChoiceCardDraftChange={draft => { drafts.push(draft); }}
          />
        </I18nProvider>,
      );
    });
    await flush();
    expect(drafts.at(-1)).toBeNull();
  });

  it('keeps a commentary-phase Choice Card visible even when the turn also has a final_answer message', async () => {
    const now = Date.now();
    const card = makeChoiceCard();
    const chat: SuperAgentChat = {
      id: 'chat-commentary-card',
      title: 'Commentary card visibility',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Make a game', createdAt: now, interactionTrack: 'creative-align', supportsChoiceCard: true },
        { id: 'a1', role: 'assistant', text: 'Pick your direction:', phase: 'commentary', status: 'completed', createdAt: now + 10, choiceCard: card },
        { id: 'a2', role: 'assistant', text: 'Ready whenever you are.', phase: 'final_answer', status: 'completed', createdAt: now + 20 },
      ],
    };

    mount(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onSubmitChoiceCard={vi.fn(async () => true)}
        />
      </I18nProvider>,
    );
    await flush();

    const activeCard = container!.querySelector('[data-choice-card-active="true"]');
    expect(activeCard).toBeTruthy();
    expect(activeCard?.getAttribute('data-choice-card-id')).toBe(card.id);
  });

  it('restores a dirty Choice Card draft after a failed card submit so a later composer send still merges it', async () => {
    const chatId = '22222222-2222-4222-8222-222222222299';
    const now = Date.now();
    const turn1Chat: SuperAgentChat = {
      id: chatId,
      title: 'Retry dirty draft',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      messages: [
        { id: 'u1', role: 'user', text: 'Make a game', mode: 'game', createdAt: now, interactionTrack: 'creative-align', supportsChoiceCard: true },
        { id: 'a1', role: 'assistant', text: 'Pick a direction:', status: 'completed', createdAt: now + 10, choiceCard: makeChoiceCard() },
      ],
    };

    const capturedTurnPayloads: Array<Record<string, unknown>> = [];
    let attempt = 0;
    vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
        return json({ conversations: [summarizeSuperAgentChat(turn1Chat)] });
      }
      if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
        return json({ conversation: turn1Chat });
      }
      if (url === `${SUPER_AGENT_API}/chats/${chatId}/turn` && init?.method === 'POST') {
        attempt += 1;
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        capturedTurnPayloads.push(body);
        if (attempt === 1) return json({ error: 'Temporary failure' }, 500);
        return json({ conversation: { ...turn1Chat, state: 'running', interactionTrack: 'direct', supportsChoiceCard: false } });
      }
      if (url.includes('/settings/agents') || url.includes(`${SUPER_AGENT_API}/agents`)) {
        return json({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
      }
      if (url.includes('/agent-runtimes')) {
        return json({ localDirectAvailable: true, defaultRuntimeId: 'local:direct', runtimes: [{ id: 'local:direct', kind: 'local-direct', label: 'This computer', status: 'online', runnableAgentIds: ['codex'] }] });
      }
      if (url.includes(`${SUPER_AGENT_API}/resources`)) return json({ counts: { projects: 0, assets: 0, games: 0, designs: 0, brandKits: 0 } });
      if (url.includes(`${SUPER_AGENT_API}/preferences`)) return json({ preferences: {} });
      return json({});
    }));

    mount(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();
    await flush();

    // Dirty the card and click Confirm & start -> first POST /turn fails with 500.
    const exploreBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => { exploreBtn.click(); });
    const confirmBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="confirm"]')!;
    await act(async () => { confirmBtn.click(); });
    await flush();
    expect(capturedTurnPayloads).toHaveLength(1);

    // User types extra instructions in the bottom composer and sends -> dirty card choices must STILL be merged.
    const editor = container!.querySelector<HTMLElement>('.om-sa-composer .om-sa-composer-editor')!;
    await act(async () => {
      editor.focus();
      await Promise.resolve();
      const doc = editor.ownerDocument;
      const sel = doc.getSelection();
      if (sel) {
        const p = editor.querySelector('p:last-of-type') ?? editor;
        const range = doc.createRange();
        range.setStart(p, p.childNodes.length);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        doc.dispatchEvent(new Event('selectionchange'));
      }
      editor.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'Keep it cozy and bright', bubbles: true }));
      await Promise.resolve();
    });
    await flush();

    const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => { sendBtn.click(); });
    await flush();

    expect(capturedTurnPayloads).toHaveLength(2);
    expect(capturedTurnPayloads[1].choiceCardResponse).toEqual({
      cardId: 'card-align-1',
      selections: { loop: ['explore'], extras: ['upgrades'] },
      generateConceptArt: false,
      usedDefaults: false,
    });
    expect(String(capturedTurnPayloads[1].text)).toContain('Keep it cozy and bright');
    expect(String(capturedTurnPayloads[1].text)).toContain('Dungeon crawl');
  });

  it('does not override shared super-agent Reset to defaults translations in choice-card-ui.json', async () => {
    await ensureLocaleLoaded('de');
    expect(translate('de', 'Reset to defaults')).toBe('Auf Standard zurücksetzen');
  });
});
