import { BOARD as B, PALETTE, STAGE_COUNT, stageFor } from './config.js';

const LEFT = B.left + B.radius;
const RIGHT = B.right - B.radius;
const TOP = B.ceiling + B.radius;
const EPSILON = 0.0001;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function aimVector(x, y, origin) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || y >= B.floor - 5) return null;
  const angle = clamp(Math.atan2(x - origin, B.floor - y), -1.39, 1.39);
  return { x: Math.sin(angle), y: -Math.cos(angle) };
}

function layout(rows, power, offset = 0) {
  return rows.flatMap((line, row) => [...line].flatMap((cell, col) => {
    if (cell === '.') return [];
    const bonus = cell === '+';
    return [{
      x: B.gridX + col * B.columnStep, y: B.gridY + (row + offset) * B.rowStep,
      hp: bonus ? 1 : Number(cell) * power, color: (row + offset + Math.floor(col / 2)) % PALETTE.length,
      bonus, flash: 0,
    }];
  }));
}

function brickDistance(x, y, dx, dy, brick) {
  const left = brick.x - B.radius;
  const right = brick.x + B.brickWidth + B.radius;
  const top = brick.y - B.radius;
  const bottom = brick.y + B.brickHeight + B.radius;
  if ((!dx && (x < left || x > right)) || (!dy && (y < top || y > bottom))) return null;
  const nearX = dx ? ((dx > 0 ? left : right) - x) / dx : -Infinity;
  const farX = dx ? ((dx > 0 ? right : left) - x) / dx : Infinity;
  const nearY = dy ? ((dy > 0 ? top : bottom) - y) / dy : -Infinity;
  const farY = dy ? ((dy > 0 ? bottom : top) - y) / dy : Infinity;
  const distance = Math.max(nearX, nearY);
  if (distance < -EPSILON || distance > Math.min(farX, farY)) return null;
  return { distance: Math.max(0, distance), flipX: nearX >= nearY, flipY: nearY >= nearX };
}

// Simulation and aim guide use the same swept collision query.
function trace(x, y, dx, dy, distance, bricks) {
  let event = { distance, type: 'travel' };
  const wallX = dx ? ((dx < 0 ? LEFT : RIGHT) - x) / dx : Infinity;
  const wallY = dy ? ((dy < 0 ? TOP : B.floor) - y) / dy : Infinity;
  if (wallX <= distance || wallY <= distance) {
    const vertical = wallY <= wallX;
    event = {
      distance: Math.max(0, Math.min(wallX, wallY)),
      type: vertical && dy > 0 ? 'return' : 'rail',
      flipX: wallX <= wallY, flipY: vertical,
    };
  }
  const endX = x + dx * event.distance;
  const endY = y + dy * event.distance;
  const minX = Math.min(x, endX) - B.radius;
  const maxX = Math.max(x, endX) + B.radius;
  const minY = Math.min(y, endY) - B.radius;
  const maxY = Math.max(y, endY) + B.radius;
  for (const brick of bricks) {
    if (!brick.hp || maxX < brick.x || minX > brick.x + B.brickWidth ||
        maxY < brick.y || minY > brick.y + B.brickHeight) continue;
    const hit = brickDistance(x, y, dx, dy, brick);
    if (hit && hit.distance < event.distance) event = { ...hit, type: 'brick', brick };
  }
  return event;
}

