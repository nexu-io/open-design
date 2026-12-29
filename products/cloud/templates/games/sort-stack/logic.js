export const pourPoints = count => count * 10;
export const stagePoints = () => 100;
export const transitionReady = remaining => remaining <= 0;
export const finalPuzzle = level => level === 4;

function resolve(rings, cleared, remaining, level, elapsed) {
  return {
    score: pourPoints(rings) + (cleared ? stagePoints() : 0),
    phase: !cleared ? 'sorting' : transitionReady(remaining) ? 'advance' : 'transition',
    result: cleared && finalPuzzle(level) ? 'win' : elapsed >= 90 ? 'loss' : null,
  };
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
    [2, false, 0, 0, 3],
    [1, true, .7, 0, 12],
    [1, true, 0, 0, 12.7],
    [1, true, .7, 4, 70],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    pourReward: { pass: pourPoints(1) === 10 && pourPoints(3) === 30 && stagePoints() === 100, detail: 'Award ten points per ring and 100 for clearing a puzzle.' },
    stageDelay: { pass: !transitionReady(.01) && transitionReady(0), detail: 'Keep the solved board visible until the stage delay expires.' },
    finalPuzzle: { pass: !finalPuzzle(3) && finalPuzzle(4), detail: 'Only the fifth cleared puzzle wins the run.' },
  };
}
