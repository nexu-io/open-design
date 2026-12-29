import { WIDTH, HOOK, LEVELS, FISH, clamp, depthInMeters } from './config.js';

const approach = (value, target, step) => value + clamp(target - value, -step, step);

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function createGame() {
  const state = { phase: 'title', tick: 0, levelIndex: 0 };
  const events = [];
  const emit = (type, data = {}) => events.push({ type, ...data });
  const stage = () => LEVELS[state.levelIndex];

  function makeSchool(cast) {
    const level = stage();
    const rng = randomSequence(8317 + state.levelIndex * 8191 + cast * 1747);
    const fish = [];
    for (let band = 0; band < 5; band++) {
      for (let lane = 0; lane < 4; lane++) {
        const kind = level.school[clamp(band - (lane === 1 && band > 1 ? 1 : 0), 0, 4)];
        const dir = rng() > 0.5 ? 1 : -1;
        const size = FISH[kind].size * (0.88 + rng() * 0.23);
        fish.push({
          kind, dir, size, x: 55 + lane * 101 + (rng() - 0.5) * 50,
          depth: 42 + (level.depth - 92) * (band / 5 + lane * 0.045) + rng() * 17,
          speed: FISH[kind].speed * (0.68 + rng() * 0.68),
          wave: rng() * Math.PI * 2, caught: false
        });
      }
    }
    fish.push({
      kind: level.school[4], dir: -1, size: FISH[level.school[4]].size,
      x: 254 + rng() * 50, depth: level.depth - 27, speed: 44, wave: rng() * 6, caught: false
    });
    const jellies = Array.from({ length: level.jellies }, (_, i) => ({
      x: 85 + rng() * (WIDTH - 170), depth: level.depth * (0.35 + 0.15 * i) + rng() * 38,
      wave: rng() * Math.PI * 2, touched: false
    }));
    state.fish = fish;
    state.jellies = jellies;
  }

  function reset(phase, levelIndex) {
    Object.assign(state, {
      phase, levelIndex, mode: 'idle', score: 0, landed: 0, castsUsed: 0,
      deepest: 0, bestCombo: 0, rareCount: 0, cooldown: 0, immune: 0, elapsed: 0,
      hook: { x: HOOK.startX, targetX: HOOK.startX, depth: HOOK.startDepth }, cargo: []
    });
    events.length = 0;
    makeSchool(0);
  }

  function cast() {
    if (state.phase !== 'playing' || state.mode !== 'idle') return false;
    state.castsUsed++;
    if (state.castsUsed > 1) makeSchool(state.castsUsed - 1);
    state.cargo = [];
    state.hook.x = state.hook.targetX = HOOK.startX;
    state.mode = 'dropping';
    emit('cast', { x: state.hook.x, depth: 0 });
    return true;
  }

  function steer(x) {
    if (state.phase !== 'playing' || !['dropping', 'reeling'].includes(state.mode) || !Number.isFinite(x)) return false;
    state.hook.targetX = clamp(x, 20, WIDTH - 20);
    return true;
  }

  function stats() {
    return {
      score: state.score, level: state.levelIndex + 1, tick: state.tick,
      depth: depthInMeters(state.hook.depth), maxDepth: depthInMeters(state.deepest),
      fish: state.landed, rareFish: state.rareCount, combo: state.cargo.length,
      bestCombo: state.bestCombo, casts: stage().casts - state.castsUsed, goal: stage().goal
    };
  }

  function land() {
    const combo = state.cargo.length;
    const subtotal = state.cargo.reduce((total, fish) => total + FISH[fish.kind].value, 0);
    const bonus = combo * (combo - 1) * 2;
    state.score += subtotal + bonus;
    state.landed += combo;
    state.rareCount += state.cargo.filter(fish => FISH[fish.kind].rare).length;
    state.bestCombo = Math.max(combo, state.bestCombo);
    state.cargo = [];
    state.mode = 'landing';
    state.cooldown = 0.78;
    emit('land', { x: state.hook.x, depth: 0, combo, total: subtotal + bonus, bonus });
  }

  function updateSchool(dt) {
    for (const fish of state.fish) {
      if (fish.caught) continue;
      fish.x += fish.dir * fish.speed * dt;
      if (fish.x > WIDTH + 40) fish.x = -40;
      if (fish.x < -40) fish.x = WIDTH + 40;
    }
  }

  function viewDepth(fish) {
    return fish.depth + Math.sin(state.elapsed * 2.1 + fish.wave) * 8;
  }

  function jellyPosition(jelly) {
    return {
      x: jelly.x + Math.sin(state.elapsed * 1.47 + jelly.wave) * 31,
      depth: jelly.depth + Math.cos(state.elapsed * 1.95 + jelly.wave) * 12
    };
  }

  function hitFish() {
    const { hook, cargo } = state;
    for (const fish of state.fish) {
      if (cargo.length >= stage().capacity) break;
      if (fish.caught || Math.abs(viewDepth(fish) - hook.depth) > HOOK.radius + fish.size * 0.42) continue;
      if (Math.abs(fish.x - hook.x) > HOOK.radius + fish.size * 0.8) continue;
      fish.caught = true;
      cargo.push(fish);
      const species = FISH[fish.kind];
      emit('catch', { x: hook.x, depth: hook.depth, combo: cargo.length, species });
    }

    if (state.immune > 0) return;
    for (const jelly of state.jellies) {
      const point = jellyPosition(jelly);
      if (jelly.touched || Math.abs(point.x - hook.x) > 23 || Math.abs(point.depth - hook.depth) > 27) continue;
      jelly.touched = true;
      state.immune = 0.8;
      const lost = cargo.pop();
      if (lost) {
        lost.x = hook.x + (hook.x < WIDTH / 2 ? 64 : -64);
        lost.depth = hook.depth + 46;
        lost.caught = false;
      }
      emit('sting', { x: hook.x, depth: hook.depth, lost: Boolean(lost) });
      break;
    }
  }

  function setPhase(phase) {
    state.phase = phase;
    emit('phase', { phase });
  }

  function step(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || !['title', 'playing'].includes(state.phase)) return;
    state.elapsed += dt;
    updateSchool(dt);
    if (state.phase === 'title') return;
    state.tick++;
    if (state.mode === 'idle') return;
    if (state.mode === 'landing') {
      state.cooldown -= dt;
      if (state.cooldown > 0) return;
      if (state.score >= stage().goal) setPhase('victory');
      else if (state.castsUsed === stage().casts) setPhase('gameover');
      else state.mode = 'idle';
      return;
    }
    const { hook } = state;
    if (state.mode === 'dropping') {
      hook.depth = Math.min(stage().depth, hook.depth + HOOK.dropSpeed * dt);
      state.deepest = Math.max(state.deepest, hook.depth);
      if (hook.depth === stage().depth) {
        state.mode = 'reeling';
        emit('reel', { x: hook.x, depth: hook.depth });
      }
      return;
    }

    const current = Math.sin(hook.depth * 0.009 + state.elapsed * 1.8) * stage().current;
    hook.x = clamp(approach(hook.x, hook.targetX, HOOK.steerSpeed * dt) + current * dt, 20, WIDTH - 20);
    hook.depth = Math.max(HOOK.startDepth, hook.depth - stage().reel * dt);
    state.immune = Math.max(0, state.immune - dt);
    hitFish();
    if (hook.depth === HOOK.startDepth) land();
  }

  function action(input) {
    const type = typeof input === 'string' ? input : input?.type ?? input?.action;
    switch (type) {
      case 'start':
        if (state.phase !== 'title') return false;
        reset('playing', state.levelIndex);
        emit('phase', { phase: 'playing', fresh: true });
        return true;
      case 'restart':
        reset('playing', state.levelIndex);
        emit('phase', { phase: 'playing', fresh: true });
        return true;
      case 'select_level': {
        const index = input?.level - 1;
        if (state.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
        reset('title', index);
        return true;
      }
      case 'next_level':
        if (state.phase !== 'victory' || !LEVELS[state.levelIndex + 1]) return false;
        reset('playing', state.levelIndex + 1);
        emit('phase', { phase: 'playing', fresh: true });
        return true;
      case 'title':
        reset('title', state.levelIndex);
        emit('phase', { phase: 'title', fresh: true });
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        setPhase('paused');
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        setPhase('playing');
        return true;
      case 'cast':
      case 'tap':
        return cast();
      case 'steer':
      case 'drag':
        return steer(input?.x);
      default:
        return false;
    }
  }

  reset('title', 0);
  return { state, stage, action, step, stats, viewDepth, jellyPosition, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, run) {
    try {
      tests[name] = { pass: Boolean(run(createGame())), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  function advance(game, condition) {
    for (let i = 0; i < 1000 && !condition(); i++) game.step(1 / 60);
    return condition();
  }
  function finishCast(game) {
    return advance(game, () => game.state.phase !== 'playing' || game.state.mode === 'idle');
  }
  check('readyAndTick', 'Title is animated with a frozen tick. Live steps alone advance it.', game => {
    game.step(1 / 60);
    const ready = game.state.phase === 'title' && game.stats().tick === 0;
    game.action('start');
    game.step(1 / 60);
    return ready && game.stats().tick === 1 && game.stats().tick === 1;
  });
  check('stageSelection', 'All ten stages can be selected with their own goals and depth limits.', game =>
    LEVELS.length === 10 && LEVELS.every((level, index) => game.action({ type: 'select_level', level: index + 1 })
      && game.stage() === level && game.stats().goal === level.goal)
  );
  check('castAndSteer', 'The hook reaches the stage depth and follows bounded drag during the reel.', game => {
    game.action('start');
    if (!game.action('cast') || game.action('cast')) return false;
    game.action({ type: 'drag', x: -900 });
    if (!advance(game, () => game.state.mode === 'reeling')) return false;
    const depth = game.state.hook.depth;
    for (let i = 0; i < 100; i++) game.step(1 / 60);
    return depth === game.stage().depth && game.state.hook.depth < depth && game.state.hook.x === 20;
  });
  check('catchAndCombo', 'Two Sun Tangs bank 20 points plus a four-point combo bonus.', game => {
    game.action('start');
    game.action('cast');
    advance(game, () => game.state.mode === 'reeling');
    game.state.fish = [1, 2].map(() => ({
      kind: 'tang', x: game.state.hook.x, depth: game.state.hook.depth - 5,
      size: 17, speed: 0, dir: 1, wave: 0, caught: false
    }));
    game.step(1 / 60);
    return game.state.cargo.length === 2 && game.stats().score === 0 &&
      finishCast(game) && game.stats().fish === 2 && game.stats().score === 24;
  });
  check('pauseAndResume', 'Pausing holds the hook and tick before resuming the same cast.', game => {
    game.action('start');
    game.action('cast');
    game.action('pause');
    const depth = game.state.hook.depth;
    game.step(1 / 60);
    if (game.stats().tick || game.state.hook.depth !== depth) return false;
    game.action('resume');
    game.step(1 / 60);
    return game.stats().tick === 1 && game.state.hook.depth > depth;
  });
  check('winAndNextLevel', 'Banking enough points ends the stage and unlocks the next-stage action.', game => {
    game.action('start');
    game.state.score = game.stage().goal;
    game.action('cast');
    return finishCast(game) && game.state.phase === 'victory' && game.action('next_level') &&
      game.stats().level === 2 && game.stats().score === 0 && game.state.phase === 'playing';
  });
  check('lossAndRestart', 'Three empty casts end the stage and retry restores its full cast budget.', game => {
    game.action('start');
    for (let i = 0; i < game.stage().casts; i++) {
      game.action('cast');
      game.state.fish = [];
      if (!finishCast(game)) return false;
    }
    return game.state.phase === 'gameover' && game.action('restart') &&
      game.state.mode === 'idle' && game.stats().casts === game.stage().casts;
  });
  return tests;
}
