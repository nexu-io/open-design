export const lapLength = 2600;
export const distancePoints = distance => Math.floor(distance / 10);
export const lapsCompleted = distance => Math.min(3, Math.floor(distance / lapLength));

export function raceOutcome(distance, health, elapsed, rank) {
  if (health <= 0 || elapsed >= 90) return 'loss';
  if (distance >= lapLength * 3) return rank === 1 ? 'win' : 'loss';
  return null;
}

function resolve(distance, health, elapsed, rank) {
  return { score: distancePoints(distance), phase: `lap-${lapsCompleted(distance)}`, result: raceOutcome(distance, health, elapsed, rank) };
}

export const meta = { minPlayers: 1, maxPlayers: 1, simulationScope: 'rule-observations' };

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
    [2599, 100, 17, 2],
    [2600, 97, 17.1, 2],
    [5200, 96, 34.1, 1],
    [7800, 95, 51, 1],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    distanceReward: { pass: distancePoints(9) === 0 && distancePoints(10) === 1 && distancePoints(129) === 12, detail: 'Award one point per complete ten units of distance.' },
    lapBoundary: { pass: lapsCompleted(2599) === 0 && lapsCompleted(2600) === 1 && lapsCompleted(7801) === 3, detail: 'Count laps at intervals of 2,600 units and cap at three.' },
    raceFinish: { pass: raceOutcome(7799, 100, 42, 1) === null && raceOutcome(7800, 1, 43, 1) === 'win' && raceOutcome(7800, 100, 43, 2) === 'loss' && raceOutcome(7800, 0, 43, 1) === 'loss' && raceOutcome(1000, 100, 90, 1) === 'loss', detail: 'Require first place at three laps and give health and timeout losses precedence.' },
  };
}
