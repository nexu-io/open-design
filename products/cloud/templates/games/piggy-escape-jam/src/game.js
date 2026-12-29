import { BOARD, DIRECTIONS, LEVELS, RULES } from './config.js';

export const gridSize = (level) => LEVELS[level].rows.length;
export const cellSize = (level) => Math.min(75, BOARD.cell * 6 / gridSize(level));

export function boardPosition(level, x, z) {
  const offset = (gridSize(level) - 1) / 2;
  const cell = cellSize(level);
  return { x: BOARD.centerX + (x - offset) * cell, y: BOARD.centerY + (z - offset) * cell };
}

export function makeHerd(level) {
  return LEVELS[level].rows.flatMap((row, z) => Array.from(row, (facing, x) => ({
    id: z * row.length + x, x, z, facing, ...DIRECTIONS[facing],
  })).filter(pig => pig.facing !== '.'));
}

export function blockerFor(pig, herd) {
  let closest = null;
  let distance = Infinity;
  for (const other of herd) {
    const x = other.x - pig.x;
    const z = other.z - pig.z;
    if (x * pig.dz !== z * pig.dx) continue;
    const ahead = x * pig.dx + z * pig.dz;
    if (ahead > 0 && ahead < distance) {
      closest = other;
      distance = ahead;
    }
  }
  return closest;
}

