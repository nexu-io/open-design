export const keyPoints = () => 100;
export const portalStars = seconds => seconds < 18 ? 3 : seconds < 26 ? 2 : 1;
export const portalPoints = stars => stars * 150;
export const canEnterPortal = (hasKey, distance) => hasKey && distance < 26;
export const finalMaze = level => level === 2;

function resolve(hasKey, distance, level, elapsed, levelStart, previousScore) {
  const canExit = canEnterPortal(hasKey, distance);
  return {
    score: previousScore + (hasKey ? keyPoints() : 0) + (canExit ? portalPoints(portalStars(elapsed - levelStart)) : 0),
    phase: canExit ? 'portal' : 'maze',
    result: canExit && finalMaze(level) ? 'win' : elapsed >= 90 ? 'loss' : null,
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
    [false, 10, 0, 7, 0, 0],
    [true, 26, 0, 10, 0, 0],
    [true, 10, 0, 13, 0, 0],
    [true, 10, 2, 35, 23, 1100],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    mazeRewards: { pass: keyPoints() === 100 && portalPoints(portalStars(13)) === 450 && portalPoints(portalStars(18)) === 300 && portalPoints(portalStars(26)) === 150, detail: 'Award 100 points for the key and 150 per star. Use 18 and 26 seconds as the star cutoffs.' },
    portalGate: { pass: !canEnterPortal(false, 0) && !canEnterPortal(true, 26) && canEnterPortal(true, 25), detail: 'Require the key and a distance under 26 to enter the portal.' },
    finalMaze: { pass: !finalMaze(1) && finalMaze(2), detail: 'Only the third maze completes the run.' },
  };
}
