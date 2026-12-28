// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameTuningState, SuperAgentTuningCard } from '../../../shared/game-tuning';
import { I18nProvider } from '../i18n/I18n';
import { GameTuningDrawer } from './GameTuningDrawer';
import { InlineTuningCard } from './InlineTuningCard';
import { gameTuningActions } from './gameTuningStore';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeState(overrides: Partial<GameTuningState> = {}): GameTuningState {
  return {
    gameId: 'game-neon',
    available: true,
    readOnly: false,
    filePath: 'tuning.json',
    schemaVersion: 1,
    values: [
      { id: 'gravity', group: 'Physics', label: 'Gravity', type: 'number', value: 1280, min: 550, max: 2200, step: 10 },
      { id: 'jumpPower', group: 'Physics', label: 'Jump Power', type: 'number', value: 570, min: 340, max: 780, step: 10 },
      { id: 'hitStopMs', group: 'Impact', label: 'Hit-Stop', type: 'number', value: 65, min: 0, max: 140, step: 5, unit: 'ms' },
      { id: 'shakeScale', group: 'Impact', label: 'Camera Shake', type: 'number', value: 1, min: 0, max: 2, step: 0.1, unit: 'x' },
    ],
    presets: [
      { id: 'chill', label: 'Chill', values: { gravity: 880, hitStopMs: 35 } },
      { id: 'turbo', label: 'Turbo', values: { gravity: 1750, hitStopMs: 110 } },
    ],
    savedValues: { gravity: 1280, jumpPower: 570, hitStopMs: 65, shakeScale: 1 },
    liveValues: { gravity: 1580, jumpPower: 570, hitStopMs: 95, shakeScale: 1 },
    activePreset: null,
    dirtyCount: 2,
    revision: 1,
    lastSource: 'agent',
    focusIds: ['gravity', 'hitStopMs'],
    updatedAt: Date.now(),
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 15));
  });
}

