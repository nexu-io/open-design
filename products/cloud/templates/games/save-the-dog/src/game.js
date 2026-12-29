import { FIELD, RULES, STAGES } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createGame(level = 0, phase = 'title') {
  const stage = STAGES[level];
  return {
    level, stage, phase, result: null, mode: 'draw',
    pup: { x: stage.x, y: stage.ground - 27 },
    stroke: [], spans: [], ink: 0, drawing: false,
    bees: [], events: [], spawned: 0, elapsed: 0, carry: 0, tick: 0,
    score: 0, hits: 0, combo: 0, bestCombo: 0, lastHit: -10, stars: 0,
  };
}

const emit = (game, type, x, y, extra) => game.events.push({ type, x, y, ...extra });

export function drawAction(game, { type, x, y }) {
  if (game.phase !== 'playing' || game.mode !== 'draw') return false;
  if (type === 'draw_cancel') {
    game.stroke = [];
    game.ink = 0;
    game.drawing = false;
    return true;
  }
  if (type === 'draw_end') {
    if (!game.drawing) return false;
    appendPoint(game, x, y, true);
    if (game.ink < RULES.minStroke) {
      drawAction(game, { type: 'draw_cancel' });
      return false;
    }
    game.drawing = false;
    game.spans = game.stroke.slice(1).map((point, index) => {
      const a = game.stroke[index];
      const dx = point.x - a.x;
      const dy = point.y - a.y;
      return { a, dx, dy, lengthSquared: dx * dx + dy * dy,
        left: Math.min(a.x, point.x), right: Math.max(a.x, point.x),
        top: Math.min(a.y, point.y), bottom: Math.max(a.y, point.y) };
    });
    game.mode = 'defend';
    const end = game.stroke.at(-1);
    emit(game, 'seal', end.x, end.y);
    return true;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (type === 'draw_start' && !game.drawing && inField(x, y)) {
    game.drawing = true;
    game.stroke.push({ x, y });
    emit(game, 'ink', x, y);
    return true;
  }
  return type === 'draw_move' && game.drawing && appendPoint(game, x, y);
}

function inField(x, y) {
  return x >= 0 && x <= FIELD.width && y >= FIELD.ceiling && y <= FIELD.floor;
}

function appendPoint(game, x, y, final = false) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  x = clamp(x, 0, FIELD.width);
  y = clamp(y, FIELD.ceiling, FIELD.floor);
  const last = game.stroke.at(-1);
  const dx = x - last.x;
  const dy = y - last.y;
  const distance = Math.hypot(dx, dy);
  const length = Math.min(distance, game.stage.ink - game.ink);
  if (length <= .01 || (length === distance && distance < (final ? .1 : RULES.sample))) return false;
  game.stroke.push({ x: last.x + dx * length / distance, y: last.y + dy * length / distance });
  game.ink += length;
  return true;
}

function spawnBee(game) {
  const id = game.spawned++;
  const [x, y, side] = game.stage.hives[id % game.stage.hives.length];
  const offset = Math.sin((id + 1) * 8.71) * 12;
  const bee = { id, x: x + 18 * side, y: y + 13 + offset,
    vx: side * game.stage.speed * .7, vy: 24, bump: 0, stun: 0 };
  game.bees.push(bee);
  emit(game, 'spawn', bee.x, bee.y);
}

