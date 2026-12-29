import { FIELD, STAGES } from './config.js';

const { width, radius, margin, playerY, gateHeight, toothDepth } = FIELD;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createGame(level = 1, phase = 'title') {
  const route = STAGES[Math.max(0, level - 1)];
  return {
    level, route, phase, x: width / 2, z: playerY, target: width / 2,
    tick: 0, time: 0, distance: 0, score: 0, combo: 0, bestCombo: 0, cleared: 0,
    gates: [], spawned: 0, nextY: FIELD.firstGateY, events: [],
  };
}

export function steer(game, x) {
  if (game.phase !== 'playing' || !Number.isFinite(x)) return false;
  game.target = clamp(x, margin, width - margin);
  return true;
}

function spawn(game) {
  const index = game.spawned;
  const endless = game.level === 0;
  const tier = endless ? Math.min(STAGES.length - 1, Math.floor(index / 6)) : game.level - 1;
  const route = STAGES[tier];
  const [base, swing, spiked] = route.gates[(endless ? index % 6 : index) % route.gates.length];
  game.gates.push({
    index, base, swing, spiked, gap: route.gap, y: game.nextY, center: base, passed: false,
  });
  game.nextY -= route.spacing;
  game.spawned += 1;
}

export function wallPoints(edge, y, side, spiked) {
  const outside = side === 1 ? 0 : width;
  const end = y + gateHeight;
  const teeth = spiked
    ? [[edge + side * toothDepth, y + 5], [edge, y + 10],
       [edge + side * toothDepth, y + 16], [edge, y + 21]]
    : [];
  return [[outside, y], [edge, y], ...teeth, [edge, end], [outside, end]];
}

export function gateWalls(gate) {
  return [
    wallPoints(gate.center - gate.gap / 2, gate.y, 1, gate.spiked),
    wallPoints(gate.center + gate.gap / 2, gate.y, -1, gate.spiked),
  ];
}

function touches(x, y, points) {
  let inside = false;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    if ((x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= radius ** 2) return true;
    if ((ay > y) !== (by > y) && x < ax + dx * (y - ay) / dy) inside = !inside;
  }
  return inside;
}

function evolve(game, dt) {
  game.time += dt;
  const pace = game.level
    ? game.route.speed
    : Math.min(305, 148 + game.cleared * 2.7 + game.time * .24);
  const travel = pace * dt;
  game.distance += travel;
  game.x += (game.target - game.x) * (1 - Math.exp(-FIELD.response * dt));
  const limit = game.level ? game.route.gates.length : Infinity;
  while (game.nextY > -gateHeight && game.spawned < limit) spawn(game);
  game.nextY += travel;

  for (const gate of game.gates) {
    gate.y += travel;
    gate.center = clamp(
      gate.base + Math.sin(game.time * (1.25 + gate.index % 4 * .16) + gate.index * 1.83) * gate.swing,
      gate.gap / 2 + 8, width - gate.gap / 2 - 8,
    );
    if (gate.y <= playerY + radius && gate.y + gateHeight >= playerY - radius
      && gateWalls(gate).some(points => touches(game.x, playerY, points))) {
      game.phase = 'gameover';
      game.events.push({ type: 'break', x: game.x, y: playerY });
      return;
    }

    if (!gate.passed && gate.y > playerY + radius) {
      gate.passed = true;
      game.cleared += 1;
      const clean = Math.abs(game.x - gate.center) <= FIELD.cleanTolerance;
      game.combo = clean ? game.combo + 1 : 0;
      game.bestCombo = Math.max(game.combo, game.bestCombo);
      const points = 100 + Math.min(game.combo, 10) * 25;
      game.score += points;
      game.events.push({ type: 'clear', x: game.x, y: playerY, points, combo: game.combo });
    }
  }
  game.gates = game.gates.filter(gate => gate.y < FIELD.height + 10);
  if (game.cleared >= limit) {
    game.phase = 'victory';
    game.events.push({ type: 'finish', x: game.x, y: playerY });
  }
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  const duration = Math.min(dt, FIELD.maxFrame);
  const steps = Math.ceil(duration / FIELD.maxStep);
  game.tick += 1;
  for (let i = 0; i < steps && game.phase === 'playing'; i += 1) evolve(game, duration / steps);
}

export function selfTests() {
  const tests = {
    initialState() {
      const game = createGame();
      return game.phase === 'title' && game.tick === 0 && game.score === 0 && game.x === width / 2;
    },
    smoothBoundedSteering() {
      const game = createGame(1, 'playing');
      steer(game, -50);
      advance(game, 1 / 60);
      return game.target === margin && game.x > margin && game.x < width / 2 && !steer(game, NaN);
    },
    stationaryPause() {
      const game = createGame(1, 'paused');
      advance(game, 1);
      return game.tick === 0 && game.distance === 0 && !steer(game, 20);
    },
    frameClamp() {
      const game = createGame(1, 'playing');
      advance(game, 2);
      return game.tick === 1 && Math.abs(game.time - FIELD.maxFrame) < 1e-8;
    },
    spikeContactShatters() {
      const game = createGame(1, 'playing');
      game.nextY = -200;
      game.gates.push({ index: 0, base: 180, swing: 0, spiked: true, gap: 100, y: playerY - 7 });
      game.x = game.target = 146;
      advance(game, 1 / 120);
      return game.phase === 'gameover' && game.events[0]?.type === 'break';
    },
    cleanChainAndVictory() {
      const game = createGame(1, 'playing');
      game.spawned = game.route.gates.length;
      game.cleared = game.spawned - 1;
      game.combo = 2;
      game.gates.push({ index: 0, base: 180, swing: 0, spiked: true, gap: 100, y: playerY + radius - .1 });
      advance(game, 1 / 120);
      return game.phase === 'victory' && game.combo === 3 && game.score === 175;
    },
    endlessContinuesPastAuthoredRoutes() {
      const game = createGame(0, 'playing');
      game.cleared = game.spawned = 80;
      advance(game, 1 / 60);
      return game.phase === 'playing' && game.spawned === 81 && game.gates.length === 1;
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? 'Verified in an isolated simulation.' : 'Simulation assertion failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