afterEach(() => {
  gameTuningActions._resetForTest();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('InlineTuningCard and GameTuningDrawer', () => {
  it('renders only focused sliders for the active turn, collapses older turns, and syncs live to iframe bridge', async () => {
    const initialState = makeState();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/tuning/draft')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const nextLive = { ...initialState.liveValues, ...body.patch };
        return new Response(JSON.stringify({ ...initialState, liveValues: nextLive, activePreset: body.activePreset ?? null }), { status: 200 });
      }
      if (url.endsWith('/tuning/commit')) {
        return new Response(JSON.stringify({ ...initialState, savedValues: { ...initialState.liveValues }, dirtyCount: 0 }), { status: 200 });
      }
      return new Response(JSON.stringify(initialState), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const postSet = vi.fn();
    const postBatch = vi.fn();
    const unregister = gameTuningActions.registerBridge('game-neon', { postSet, postBatch });

    const oldCard: SuperAgentTuningCard = {
      id: 'tune:old',
      gameId: 'game-neon',
      artifactId: 'game:game-neon',
      action: 'apply_draft',
      focusIds: ['gravity'],
      previousValues: { gravity: 1100 },
      targetValues: { gravity: 1280 },
      appliedAt: Date.now() - 5000,
    };
    const latestCard: SuperAgentTuningCard = {
      id: 'tune:latest',
      gameId: 'game-neon',
      artifactId: 'game:game-neon',
      action: 'apply_draft',
      focusIds: ['gravity', 'hitStopMs'],
      previousValues: { gravity: 1280, hitStopMs: 65 },
      targetValues: { gravity: 1580, hitStopMs: 95 },
      note: 'Tightened gravity and punchier hit-stop',
      appliedAt: Date.now(),
    };

    const onOpenArtifactId = vi.fn();
    const onNotify = vi.fn();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <div>
            <InlineTuningCard
              card={oldCard}
              isLatest={false}
              onOpenArtifactId={onOpenArtifactId}
              onNotify={onNotify}
            />
            <InlineTuningCard
              card={latestCard}
              isLatest={true}
              onOpenArtifactId={onOpenArtifactId}
              onNotify={onNotify}
            />
          </div>
        </I18nProvider>,
      );
    });
    await flush();

    // Older card stays collapsed; latest card renders ONLY 2 focused sliders (not all 4).
    expect(container.querySelector('[data-tuning-card-collapsed="true"]')).not.toBeNull();
    const activeCard = container.querySelector('[data-tuning-card-active="true"]')!;
    expect(activeCard).not.toBeNull();
    expect(activeCard.querySelectorAll('[data-odui-component="slider"]').length).toBe(2);
    expect(activeCard.textContent).toContain('2/4');
    expect(activeCard.textContent).toContain('Gravity');
    expect(activeCard.textContent).toContain('Hit-Stop');
    expect(activeCard.textContent).not.toContain('Jump Power');

    // Clicking preset pushes values to iframe bridge immediately.
    const turboBtn = [...activeCard.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Turbo')!;
    await act(async () => {
      turboBtn.click();
    });
    await flush();
    expect(postBatch).toHaveBeenCalledWith(expect.objectContaining({ gravity: 1750, hitStopMs: 110 }));

    // Card footer stays focused on Reset + Save without an extra "Sync with Agent" button.
    expect(activeCard.textContent).not.toContain('Sync with Agent');

    // Clicking "All 4 params" opens the game artifact & right-hand full drawer.
    const allBtn = [...activeCard.querySelectorAll('button')].find(b => b.textContent?.includes('All 4 params'))!;
    await act(async () => {
      allBtn.click();
    });
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:game-neon');

    // Clicking Save commits tuning.json without reloading.
    const saveBtn = [...activeCard.querySelectorAll('button')].find(b => b.textContent?.includes('Save'))!;
    await act(async () => {
      saveBtn.click();
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('/motion-api/games/game-neon/tuning/commit', expect.objectContaining({ method: 'POST' }));
    expect(onNotify).toHaveBeenCalled();

    unregister();
    act(() => root.unmount());
  });

  it('renders all grouped parameters inside the secondary GameTuningDrawer', async () => {
    const initialState = makeState();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(initialState), { status: 200 })));
    await gameTuningActions.load('game-neon');

    const onClose = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameTuningDrawer gameId="game-neon" onClose={onClose} />
        </I18nProvider>,
      );
    });
    await flush();

    const drawer = container.querySelector('[data-tuning-drawer="true"]')!;
    expect(drawer).not.toBeNull();
    expect(drawer.querySelectorAll('[data-odui-component="slider"]').length).toBe(4);
    expect(drawer.textContent).toContain('Physics');
    expect(drawer.textContent).toContain('Impact');

    const closeBtn = drawer.querySelector('button[aria-label="Close tuning drawer"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('never lets stale historical cards overwrite authoritative server values and reports reset errors', async () => {
    // Authoritative server state is already saved at gravity=1900 (revision 3).
    const serverState = makeState({
      savedValues: { gravity: 1900, jumpPower: 570, hitStopMs: 65, shakeScale: 1 },
      liveValues: { gravity: 1900, jumpPower: 570, hitStopMs: 65, shakeScale: 1 },
      dirtyCount: 0,
      revision: 3,
      lastSource: 'saved',
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/tuning/reset')) {
        return new Response(JSON.stringify({ error: 'Reset failed on server' }), { status: 500 });
      }
      return new Response(JSON.stringify(serverState), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const postBatch = vi.fn();
    const unregister = gameTuningActions.registerBridge('game-neon', { postSet: vi.fn(), postBatch });

    // Stale card from an earlier turn (revision 1, appliedAt 2 minutes ago) with older targetValues.
    const staleCard: SuperAgentTuningCard = {
      id: 'tune:game-neon:call-1',
      gameId: 'game-neon',
      artifactId: 'game:game-neon',
      action: 'apply_draft',
      focusIds: ['gravity'],
      previousValues: { gravity: 1280 },
      targetValues: { gravity: 1400 },
      revision: 1,
      appliedAt: Date.now() - 120_000,
    };

    const onNotify = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <InlineTuningCard card={staleCard} isLatest={true} onNotify={onNotify} />
        </I18nProvider>,
      );
    });
    await flush();

    // Must keep authoritative server value 1900 rather than reverting to stale card's 1400.
    expect(postBatch).toHaveBeenCalledWith(expect.objectContaining({ gravity: 1900 }));
    expect(postBatch).not.toHaveBeenCalledWith(expect.objectContaining({ gravity: 1400 }));

    // Dirty a value so Reset becomes enabled, then verify a 500 reset surfaces an error toast instead of success.
    await act(async () => {
      gameTuningActions.previewValue('game-neon', 'gravity', 1600);
    });
    const resetBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('Reset')) as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(false);
    await act(async () => {
      resetBtn.click();
    });
    await flush();

    expect(onNotify).toHaveBeenCalledWith('Reset failed on server', 'error');

    unregister();
    act(() => root.unmount());
  });
});
