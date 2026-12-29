import { ENDLESS, HAZARDS, SKINS, STAGES, WORLD } from './config.js';

const endlessIndex = STAGES.length;
const courseFor = index => STAGES[index] ?? ENDLESS;

function buildCourse(layout) {
  let x = 0;
  return layout.split(' ').map(token => {
    x += Number(token.slice(1));
    return { kind: token[0], x, cleared: false };
  });
}

export function createGame(onEvent = () => {}) {
  let state = { phase: 'title', stage: 0, skin: 0, distance: 0, score: 0, tick: 0,
    height: 0, velocity: 0, jumps: 0, slide: 0, speed: 0, combo: 0, cleared: 0,
    time: 0, finish: Infinity, obstacles: [], lastChoice: null };

  function launch(stage) {
    const course = courseFor(stage);
    const obstacles = buildCourse(course.layout);
    state = { ...state, phase: 'playing', stage, distance: 0, score: 0, tick: 0,
      height: 0, velocity: 0, jumps: 0, slide: 0, speed: course.speed, combo: 0, cleared: 0,
      time: 0, finish: stage === endlessIndex ? Infinity : obstacles.at(-1).x + WORLD.finishLead,
      obstacles, lastChoice: null };
    onEvent('start', state);
    return true;
  }

  function action(name, value) {
    const { phase, stage } = state;
    switch (name) {
      case 'start': return phase === 'title' && launch(stage);
      case 'restart': return launch(stage);
      case 'menu':
        if (phase === 'title') return false;
        state.phase = 'title';
        return true;
      case 'select_stage':
        if (phase !== 'title' || !Number.isInteger(value) || value < 0 || value > endlessIndex) return false;
        state.stage = value;
        return true;
      case 'select_skin':
        if (phase !== 'title' || !Number.isInteger(value) || !SKINS[value]) return false;
        state.skin = value;
        onEvent('select', state);
        return true;
      case 'pause':
        if (phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level': return phase === 'victory' && stage < endlessIndex && launch(stage + 1);
      case 'double_jump':
      case 'jump':
        if (phase !== 'playing' || state.jumps >= 2) return false;
        state.velocity = state.jumps ? WORLD.doubleJumpSpeed : WORLD.jumpSpeed;
        state.jumps += 1;
        state.slide = 0;
        onEvent(state.jumps === 2 ? 'double' : 'jump', state);
        return true;
      case 'slide':
        if (phase !== 'playing' || state.jumps || state.slide > 0) return false;
        state.slide = WORLD.slideSeconds;
        onEvent('slide', state);
        return true;
      default: return false;
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    const course = courseFor(state.stage);
    // Short substeps keep collision timing steady at both low and high refresh rates.
    const count = Math.ceil(dt * 240);
    for (let i = 0; i < count && state.phase === 'playing'; i++) simulate(dt / count, course);
  }

  function simulate(dt, course) {
    state.time += dt;
    const progress = Number.isFinite(state.finish) ? state.distance / state.finish : state.time / (42 + state.time);
    state.speed = course.speed + course.rise * Math.min(1, progress);
    state.distance += state.speed * dt;
    state.slide = Math.max(0, state.slide - dt);
    if (state.jumps || state.height > 0) {
      state.velocity -= WORLD.gravity * dt;
      state.height += state.velocity * dt;
      if (state.height <= 0) {
        state.height = state.velocity = state.jumps = 0;
        onEvent('land', state);
      }
    }

    const playerHeight = state.slide > 0 ? WORLD.slideHeight : WORLD.standingHeight;
    for (const obstacle of state.obstacles) {
      if (obstacle.cleared) continue;
      const { width, bottom, top } = HAZARDS[obstacle.kind];
      const gap = obstacle.x - state.distance;
      const overlap = width / 2 + WORLD.halfWidth;
      if (Math.abs(gap) < overlap && state.height < top - 1 && state.height + playerHeight > bottom + 1) {
        state.phase = 'gameover';
        state.lastChoice = obstacle.kind;
        onEvent('crash', state);
        return;
      }
      if (gap <= -overlap) {
        obstacle.cleared = true;
        state.cleared += 1;
        state.combo += 1;
        const points = 100 + 25 * Math.min(8, state.combo - 1);
        state.score += points;
        onEvent('clear', state, points);
      }
    }

    if (state.distance >= state.finish) {
      state.phase = 'victory';
      state.score += 500;
      onEvent('win', state, 500);
    }

    if (state.stage === endlessIndex) extendCourse();
  }

  function extendCourse() {
    const obstacles = state.obstacles;
    const last = obstacles.at(-1);
    if (last.x - state.distance < 560) {
      const kinds = state.distance < 2600 ? ['H', 'S'] : ['H', 'S', 'V'];
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      const reaction = kind === 'V' || last.kind === 'V' ? 1.55 : 1.28;
      obstacles.push({ kind, x: last.x + state.speed * (reaction + Math.random() * 0.24), cleared: false });
    }
    if (obstacles[0].x < state.distance - 180) obstacles.shift();
  }

  return { get state() { return state; }, action, step };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, verify) {
    try { tests[name] = { pass: Boolean(verify(createGame())), detail }; }
    catch (error) { tests[name] = { pass: false, detail: String(error) }; }
  }
  check('loadout', 'All five skins and eleven routes can be selected before starting.', game => {
    return SKINS.every((_, i) => game.action('select_skin', i))
      && [...STAGES, ENDLESS].every((_, i) => game.action('select_stage', i))
      && game.action('start') && game.state.skin === 4 && game.state.stage === 10;
  });
  check('doubleJump', 'Two jumps are available per airtime and landing restores both.', game => {
    game.action('start');
    const accepted = game.action('jump') && game.action('jump') && !game.action('jump');
    for (let i = 0; i < 55; i++) game.step(1 / 120);
    const rose = game.state.height > 0;
    for (let i = 0; i < 31; i++) game.step(1 / 120);
    return accepted && rose && game.state.jumps === 0 && game.action('jump');
  });
  check('slideGate', 'A grounded slide clears the low gate and awards combo points.', game => {
    game.action('select_stage', 1);
    game.action('start');
    const gate = game.state.obstacles[0];
    game.state.distance = gate.x - 70;
    game.action('slide');
    for (let i = 0; i < 65; i++) game.step(1 / 120);
    return gate.cleared && game.state.score === 100 && game.state.combo === 1;
  });
  check('clock', 'Only live simulation advances the tick, and pause freezes distance.', game => {
    game.step(0.02);
    const ready = game.state.tick === 0;
    game.action('start');
    game.step(0.02);
    game.action('pause');
    const distance = game.state.distance;
    game.step(0.02);
    return ready && game.state.tick === 1 && game.state.distance === distance
      && game.action('resume') && game.state.phase === 'playing';
  });
  check('collisionAndRestart', 'A missed hurdle causes loss and restart resets the run.', game => {
    game.action('start');
    game.state.distance = game.state.obstacles[0].x - 20;
    game.step(0.01);
    return game.state.phase === 'gameover' && game.action('restart')
      && game.state.phase === 'playing' && game.state.distance === 0 && game.state.tick === 0;
  });
  check('victoryAndAdvance', 'Crossing the finish awards the bonus and opens the next route.', game => {
    game.action('start');
    game.state.obstacles.forEach(obstacle => { obstacle.cleared = true; });
    game.state.distance = game.state.finish - 1;
    game.step(0.01);
    return game.state.phase === 'victory' && game.state.score === 500
      && game.action('next_level') && game.state.stage === 1 && game.state.phase === 'playing';
  });
  return tests;
}
