// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameTuningState } from '../../../shared/game-tuning';
import { gameTuningActions, gameTuningSession } from './gameTuningStore';

const GAME_ID = 'game-neon';

function makeState(overrides: Partial<GameTuningState> = {}): GameTuningState {
  return {
    gameId: GAME_ID,
    available: true,
    readOnly: false,
    filePath: 'tuning.json',
    schemaVersion: 1,
    values: [
      { id: 'gravity', group: 'Physics', label: 'Gravity', type: 'number', value: 1280, min: 550, max: 2200, step: 10 },
      { id: 'jumpPower', group: 'Physics', label: 'Jump Power', type: 'number', value: 570, min: 340, max: 780, step: 10 },
      { id: 'hitStopMs', group: 'Impact', label: 'Hit-Stop', type: 'number', value: 65, min: 0, max: 140, step: 5, unit: 'ms' },
    ],
    presets: [
      { id: 'chill', label: 'Chill', values: { gravity: 880, hitStopMs: 35 } },
      { id: 'turbo', label: 'Turbo', values: { gravity: 1750, hitStopMs: 110 } },
    ],
    savedValues: { gravity: 1280, jumpPower: 570, hitStopMs: 65 },
    liveValues: { gravity: 1280, jumpPower: 570, hitStopMs: 65 },
    activePreset: null,
    dirtyCount: 0,
    revision: 1,
    lastSource: 'saved',
    updatedAt: Date.now(),
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** Load the initial session so later mutations have a state to edit. */
async function seed(state: GameTuningState) {
  const fetchMock = vi.fn(async () => json(state));
  vi.stubGlobal('fetch', fetchMock);
  await gameTuningActions.load(GAME_ID, { force: true });
  expect(gameTuningSession(GAME_ID)?.state?.available).toBe(true);
}

beforeEach(() => {
  // Reduced motion keeps `animatePatch` synchronous so asserts never race a tween.
  vi.stubGlobal('matchMedia', () => ({ matches: true, media: '', addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  gameTuningActions._resetForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('gameTuningStore commit supersession', () => {
  it('clears saving and keeps a newer value edit when the commit response is superseded', async () => {
    const initial = makeState();
    await seed(initial);
    const commitResponse = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/tuning/commit')) return commitResponse.promise;
      throw new Error(`unexpected request ${String(input)}`);
    }));

    const committing = gameTuningActions.commit(GAME_ID);
    expect(gameTuningSession(GAME_ID)?.saving).toBe(true);

    // The user nudges a slider while the commit request is still in flight.
    gameTuningActions.previewValue(GAME_ID, 'gravity', 1700);

    commitResponse.resolve(json(makeState({ savedValues: { ...initial.liveValues }, liveValues: { ...initial.liveValues }, dirtyCount: 0 })));
    await committing;

    const session = gameTuningSession(GAME_ID)!;
    expect(session.saving).toBe(false);
    expect(session.loading).toBe(false);
    expect(session.state?.liveValues.gravity).toBe(1700);
    expect(session.state?.savedValues.gravity).toBe(1280);
    expect(session.state?.dirtyCount).toBeGreaterThan(0);
  });

  it('clears saving after a preset applied during the commit and keeps the preset values', async () => {
    const initial = makeState();
    await seed(initial);
    const commitResponse = deferred<Response>();
    const draftResponse = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/tuning/commit')) return commitResponse.promise;
      if (url.endsWith('/tuning/draft')) return draftResponse.promise;
      throw new Error(`unexpected request ${url}`);
    }));

    const committing = gameTuningActions.commit(GAME_ID);
    gameTuningActions.applyPreset(GAME_ID, 'turbo');
    draftResponse.resolve(json(makeState({ liveValues: { ...initial.liveValues, gravity: 1750, hitStopMs: 110 }, activePreset: 'turbo', dirtyCount: 2 })));
    commitResponse.resolve(json(makeState({ savedValues: { ...initial.liveValues }, liveValues: { ...initial.liveValues }, dirtyCount: 0 })));
    await committing;

    const session = gameTuningSession(GAME_ID)!;
    expect(session.saving).toBe(false);
    expect(session.state?.liveValues).toMatchObject({ gravity: 1750, hitStopMs: 110 });
    expect(session.state?.activePreset).toBe('turbo');
    expect(session.state?.dirtyCount).toBeGreaterThan(0);
  });

  it('keeps saving while a newer commit is in flight and clears it for the newest commit', async () => {
    await seed(makeState());
    const first = deferred<Response>();
    const second = deferred<Response>();
    const responses = [first, second];
    vi.stubGlobal('fetch', vi.fn(async () => responses.shift()!.promise));

    const firstCommit = gameTuningActions.commit(GAME_ID);
    const secondCommit = gameTuningActions.commit(GAME_ID);
    expect(gameTuningSession(GAME_ID)?.saving).toBe(true);

    first.resolve(json(makeState({ savedValues: { gravity: 1280, jumpPower: 570, hitStopMs: 65 }, dirtyCount: 0 })));
    await firstCommit;
    expect(gameTuningSession(GAME_ID)?.saving).toBe(true);

    second.resolve(json(makeState({ savedValues: { gravity: 1280, jumpPower: 570, hitStopMs: 65 }, dirtyCount: 0 })));
    await secondCommit;
    expect(gameTuningSession(GAME_ID)?.saving).toBe(false);
  });

  it('clears loading and keeps a newer edit when a forced load is superseded', async () => {
    const initial = makeState();
    await seed(initial);
    const loadResponse = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(async () => loadResponse.promise));

    const loading = gameTuningActions.load(GAME_ID, { force: true });
    expect(gameTuningSession(GAME_ID)?.loading).toBe(true);
    gameTuningActions.previewValue(GAME_ID, 'jumpPower', 700);
    loadResponse.resolve(json(makeState({ liveValues: { gravity: 1280, jumpPower: 570, hitStopMs: 65 } })));
    await loading;

    const session = gameTuningSession(GAME_ID)!;
    expect(session.loading).toBe(false);
    expect(session.state?.liveValues.jumpPower).toBe(700);
  });
});

