export const armyPoints = army => Math.max(0, army);
export const battleReady = (allPassed, lastGateY) => allPassed && lastGateY > 640;
export const battleWon = (army, enemies) => army > enemies;

function resolve(army, enemies, allPassed, lastGateY, battleFinished) {
  return {
    score: armyPoints(army),
    phase: battleReady(allPassed, lastGateY) ? 'battle' : 'gates',
    result: battleFinished ? (battleWon(army, enemies) ? 'win' : 'loss') : army === 0 ? 'loss' : null,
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
    [24, 40, false, 640, false],
    [60, 40, true, 640, false],
    [60, 40, true, 641, false],
    [20, 0, true, 700, true],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    armyReward: { pass: armyPoints(24) === 24 && armyPoints(0) === 0, detail: 'Score the current soldier count.' },
    finalClash: { pass: !battleReady(false, 641) && !battleReady(true, 640) && battleReady(true, 641), detail: 'Enter battle after all gates are passed and the last gate is below the arena.' },
    survivorOutcome: { pass: battleWon(20, 0) && !battleWon(0, 20) && !battleWon(0, 0), detail: 'Win only with more survivors than the opposing army.' },
  };
}
