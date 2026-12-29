import { FIELD, LEVELS, PENCIL, SCORING, WATER } from './config.js';

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const fillRatio = game => Math.min(1, game.caught / WATER.goal);

function segment(x1, y1, x2, y2, radius) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return { x1, y1, dx, dy, inverseLength: 1 / (dx * dx + dy * dy), radius };
}

export function createGame(notify = () => {}) {
  const game = {
    phase: 'ready', levelIndex: 0, level: LEVELS[0], tick: 0, elapsed: 0, carry: 0,
    points: [], solids: [], drops: [], length: 0, drawing: false, pouring: false,
    caught: 0, spilled: 0, emitted: 0, score: 0, stars: 0, seed: 31,
  };

  function select(index) {
    game.levelIndex = clamp(index, 0, LEVELS.length - 1);
    game.level = LEVELS[game.levelIndex];
  }

  function start(index = game.levelIndex) {
    select(index);
    Object.assign(game, {
      phase: 'playing', elapsed: 0, carry: 0, points: [], drops: [], length: 0,
      drawing: false, pouring: false, caught: 0, spilled: 0, emitted: 0,
      score: 0, stars: 0, seed: 31 + game.levelIndex,
      solids: game.level.rails.map(r => segment(r.x1, r.y1, r.x2, r.y2, r.radius)),
    });
    notify('start');
  }

  function point(x, y) {
    return { x: clamp(x, 10, FIELD.width - 10), y: clamp(y, FIELD.drawTop, FIELD.drawBottom) };
  }

  function begin(x, y) {
    if (game.phase !== 'playing' || game.pouring || game.drawing ||
        !Number.isFinite(x) || !Number.isFinite(y) || y < FIELD.drawTop || y > FIELD.drawBottom) return false;
    game.points = [point(x, y)];
    game.drawing = true;
    return true;
  }

  function move(x, y) {
    if (game.phase !== 'playing' || !game.drawing || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const from = game.points.at(-1);
    const to = point(x, y);
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const available = game.level.ink - game.length;
    if (available < 0.01 || distance < Math.min(2, available)) return false;
    const travel = Math.min(distance, available);
    const pieces = Math.ceil(travel / PENCIL.spacing);
    for (let i = 1; i <= pieces; i++) {
      const t = travel / distance * i / pieces;
      game.points.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    }
    game.length += travel;
    return true;
  }

  function cancel() {
    if (!game.drawing) return false;
    game.drawing = false;
    game.points = [];
    game.length = 0;
    return true;
  }

  function end() {
    if (game.phase !== 'playing' || !game.drawing) return false;
    if (game.length < PENCIL.minimum) {
      cancel();
      return false;
    }
    game.drawing = false;
    game.pouring = true;
    for (let i = 1; i < game.points.length; i++) {
      const a = game.points[i - 1];
      const b = game.points[i];
      game.solids.push(segment(a.x, a.y, b.x, b.y, PENCIL.radius));
    }
    notify('pour');
    return true;
  }

  function random() {
    game.seed = (Math.imul(game.seed, 1664525) + 1013904223) >>> 0;
    return game.seed / 4294967296;
  }

  function spawn() {
    const source = game.level.sources[game.emitted % game.level.sources.length];
    game.emitted++;
    game.drops.push({
      x: source.x + (random() - 0.5) * 11, y: source.y,
      vx: source.velocity + (random() - 0.5) * 24, vy: 67 + random() * 25,
      age: 0, size: 2.5 + random() * 2.1,
    });
  }

  function resolve(drop, solid) {
    const dx = drop.x - solid.x1;
    const dy = drop.y - solid.y1;
    const t = clamp((dx * solid.dx + dy * solid.dy) * solid.inverseLength, 0, 1);
    const nx = dx - solid.dx * t;
    const ny = dy - solid.dy * t;
    const limit = solid.radius + WATER.radius;
    const distance = Math.hypot(nx, ny);
    if (distance >= limit || distance === 0) return;
    const ux = nx / distance;
    const uy = ny / distance;
    drop.x += ux * (limit - distance);
    drop.y += uy * (limit - distance);
    const approach = drop.vx * ux + drop.vy * uy;
    if (approach < 0) {
      const restitution = approach < -95 ? 1.07 : 1;
      drop.vx = (drop.vx - ux * approach * restitution) * 0.994;
      drop.vy = (drop.vy - uy * approach * restitution) * 0.994;
    }
  }

  function finish(won) {
    game.phase = won ? 'win' : 'loss';
    if (won) {
      game.stars = game.length <= game.level.gold ? 3 : game.length <= game.level.ink * 0.91 ? 2 : 1;
      game.score += game.stars * SCORING.star;
    }
    notify(game.phase);
  }

  function simulate(dt) {
    game.elapsed += dt;
    while (game.emitted < WATER.supply && game.emitted / WATER.rate <= game.elapsed) spawn();
    const { cup } = game.level;
    for (let i = game.drops.length - 1; i >= 0; i--) {
      const drop = game.drops[i];
      const oldX = drop.x;
      const oldY = drop.y;
      drop.age += dt;
      drop.vy = Math.min(680, drop.vy + WATER.gravity * dt);
      drop.x += drop.vx * dt;
      drop.y += drop.vy * dt;
      for (const solid of game.solids) resolve(drop, solid);
      if (oldY <= cup.y && drop.y > cup.y) {
        const x = oldX + (drop.x - oldX) * (cup.y - oldY) / (drop.y - oldY);
        if (Math.abs(x - cup.x) < cup.width / 2 - 4) {
          game.drops.splice(i, 1);
          game.caught++;
          game.score += SCORING.drop;
          notify('catch', { x, y: cup.y });
          if (game.caught >= WATER.goal) {
            finish(true);
            return;
          }
          continue;
        }
      }
      if (drop.y > FIELD.height + 18 || drop.x < -18 || drop.x > FIELD.width + 18 || drop.age > 5) {
        game.drops.splice(i, 1);
        game.spilled++;
      }
    }
    if (game.spilled > WATER.supply - WATER.goal || game.elapsed >= WATER.deadline) finish(false);
  }

  function update(dt) {
    if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    game.tick++;
    if (!game.pouring) return;
    game.carry += Math.min(dt, 0.05);
    while (game.carry >= WATER.step && game.phase === 'playing') {
      game.carry -= WATER.step;
      simulate(WATER.step);
    }
  }

  function pause() {
    if (game.phase !== 'playing') return false;
    cancel();
    game.phase = 'paused';
    return true;
  }

  function resume() {
    if (game.phase !== 'paused') return false;
    game.phase = 'playing';
    return true;
  }

  function title() {
    game.phase = 'ready';
    cancel();
  }

  return { game, select, start, begin, move, cancel, end, update, pause, resume, title };
}
