// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { I18nProvider } from '../i18n/I18n';
import { getRemixState, resetGameSkinsForTest } from '../motion/game/gameSkins';
import { remixTemplateFor } from '../motion/game/gameSkinTemplates';

const tracking = vi.hoisted(() => ({ clicks: [] as unknown[][], results: [] as unknown[][] }));
vi.mock('../motion/game/gameTracking', () => ({
  reportGameRemixClick: vi.fn((...args: unknown[]) => tracking.clicks.push(args)),
  reportGameRemixShown: vi.fn(),
  reportGameRemixResult: vi.fn((...args: unknown[]) => tracking.results.push(args)),
}));
// What stands in the way of drawing, and what drawing a theme does.
const draw = vi.hoisted(() => ({
  gate: 'sign_in' as string | null,
  calls: [] as Array<{ description: string; have?: Record<string, string> }>,
  next: null as null | ((options: { onProgress?: (p: unknown) => void; have?: Record<string, string> }) => Promise<unknown>),
  hold: null as null | Promise<void>,
  provider: 'account',
}));
vi.mock('./GameRemixGate', async importOriginal => ({
  ...(await importOriginal<typeof import('./GameRemixGate')>()),
  remixDrawGate: vi.fn(async () => (await draw.hold, draw.gate ? { gate: draw.gate } : { gate: null, model: { id: `${draw.provider}:gpt-image-2.6-flare`, provider: draw.provider, modelId: 'gpt-image-2.6-flare', mode: 'text-to-image' } })),
}));
vi.mock('../motion/game/themeDrawing', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/game/themeDrawing')>()),
  composeThemeThumb: vi.fn(async () => 'data:image/webp;base64,THUMB'),
  drawTheme: vi.fn(async (_model: unknown, _parts: unknown, description: string, options: { onProgress?: (p: unknown) => void; have?: Record<string, string> }) => {
    draw.calls.push({ description, have: options.have });
    if (draw.next) return draw.next(options);
    return { assets: { bg: 'data:image/webp;base64,BG', sky: 'data:image/webp;base64,SKY', car: 'data:image/png;base64,CAR' }, durationMs: 61000, model: 'account:gpt-image-2.6-flare' };
  }),
}));
type MockCardProps = { card: { kind: string; entry: string }; onResume?: () => void };
vi.mock('./AccountHandoffCard', () => ({
  AccountHandoffCard: ({ card, onResume }: MockCardProps) => <button data-testid="handoff-card" data-kind={card.kind} data-entry={card.entry} onClick={() => onResume?.()}>handoff</button>,
}));
vi.mock('./ExecutionTimeline', () => ({
  GateActionCard: ({ card, onResume }: MockCardProps) => <button data-testid="gate-action-card" data-kind={card.kind} onClick={() => onResume?.()}>top up</button>,
}));
const { GameRemixPanel } = await import('./GameRemixPanel');
const { ThemeDrawError, composeThemeThumb } = await import('../motion/game/themeDrawing');
type Props = import('./GameRemixPanel').GameRemixPanelProps;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goldMiner = remixTemplateFor('gold-miner')!;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let selection = { skinId: 'sea', params: { time: 120 }, hero: 'heroes/h2.png' } as Props['selection'];
const onChangeSelection = vi.fn((next: Props['selection']) => { selection = next; render(); });
const render = () => act(() => root.render(
  <I18nProvider initialLocale="en">
    <GameRemixPanel mode="trial" game={null} gameId="gold-miner" title="Gold Miner" template={goldMiner} selection={selection} onChangeSelection={onChangeSelection} />
  </I18nProvider>,
));
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = async (el: Element | null) => act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)); });
async function askForTheme(example = 1) {
  await click(q('remix-theme-ai'));
  await click(all('remix-theme-example')[example]);
  await click(q('remix-theme-generate'));
  await flush();
}

