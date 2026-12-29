export const killPoints = () => 10;
export const waveCleared = (waveTime, spawned, wave, enemies) => waveTime >= 6 && spawned >= 5 + wave && enemies === 0;
export const finalWave = wave => wave === 10;

function resolve(kills, waveTime, spawned, wave, enemies, health) {
  const cleared = waveCleared(waveTime, spawned, wave, enemies);
  return {
    score: kills * killPoints(),
    phase: cleared ? 'cleared' : 'defending',
    result: health <= 0 ? 'loss' : cleared && finalWave(wave) ? 'win' : null,
  };
}

export const meta= { minPlayers: 1, maxPlayers: 1, simulationScope: 'rule-observations' };

export function setup(_ctx, [player]) {
  return { player, score: 0, phase: 'ready', result: null };
}

export function validateAction(state, player, action) {
  return player === state.player && state.result === null && action?.type === 'resolve'
    && Array.isArray(action.facts)
    && action.facts.length === resolve.length
    && action.facts.every(value => typeof value === 'boolean' || Number.isFinite(value));
}

// Inputs represent the observations the browser's mechanics supply to the rules.
export function applyAction(state, _player, action) {
  if (action.type !== 'resolve') return state;
  return { ...state, ...resolve(...action.facts) };
}

export function viewFor({ score, phase, result }) {
  return { score, phase, result };
}

export function isGameOver({ result, player }) {
  return { over: result !== null, winners: result === 'win' ? [player] : [] };
}

export function referenceRoute() {
  return [
    [4, 6, 6, 1, 2, 5],
    [6, 6, 6, 1, 0, 5],
    [90, 6, 14, 9, 0, 3],
    [105, 6, 15, 10, 0, 3],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    killReward: { pass: killPoints() === 10, detail: 'Award ten points per defeated enemy.' },
    nextWave: { pass: !waveCleared(5.99, 6, 1, 0) && !waveCleared(6, 5, 1, 0) && !waveCleared(6, 6, 1, 1) && waveCleared(6, 6, 1, 0), detail: 'Advance when six seconds have passed and all wave enemies have spawned and left.' },
    finalWave: { pass: !finalWave(9) && finalWave(10), detail: 'Win after defending ten full waves.' },
  };
}
