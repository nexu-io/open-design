import { FIELD, getHole, LEVELS, PHYSICS as P } from './config.js';

export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function nearestRoute(x, y, route) {
  let closest;
  let distance = Infinity;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
    const px = a.x + t * dx, py = a.y + t * dy;
    const d = Math.hypot(x - px, y - py);
    if (d < distance) {
      closest = { x: px, y: py, distance: d };
      distance = d;
    }
  }
  return closest;
}

export const insideArea = (x, y, a) => ((x - a.x) / a.rx) ** 2 + ((y - a.y) / a.ry) ** 2 < 1;

function hitWall(x, y, wall) {
  const dx = x - clamp(x, wall.x, wall.x + wall.w);
  const dy = y - clamp(y, wall.y, wall.y + wall.h);
  const distance = Math.hypot(dx, dy);
  if (distance >= P.ball) return null;
  if (distance > 0) return { nx: dx / distance, ny: dy / distance };
  return [
    { d: x - wall.x, nx: -1, ny: 0 }, { d: wall.x + wall.w - x, nx: 1, ny: 0 },
    { d: y - wall.y, nx: 0, ny: -1 }, { d: wall.y + wall.h - y, nx: 0, ny: 1 },
  ].reduce((a, b) => a.d < b.d ? a : b);
}