describe('gameTuningStore commit patch scope', () => {
  /** Capture the JSON body of the single `/tuning/commit` request the store sends. */
  async function captureCommitPatch(
    prepare: () => void,
    responseState: GameTuningState,
  ): Promise<Record<string, unknown> | undefined> {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.endsWith('/tuning/commit')) throw new Error(`unexpected request ${url}`);
      bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
      return json(responseState);
    }));
    prepare();
    await gameTuningActions.commit(GAME_ID);
    expect(bodies).toHaveLength(1);
    return (bodies[0] as { patch?: Record<string, unknown> } | undefined)?.patch;
  }

  it('sends only the dirty parameter so untouched out-of-band edits survive', async () => {
    await seed(makeState());
    const patch = await captureCommitPatch(
      () => gameTuningActions.previewValue(GAME_ID, 'hitStopMs', 95),
      makeState({ savedValues: { gravity: 1280, jumpPower: 570, hitStopMs: 95 }, liveValues: { gravity: 1280, jumpPower: 570, hitStopMs: 95 }, dirtyCount: 0 }),
    );

    expect(patch).toEqual({ hitStopMs: 95 });
  });

  it('commits an in-flight glide target and still omits untouched parameters', async () => {
    await seed(makeState());
    vi.stubGlobal('matchMedia', () => ({ matches: false, media: '', addEventListener() {}, removeEventListener() {} }));
    // Keep the tween pending: frames are requested but never delivered before Save.
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});

    const patch = await captureCommitPatch(
      () => gameTuningActions.animatePatch(GAME_ID, { gravity: 1750, jumpPower: 570 }, { source: 'preset', activePreset: 'turbo' }),
      makeState({ savedValues: { gravity: 1750, jumpPower: 570, hitStopMs: 65 }, liveValues: { gravity: 1750, jumpPower: 570, hitStopMs: 65 }, dirtyCount: 0 }),
    );

    // gravity is the pending target; jumpPower was glided back to its saved value and hitStopMs is untouched.
    expect(patch).toEqual({ gravity: 1750 });
  });

  it('sends an empty patch when nothing differs from the saved values', async () => {
    await seed(makeState());
    const patch = await captureCommitPatch(() => {}, makeState());

    expect(patch).toEqual({});
  });
});