export function createGame(emit = () => {}) {
  const game = {
    phase: 'title', level: 1, score: 0, tick: 0, origin: B.width / 2,
    bricks: [], balls: [], reserve: [], ballCount: 0, pending: 0,
    volley: 0, hits: 0, broken: 0, combo: 0, aim: null, returnX: null,
    bonusBalls: 0, elapsed: 0, launchClock: 0, power: 0, banked: 0,
    layoutShift: 0, denseFeed: false, relay: false, streak: 0, targets: 0,
  };

  function start(number = game.level, score = 0) {
    if (!Number.isFinite(number)) return false;
    const level = clamp(Math.trunc(number), 1, STAGE_COUNT);
    const stage = stageFor(level);
    Object.assign(game, {
      phase: 'playing', level, score, origin: B.width / 2,
      bricks: layout(stage.rows, stage.power), balls: [], reserve: [...stage.reserve],
      ballCount: stage.balls, pending: 0, volley: 0, hits: 0, broken: 0, combo: 0,
      aim: null, returnX: null, bonusBalls: 0, elapsed: 0, launchClock: 0,
      power: stage.power, direction: null, banked: 0, layoutShift: 0,
      denseFeed: level >= 410, relay: Boolean(stage.relay), streak: 0,
      targets: [...stage.rows, ...stage.reserve].reduce((sum, row) => sum + row.replaceAll('.', '').length, 0),
    });
    emit('start', { level });
    return true;
  }

  function canAim() {
    return game.phase === 'playing' && !game.pending && !game.balls.length && game.layoutShift === 0;
  }

  function aimAt(x, y) {
    game.aim = canAim() ? aimVector(x, y, game.origin) : null;
    return Boolean(game.aim);
  }

  function fire() {
    if (!canAim() || !game.aim) return false;
    Object.assign(game, {
      direction: game.aim, aim: null, pending: game.ballCount, launchClock: 0,
      elapsed: 0, returnX: null, combo: 0, volley: game.volley + 1,
    });
    emit('launch', { x: game.origin, y: B.floor });
    return true;
  }

  function guide() {
    if (!game.aim) return [];
    let { x: dx, y: dy } = game.aim;
    let x = game.origin;
    let y = B.floor;
    const points = [{ x, y }];
    for (let i = 0; i < 4; i++) {
      const hit = trace(x, y, dx, dy, 950, game.bricks);
      x += dx * hit.distance;
      y += dy * hit.distance;
      points.push({ x, y, type: hit.type });
      if (hit.type !== 'rail') break;
      if (hit.flipX) dx = -dx;
      if (hit.flipY) dy = -dy;
    }
    return points;
  }

  function feed(count, advance = false) {
    const rows = game.reserve.splice(0, count);
    const shift = Math.max(rows.length, Number(advance)) * B.rowStep;
    if (!shift) return;
    for (const brick of game.bricks) brick.y += shift;
    game.bricks.push(...layout(rows, game.power));
    game.layoutShift = advance ? shift : 0;
  }

  function finish(phase) {
    game.phase = phase;
    game.aim = null;
    game.pending = 0;
    game.balls = [];
    emit(phase, { level: game.level, score: game.score });
  }

  function strike(brick, ball) {
    brick.hp--;
    brick.flash = 0.17;
    game.hits++;
    const bank = ball.banked;
    if (bank) game.banked++;
    if (brick.hp) {
      const points = bank ? 3 : 1;
      game.score += points;
      emit('chip', { x: ball.x, y: ball.y, color: brick.color, bank, points });
      return;
    }
    game.broken++;
    game.combo++;
    game.streak = Math.max(game.streak, game.combo);
    if (brick.bonus) game.bonusBalls += 4;
    const points = 10 + Math.min(40, game.combo * 2) + (bank ? 8 : 0);
    game.score += points;
    emit(brick.bonus ? 'bonus' : 'break', {
      x: brick.x + B.brickWidth / 2, y: brick.y + B.brickHeight / 2,
      color: brick.color, bank, points, combo: game.combo,
    });
  }

  function discharge(ball) {
    // In the relay vaults, a roof bank sends two sparks through the open lane.
    for (let i = 0; i < 2; i++) {
      let target;
      let nearest = Infinity;
      for (const brick of game.bricks) {
        if (!brick.hp) continue;
        const distance = Math.abs(brick.x + B.brickWidth / 2 - ball.x) + brick.y * .45;
        if (distance < nearest) {
          target = brick;
          nearest = distance;
        }
      }
      if (!target) return;
      emit('relay', { x: ball.x, y: ball.y, toX: target.x + B.brickWidth / 2, toY: target.y + B.brickHeight / 2 });
      strike(target, ball);
    }
  }

  function move(ball, dt) {
    let left = B.speed * dt;
    for (let i = 0; i < 8 && left > EPSILON; i++) {
      const hit = trace(ball.x, ball.y, ball.dx, ball.dy, left, game.bricks);
      ball.x += ball.dx * hit.distance;
      ball.y += ball.dy * hit.distance;
      left -= hit.distance;
      if (hit.type === 'return') {
        game.returnX ??= clamp(ball.x, LEFT, RIGHT);
        return false;
      }
      if (hit.type === 'brick') {
        strike(hit.brick, ball);
        ball.banked = false;
      }
      if (hit.type === 'rail' && hit.flipY) {
        ball.banked = true;
        emit('bank', { x: ball.x, y: ball.y });
        if (game.relay) discharge(ball);
      }
      if (hit.flipX) ball.dx = -ball.dx;
      if (hit.flipY) ball.dy = -ball.dy;
      if (hit.flipX || hit.flipY) {
        ball.x += ball.dx * EPSILON;
        ball.y += ball.dy * EPSILON;
      }
    }
    return true;
  }

  function update(dt) {
    if (game.phase !== 'playing') return;
    game.tick++;
    game.layoutShift = Math.max(0, game.layoutShift - dt * 185);
    for (const brick of game.bricks) brick.flash = Math.max(0, brick.flash - dt);
    if (!game.balls.length && !game.pending) return;
    game.elapsed += dt;
    game.launchClock -= dt;
    while (game.pending && game.launchClock <= 0) {
      game.balls.push({ x: game.origin, y: B.floor, dx: game.direction.x, dy: game.direction.y, banked: false });
      game.pending--;
      game.launchClock += B.interval;
    }
    game.balls = game.balls.filter(ball => move(ball, dt));
    game.bricks = game.bricks.filter(brick => brick.hp > 0);
    if (!game.bricks.length) {
      if (!game.reserve.length) return finish('victory');
      // A cleared rack reloads immediately, allowing one volley to clear several racks.
      const count = Math.min(game.reserve.length, game.denseFeed ? 5 : 2);
      const incoming = layout(game.reserve.slice(0, count), game.power);
      const spaceFree = incoming.every(brick => game.balls.every(ball =>
        ball.x < brick.x - B.radius || ball.x > brick.x + B.brickWidth + B.radius ||
        ball.y < brick.y - B.radius || ball.y > brick.y + B.brickHeight + B.radius));
      if (spaceFree) feed(count);
    }
    if (game.elapsed >= B.maxVolley) {
      game.returnX ??= game.balls[0]?.x ?? game.origin;
      game.balls = [];
      game.pending = 0;
    }
    if (game.balls.length || game.pending) return;
    game.origin = clamp(game.returnX ?? game.origin, LEFT, RIGHT);
    game.ballCount = Math.min(B.maxBalls, game.ballCount + 2 + game.bonusBalls);
    game.bonusBalls = 0;
    feed(1, true);
    if (game.bricks.some(brick => brick.y + B.brickHeight >= B.danger)) return finish('gameover');
    emit('settle', { x: game.origin, y: B.floor });
  }

  function pause() {
    if (game.phase !== 'playing') return false;
    game.phase = 'paused';
    game.aim = null;
    return true;
  }

  function resume() {
    if (game.phase !== 'paused') return false;
    game.phase = 'playing';
    return true;
  }

  const demo = layout([
    '..2...2..', '.23...32.', '134.+.431', '24.....42', '.23...32.', '...222...',
  ], 5, 5);
  return { game, demo, start, canAim, aimAt, fire, guide, update, pause, resume };
}
