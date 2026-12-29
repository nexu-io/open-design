import { PHYSICS, STAGES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const FORWARD = { x: 0, z: 1 };

export function createGame(selection = 0, phase = 'title') {
  const stage = Math.max(selection - 1, 0);
  const game = {
    selection, phase, stage, course: [], index: 0, built: 0, total: 0,
    offset: 0, distance: 0, elapsed: 0, tick: 0, points: 0,
    combo: 0, bestCombo: 0, cleared: 0, x: 0, y: 0, z: 0,
    facing: FORWARD, armed: null, air: null, events: [],
  };
  appendStage(game, stage, 0, 0, FORWARD);
  return game;
}

function appendStage(game, stage, x, z, facing) {
  const section = game.built++;
  const { speed, width, beats } = STAGES[stage];
  const boost = Math.min(PHYSICS.endlessMax, Math.max(0, section - STAGES.length + 1) * PHYSICS.endlessRamp);
  const exit = game.selection ? 'finish' : 'checkpoint';
  facing = { ...facing };
  const entries = [...beats, [PHYSICS.finishLength, exit]];
  let previousTurn = game.course.at(-1)?.kind === 'turn';
  for (const [length, kind, value] of entries) {
    const endX = x + facing.x * length;
    const endZ = z + facing.z * length;
    const gap = kind === 'jump' ? value : 0;
    game.course.push({
      x, z, endX, endZ, facing, length, kind, gap, section, stage, width, previousTurn,
      speed: speed + boost, distance: game.total,
    });
    game.total += length + gap;
    x = endX + facing.x * gap;
    z = endZ + facing.z * gap;
    previousTurn = kind === 'turn';
    if (previousTurn) facing = facing.x ? FORWARD : { x: value === -1 ? -1 : 1, z: 0 };
  }
}

export function currentEdge(game) {
  return game.course[game.index];
}

export function timing(game) {
  const edge = currentEdge(game);
  return (edge.length - game.offset) / edge.speed;
}

export function tap(game) {
  if (game.phase !== 'playing' || game.air || game.armed) return false;
  const { kind } = currentEdge(game);
  if (kind !== 'turn' && kind !== 'jump') return false;
  const remaining = timing(game);
  if (remaining <= PHYSICS.tapWindow + 1e-8) {
    game.armed = remaining <= PHYSICS.perfectWindow ? 'perfect' : 'clean';
  } else {
    game.combo = 0;
    game.events.push({ type: 'early', x: game.x, z: game.z });
  }
  return Boolean(game.armed);
}

export function stepGame(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.elapsed += dt;
  const edge = currentEdge(game);

  if (game.air) {
    const travel = Math.min(dt * edge.speed, edge.gap - game.air.distance);
    game.air.distance += travel;
    game.distance += travel;
    const progress = game.air.distance / edge.gap;
    game.x = edge.endX + edge.facing.x * game.air.distance;
    game.z = edge.endZ + edge.facing.z * game.air.distance;
    game.y = 4 * PHYSICS.jumpRise * progress * (1 - progress);
    if (progress >= 1 - 1e-8) {
      game.events.push({ type: 'land', x: game.x, z: game.z });
      advance(game);
    }
    return;
  }

  const travel = Math.min(dt * edge.speed, edge.length - game.offset);
  game.offset += travel;
  game.distance += travel;
  game.x = edge.x + edge.facing.x * game.offset;
  game.z = edge.z + edge.facing.z * game.offset;
  if (!game.selection && game.index >= game.course.length - 4 && edge.section === game.built - 1) {
    const last = game.course.at(-1);
    appendStage(game, (last.stage + 1) % STAGES.length, last.endX, last.endZ, last.facing);
  }
  if (game.offset < edge.length - 1e-8) return;

  if (edge.kind === 'finish') {
    game.phase = 'victory';
    game.points += 250;
    game.events.push({ type: 'win', x: game.x, z: game.z });
  } else if (edge.kind === 'checkpoint') {
    game.points += 150;
    game.events.push({ type: 'checkpoint', x: game.x, z: game.z });
    advance(game);
  } else if (game.armed) {
    const precise = game.armed === 'perfect';
    game.combo++;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    game.cleared++;
    const points = (precise ? 75 : 40) + 10 * Math.min(game.combo - 1, 12);
    game.points += points;
    game.events.push({ type: edge.kind, precise, points, combo: game.combo, x: game.x, z: game.z });
    if (edge.kind === 'jump') game.air = { distance: 0 };
    else advance(game);
  } else {
    game.phase = 'gameover';
    game.events.push({ type: 'fall', x: game.x, z: game.z });
  }
}

function advance(game) {
  game.index++;
  if (game.index > 13) {
    game.course.splice(0, 7);
    game.index -= 7;
  }
  const edge = currentEdge(game);
  game.stage = edge.stage;
  game.x = edge.x;
  game.z = edge.z;
  game.y = 0;
  game.air = null;
  game.armed = null;
  game.offset = 0;
  game.facing = edge.facing;
}

export function score(game) {
  return Math.floor(game.distance * 5) + game.points;
}

export function selfTests() {
  const probe = selection => createGame(selection, 'playing');
  function follow(game, until, limit = 25000) {
    for (let i = 0; i < limit && game.phase === 'playing' && !until(game); i++) {
      const edge = currentEdge(game);
      if (!game.air && !game.armed && (edge.kind === 'turn' || edge.kind === 'jump') && timing(game) <= 0.08) tap(game);
      stepGame(game, PHYSICS.step);
      game.events.length = 0;
    }
  }
  const checks = {
    initialState: () => {
      const game = createGame();
      stepGame(game, 1);
      return game.phase === 'title' && game.tick === 0 && game.distance === 0 && !tap(game);
    },
    earlyTap: () => {
      const game = probe(1);
      game.combo = 2;
      return !tap(game) && game.combo === 0 && game.events[0]?.type === 'early';
    },
    timedTurn: () => {
      const game = probe(1);
      follow(game, state => state.cleared === 1);
      return game.facing.x === -1 && game.combo === 1 && score(game) >= 75;
    },
    leapAndLanding: () => {
      const game = probe(2);
      follow(game, state => state.y > 0.8);
      const airborne = game.air && game.y > 0.8;
      follow(game, state => state.index === 1);
      return airborne && game.air === null && game.y === 0 && game.z > 7 && game.cleared === 1;
    },
    missedEdge: () => {
      const game = probe(1);
      while (game.phase === 'playing') stepGame(game, PHYSICS.step);
      return game.phase === 'gameover' && game.events.at(-1)?.type === 'fall' && !tap(game);
    },
    allHandcraftedRoutes: () => STAGES.every((stage, index) => {
      const game = probe(index + 1);
      follow(game, () => false);
      return game.phase === 'victory' && game.cleared === stage.beats.length;
    }),
    endlessRollover: () => {
      const game = probe(0);
      follow(game, state => currentEdge(state).section >= STAGES.length, 70000);
      const edge = currentEdge(game);
      return game.phase === 'playing' && edge.section === STAGES.length && edge.speed > STAGES[0].speed
        && game.distance > 200 && game.course.length <= 32;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, test]) => {
    try {
      const pass = Boolean(test());
      return [name, { pass, detail: pass ? 'Expected behavior confirmed.' : 'Game state differed from the expected outcome.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
