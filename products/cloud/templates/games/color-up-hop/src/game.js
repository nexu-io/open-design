import { FIELD, LEVELS, PALETTE } from './config.js';

export const TAU = Math.PI * 2;
export const CONTACT = FIELD.stroke / 2 + FIELD.orb;
export const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

export function createGame(level = 0, phase = 'title') {
  let floor = FIELD.start;
  let incoming = 0;
  const rings = LEVELS[level].rings.map(([radius, rise, speed, offset, exit], index) => {
    const y = floor + rise + radius;
    const accent = PALETTE.map((_, color) => color).filter(color => color !== incoming && color !== exit);
    const colors = [incoming, accent[index % accent.length], exit, accent[(index + 1) % accent.length]];
    floor = y + radius + CONTACT + 1;
    incoming = exit;
    return { y, radius, speed, angle: Math.PI / 4 + offset, colors, star: true };
  });
  return {
    phase, level, rings, floor: FIELD.start, index: 0, score: 0, stars: 0,
    combo: 0, bounces: 0, tick: 0, time: 0, lastTap: -Infinity, accumulator: 0,
    player: { x: FIELD.center, y: FIELD.start, velocity: 0, color: 0 },
    high: FIELD.start, events: [], lastImpact: null,
  };
}

export function colorAt(ring, angle) {
  const local = ((angle - ring.angle) % TAU + TAU) % TAU;
  return ring.colors[Math.floor(local / (TAU / ring.colors.length))];
}

export function hop(game) {
  if (game.phase !== 'playing' || game.time - game.lastTap < FIELD.tapInterval) return false;
  game.lastTap = game.time;
  game.bounces += 1;
  game.player.velocity = FIELD.impulse;
  game.events.push({ type: 'hop', x: game.player.x, y: game.player.y, color: game.player.color });
  return true;
}

function collide(game, ring, from, to, upward, radiusSign) {
  const center = ring.y + radiusSign * ring.radius;
  const entry = center + (upward ? -CONTACT : CONTACT);
  const crosses = upward ? from <= entry && to > entry : from >= entry && to < entry;
  if (!crosses) return false;
  const angle = radiusSign < 0 ? Math.PI / 2 : -Math.PI / 2;
  const fraction = (entry - from) / (to - from);
  const hitColor = colorAt({ ...ring, angle: ring.angle - ring.speed * FIELD.step * (1 - fraction) }, angle);
  if (hitColor === game.player.color) return false;
  game.player.y = entry;
  game.player.velocity = 0;
  game.phase = 'gameover';
  game.lastImpact = hitColor;
  game.events.push({ type: 'loss', x: game.player.x, y: entry, color: hitColor });
  return true;
}

function simulate(game) {
  const dt = FIELD.step;
  game.time += dt;
  for (const ring of game.rings) ring.angle = (ring.angle + ring.speed * dt) % TAU;
  const player = game.player;
  const ring = game.rings[game.index];
  const from = player.y;
  player.velocity -= FIELD.gravity * dt;
  const to = Math.max(game.floor, from + player.velocity * dt);
  const upward = to > from;
  if (collide(game, ring, from, to, upward, -1) || collide(game, ring, from, to, upward, 1)) return;
  player.y = to;
  if (to === game.floor) player.velocity = 0;
  game.high = Math.max(to, game.high);

  if (ring.star && to >= ring.y - 13) {
    ring.star = false;
    game.stars += 1;
    game.score += 50;
    const previous = player.color;
    player.color = ring.colors[2];
    game.events.push({ type: 'star', x: player.x, y: ring.y, color: player.color, shifted: previous !== player.color, points: 50 });
  }

  if (to < ring.y + ring.radius + CONTACT + 1) return;
  game.index += 1;
  game.combo += 1;
  game.floor = ring.y + ring.radius + CONTACT + 1;
  player.velocity = Math.min(player.velocity, 135);
  const points = 100 * game.combo;
  game.score += points;
  game.events.push({ type: 'clear', x: player.x, y: to, color: player.color, points, combo: game.combo });
  if (game.index === game.rings.length) {
    game.phase = 'victory';
    game.events.push({ type: 'win', x: player.x, y: to, color: player.color });
  }
}

export function advance(game, dt) {
  if (game.phase !== 'playing') return;
  game.accumulator += dt;
  while (game.accumulator >= FIELD.step && game.phase === 'playing') {
    game.accumulator -= FIELD.step;
    game.tick += 1;
    simulate(game);
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, test, detail) {
    try {
      const pass = Boolean(test());
      results[name] = { pass, detail: pass ? detail : 'Unexpected simulation result.' };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  }
  const testGate = (game, matches) => {
    const ring = game.rings[0];
    ring.angle = matches ? Math.PI / 4 : -Math.PI / 4;
    game.player.y = ring.y - ring.radius - CONTACT - 1;
    game.player.velocity = FIELD.impulse;
    advance(game, FIELD.step);
  };
  check('stageLayouts', () => LEVELS.length === 10 && LEVELS.every((level, index) => {
    const game = createGame(index);
    const reach = FIELD.impulse ** 2 / (2 * FIELD.gravity);
    return game.rings.every((ring, i) => {
      const prior = game.rings[i - 1];
      const floor = prior ? prior.y + prior.radius + CONTACT + 1 : FIELD.start;
      return ring.y - ring.radius - CONTACT - floor < reach &&
        ring.colors[0] === (prior ? prior.colors[2] : 0);
    });
  }), 'All ten stages connect reachable launch pads with matching entry hues.');
  check('clockAndPause', () => {
    const game = createGame();
    advance(game, .025);
    if (game.tick !== 0) return false;
    game.phase = 'playing';
    advance(game, .025);
    const tick = game.tick;
    game.phase = 'paused';
    advance(game, .025);
    return tick > 0 && game.tick === tick;
  }, 'Only active simulation advances the clock.');
  check('rhythmInput', () => {
    const game = createGame(0, 'playing');
    const jumped = hop(game) && !hop(game);
    advance(game, .025);
    return jumped && game.bounces === 1 && game.player.y > FIELD.start;
  }, 'A tap lifts the orb, and immediate duplicate input is ignored.');
  check('matchingArc', () => {
    const game = createGame(0, 'playing');
    testGate(game, true);
    return game.phase === 'playing' && game.player.y > game.rings[0].y - game.rings[0].radius - CONTACT;
  }, 'The matching entry arc lets the orb through.');
  check('wrongArc', () => {
    const game = createGame(0, 'playing');
    testGate(game, false);
    return game.phase === 'gameover' && game.events.at(-1).type === 'loss';
  }, 'A mismatch stops the orb at the arc and ends the run.');
  check('starAndColorShift', () => {
    const game = createGame(1, 'playing');
    game.player.y = game.rings[0].y - 14;
    game.player.velocity = FIELD.impulse;
    advance(game, FIELD.step * 2);
    return game.stars === 1 && game.score === 50 && game.player.color === game.rings[0].colors[2];
  }, 'A star scores once and sets the exit hue.');
  check('clearAndWin', () => {
    const game = createGame(0, 'playing');
    for (const ring of game.rings) {
      ring.star = false;
      game.player.y = ring.y + ring.radius + CONTACT;
      game.player.velocity = FIELD.impulse;
      advance(game, FIELD.step);
    }
    return game.phase === 'victory' && game.combo === 3 && game.score === 600;
  }, 'Clearing the top arcs stacks the combo and wins the stage.');
  return results;
}