function collideShield(game, bee) {
  const radius = RULES.strokeRadius + RULES.beeRadius;
  let contact;
  let closest = radius * radius;
  for (const span of game.spans) {
    if (bee.x < span.left - radius || bee.x > span.right + radius ||
        bee.y < span.top - radius || bee.y > span.bottom + radius) continue;
    const t = clamp(((bee.x - span.a.x) * span.dx + (bee.y - span.a.y) * span.dy) / span.lengthSquared, 0, 1);
    const dx = bee.x - (span.a.x + t * span.dx);
    const dy = bee.y - (span.a.y + t * span.dy);
    const distance = dx * dx + dy * dy;
    if (distance < closest) {
      closest = distance;
      contact = { dx, dy, span };
    }
  }
  if (!contact) return;
  const distance = Math.sqrt(closest);
  const spanLength = Math.sqrt(contact.span.lengthSquared);
  let nx = distance > .001 ? contact.dx / distance : -contact.span.dy / spanLength;
  let ny = distance > .001 ? contact.dy / distance : contact.span.dx / spanLength;
  if (distance <= .001 && bee.vx * nx + bee.vy * ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  bee.x += nx * (radius - distance + .04);
  bee.y += ny * (radius - distance + .04);
  const normalSpeed = bee.vx * nx + bee.vy * ny;
  if (normalSpeed >= 0) return;
  bee.vx -= 1.9 * normalSpeed * nx;
  bee.vy -= 1.9 * normalSpeed * ny;
  if (bee.bump > 0) return;
  bee.bump = .49;
  bee.stun = .18;
  game.hits++;
  game.combo = game.elapsed - game.lastHit < .85 ? game.combo + 1 : 1;
  game.bestCombo = Math.max(game.combo, game.bestCombo);
  game.lastHit = game.elapsed;
  const points = 10 + Math.min(game.combo - 1, 5) * 5;
  game.score += points;
  emit(game, 'bounce', bee.x - nx * RULES.beeRadius, bee.y - ny * RULES.beeRadius,
    { points, combo: game.combo });
}

function collideRock(bee, [x, y, w, h]) {
  const nearestX = clamp(bee.x, x, x + w);
  const nearestY = clamp(bee.y, y, y + h);
  let dx = bee.x - nearestX;
  let dy = bee.y - nearestY;
  let distance = Math.hypot(dx, dy);
  if (distance >= RULES.beeRadius) return;
  if (distance === 0) {
    const gaps = [bee.x - x, x + w - bee.x, bee.y - y, y + h - bee.y];
    const gap = Math.min(...gaps);
    const side = gaps.indexOf(gap);
    dx = [-1, 1, 0, 0][side];
    dy = [0, 0, -1, 1][side];
    distance = -gap;
  } else {
    dx /= distance;
    dy /= distance;
  }
  bee.x += dx * (RULES.beeRadius - distance);
  bee.y += dy * (RULES.beeRadius - distance);
  const normalSpeed = bee.vx * dx + bee.vy * dy;
  if (normalSpeed < 0) {
    bee.vx -= 1.55 * normalSpeed * dx;
    bee.vy -= 1.55 * normalSpeed * dy;
  }
}

function moveBee(game, bee, dt) {
  const { stage, pup, elapsed } = game;
  const aimX = pup.x - bee.x;
  const aimY = pup.y - bee.y;
  const heading = Math.atan2(aimY, aimX) + Math.sin(elapsed * 5.3 + bee.id * 3.83) * .45;
  bee.bump -= dt;
  bee.stun -= dt;
  const turn = bee.stun > 0 ? 1.3 : 5.4;
  bee.vx += (Math.cos(heading) * stage.speed + (stage.wind || 0) - bee.vx) * turn * dt;
  bee.vy += (Math.sin(heading) * stage.speed - bee.vy) * turn * dt;
  bee.x += bee.vx * dt;
  bee.y += bee.vy * dt;
  for (const rock of stage.rocks || []) collideRock(bee, rock);
  collideShield(game, bee);
  const radius = RULES.beeRadius;
  if (bee.x < radius || bee.x > FIELD.width - radius) {
    bee.x = clamp(bee.x, radius, FIELD.width - radius);
    bee.vx *= -.65;
  }
  if (bee.y < FIELD.ceiling || bee.y > FIELD.floor - radius) {
    bee.y = clamp(bee.y, FIELD.ceiling, FIELD.floor - radius);
    bee.vy *= -.65;
  }
  return Math.hypot(bee.x - pup.x, bee.y - pup.y) <= radius + RULES.pupRadius;
}

function step(game, dt) {
  if (game.mode === 'draw') return;
  game.elapsed = Math.min(RULES.survival, game.elapsed + dt);
  while (game.spawned < game.stage.bees && game.elapsed >= .18 + game.spawned * game.stage.every) {
    spawnBee(game);
  }
  for (const bee of game.bees) {
    if (moveBee(game, bee, dt)) {
      game.phase = 'gameover';
      game.result = 'loss';
      emit(game, 'sting', game.pup.x, game.pup.y);
      return;
    }
  }
  if (game.elapsed + 1e-8 < RULES.survival) return;
  game.elapsed = RULES.survival;
  game.phase = 'victory';
  game.result = 'win';
  const inkLeft = 1 - game.ink / game.stage.ink;
  game.stars = 1 + Number(inkLeft >= .04) + Number(inkLeft >= .16);
  game.score += 500 + Math.round(inkLeft * 250);
  emit(game, 'win', game.pup.x, game.pup.y);
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  game.tick++;
  game.carry += Math.min(dt, RULES.maxFrame);
  while (game.carry >= RULES.step && game.phase === 'playing') {
    game.carry -= RULES.step;
    step(game, RULES.step);
  }
}

export function runSelfTests() {
  const results = {};
  const verify = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const play = () => createGame(0, 'playing');
  const stroke = (game, points) => points.forEach(([x, y], index) => drawAction(game, {
    type: index === 0 ? 'draw_start' : index === points.length - 1 ? 'draw_end' : 'draw_move', x, y,
  }));
  const simulate = game => {
    for (let frame = 0; frame < 620 && game.phase === 'playing'; frame++) advance(game, 1 / 60);
  };
  verify('stageCatalog', 'Ten stages with valid perches, hives and ink budgets.', () =>
    STAGES.length === 10 && STAGES.every(stage => stage.hives.length && stage.ink >= 150 &&
      (stage.ground === FIELD.floor || stage.rocks?.some(([x, y, w]) =>
        y === stage.ground && x < stage.x && stage.x < x + w))));
  verify('drawingAndInk', 'Tap resets, long strokes clip to ink, and a sealed line cannot be redrawn.', () => {
    const game = play();
    stroke(game, [[10, 110], [11, 111]]);
    if (game.stroke.length || game.ink || game.mode !== 'draw') return false;
    stroke(game, [[10, 110], [389, 110], [389, 550]]);
    return game.ink === game.stage.ink && game.spans.length === 1 &&
      !drawAction(game, { type: 'draw_start', x: 50, y: 200 });
  });
  verify('simulationClock', 'Only playing frames advance tick; the countdown starts on release.', () => {
    const game = play();
    advance(game, 1 / 60);
    game.phase = 'paused';
    advance(game, 1 / 60);
    return game.tick === 1 && game.elapsed === 0;
  });
  verify('shieldImpact', 'Small-step contacts reverse the bee and award points.', () => {
    const game = play();
    stroke(game, [[140, 410], [250, 410]]);
    const bee = { id: 0, x: 195, y: 398, vx: 0, vy: 75, stun: 0, bump: 0 };
    moveBee(game, bee, RULES.step);
    return bee.vy < 0 && game.hits === 1 && game.score === 10;
  });
  verify('stingLoss', 'A bee reaches the unguarded pup and ends the round.', () => {
    const game = play();
    stroke(game, [[340, 145], [380, 145]]);
    simulate(game);
    return game.result === 'loss' && game.elapsed < RULES.survival;
  });
  verify('allStagesSurvivable', 'A continuous arch shelters the pup for ten seconds in every stage.', () =>
    STAGES.every(({ x, ground }, level) => {
      const game = createGame(level, 'playing');
      const width = level < 8 ? 37 : 31;
      const foot = ground - (level === 9 ? 7 : 0);
      stroke(game, [[x - width, foot], [x - width, ground - 47],
        [x, ground - 59], [x + width, ground - 47], [x + width, foot]]);
      simulate(game);
      return game.result === 'win' && game.stars >= 1 && game.hits > 0;
    }));
  return results;
}
