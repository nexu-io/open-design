export const goldPoints = totalGold => totalGold;
export const vaultDelivered = delivered => delivered === 10;
export const finalVault = level => level === 4;

function resolve(totalGold, delivered, level, goldBurned) {
  const saved = vaultDelivered(delivered);
  return {
    score: goldPoints(totalGold),
    phase: saved ? 'delivered' : 'pulling',
    result: goldBurned ? 'loss' : saved && finalVault(level) ? 'win' : null,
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
    [7, 7, 0, false],
    [10, 10, 0, false],
    [49, 9, 4, false],
    [50, 10, 4, false],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    goldReward: { pass: goldPoints(1) === 1 && goldPoints(21) === 21, detail: 'Score one point per delivered coin across all vaults.' },
    vaultDelivery: { pass: !vaultDelivered(9) && vaultDelivered(10), detail: 'Wait for all ten coins before transitioning.' },
    finalVault: { pass: !finalVault(3) && finalVault(4), detail: 'Only the fifth delivered vault wins.' },
  };
}
