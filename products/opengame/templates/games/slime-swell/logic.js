export const volumePoints = volume => Math.round(volume);
export const rivalCanEat = (cooldown, volume, cap) => cooldown <= 0 && volume < cap;
export const rankOutcome = (elapsed, duration, rank) => elapsed >= duration ? (rank === 1 ? 'win' : 'loss') : null;

function resolve(volume, cooldown, rivalVolume, rivalCap, elapsed, duration, rank) {
  return {
    score: volumePoints(volume),
    phase: rivalCanEat(cooldown, rivalVolume, rivalCap) ? 'feeding' : 'resting',
    result: rankOutcome(elapsed, duration, rank),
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
    [180.3, .5, 120, 1100, 2, 60, 3],
    [310.7, 0, 140, 1100, 9, 60, 2],
    [1099.3, 0, 1100, 1100, 59, 60, 2],
    [1200, 0, 1100, 1100, 60, 60, 1],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    volumeReward: { pass: volumePoints(180.4) === 180 && volumePoints(180.6) === 181, detail: 'Score the rounded player volume.' },
    rivalFeeding: { pass: !rivalCanEat(.01, 119, 120) && rivalCanEat(0, 119, 120) && !rivalCanEat(0, 120, 120), detail: 'Rivals resume eating after cooldown and below their volume cap.' },
    rankAtTimeout: { pass: rankOutcome(59, 60, 1) === null && rankOutcome(60, 60, 1) === 'win' && rankOutcome(60, 60, 2) === 'loss', detail: 'Decide the winner at the time limit and require first place.' },
  };
}
