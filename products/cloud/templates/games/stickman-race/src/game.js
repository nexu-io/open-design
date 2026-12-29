import { MOTION, STAGES, VIEW } from './config.js';

const { floor } = VIEW;
const { radius, body, slideBody, gravity, jump, slideTime, coyote, buffer } = MOTION;

export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function createGame(selected = 0) {
  const events = [];
  const state = {};
  const emit = (kind, extra = {}) => events.push({ kind, x: state.x, y: state.y, ...extra });
  function reset(level, phase) {
    events.length = 0;
    Object.assign(state, {
      level, course: STAGES[level], phase, x: MOTION.spawn, y: floor, vy: 0, grounded: true,
      grace: coyote, jumpBuffer: 0, slide: 0, clock: 0, tick: 0, score: 0, streak: 0,
      bestStreak: 0, pickups: new Set(), cleared: 0, camera: 0,
    });
  }
  reset(selected, 'ready');

  function action(name, level) {
    switch (name) {
      case 'select':
        if (state.phase !== 'ready' || !Number.isInteger(level) || !STAGES[level]) return false;
        reset(level, 'ready');
        return true;
      case 'menu':
        reset(state.level, 'ready');
        return true;
      case 'start':
        if (state.phase !== 'ready') return false;
        reset(state.level, 'playing');
        emit('start');
        return true;
      case 'restart':
        reset(state.level, 'playing');
        emit('start');
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'win' || state.level === STAGES.length - 1) return false;
        reset(state.level + 1, 'playing');
        emit('start');
        return true;
      case 'jump':
        if (state.phase !== 'playing') return false;
        state.jumpBuffer = buffer;
        return true;
      case 'slide':
        if (state.phase !== 'playing' || state.slide > 0) return false;
        if (!state.grounded) {
          state.vy = Math.max(state.vy, 780);
          return true;
        }
        state.slide = slideTime;
        emit('slide');
        return true;
      default:
        return false;
    }
  }

  function step(dt) {
    if (state.phase !== 'playing') return;
    state.tick++;
    state.clock += dt;
    state.slide = Math.max(0, state.slide - dt);
    const nextX = state.x + state.course.speed * dt;
    const underGate = state.slide > 0 && state.course.obstacles.some(({ type, x, width }) =>
      type === 'beam' && nextX + radius > x && nextX - radius < x + width);
    if (state.jumpBuffer > 0 && state.grace > 0 && !underGate) {
      state.slide = 0;
      state.jumpBuffer = 0;
      state.grace = 0;
      state.vy = -jump;
      state.grounded = false;
      emit('jump');
    }
    state.jumpBuffer = Math.max(0, state.jumpBuffer - dt);
    state.grace = Math.max(0, state.grace - dt);
    const oldY = state.y;
    const airborne = !state.grounded;
    state.x = nextX;
    const hasRoof = !state.course.obstacles.some(({ type, x, width }) =>
      type === 'gap' && state.x > x + 4 && state.x < x + width - 4);
    state.vy += gravity * dt;
    state.y += state.vy * dt;
    state.grounded = hasRoof && oldY <= floor && state.y >= floor && state.vy >= 0;
    if (state.grounded) {
      state.y = floor;
      state.vy = 0;
      state.grace = coyote;
      if (airborne) emit('land');
    }
    state.camera = Math.max(0, state.x - VIEW.cameraLead);

    const top = state.y - (state.slide > 0 ? slideBody : body);
    for (const { type, x, width, height } of state.course.obstacles) {
      if (state.x + radius <= x || state.x - radius >= x + width || type === 'gap') continue;
      if ((type === 'hurdle' && state.y > floor - height && top < floor) ||
          (type === 'beam' && top < floor - 36)) {
        lose(type === 'beam' ? 'Slide under the gate' : 'Jump over the barrier');
        return;
      }
    }
    if (state.y > floor + 120) {
      lose('Jump before the roof edge');
      return;
    }

    state.course.charges.forEach(({ x, y }, index) => {
      if (state.pickups.has(index) || Math.abs(state.x - x) > 24 || state.y + 12 < y || top - 13 > y) return;
      state.pickups.add(index);
      state.streak++;
      state.bestStreak = Math.max(state.bestStreak, state.streak);
      const points = 50 * Math.min(5, state.streak);
      state.score += points;
      emit('charge', { x, y, points, combo: state.streak });
    });
    const feature = state.course.obstacles[state.cleared];
    if (feature && state.x > feature.x + feature.width + radius) {
      const score = 100;
      state.score += score;
      if (!state.course.charges.some(({ x }, index) =>
        x >= feature.x && x <= feature.x + feature.width && state.pickups.has(index))) state.streak = 0;
      state.cleared++;
      emit('clear', { points: score });
    }
    if (state.x >= state.course.finish) {
      state.score += 500;
      state.phase = 'win';
      emit('win');
    }
  }

  function lose(detail) {
    state.phase = 'loss';
    emit('loss', { detail });
  }

  return { state, action, step, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, verify) {
    try {
      tests[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  const advance = (game, frames) => {
    for (let i = 0; i < frames; i++) game.step(MOTION.step);
  };
  check('stageCatalog', 'All ten courses can be finished using timed jumps and slides.', () =>
    STAGES.length === 10 && STAGES.every((course, index) => {
      const game = createGame(index);
      game.action('start');
      let next = 0;
      const lead = { gap: 48, beam: 55, hurdle: course.speed * 0.31 };
      const maxTicks = Math.ceil(course.finish / course.speed / MOTION.step);
      for (let tick = 0; tick < maxTicks && game.state.phase === 'playing'; tick++) {
        const feature = course.obstacles[next];
        if (feature && game.state.x >= feature.x - lead[feature.type]) {
          game.action(feature.type === 'beam' ? 'slide' : 'jump');
          next++;
        }
        game.step(MOTION.step);
      }
      return game.state.phase === 'win' && game.state.cleared === course.obstacles.length;
    }));
  check('simulationClock', 'Only playing steps move the runner and increment the tick.', () => {
    const game = createGame();
    advance(game, 5);
    game.action('start');
    advance(game, 20);
    game.action('pause');
    advance(game, 20);
    const paused = game.state.tick === 20 && game.state.x > MOTION.spawn;
    game.action('resume');
    advance(game, 1);
    return paused && game.state.tick === 21;
  });
  check('jumpAndLanding', 'Jump clears a barrier and returns the runner to the roof.', () => {
    const game = createGame();
    game.action('start');
    while (game.state.x < 510) game.step(MOTION.step);
    game.action('jump');
    advance(game, 18);
    const lifted = game.state.y < floor - 80;
    advance(game, 89);
    return lifted && game.state.grounded && game.state.phase === 'playing' && game.state.cleared === 1;
  });
  check('slideClearance', 'A timed slide clears the overhead gate.', () => {
    const game = createGame(1);
    game.action('start');
    while (game.state.x < 570) game.step(MOTION.step);
    game.action('slide');
    advance(game, 72);
    return game.state.phase === 'playing' && game.state.cleared === 1;
  });
  check('gapFailure', 'Running off an edge ends the attempt.', () => {
    const game = createGame();
    game.action('start');
    game.state.x = 945;
    advance(game, 90);
    return game.state.phase === 'loss' && game.drain().some(event => event.detail === 'Jump before the roof edge');
  });
  check('chargeAndRestart', 'Charges award points once and a restart clears the run.', () => {
    const game = createGame();
    game.action('start');
    advance(game, 120);
    const collected = game.state.score === 50 && game.state.pickups.size === 1;
    game.action('restart');
    return collected && !game.state.score && !game.state.tick && !game.state.pickups.size;
  });
  check('finishAndAdvance', 'Crossing the gate wins, then the next route starts fresh.', () => {
    const game = createGame();
    game.action('start');
    game.state.x = game.state.course.finish - 1;
    advance(game, 1);
    const won = game.state.phase === 'win' && game.state.score >= 500;
    return won && game.action('next_level') && game.state.level === 1 && game.state.phase === 'playing' && !game.state.score;
  });
  return tests;
}
