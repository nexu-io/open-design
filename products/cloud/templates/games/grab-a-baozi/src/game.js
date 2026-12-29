import { BOARD, LEVELS, RULES, TURN } from './config.js';

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const angleGap = (angle, target = BOARD.catchAngle) =>
  Math.abs(Math.atan2(Math.sin(angle - target), Math.cos(angle - target)));

export function orbitPoint(angle) {
  return {
    x: BOARD.centerX + Math.cos(angle) * BOARD.orbitX,
    y: BOARD.centerY + Math.sin(angle) * BOARD.orbitY,
  };
}

export function rotationAt(stage, elapsed) {
  const beat = 2.4;
  return BOARD.catchAngle - Math.sign(stage.speed) * 0.76
    + stage.speed * (elapsed + stage.pulse * (1 - Math.cos(elapsed * beat)) / beat);
}

export function bunAngle(bun, stage, elapsed) {
  return bun.offset + rotationAt(stage, elapsed);
}

function newRound(level, phase) {
  const stage = LEVELS[level];
  const buns = Array.from({ length: stage.slots }, (_, slot) => {
    const type = slot % 3 === 2 && Math.floor(slot / 3) < stage.chili ? 'chili'
      : slot % 3 === 1 && Math.floor(slot / 3) < stage.gold ? 'gold' : 'plain';
    return { offset: slot * TURN / stage.slots, type, readyAt: 0 };
  });
  return {
    level, stage, phase, buns,
    elapsed: 0, remaining: stage.time, tick: 0,
    score: 0, catches: 0, streak: 0, bestStreak: 0, misses: 0, perfects: 0,
    snap: null,
  };
}

export function targetAt(state, elapsed) {
  let nearest = null;
  let distance = Infinity;
  for (const bun of state.buns) {
    if (bun.readyAt > elapsed) continue;
    const gap = angleGap(bunAngle(bun, state.stage, elapsed));
    if (gap < distance) {
      nearest = bun;
      distance = gap;
    }
  }
  return { bun: distance <= state.stage.window ? nearest : null, distance };
}

