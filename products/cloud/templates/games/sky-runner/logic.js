export const runnerPoints = (distance, coins) => Math.floor(distance) + coins * 10;
export const spawnPhase = elapsed => elapsed < 5 ? 'intro' : elapsed < 15 ? 'warmup' : 'traffic';

export function runnerOutcome(hits, maxHits, elapsed, duration) {
  if (hits >= maxHits) return 'loss';
  return elapsed >= duration ? 'win' : null;
}

function resolve(distance, coins, hits, maxHits, elapsed, duration) {
  return { score: runnerPoints(distance, coins), phase: spawnPhase(elapsed), result: runnerOutcome(hits, maxHits, elapsed, duration) };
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
    [92.7, 2, 0, 3, 4.9, 60],
    [100, 2, 1, 3, 5, 60],
    [500, 3, 2, 3, 15, 60],
    [4900, 8, 2, 3, 60, 60],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    coinReward: { pass: runnerPoints(12.9, 0) === 12 && runnerPoints(12.9, 2) === 32, detail: 'Floor distance and add ten points per collected coin.' },
    trafficPhases: { pass: spawnPhase(4.99) === 'intro' && spawnPhase(5) === 'warmup' && spawnPhase(15) === 'traffic', detail: 'Switch spawn cadence at five and 15 seconds.' },
    runwayFinish: { pass: runnerOutcome(2, 3, 59, 60) === null && runnerOutcome(2, 3, 60, 60) === 'win' && runnerOutcome(3, 3, 60, 60) === 'loss', detail: 'Win when the timer expires with at least one shield left.' },
  };
}