export function createGame({ best = 0, onEvent = () => {} } = {}) {
  const state = { phase: 'title', mode: 'endless', startIndex: 0, index: 0, rotation: 0, hole: getHole(0), best, completed: 0, total: 0, score: 0, tick: 0 };
  let accumulator = 0;

  function resetHole() {
    state.hole = getHole(state.index, state.rotation);
    state.ball = { ...state.hole.tee, vx: 0, vy: 0 };
    state.lie = { ...state.hole.tee };
    state.strokes = 0;
    state.time = P.timeLimit;
    state.moving = false;
    state.splash = 0;
    state.message = '';
    state.reason = '';
    state.finished = false;
    accumulator = 0;
  }

  function preview(index) {
    if (state.phase !== 'title' || !LEVELS[index]) return false;
    state.index = index;
    state.rotation = 0;
    resetHole();
    return true;
  }

  function start(index = state.startIndex, mode = state.mode) {
    state.startIndex = Number.isInteger(index) ? clamp(index, 0, LEVELS.length - 1) : 0;
    state.index = state.startIndex;
    state.mode = mode === 'course' ? 'course' : 'endless';
    state.rotation = state.total = state.completed = state.score = 0;
    resetHole();
    state.phase = 'playing';
    onEvent('start');
    return true;
  }

  function home() {
    state.phase = 'title';
    return preview(state.startIndex);
  }

  function next() {
    if (state.phase !== 'victory' || state.finished) return false;
    state.index++;
    if (state.index === LEVELS.length) {
      state.index = 0;
      if (state.mode === 'endless') state.rotation++;
    }
    resetHole();
    state.phase = 'playing';
    onEvent('start');
    return true;
  }

  function pause() {
    if (state.phase !== 'playing') return false;
    state.phase = 'paused';
    return true;
  }

  function resume() {
    if (state.phase !== 'paused') return false;
    state.phase = 'playing';
    return true;
  }

  function shoot(dx, dy) {
    const pull = Math.hypot(dx, dy);
    if (state.phase !== 'playing' || state.moving || !Number.isFinite(pull) || pull < P.minPull) return false;
    const power = Math.min(pull / P.pull, 1);
    const speed = P.maxSpeed * power ** 1.28;
    state.lie = { x: state.ball.x, y: state.ball.y };
    state.ball.vx = dx / pull * speed;
    state.ball.vy = dy / pull * speed;
    state.strokes++;
    state.total++;
    state.moving = true;
    state.message = '';
    onEvent('shot', { ...state.ball, power });
    return true;
  }

  function lose(reason) {
    state.phase = 'gameover';
    state.reason = reason;
    onEvent('loss');
  }

  function sink() {
    Object.assign(state.ball, state.hole.cup, { vx: 0, vy: 0 });
    state.moving = false;
    const relative = state.strokes - state.hole.par;
    state.completed++;
    state.best = Math.max(state.best, state.completed);
    const points = Math.max(30, 100 - relative * 20) + 10 * Math.min(state.completed - 1, 10);
    state.score += points;
    state.message = state.strokes === 1 ? 'Hole in one!' : relative <= -2 ? 'Eagle!' :
      relative === -1 ? 'Birdie!' : relative === 0 ? 'Par!' : relative === 1 ? 'Bogey' : 'Holed out';
    state.finished = state.mode === 'course' && state.completed === LEVELS.length;
    state.phase = 'victory';
    onEvent('cup', { ...state.ball, label: state.message, points, streak: state.completed });
  }

  function reflect(nx, ny, material) {
    const ball = state.ball;
    const dot = ball.vx * nx + ball.vy * ny;
    if (dot >= 0) return;
    const force = (1 + P.rebound) * dot;
    ball.vx -= force * nx;
    ball.vy -= force * ny;
    if (-dot > 30) onEvent('bounce', { ...ball, power: Math.min(-dot / P.maxSpeed, 1), material });
  }

  function checkStrokeLimit() {
    if (state.strokes >= state.hole.par + P.strokeAllowance) lose('strokes');
  }

  function simulate(dt) {
    const { ball, hole } = state;
    state.time = Math.max(0, state.time - dt);
    if (state.time <= 1e-8) return lose('time');
    if (!state.moving) return;
    if (state.splash > 0) {
      state.splash -= dt;
      if (state.splash <= 0) {
        Object.assign(ball, state.lie, { vx: 0, vy: 0 });
        state.splash = 0;
        state.moving = false;
        checkStrokeLimit();
      }
      return;
    }

    const x = ball.x + ball.vx * dt, y = ball.y + ball.vy * dt;
    const nearest = nearestRoute(x, y, hole.route);
    const edge = hole.width - P.ball;
    const wall = hole.walls.map((w) => hitWall(x, y, w)).find(Boolean);
    if (nearest.distance > edge) {
      reflect((nearest.x - x) / nearest.distance, (nearest.y - y) / nearest.distance, 'edge');
    } else if (wall) {
      reflect(wall.nx, wall.ny, 'stone');
    } else {
      ball.x = x;
      ball.y = y;
    }

    if (hole.water.some((area) => insideArea(ball.x, ball.y, area))) {
      state.splash = .55;
      state.strokes++;
      state.total++;
      state.message = 'Water hazard · +1 stroke';
      onEvent('water', { ...ball });
      return;
    }
    const speed = Math.hypot(ball.vx, ball.vy);
    if (Math.hypot(ball.x - hole.cup.x, ball.y - hole.cup.y) < P.cup && speed < P.cupSpeed) return sink();

    const sand = hole.sand.some((area) => insideArea(ball.x, ball.y, area));
    const friction = Math.exp(-(sand ? P.sandDrag : P.grassDrag) * dt);
    ball.vx *= friction;
    ball.vy *= friction;
    if (speed * friction < P.stop) {
      ball.vx = ball.vy = 0;
      state.moving = false;
      checkStrokeLimit();
    }
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    accumulator += Math.min(dt, .05);
    while (accumulator >= P.step && state.phase === 'playing') {
      accumulator -= P.step;
      state.tick++;
      simulate(P.step);
    }
  }

  resetHole();
  return { state, preview, start, home, next, pause, resume, shoot, update };
}

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try {
      tests[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };
  check('course', 'Ten editable holes and seeded variants fit the field.', () =>
    LEVELS.length === 10 && LEVELS.every((_, index) => [0, 1, 2].every((rotation) => {
      const { route, width } = getHole(index, rotation);
      return route.every(({ x, y }) => x - width > 0 && x + width < FIELD.width && y - width > 0 && y + width < FIELD.height);
    })));
  check('shoot', 'Pull threshold, stroke counting and fixed-step motion.', () => {
    const game = createGame();
    game.start();
    const y = game.state.ball.y;
    if (game.shoot(1, 1) || !game.shoot(0, -55) || game.shoot(0, -55)) return false;
    game.update(.04);
    return game.state.strokes === 1 && game.state.ball.y < y && game.state.tick === 4;
  });
  check('pause', 'Pausing freezes the simulation clock and motion.', () => {
    const game = createGame();
    game.start();
    game.pause();
    game.update(.05);
    return game.state.tick === 0 && game.resume() && game.state.phase === 'playing';
  });
  check('water', 'Water adds a penalty and returns the ball to its lie.', () => {
    const game = createGame();
    game.start(3);
    const { state } = game;
    game.shoot(0, -40);
    Object.assign(state.ball, state.hole.water[0]);
    for (let i = 0; i < 40; i++) game.update(1 / 60);
    return state.strokes === 2 && state.total === 2 && !state.moving && state.ball.y === state.hole.tee.y;
  });
  check('wall', 'A ball striking a wall is reflected into the fairway.', () => {
    const game = createGame();
    game.start(2);
    const { state } = game;
    const wall = state.hole.walls[0];
    Object.assign(state.ball, { x: wall.x + wall.w / 2, y: wall.y + wall.h + P.ball + 1 });
    game.shoot(0, -45);
    game.update(.04);
    return state.ball.vy > 0;
  });
  check('progression', 'A sink records score and streak, then advances the hole.', () => {
    const game = createGame();
    game.start();
    game.shoot(0, -20);
    Object.assign(game.state.ball, game.state.hole.cup, { vx: 0, vy: -30 });
    game.update(.02);
    return game.state.phase === 'victory' && game.state.score > 0 && game.state.best === 1 &&
      game.next() && game.state.index === 1 && game.state.strokes === 0 && game.state.total === 1;
  });
  check('timeout', 'An expired hole is a loss and the clock stops.', () => {
    const game = createGame();
    game.start();
    game.state.time = .01;
    game.update(.05);
    const tick = game.state.tick;
    game.update(.05);
    return game.state.phase === 'gameover' && game.state.reason === 'time' && game.state.tick === tick;
  });
  return tests;
}