export function createGame(onEvent = () => {}) {
  let state = newRound(0, 'title');

  function reset(level, phase) {
    state = newRound(level, phase);
    if (phase === 'playing') onEvent({ type: 'start' });
    return true;
  }

  function finish(phase) {
    state.phase = phase;
    onEvent({ type: phase });
  }

  function strike(elapsed) {
    const { bun, distance } = targetAt(state, elapsed);
    state.snap.resolved = true;

    if (!bun || bun.type === 'chili') {
      state.streak = 0;
      state.misses += 1;
      if (bun) {
        bun.readyAt = elapsed + RULES.refill;
        state.remaining = Math.max(0, state.remaining - RULES.chiliPenalty);
        state.snap.held = bun.type;
      }
      onEvent({ type: bun ? 'chili' : 'miss' });
      return;
    }

    bun.readyAt = elapsed + RULES.refill;
    state.snap.held = bun.type;
    state.streak += 1;
    state.bestStreak = Math.max(state.streak, state.bestStreak);
    state.catches += 1;
    const perfect = distance <= state.stage.window * 0.37;
    if (perfect) state.perfects += 1;
    const points = (bun.type === 'gold' ? RULES.goldPoints : RULES.basePoints)
      + (perfect ? RULES.perfectPoints : 0)
      + Math.min(state.streak - 1, RULES.maxStreakBonus) * RULES.streakPoints;
    state.score += points;
    onEvent({ type: 'catch', bun: bun.type, perfect, points, streak: state.streak });
    if (state.catches >= state.stage.goal) finish('victory');
  }

  function step(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (state.phase === 'victory' && state.snap) {
      state.snap.age += dt;
      if (state.snap.age >= RULES.windup + RULES.recovery) state.snap = null;
    }
    if (state.phase !== 'playing') return;

    const active = Math.min(dt, state.remaining);
    const before = state.elapsed;
    state.tick += 1;
    state.elapsed += active;
    state.remaining -= active;

    if (state.snap) {
      const age = state.snap.age;
      state.snap.age += active;
      if (!state.snap.resolved && state.snap.age >= RULES.windup) {
        strike(before + RULES.windup - age);
      }
      if (state.snap.age >= RULES.windup + RULES.recovery) state.snap = null;
    }
    if (state.phase === 'playing' && state.remaining <= 0) finish('gameover');
  }

  function action(input) {
    const name = typeof input === 'string' ? input : input?.type ?? input?.action;
    switch (name) {
      case 'select': {
        const level = input?.level;
        return state.phase === 'title' && Number.isInteger(level) && level >= 0 && level < LEVELS.length
          ? reset(level, 'title') : false;
      }
      case 'title': return reset(state.level, 'title');
      case 'start': return state.phase === 'title' && reset(state.level, 'playing');
      case 'restart': return reset(state.level, 'playing');
      case 'next_level':
        return state.phase === 'victory' && state.level < LEVELS.length - 1 && reset(state.level + 1, 'playing');
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'tap':
      case 'grab':
      case 'snap':
      case 'primary':
        if (state.phase !== 'playing' || state.snap) return false;
        state.snap = { age: 0, resolved: false, held: null };
        onEvent({ type: 'snap' });
        return true;
      default: return false;
    }
  }

  return { get state() { return state; }, step, action };
}

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, exercise) => {
    try {
      tests[name] = { pass: Boolean(exercise()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };
  const start = () => {
    const game = createGame();
    game.action('start');
    return game;
  };
  const hit = (game, bun) => {
    const state = game.state;
    const angle = bunAngle(bun, state.stage, 0);
    state.elapsed = ((BOARD.catchAngle - angle) % TURN + TURN) % TURN / state.stage.speed - RULES.windup;
    game.action('grab');
    game.step(RULES.windup + 0.001);
  };

  check('stageSelection', 'All stages are selectable on the title screen.', () => {
    const game = createGame();
    return LEVELS.every((stage, level) => game.action({ type: 'select', level })
      && game.state.stage === stage && game.state.buns.length === stage.slots)
      && !game.action({ type: 'select', level: LEVELS.length });
  });
  check('liveTicks', 'Only a playing step advances the tick and the timer.', () => {
    const game = start();
    game.step(0.02);
    game.action('pause');
    game.step(1);
    if (game.state.tick !== 1 || game.state.remaining !== LEVELS[0].time - 0.02) return false;
    if (!game.action('resume')) return false;
    game.step(0.02);
    return game.state.tick === 2;
  });
  check('timedCatch', 'Impact awards a perfect catch and removes the bun until refill.', () => {
    const game = start();
    const bun = game.state.buns[0];
    hit(game, bun);
    return game.state.score === RULES.basePoints + RULES.perfectPoints
      && game.state.catches === 1 && game.state.perfects === 1 && bun.readyAt > game.state.elapsed;
  });
  check('streakAndGold', 'Consecutive catches award a streak bonus and gold bun points.', () => {
    const game = start();
    hit(game, game.state.buns[0]);
    game.step(RULES.recovery);
    hit(game, game.state.buns[1]);
    return game.state.streak === 2
      && game.state.score === RULES.basePoints + RULES.goldPoints + 2 * RULES.perfectPoints + RULES.streakPoints;
  });
  check('missAndCooldown', 'A miss resets the streak and rapid taps cannot queue another strike.', () => {
    const game = start();
    game.state.streak = 3;
    const pressed = game.action('tap') && !game.action('tap');
    game.step(RULES.windup + 0.001);
    return pressed && game.state.streak === 0 && game.state.misses === 1 && game.state.score === 0;
  });
  check('winAndAdvance', 'The final catch wins and the next stage starts with fresh counters.', () => {
    const game = start();
    game.state.catches = game.state.stage.goal - 1;
    hit(game, game.state.buns[0]);
    return game.state.phase === 'victory' && game.action('next_level')
      && game.state.level === 1 && game.state.phase === 'playing' && game.state.tick === 0;
  });
  check('lossAndRestart', 'An expired timer loses the round and retry clears its counters.', () => {
    const game = start();
    game.state.remaining = 0.01;
    game.step(0.02);
    return game.state.phase === 'gameover' && game.action('restart')
      && game.state.remaining === LEVELS[0].time && game.state.tick === 0;
  });
  return tests;
}