export function createGame(onEvent = () => {}) {
  const game = { tick: 0 };
  let lastRelease;

  function load(level = 0, mode = 'classic', phase = 'title') {
    const herd = makeHerd(level);
    Object.assign(game, {
      level, mode, phase, herd, runners: [], total: herd.length, score: 0, combo: 0,
      bestCombo: 0, misses: 0, escaped: 0, elapsed: 0, cursor: null, hint: null,
    });
    lastRelease = -Infinity;
    return true;
  }

  function tap(x, z) {
    if (game.phase !== 'playing') return false;
    const pig = game.herd.find(item => item.x === x && item.z === z);
    if (!pig) return false;
    game.cursor = pig;
    game.hint = null;
    const blocker = blockerFor(pig, game.herd);
    if (blocker) {
      game.combo = 0;
      game.misses++;
      onEvent('blocked', { pig, blocker });
      if (game.mode === 'classic' && game.misses >= RULES.chances) end('gameover');
      return 'blocked';
    }

    game.combo = game.elapsed - lastRelease <= RULES.comboWindow
      ? Math.min(RULES.maxCombo, game.combo + 1) : 1;
    lastRelease = game.elapsed;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    const points = RULES.baseScore + (game.combo - 1) * RULES.comboBonus;
    game.score += points;
    game.herd = game.herd.filter(item => item !== pig);
    const { x: px, y: py } = boardPosition(game.level, x, z);
    const distance = pig.dx > 0 ? BOARD.width - px : pig.dx < 0 ? px :
      pig.dz > 0 ? BOARD.height - py : py;
    const duration = 0.18 + (distance + 36) / 1200;
    game.runners.push({ ...pig, distance: distance + 36, duration, age: 0 });
    onEvent('release', { pig, points, combo: game.combo });
    return 'released';
  }

  function end(phase) {
    game.phase = phase;
    onEvent(phase);
  }

  function step(dt) {
    if (game.phase !== 'playing') return;
    game.tick++;
    game.elapsed += dt;
    if (game.elapsed - lastRelease > RULES.comboWindow) game.combo = 0;
    for (const runner of game.runners) {
      runner.age += dt;
      if (runner.age >= runner.duration) game.escaped++;
    }
    game.runners = game.runners.filter(runner => runner.age < runner.duration);
    if (!game.herd.length && !game.runners.length) end('victory');
  }

  function send(action) {
    const command = typeof action === 'string' ? { type: action } : action;
    switch (command?.type) {
      case 'start': {
        const level = command.level ?? game.level + 1;
        const mode = command.mode ?? game.mode;
        if (!Number.isInteger(level) || level < 1 || level > LEVELS.length ||
            !['classic', 'relaxed'].includes(mode)) return false;
        return load(level - 1, mode, 'playing');
      }
      case 'restart': return load(game.level, game.mode, 'playing');
      case 'title': return load(game.level, game.mode);
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      case 'next_level':
        if (game.phase !== 'victory' || game.level + 1 >= LEVELS.length) return false;
        return load(game.level + 1, game.mode, 'playing');
      case 'tap': return tap(command.x, command.z);
      case 'hint':
        if (game.phase !== 'playing') return false;
        game.hint = game.herd.find(pig => !blockerFor(pig, game.herd)) ?? null;
        if (game.hint) onEvent('hint', { pig: game.hint });
        return Boolean(game.hint);
      default: return false;
    }
  }

  load();
  return { state: game, send, step };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test(createGame()));
      tests[name] = { pass, detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }

  check('blockedLane', 'The closest pig blocks the lane and costs one chance.', ({ state, send }) => {
    send('start');
    const pig = state.herd.find(item => item.x === 0 && item.z === 1);
    return blockerFor(pig, state.herd)?.x === 1 && send({ type: 'tap', x: 0, z: 1 }) === 'blocked'
      && state.misses === 1 && state.herd.length === 5 && state.score === 0;
  });
  check('escapeCombo', 'Releasing the lead pig opens the lane and quick taps score a combo.', ({ state, send, step }) => {
    send('start');
    if (send({ type: 'tap', x: 2, z: 1 }) !== 'released') return false;
    step(0.5);
    return send({ type: 'tap', x: 1, z: 1 }) === 'released' && state.escaped === 1
      && state.combo === 2 && state.score === 225;
  });
  check('clockAndPause', 'Only active simulation steps advance the clock.', ({ state, send, step }) => {
    step(1);
    send('start');
    step(0.1);
    send('pause');
    step(1);
    if (state.tick !== 1 || state.elapsed !== 0.1 || send({ type: 'tap', x: 2, z: 1 })) return false;
    send('resume');
    step(0.1);
    return state.tick === 2 && state.elapsed === 0.2;
  });
  check('modesAndRestart', 'Classic runs out of chances. Relaxed stays open.', ({ state, send }) => {
    send('start');
    for (let i = 0; i < RULES.chances; i++) send({ type: 'tap', x: 0, z: 1 });
    if (state.phase !== 'gameover') return false;
    send('restart');
    if (state.phase !== 'playing' || state.misses !== 0 || state.herd.length !== 5) return false;
    send({ type: 'start', mode: 'relaxed' });
    for (let i = 0; i < RULES.chances + 1; i++) send({ type: 'tap', x: 0, z: 1 });
    return state.phase === 'playing' && state.misses === RULES.chances + 1;
  });
  check('allStages', 'Every authored layout uses valid directions and can be cleared.', ({ state, send, step }) =>
    LEVELS.every(({ rows }, index) => {
      if (rows.some(row => row.length !== rows.length || /[^.URDL]/.test(row))) return false;
      send({ type: 'start', level: index + 1 });
      const total = state.total;
      for (let i = 0; i < total; i++) {
        const pig = state.herd.find(item => !blockerFor(item, state.herd));
        if (!pig || send({ type: 'tap', x: pig.x, z: pig.z }) !== 'released') return false;
      }
      step(1);
      return state.phase === 'victory' && state.escaped === total;
    }));
  check('stageProgression', 'Victory opens the next stage and the final stage has no next action.', ({ state, send, step }) => {
    function clear() {
      while (send('hint')) send({ type: 'tap', x: state.hint.x, z: state.hint.z });
      step(1);
    }
    send('start');
    if (send('next_level')) return false;
    clear();
    if (!send('next_level') || state.level !== 1 || state.score !== 0) return false;
    send({ type: 'start', level: LEVELS.length });
    clear();
    return state.phase === 'victory' && send('next_level') === false;
  });
  return tests;
}