describe('Draw a theme with AI', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ available: false })));
    sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); draw.provider = 'account';
    draw.calls = []; draw.next = null; draw.hold = null; tracking.clicks = []; tracking.results = [];
    selection = { skinId: 'sea', params: { time: 120 }, hero: 'heroes/h2.png' };
    onChangeSelection.mockClear();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); setPrivateSwrIdentity(null); vi.unstubAllGlobals(); });

  it('sits after the theme cards, offers four examples and says it uses the account credits for three pictures', async () => {
    render();
    const tiles = [...container.querySelectorAll('[data-testid="remix-skins"] .om-remix-skin')];
    expect(tiles.at(-1)!.getAttribute('data-testid')).toBe('remix-theme-ai');
    await click(q('remix-theme-ai'));
    expect(all('remix-theme-example')).toHaveLength(4);
    expect(q('remix-theme-cost')!.textContent).toContain("Uses your account's AI credits: 3 pictures (scene, sky, hero)");
    expect(q('remix-theme-cost')!.textContent).not.toMatch(/\$\d/);
    await click(all('remix-theme-example')[0]);
    expect((q('remix-theme-prompt') as HTMLInputElement).value).toBe('Cyberpunk night market');
  });

  it('shows the sign-in card first, keeps the description and everything picked, and draws once the card resumes', async () => {
    setPrivateSwrIdentity(null);
    draw.gate = 'sign_in';
    render();
    await askForTheme(0);
    expect(q('handoff-card')!.dataset.kind).toBe('sign_in');
    expect(q('handoff-card')!.dataset.entry).toBe('agent_media_signed_out');
    expect(q('remix-theme-gate')!.textContent).toContain('Cyberpunk night market');
    expect(draw.calls).toHaveLength(0);
    draw.gate = null;
    await act(async () => { setPrivateSwrIdentity({ userId: 'player', workspaceId: 'team' }); });
    expect(q('remix-theme-gate')?.textContent).toContain('Cyberpunk night market');
    await click(q('handoff-card'));
    await flush();
    expect(draw.calls.map(call => call.description)).toEqual(['Cyberpunk night market']);
    const theme = Object.values(getRemixState().aiThemes)[0];
    expect(theme).toMatchObject({ templateId: 'gold-miner', name: 'Cyberpunk night market', prompt: 'Cyberpunk night market', thumb: 'data:image/webp;base64,THUMB', thumbFrom: 'pictures' });
    // Switched to the new theme; hero and numbers picked meanwhile stay.
    expect(selection).toEqual({ skinId: theme.id, params: { time: 120 }, hero: 'heroes/h2.png' });
    expect(container.querySelector(`.om-remix-skin[data-skin="${theme.id}"]`)!.getAttribute('aria-checked')).toBe('true');
    expect(q('remix-theme-drawn')!.textContent).toContain('Cyberpunk night market');
    expect(tracking.results.map(result => result[0])).toEqual(['theme_ai_sign_in', 'theme_ai_generate']);
  });

  it('shows the upgrade card for a Free or Go plan, the same card the hero drawing uses', async () => {
    draw.gate = 'upgrade_go';
    render();
    await askForTheme();
    expect(q('handoff-card')!.dataset.kind).toBe('upgrade_go');
    expect(q('handoff-card')!.dataset.entry).toBe('agent_media_upgrade_go');
    await click(q('remix-theme-keep-current'));
    expect(q('remix-theme-ai')!.getAttribute('aria-expanded')).toBe('false');
    expect(draw.calls).toHaveLength(0);
  });

  it('shows progress per picture in the panel while the game keeps going, and the popover steps aside', { timeout: 10000 }, async () => {
    draw.gate = null;
    let finish!: () => void;
    draw.next = options => new Promise(resolve => {
      options.onProgress?.({ done: 1, total: 3, drawing: ['sky', 'car'] });
      finish = () => resolve({ assets: { bg: 'a', sky: 'b', car: 'c' }, durationMs: 1, model: 'm' });
    });
    render();
    await askForTheme();
    expect(q('remix-theme-drawing')!.textContent).toContain('Drawing picture 2 of 3 · sky, hero');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 3300)); });
    expect(q('remix-theme-ai')!.getAttribute('aria-expanded')).toBe('false');
    expect(q('remix-theme-drawing-inline')!.textContent).toContain('Drawing picture 2 of 3');
    expect(q('remix-theme-ai')!.textContent).toContain('1/3');
    expect(onChangeSelection).not.toHaveBeenCalled();
    finish();
    await flush();
    expect(onChangeSelection).toHaveBeenCalledTimes(1);
  });

  it('does not store a completed theme if the account changes while composing its thumbnail', async () => {
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'first' });
    draw.gate = null;
    let finish!: (value: string) => void;
    vi.mocked(composeThemeThumb).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    try {
      render();
      await askForTheme();
      expect(finish).toBeTypeOf('function');
      await act(async () => setPrivateSwrIdentity({ userId: 'second', workspaceId: 'second' }));
      finish('data:image/webp;base64,THUMB');
      await flush();
      expect(Object.keys(getRemixState().aiThemes)).toEqual([]);
      expect(onChangeSelection).not.toHaveBeenCalled();
    } finally {
      await act(async () => setPrivateSwrIdentity(null));
    }
  });

  it('keeps the drawn pictures on failure and retries only the rest', async () => {
    draw.gate = null;
    draw.next = async () => { throw new ThemeDrawError(new Error('refused'), { bg: 'data:bg', sky: 'data:sky' }, { assetId: 'a', versionId: 'v' }); };
    render();
    await askForTheme();
    await click(q('remix-theme-ai-close'));
    expect(q('remix-theme-failed-inline')!.textContent).toContain('2 of 3 pictures are drawn and kept');
    draw.next = null;
    await click(q('remix-theme-retry'));
    await flush();
    expect(draw.calls.at(-1)!.have).toEqual({ bg: 'data:bg', sky: 'data:sky' });
    expect(tracking.clicks.some(args => args[0] === 'theme_ai_generate' && args[2] === 'retry')).toBe(true);
    expect(Object.keys(getRemixState().aiThemes)).toHaveLength(1);
  });

  it('draws nothing when the panel goes away while the account check is still on its way', async () => {
    draw.gate = null;
    let release!: () => void;
    draw.hold = new Promise(resolve => { release = resolve; });
    render();
    await askForTheme();
    act(() => root.unmount());
    release();
    await flush();
    expect(draw.calls).toHaveLength(0);
    root = createRoot(container);
  });

  it('shows the top-up card when the service refuses for the balance', async () => {
    draw.gate = null;
    draw.next = async () => { throw new ThemeDrawError(Object.assign(new Error('Insufficient balance'), { status: 402, code: 'insufficient_balance' }), {}); };
    render();
    await askForTheme();
    expect(q('gate-action-card')!.dataset.kind).toBe('top_up');
    expect(q('remix-theme-gate')!.textContent).toContain('Candy volcano island');
  });

  it('shows the top-up card when an accepted job fails with a balance code and a non-English message', async () => {
    const { HeroDrawError } = await import('../motion/game/heroDrawing');
    draw.gate = null;
    draw.next = async () => { throw new ThemeDrawError(new HeroDrawError('failed', '余额不足', false, undefined, undefined, undefined, 'insufficient_balance'), {}); };
    render();
    await askForTheme();
    expect(q('gate-action-card')!.dataset.kind).toBe('top_up');
  });

  it('does not offer an OpenDesign top-up when the player\'s own provider key is out of balance', async () => {
    draw.gate = null;
    draw.provider = 'wavespeed';
    draw.next = async () => { throw new ThemeDrawError(Object.assign(new Error('balance low'), { status: 402, code: 'BALANCE_LOW' }), {}); };
    render();
    await askForTheme();
    expect(q('gate-action-card')).toBeNull();
    draw.provider = 'account';
  });
});
