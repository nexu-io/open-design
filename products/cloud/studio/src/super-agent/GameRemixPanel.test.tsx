// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { claimAgentEdit, getRemixState, resetGameSkinsForTest, startAgentEdit } from '../motion/game/gameSkins';
import { remixTemplateFor } from '../motion/game/gameSkinTemplates';

vi.mock('../motion/game/gameTracking', () => ({ reportGameRemixClick: vi.fn(), reportGameRemixShown: vi.fn(), reportGameRemixResult: vi.fn() }));
// The drawing service: what stands in the way, and what one drawing returns.
const draw = vi.hoisted(() => ({
  setup: { account: 'sign-in' as 'sign-in' | 'upgrade' | undefined, model: { id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare', mode: 'text-to-image' } as unknown },
  plan: 'free',
  result: Promise.resolve({ hero: 'data:image/png;base64,HERO', model: 'account:gpt-image-2.6-flare', jobId: 'job-1', durationMs: 31000 }) as Promise<unknown>,
  prompts: [] as string[],
}));
vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ state: 'signed-in', plan: draw.plan })) }));
vi.mock('../motion/game/heroDrawing', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/game/heroDrawing')>()),
  heroDrawSetup: vi.fn(async () => draw.setup),
  drawHero: vi.fn(async (_model: unknown, prompt: string, options: { signal?: AbortSignal }) => {
    draw.prompts.push(prompt);
    return new Promise((resolve, reject) => {
      options.signal?.addEventListener('abort', async () => reject(new (await import('../motion/game/heroDrawing')).HeroDrawError('cancelled')));
      void draw.result.then(resolve, reject);
    });
  }),
}));
// The Super Agent's own card is covered by its own tests; here it only needs to show which card was asked for.
type MockCardProps = {
  card: { kind: string; entry: string };
  onResume?: (card: unknown, account: { key: string }) => void;
  onOpenSettings?: (card: unknown, target: 'account' | 'api_key') => void;
};
vi.mock('./AccountHandoffCard', () => ({
  AccountHandoffCard: ({ card, onResume, onOpenSettings }: MockCardProps) => (
    <>
      <button data-testid="handoff-card" data-kind={card.kind} data-entry={card.entry} onClick={() => onResume?.(card, { key: 'k' })}>handoff</button>
      <button data-testid="handoff-key" onClick={() => onOpenSettings?.(card, 'api_key')}>key</button>
    </>
  ),
}));
// The Super Agent's top-up card (opens the balance dialog) is covered with ExecutionTimeline.
vi.mock('./ExecutionTimeline', () => ({
  GateActionCard: ({ card, onResume }: MockCardProps) => (
    <button data-testid="gate-action-card" data-kind={card.kind} data-entry={card.entry} onClick={() => onResume?.(card, { key: 'k' })}>top up</button>
  ),
}));
const { GameRemixPanel, GameSkinStrip } = await import('./GameRemixPanel');
const { GameRemixChatNote } = await import('./GameRemixChatNote');
type Props = import('./GameRemixPanel').GameRemixPanelProps;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goldMiner = remixTemplateFor('gold-miner')!;
const base: Props = {
  mode: 'trial', game: null, gameId: 'gold-miner', title: 'Gold Miner', template: goldMiner,
  selection: { skinId: 'original', params: {} }, onChangeSelection: () => {},
};
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const show = (props: Partial<Props>) => act(() => root.render(<I18nProvider initialLocale="en"><GameRemixPanel {...base} {...props} /></I18nProvider>));
// The AI hero popover renders in a portal, so look in the whole document.
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = (el: Element | null) => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

