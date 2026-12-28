import { FIELD, LEVELS, PHYSICS, UPGRADES } from './config.js';

export const clamp = (number, low, high) => Math.max(low, Math.min(high, number));

export function railBetween(from, to) {
  if (![from?.x, from?.y, to?.x, to?.y].every(Number.isFinite)) return null;
  const point = ({ x, y }) => ({
    x: clamp(x, FIELD.inset, FIELD.width - FIELD.inset),
    y: clamp(y, 22, FIELD.drain - 15),
  });
  let a = point(from);
  let b = point(to);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 14) {
    const left = clamp(a.x - PHYSICS.tapLength / 2, FIELD.inset, FIELD.width - FIELD.inset - PHYSICS.tapLength);
    a = { x: left, y: a.y };
    b = { x: left + PHYSICS.tapLength, y: a.y };
  } else if (length > PHYSICS.lineLength) {
    const fraction = PHYSICS.lineLength / length;
    b = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
  }
  return { a, b };
}

export function createGame() {
  const state = {};
  const events = [];
  const emit = (type, details = {}) => events.push({ type, ...details });
  const level = () => LEVELS[state.level];
  const benefit = (upgrade) => UPGRADES[upgrade].values[state.upgrades[upgrade]];

  function spawn() {
    const direction = state.drops % 2 ? 1 : -1;
    state.ball = {
      x: FIELD.width / 2 + (state.drops % 3 - 1) * 18,
      y: 42,
      vx: level().launch * direction,
      vy: 14,
    };
  }

  function reset(index, phase) {
    events.length = 0;
    Object.assign(state, {
      phase, level: clamp(index, 0, LEVELS.length - 1),
      tick: 0, earned: 0, cash: 0, time: 0, drops: PHYSICS.drops,
      combo: 0, bestCombo: 0, bounces: 0, upgrades: [0, 0, 0], rails: [],
      ball: null, respawn: 0, reason: '',
    });
    state.time = level().time;
    if (phase === 'playing') {
      spawn();
      emit('start');
    }
  }

  function finish(phase, reason) {
    state.phase = phase;
    state.reason = reason;
    emit(phase);
  }

  function pay(ball) {
    state.combo++;
    state.bounces++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const multiplier = 1 + Math.min(4, Math.floor((state.combo - 1) / 2)) * 0.25;
    const amount = Math.round(benefit(0) * multiplier);
    state.cash += amount;
    state.earned += amount;
    emit('cash', { x: ball.x, y: ball.y, amount, combo: state.combo });
    if (state.earned >= level().goal) finish('victory', 'Goal reached');
  }

  function collide(ball, x, y, reach, power, rail) {
    const dx = ball.x - x;
    const dy = ball.y - y;
    const distance = Math.hypot(dx, dy);
    if (distance >= reach) return false;
    const nx = distance ? dx / distance : 0;
    const ny = distance ? dy / distance : -1;
    const approach = ball.vx * nx + ball.vy * ny;
    if (approach >= -8) return false;
    ball.x = x + nx * (reach + 0.3);
    ball.y = y + ny * (reach + 0.3);
    const impulse = (power ? Math.max(-approach * 0.86, power) : -approach * 0.84) - approach;
    ball.vx += nx * impulse;
    ball.vy += ny * impulse;
    if (rail) {
      if (ny < -0.35) ball.vy = Math.min(ball.vy, -power * 0.72);
      rail.hits--;
      rail.flash = 0.18;
      pay(ball);
    } else {
      emit('bumper', { x, y });
    }
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time = Math.max(0, state.time - dt);
    if (!state.time) {
      finish('gameover', 'Time ran out');
      return;
    }

    for (const rail of state.rails) {
      rail.life -= dt;
      rail.flash = Math.max(0, rail.flash - dt);
    }
    state.rails = state.rails.filter((rail) => rail.life > 0 && rail.hits > 0);
    if (!state.ball) {
      state.respawn -= dt;
      if (state.respawn <= 0) spawn();
      return;
    }

    const ball = state.ball;
    const radius = PHYSICS.radius;
    ball.vy += PHYSICS.gravity * dt;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > PHYSICS.maxSpeed) {
      ball.vx *= PHYSICS.maxSpeed / speed;
      ball.vy *= PHYSICS.maxSpeed / speed;
    }
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    const wall = FIELD.inset + radius;
    if (ball.x < wall || ball.x > FIELD.width - wall) {
      ball.x = clamp(ball.x, wall, FIELD.width - wall);
      ball.vx *= -0.9;
    }
    if (ball.y < radius) {
      ball.y = radius;
      ball.vy = Math.abs(ball.vy) * 0.8;
    }

    for (const [x, y, size] of level().bumpers) {
      if (collide(ball, x, y, radius + size, 225)) break;
    }
    for (const rail of state.rails) {
      const { a, b } = rail;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = clamp(((ball.x - a.x) * dx + (ball.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
      if (collide(ball, a.x + dx * t, a.y + dy * t, radius + 3, benefit(2), rail)) break;
    }
    if (ball.y - radius > FIELD.drain && state.phase === 'playing') {
      emit('drop', { x: ball.x, y: FIELD.drain });
      state.ball = null;
      state.drops--;
      state.combo = 0;
      state.respawn = 0.65;
      if (!state.drops) finish('gameover', 'Out of balls');
    }
  }

  function draw(from, to = from) {
    if (state.phase !== 'playing') return false;
    const rail = railBetween(from, to);
    if (!rail) return false;
    if (state.rails.length >= benefit(1)) state.rails.shift();
    state.rails.push({ ...rail, life: PHYSICS.lineLife, hits: PHYSICS.lineHits, flash: 0.12 });
    emit('draw', { x: rail.b.x, y: rail.b.y });
    return true;
  }

  function buy(id) {
    if (state.phase !== 'playing') return false;
    const index = UPGRADES.findIndex((upgrade) => upgrade.id === id);
    if (index < 0) return false;
    const cost = UPGRADES[index].costs[state.upgrades[index]];
    if (cost === undefined || state.cash < cost) return false;
    state.cash -= cost;
    state.upgrades[index]++;
    emit('upgrade');
    return true;
  }

  function action(input) {
    const { type, level: index, from, to, id } = typeof input === 'string' ? { type: input } : input ?? {};
    const validLevel = Number.isInteger(index) && index >= 0 && index < LEVELS.length;
    switch (type) {
      case 'select_level':
        if (state.phase !== 'title' || !validLevel) return false;
        reset(index, 'title');
        break;
      case 'start':
        if (state.phase !== 'title') return false;
        reset(validLevel ? index : state.level, 'playing');
        break;
      case 'restart':
        reset(state.level, 'playing');
        break;
      case 'next_level':
        if (state.phase !== 'victory' || state.level >= LEVELS.length - 1) return false;
        reset(state.level + 1, 'playing');
        break;
      case 'title':
        reset(state.level, 'title');
        break;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        break;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        break;
      case 'draw':
        if (from === undefined && to === undefined && state.ball) {
          return draw({ x: state.ball.x, y: state.ball.y + 60 });
        }
        return draw(from, to);
      case 'upgrade':
        return buy(id);
      default:
        return false;
    }
    return true;
  }

  reset(0, 'title');
  return { state, action, step, drainEvents: () => events.splice(0) };
}

export function runSelfTests() {
  const step = (game, seconds) => {
    for (let i = 0; i < Math.ceil(seconds / PHYSICS.step); i++) game.step(PHYSICS.step);
  };
  const drawUnderBall = (game) => {
    const { x, y } = game.state.ball;
    game.action({ type: 'draw', from: { x, y: y + 58 } });
  };
  const checks = {
    'Phase and live tick': () => {
      const game = createGame();
      step(game, 1);
      const ready = game.state.phase === 'title' && game.state.tick === 0;
      game.action('start');
      step(game, 0.5);
      game.action('pause');
      const pausedTick = game.state.tick;
      step(game, 1);
      const paused = game.state.tick === pausedTick && game.state.phase === 'paused';
      game.action('resume');
      step(game, 0.1);
      return ready && paused && pausedTick > 0 && game.state.tick > pausedTick;
    },
    'Bounce and cash award': () => {
      const game = createGame();
      game.action('start');
      drawUnderBall(game);
      step(game, 0.5);
      return game.state.earned === 8 && game.state.ball.vy < 0 && game.state.combo === 1;
    },
    'Tap, capacity and rail expiry': () => {
      const game = createGame();
      game.action('start');
      for (const y of [75, 85, 95]) game.action({ type: 'draw', from: { x: 20, y } });
      const [first] = game.state.rails;
      const capped = game.state.rails.length === 2 && first.a.y === 85 && first.b.x - first.a.x === PHYSICS.tapLength;
      first.life = PHYSICS.step / 2;
      game.step(PHYSICS.step);
      return capped && game.state.rails.length === 1;
    },
    'Upgrade purchase and lifetime earnings': () => {
      const game = createGame();
      game.action('start');
      game.state.cash = 24;
      game.state.earned = 24;
      const bought = game.action({ type: 'upgrade', id: 'value' });
      const second = game.action({ type: 'upgrade', id: 'value' });
      drawUnderBall(game);
      step(game, 0.5);
      return bought && !second && game.state.cash === 13 && game.state.earned === 37;
    },
    'Stage clear and advancement': () => {
      const game = createGame();
      game.action('start');
      game.state.earned = LEVELS[0].goal - 8;
      drawUnderBall(game);
      step(game, 0.5);
      const won = game.state.phase === 'victory';
      return won && game.action('next_level') && game.state.level === 1 && game.state.tick === 0;
    },
    'Drain loss and restart': () => {
      const game = createGame();
      game.action('start');
      step(game, 18);
      const lost = game.state.phase === 'gameover' && game.state.drops === 0;
      game.action('restart');
      return lost && game.state.phase === 'playing' && game.state.drops === PHYSICS.drops && game.state.earned === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed in isolated simulation' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
