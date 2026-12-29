export const orderReward = pastry => [0, 15, 35, 75, 150][pastry] ?? 0;
export const ovenReady = cooldown => cooldown <= 0;
export const goalReached = (coins, goal = 250) => coins >= goal;

function resolve(pastry, coins, cooldown, elapsed) {
  const score = coins + orderReward(pastry);
  return {
    score,
    phase: ovenReady(cooldown) ? 'oven-ready' : 'baking',
    result: goalReached(score) ? 'win' : elapsed >= 90 ? 'loss' : null,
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
    [1, 0, .18, 3],
    [2, 15, 0, 5],
    [4, 100, .12, 35],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    pastryPrices: { pass: orderReward(1) === 15 && orderReward(2) === 35 && orderReward(4) === 150, detail: 'Buns earn 15 coins, croissants 35, and crowns 150.' },
    ovenCooldown: { pass: !ovenReady(.01) && ovenReady(0), detail: 'Enable baking when the oven cooldown reaches zero.' },
    salesGoal: { pass: !goalReached(249) && goalReached(250), detail: 'Win at 250 coins.' },
  };
}