describe('GameRemixPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ available: false })));
    sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  it('switches the look on one click and keeps a single make-it-mine button', () => {
    const onChangeSelection = vi.fn();
    const onMakeMine = vi.fn();
    show({ onChangeSelection, onMakeMine });
    click(container.querySelector('.om-remix-skin[data-skin="sea"]'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'sea', params: {} });
    expect(container.querySelector<HTMLImageElement>('.om-remix-skin[data-skin="sea"] img')!.getAttribute('src')).toBe('/motion-api/games/gold-miner/play/themes/sea.webp');
    click(q('remix-make-mine'));
    expect(onMakeMine).toHaveBeenCalledTimes(1);
  });

  it('shows one design-system slider per declared number and puts the defaults back in one click', () => {
    const onChangeSelection = vi.fn();
    show({ selection: { skinId: 'original', params: { time: 90 } }, onChangeSelection });
    expect(container.querySelectorAll('.om-remix-param [data-odui-component="slider"]')).toHaveLength(6);
    expect(container.querySelector('[data-param="time"] output')!.textContent).toBe('90 s');
    expect(container.querySelector('[data-param="time"]')!.hasAttribute('data-changed')).toBe(true);
    expect(container.querySelector('[data-param="goal"] output')!.textContent).toBe('×1.0');
    click(q('remix-reset-params'));
    expect(onChangeSelection).toHaveBeenLastCalledWith({ skinId: 'original', params: {} });
  });

  it('names the hero section after what the game lets the player replace', () => {
    show({});
    expect(q('remix-hero')!.querySelector('header')!.textContent).toBe('Put your own hero in');
    show({ template: { ...goldMiner, heroNoun: 'block' } });
    expect(q('remix-hero')!.querySelector('header')!.textContent).toBe('Put your own block in');
    expect(q('remix-hero')!.querySelector('.om-remix-hint')!.textContent).toContain('Tap a block');
  });

  it('swaps in a ready-made hero at once and keeps the rest of the pick', () => {
    const onChangeSelection = vi.fn();
    show({ selection: { skinId: 'sea', params: { time: 90 } }, onChangeSelection });
    const heroes = [...container.querySelectorAll<HTMLElement>('.om-remix-hero[data-kind]')].map(el => el.dataset.hero);
    expect(heroes).toEqual(['default', 'h2', 'h3']);
    click(container.querySelector('.om-remix-hero[data-hero="h2"]'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'sea', params: { time: 90 }, hero: 'heroes/h2.png' });
    show({ selection: { skinId: 'sea', params: { time: 90 }, hero: 'heroes/h2.png' }, onChangeSelection });
    click(container.querySelector('.om-remix-hero[data-hero="default"]'));
    expect(onChangeSelection).toHaveBeenLastCalledWith({ skinId: 'sea', params: { time: 90 } });
  });

  const askForHero = async () => {
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    click(all('remix-hero-example')[1]);
    await act(async () => { q('remix-hero-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
  };

  const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

  it('shows the Super Agent sign-in card before drawing, keeps the description, and draws once it resumes', async () => {
    draw.setup.account = 'sign-in';
    const onChangeSelection = vi.fn();
    show({ onChangeSelection });
    await askForHero();
    expect(q('handoff-card')!.dataset.kind).toBe('sign_in');
    expect(q('handoff-card')!.dataset.entry).toBe('agent_media_signed_out');
    expect(q('remix-hero-gate')!.textContent).toContain('A robot miner with a glowing helmet');
    draw.setup.account = undefined;
    click(q('handoff-card'));
    await flush();
    expect(draw.prompts.at(-1)).toContain('A robot miner with a glowing helmet');
    expect(draw.prompts.at(-1)).toContain('Side view facing right');
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: {}, hero: 'data:image/png;base64,HERO' });
    expect(getRemixState().heroLibrary['gold-miner'].map(item => item.kind)).toEqual(['ai']);
    expect(q('remix-hero-drawn')).toBeTruthy();
    expect(container.contains(q('remix-hero-drawn'))).toBe(true);
  });

  it('opens drawing as a popover; closing it keeps the description and lets the drawing finish in the panel', { timeout: 10000 }, async () => {
    draw.setup.account = undefined;
    let finish!: (value: unknown) => void;
    draw.result = new Promise(resolve => { finish = resolve; });
    const onChangeSelection = vi.fn();
    show({ onChangeSelection });
    expect(container.querySelector('[data-testid="remix-hero-ai-panel"]')).toBeNull();
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    const panel = q('remix-hero-ai-panel')!;
    expect(container.contains(panel)).toBe(false);
    click(all('remix-hero-example')[2]);
    click(q('remix-hero-ai-close'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    expect((q('remix-hero-prompt') as HTMLInputElement).value).toBe('A panda in a hot-air balloon');
    await act(async () => { q('remix-hero-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(q('remix-hero-drawing')).toBeTruthy();
    // The popover closes by itself a few seconds after the drawing starts.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 3400)); });
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
    expect(q('remix-hero-drawing-inline')).toBeTruthy();
    finish({ hero: 'data:image/png;base64,PANDA', model: 'account:gpt-image-2.6-flare', jobId: 'job-2', durationMs: 28000 });
    await flush();
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: {}, hero: 'data:image/png;base64,PANDA' });
    expect(getRemixState().heroLibrary['gold-miner'].map(item => item.kind)).toEqual(['ai']);
    expect(container.contains(q('remix-hero-drawn'))).toBe(true);
  });

  it('shows the upgrade card for a plan without AI media, with a way to carry on without drawing', async () => {
    draw.setup.account = 'upgrade';
    show({});
    await askForHero();
    expect(q('handoff-card')!.dataset.kind).toBe('upgrade_free');
    click(q('remix-hero-keep-current'));
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('says when a drawing fails, and goes quiet when the player stops it', async () => {
    draw.setup.account = undefined;
    draw.result = Promise.reject(new Error('provider error'));
    draw.result.catch(() => undefined);
    show({});
    await askForHero();
    await flush();
    expect(q('remix-hero-failed')!.textContent).toContain('Could not draw this hero');
    draw.result = new Promise(() => {});
    await act(async () => { q('remix-hero-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(q('remix-hero-drawing')).toBeTruthy();
    click(q('remix-hero-cancel'));
    await flush();
    expect(q('remix-hero-drawing')).toBeNull();
    expect(q('remix-hero-failed')).toBeNull();
  });
  it('opens the popover again for a balance refusal that arrives after it closed, with the top-up card', { timeout: 10000 }, async () => {
    draw.setup.account = undefined;
    let fail!: (error: Error) => void;
    draw.result = new Promise((_resolve, reject) => { fail = reject; });
    show({});
    await askForHero();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 3400)); });
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
    fail(new Error('Insufficient balance. Top up to continue.'));
    await flush();
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('true');
    expect(q('gate-action-card')!.dataset.kind).toBe('top_up');
    expect(q('gate-action-card')!.dataset.entry).toBe('agent_media_balance_low');
    expect(q('handoff-card')).toBeNull();
    draw.result = Promise.resolve({ hero: 'data:image/png;base64,HERO', model: 'm', jobId: 'job-3', durationMs: 20000 });
    click(q('gate-action-card'));
    await flush();
    expect(draw.prompts.at(-1)).toContain('A robot miner with a glowing helmet');
  });

  it('opens the popover again for a failure that arrives after it closed', { timeout: 10000 }, async () => {
    draw.setup.account = undefined;
    let fail!: (error: Error) => void;
    draw.result = new Promise((_resolve, reject) => { fail = reject; });
    show({});
    await askForHero();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 3400)); });
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
    fail(new Error('concurrency limit reached'));
    await flush();
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('true');
    expect(q('remix-hero-failed')!.textContent).toContain('Another drawing is still running');
  });

  it('keeps the popover shut for a late result after the player closed it, and says so in the panel', async () => {
    draw.setup.account = undefined;
    let fail!: (error: Error) => void;
    draw.result = new Promise((_resolve, reject) => { fail = reject; });
    show({});
    await askForHero();
    click(q('remix-hero-ai-close'));
    fail(new Error('Insufficient balance. Top up to continue.'));
    await flush();
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
    expect(q('remix-hero-missed')!.textContent).toContain('One more step');
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    expect(q('gate-action-card')!.dataset.kind).toBe('top_up');
    expect(q('remix-hero-missed')).toBeNull();
  });

  it('drops a late refusal for a game the player has left', async () => {
    draw.setup.account = undefined;
    let fail!: (error: Error) => void;
    draw.result = new Promise((_resolve, reject) => { fail = reject; });
    const heroDrawing = await import('../motion/game/heroDrawing');
    // The submit request ignores the stop signal: the refusal is what comes back.
    vi.mocked(heroDrawing.drawHero).mockImplementationOnce(async () => draw.result as never);
    show({});
    await askForHero();
    show({ gameId: 'gold-miner-copy' });
    fail(new Error('Insufficient balance. Top up to continue.'));
    await flush();
    expect(q('gate-action-card')).toBeNull();
    expect(q('remix-hero-missed')).toBeNull();
    expect(q('remix-hero-drawing-inline')).toBeNull();
  });

  it('drops a late drawing even after the player came back to its game', async () => {
    draw.setup.account = undefined;
    let finish!: (value: unknown) => void;
    draw.result = new Promise(resolve => { finish = resolve; });
    const heroDrawing = await import('../motion/game/heroDrawing');
    vi.mocked(heroDrawing.drawHero).mockImplementationOnce(async () => draw.result as never);
    const onChangeSelection = vi.fn();
    show({ onChangeSelection });
    await askForHero();
    show({ onChangeSelection, gameId: 'gold-miner-copy' });
    show({ onChangeSelection });
    finish({ hero: 'data:image/png;base64,LATE', model: 'm', jobId: 'job-late', durationMs: 1000 });
    await flush();
    expect(onChangeSelection).not.toHaveBeenCalledWith(expect.objectContaining({ hero: 'data:image/png;base64,LATE' }));
    expect(q('remix-hero-drawn')).toBeNull();
  });

  it("keeps a new game's drawing in progress when the old game's drawing ends late", async () => {
    draw.setup.account = undefined;
    let failOld!: (error: Error) => void;
    const old = new Promise((_resolve, reject) => { failOld = reject; });
    const heroDrawing = await import('../motion/game/heroDrawing');
    vi.mocked(heroDrawing.drawHero)
      .mockImplementationOnce(async () => old as never)
      .mockImplementationOnce(async () => new Promise(() => {}) as never);
    show({});
    await askForHero();
    show({ gameId: 'gold-miner-copy' });
    await flush();
    await act(async () => { q('remix-hero-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(q('remix-hero-drawing')).toBeTruthy();
    failOld(new Error('provider error'));
    await flush();
    expect(q('remix-hero-drawing')).toBeTruthy();
    expect(q('remix-hero-failed')).toBeNull();
  });

  it('shows nothing for a refusal that comes back after the player stopped the drawing', async () => {
    draw.setup.account = undefined;
    let fail!: (error: Error) => void;
    draw.result = new Promise((_resolve, reject) => { fail = reject; });
    const heroDrawing = await import('../motion/game/heroDrawing');
    // The submit request ignores the stop signal: the refusal is what comes back.
    vi.mocked(heroDrawing.drawHero).mockImplementationOnce(async () => draw.result as never);
    show({});
    await askForHero();
    click(q('remix-hero-cancel'));
    click(q('remix-hero-ai-close'));
    fail(new Error('Insufficient balance. Top up to continue.'));
    await flush();
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
    expect(q('remix-hero-missed')).toBeNull();
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    expect(q('gate-action-card')).toBeNull();
    expect(q('remix-hero-failed')).toBeNull();
  });

  it("sends the card's own-key path to the Super Agent settings handler", async () => {
    draw.setup.account = 'upgrade';
    const onOpenCardSettings = vi.fn();
    const onSignIn = vi.fn();
    show({ account: { signedIn: true, onSignIn, onOpenCardSettings } });
    await askForHero();
    click(q('handoff-key'));
    expect(onOpenCardSettings).toHaveBeenCalledWith(expect.objectContaining({ kind: 'upgrade_free', entry: 'agent_media_upgrade_free' }), 'api_key');
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it('keeps one make-it-mine label whether or not anything was changed', () => {
    show({});
    expect(q('remix-make-mine')!.textContent).toBe('Make this my game');
    show({ selection: { skinId: 'sea', params: { time: 90 } } });
    expect(q('remix-make-mine')!.textContent).toBe('Make this my game');
  });

  it('celebrates a cleared level beside the game', () => {
    show({ cleared: { event: 'level_clear', level: 2, score: 900, goal: 650 } });
    expect(q('remix-cleared')!.textContent).toContain('Level 2 cleared!');
    expect(q('remix-cleared')!.textContent).toContain('$900');
  });

  it('omits the money sentence for score-less level_clear events', () => {
    show({ cleared: { event: 'level_clear', level: 1, mode: 'play' } });
    expect(q('remix-cleared')!.textContent).toContain('Level 1 cleared!');
    expect(q('remix-cleared')!.textContent).not.toContain('$0');
    expect(q('remix-cleared')!.querySelector('p')).toBeNull();
  });

  it('holds the pick behind sign-in and shows what was kept', () => {
    const onSignIn = vi.fn();
    show({ selection: { skinId: 'sea', params: {} }, makeMineState: 'needs-sign-in', account: { signedIn: false, onSignIn } });
    expect(q('remix-sign-in-gate')!.textContent).toContain('Deep-sea treasure theme');
    expect(q('remix-make-mine')).toBeNull();
    click(q('remix-sign-in-gate')!.querySelector('button'));
    expect(onSignIn).toHaveBeenCalled();
  });

  it('gives a copy the light edits, three ready-made requests and sharing', () => {
    const onSendPrompt = vi.fn();
    const onShare = vi.fn();
    show({ mode: 'copy', gameId: 'copy-1', canCompare: true, onSendPrompt, onShare });
    expect(q('remix-light-edits')).toBeTruthy();
    expect(all('remix-suggestion')).toHaveLength(3);
    click(q('remix-share'));
    expect(onShare).toHaveBeenCalled();
    click(all('remix-suggestion')[0]);
    expect(onSendPrompt).toHaveBeenCalledWith('Add a moving mouse that costs time when you catch it');
    expect(getRemixState().agentEdits['copy-1']).toMatchObject({ kind: 'gameplay' });
  });

  it('hands AI drawing on a copy to the conversation Agent when the Agent draws', async () => {
    draw.prompts = [];
    const onSendPrompt = vi.fn();
    show({ mode: 'copy', gameId: 'copy-1', onSendPrompt, drawWithAgent: true });
    await act(async () => { q('remix-theme-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    expect(q('remix-theme-cost')!.textContent).toContain("The Agent draws 3 pictures (scene, sky, hero) in this game's conversation");
    click(all('remix-theme-example')[0]);
    await act(async () => { q('remix-theme-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    expect(onSendPrompt).toHaveBeenCalledWith('Draw a new theme for this game with AI: Cyberpunk night market');
    expect(getRemixState().agentEdits['copy-1']).toMatchObject({ kind: 'draw', prompt: 'Draw a new theme for this game with AI: Cyberpunk night market' });
    expect(q('remix-theme-ai-panel')).toBeNull();

    await askForHero();
    expect(draw.prompts).toEqual([]);
    expect(onSendPrompt).toHaveBeenLastCalledWith(expect.stringMatching(/^Draw a new hero for this game with AI: /));
  });

  it('keeps a trial as the player\'s copy before asking its Agent to draw', async () => {
    const onMakeMine = vi.fn();
    show({ onMakeMine, drawWithAgent: true });
    await askForHero();
    expect(onMakeMine).toHaveBeenCalledWith(expect.stringMatching(/^Draw a new hero for this game with AI: /));
    expect(getRemixState().agentEdits['gold-miner']).toBeUndefined();
    click(q('remix-make-mine'));
    expect(onMakeMine).toHaveBeenLastCalledWith();
  });

  it('draws in the browser when the Agent does not draw (local)', async () => {
    draw.setup.account = undefined;
    draw.prompts = [];
    const onSendPrompt = vi.fn();
    show({ mode: 'copy', gameId: 'copy-1', onSendPrompt });
    await askForHero();
    await flush();
    expect(draw.prompts).toHaveLength(1);
    expect(onSendPrompt).not.toHaveBeenCalled();
  });

  it('tells progress and the result inside the conversation, with ready-made next requests', () => {
    startAgentEdit('copy-1', { prompt: 'Add a boss', kind: 'gameplay' });
    const onSend = vi.fn();
    const note = (busy: boolean) => act(() => root.render(<I18nProvider initialLocale="en"><GameRemixChatNote gameId="copy-1" busy={busy} onSend={onSend} /></I18nProvider>));
    note(true);
    expect(q('remix-agent-running')!.textContent).toContain('usually about 7 minutes');
    note(false);
    note(false);
    expect(q('remix-agent-done')!.textContent).toContain('Add a boss');
    click(all('remix-again')[0]);
    expect(onSend).toHaveBeenCalledWith('Add a 60-second countdown and a best-score board');
    expect(getRemixState().agentEdits['copy-1'].finishedAt).toBeUndefined();
  });

  it('clears a hand-off whose queued request was removed, as soon as it leaves the queue', () => {
    startAgentEdit('copy-q', { prompt: 'Add a boss', kind: 'gameplay' });
    claimAgentEdit('copy-q', 'chat-a');
    const render = (busy: boolean, queued: boolean) => act(() => root.render(
      <I18nProvider initialLocale="en"><GameRemixChatNote gameId="copy-q" chatId="chat-a" busy={busy} wasSent={() => false} wasQueued={() => queued} onSend={() => {}} /></I18nProvider>,
    ));
    render(true, true);
    render(true, false);
    render(false, false);
    expect(getRemixState().agentEdits['copy-q']).toBeUndefined();
  });

  it('settles a hand-off it never saw running from the turn outcome, after a short grace period', () => {
    vi.useFakeTimers();
    try {
      const render = (gameId: string, props: { failed?: boolean; sent?: boolean }) => act(() => root.render(
        <I18nProvider initialLocale="en"><GameRemixChatNote gameId={gameId} busy={false} failed={props.failed} wasSent={() => props.sent ?? true} onSend={() => {}} /></I18nProvider>,
      ));
      // Restored after a reload: the turn had failed, so nothing changed and the panel comes back.
      startAgentEdit('copy-f', { prompt: 'Add a boss', kind: 'gameplay' });
      render('copy-f', { failed: true });
      expect(q('remix-agent-running')).not.toBeNull();
      act(() => { vi.advanceTimersByTime(3100); });
      expect(getRemixState().agentEdits['copy-f']).toBeUndefined();
      // A queued request that was removed never ran.
      startAgentEdit('copy-r', { prompt: 'Add a boss', kind: 'gameplay' });
      render('copy-r', { sent: false });
      act(() => { vi.advanceTimersByTime(3100); });
      expect(getRemixState().agentEdits['copy-r']).toBeUndefined();
      // A sent turn that ended before it ever showed as busy is finished, not left running.
      startAgentEdit('copy-s', { prompt: 'Add a boss', kind: 'gameplay' });
      render('copy-s', {});
      act(() => { vi.advanceTimersByTime(3100); });
      expect(getRemixState().agentEdits['copy-s'].finishedAt).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves a hand-off alone in a conversation that does not hold its request', () => {
    vi.useFakeTimers();
    try {
      startAgentEdit('copy-x', { prompt: 'Add a boss', kind: 'gameplay' });
      // The send binds the hand-off to the conversation it went to.
      claimAgentEdit('copy-x', 'chat-a');
      const render = (chatId: string, sent: boolean, busy = false) => act(() => root.render(
        <I18nProvider initialLocale="en"><GameRemixChatNote gameId="copy-x" chatId={chatId} busy={busy} wasSent={() => sent} onSend={() => {}} /></I18nProvider>,
      ));
      render('chat-a', true, true);
      // Conversation B shows the same copy (it even sent the same words once) and runs a turn of its own: nothing settles.
      render('chat-b', true, true);
      render('chat-b', true, false);
      act(() => { vi.advanceTimersByTime(3100); });
      expect(getRemixState().agentEdits['copy-x']).toMatchObject({ chatId: 'chat-a' });
      expect(getRemixState().agentEdits['copy-x'].finishedAt).toBeUndefined();
      // Back in A, the turn ends: the result shows there.
      render('chat-a', true, true);
      render('chat-a', true, false);
      expect(getRemixState().agentEdits['copy-x'].finishedAt).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says nothing in the conversation for a game that was not handed to the Agent', () => {
    act(() => root.render(<I18nProvider initialLocale="en"><GameRemixChatNote gameId="copy-9" busy={false} onSend={() => {}} /></I18nProvider>));
    expect(container.textContent).toBe('');
  });

  it('keeps Agent actions but no look section for a copy of a template without looks', () => {
    show({ mode: 'copy', gameId: 'copy-2', template: null, selection: null });
    expect(q('remix-light-edits')).toBeNull();
    expect(all('remix-suggestion')).toHaveLength(3);
  });

  it('renders a direct icon-free "1-click reskin" pill matching Remix styling and opens detail on click', () => {
    const onOpen = vi.fn();
    act(() => root.render(<I18nProvider initialLocale="en"><GameSkinStrip template={goldMiner} onOpen={onOpen} /></I18nProvider>));
    const btn = q('remix-strip-open')!;
    expect(btn).not.toBeNull();
    expect(btn.textContent?.trim()).toBe('1-click reskin');
    expect(btn.classList.contains('om-sa-game-tile-remix')).toBe(true);
    expect(btn.querySelector('svg')).toBeNull();
    expect(container.querySelectorAll('.om-remix-strip img')).toHaveLength(0);
    click(btn);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('.om-remix-strip img')).toHaveLength(0);
    expect(q('remix-strip-close')).toBeNull();
  });

  it('shows no strip for a single look', () => {
    act(() => root.render(<I18nProvider initialLocale="en"><GameSkinStrip template={{ ...goldMiner, skins: goldMiner.skins.slice(0, 1) }} onOpen={() => {}} /></I18nProvider>));
    expect(container.querySelector('.om-remix-strip')).toBeNull();
  });
});


describe('GameRemixPanel replay guard', () => {
  const template = remixTemplateFor('gate-legion')!;
  const safeDefaults = { speed: 1, army: 12, foe: 1 };
  const chill = { speed: .8, army: 20, foe: .75 };
  const hardcore = { speed: 1.5, army: 8, foe: 1.1 };
  const preset = (label: string, parameters: typeof safeDefaults) => ({ label, labelZh: label, description: label, descriptionZh: label, parameters });
  const metadata = {
    available: true, mechanicId: 'gate-legion', coreLoop: 'Pick a gate and carry survivors forward.',
    safeDefaults, presets: {
      chill: preset('Chill', chill), standard: preset('Standard', safeDefaults), hardcore: preset('Hardcore', hardcore),
    },
  };
  const response = vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json(metadata);
    const { params, simulateBroken } = JSON.parse(String(init.body));
    const ok = params.army >= 8 && !simulateBroken;
    return Response.json({
      ...metadata, ok, total: 1, passed: Number(ok), failed: Number(!ok),
      checks: [{
        id: simulateBroken ? 'simulated-regression' : 'solvable-route',
        label: simulateBroken ? 'Simulated settlement regression' : 'A route can beat the camp',
        detail: simulateBroken ? 'The simulated rule edit broke settlement.' : 'The enemy camp is too strong.',
        expected: '> 443', actual: ok ? '616' : '488', pass: ok,
      }],
    });
  });

  beforeEach(() => {
    response.mockClear();
    vi.stubGlobal('fetch', response);
    sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  const trial = { gameId: 'gate-legion', template };
  const runVerification = () => act(async () => {
    await new Promise(resolve => setTimeout(resolve, 225));
  });
  const load = async (props: Partial<Props> = {}) => {
    await act(async () => { show({ ...trial, ...props }); });
    await runVerification();
  };
  const button = (name: string) => [...container.querySelectorAll('button')].find(item => item.textContent === name) ?? null;

  it('highlights matching difficulty presets and verifies preset changes live', async () => {
    const onChangeSelection = vi.fn();
    await load({ onChangeSelection });
    expect(q('remix-params')?.textContent).toContain(metadata.coreLoop);
    expect(button('Standard')?.getAttribute('aria-pressed')).toBe('true');
    expect(q('remix-replay-guard')?.textContent).toContain('Gameplay checks passed · 1/1');
    expect(q('remix-replay-guard')?.querySelector('details')?.textContent).toContain('Expected > 443 · Got 616');
    click(button('Chill'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: chill });
    show({ ...trial, selection: { skinId: 'original', params: chill }, onChangeSelection });
    await runVerification();
    expect(button('Chill')?.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(String(response.mock.lastCall?.[1]?.body)).params).toEqual(chill);
  });

  it.each(['trial', 'copy'] as const)('blocks the %s CTA on a red report and restores safe settings', async mode => {
    const onChangeSelection = vi.fn();
    const gameId = mode === 'copy' ? 'workspace-copy' : 'gate-legion';
    const cta = (mode === 'copy' ? 'remix-share' : 'remix-make-mine');
    const props = { mode, gameId, onChangeSelection, selection: { skinId: 'original', params: { army: 4, foe: 1.5 } } };
    await load(props);
    expect(response.mock.calls[0]?.[0]).toBe(`/motion-api/games/${gameId}/mechanic`);
    expect(q('remix-replay-guard')?.querySelector('[role="alert"]')?.textContent).toContain('The enemy camp is too strong.');
    expect((q(cta) as HTMLButtonElement).disabled).toBe(true);
    expect(q(cta)?.previousElementSibling?.textContent).toContain('Restore safe defaults before continuing.');
    click(button('Restore safe defaults'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: safeDefaults });
    show({ ...trial, ...props, selection: onChangeSelection.mock.lastCall?.[0] });
    expect((q(cta) as HTMLButtonElement).disabled).toBe(true);
    await runVerification();
    expect((q(cta) as HTMLButtonElement).disabled).toBe(false);
  });

  it('restoring safe defaults clears the simulated regression', async () => {
    const onChangeSelection = vi.fn();
    await load({ onChangeSelection });
    click(button('Simulate broken rule'));
    await runVerification();
    expect(q('remix-replay-guard')?.textContent).toContain('The simulated rule edit broke settlement.');
    expect((q('remix-make-mine') as HTMLButtonElement).disabled).toBe(true);
    click(button('Restore safe defaults'));
    await runVerification();
    expect(JSON.parse(String(response.mock.lastCall?.[1]?.body)).simulateBroken).toBe(false);
    expect((q('remix-make-mine') as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps the legacy panel free of presets and guard UI', async () => {
    response.mockImplementationOnce(async () => Response.json({ available: false }));
    await act(async () => { show({}); });
    await runVerification();
    expect(q('remix-replay-guard')).toBeNull();
    expect(container.querySelector('[aria-label="Difficulty presets"]')).toBeNull();
    expect((q('remix-make-mine') as HTMLButtonElement).disabled).toBe(false);
    expect(response).toHaveBeenCalledTimes(1);
  });
});
