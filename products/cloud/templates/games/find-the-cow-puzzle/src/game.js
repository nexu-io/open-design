import { BOARD, LEVELS, RULES, makeRandom } from './config.js';

export function buildScene(level) {
  const random = makeRandom(level.seed);
  return Array.from({ length: 36 }, (_, index) => {
    const row = Math.floor(index / 6);
    const col = index % 6;
    return {
      id: index,
      x: 30 + col * 59 + (row % 2 ? 4 : -4) + (random() - .5) * 13,
      y: 110 + row * 62 + (random() - .5) * 19,
      scale: .86 + random() * .23,
      shade: Math.floor(random() * 3),
      flip: random() > .5 ? 1 : -1,
      prop: level.props[Math.floor(random() * level.props.length)],
      cow: level.cows.includes(index),
    };
  }).sort((a, b) => a.y - b.y);
}

export function createGame() {
  const state = { phase: 'ready', tick: 0 };
  const events = [];
  const emit = (type, data = {}) => events.push({ type, ...data });

  function load(index, phase) {
    const levelIndex = Number.isInteger(index) ? Math.max(0, Math.min(LEVELS.length - 1, index)) : state.levelIndex ?? 0;
    const level = LEVELS[levelIndex];
    events.length = 0;
    Object.assign(state, {
      phase, levelIndex, level, scene: buildScene(level), score: 0, remaining: level.time,
      found: new Set(), combo: 0, lastFind: -Infinity, hints: level.hints, hint: null,
      elapsed: 0, mistakes: 0, x: 0, y: 0,
    });
    emit('scene');
    if (phase === 'playing') emit('start');
  }

  function finish(phase) {
    state.phase = phase;
    state.hint = null;
    if (phase === 'win') state.score += Math.ceil(state.remaining) * 5;
    emit(phase);
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, RULES.maxDelta);
    state.tick += 1;
    state.elapsed += step;
    state.remaining = Math.max(0, state.remaining - step);
    if (state.hint && state.elapsed >= state.hint.until) state.hint = null;
    if (state.elapsed - state.lastFind > RULES.comboWindow) state.combo = 0;
    if (state.remaining === 0) finish('loss');
  }

  function tap(x, y) {
    if (state.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x > BOARD.width || y > BOARD.height) return false;
    state.x = x;
    state.y = y;
    let target;
    let distance = 1;
    for (const spot of state.scene) {
      if (!spot.cow) continue;
      const scale = spot.scale * state.level.scale;
      const hit = Math.hypot((x - spot.x) / (18 + scale * 9), (y - spot.y) / (18 + scale * 10));
      if (hit < distance) {
        target = spot;
        distance = hit;
      }
    }
    if (target && state.found.has(target.id)) return false;
    if (!target) {
      state.combo = 0;
      state.lastFind = -Infinity;
      state.mistakes += 1;
      state.remaining = Math.max(0, state.remaining - RULES.missCost);
      emit('miss', { x, y });
      if (state.remaining === 0) finish('loss');
      return true;
    }
    state.found.add(target.id);
    if (state.hint?.id === target.id) state.hint = null;
    state.combo += 1;
    state.lastFind = state.elapsed;
    const points = RULES.catchPoints + (state.combo - 1) * 35;
    state.score += points;
    emit('found', { x: target.x, y: target.y, points, combo: state.combo });
    if (state.found.size === state.level.cows.length) finish('win');
    return true;
  }

  function hint() {
    if (state.phase !== 'playing' || state.hints < 1 || state.hint) return false;
    const spot = state.scene.find(item => item.cow && !state.found.has(item.id));
    if (!spot) return false;
    state.hints -= 1;
    state.hint = { id: spot.id, until: state.elapsed + RULES.hintDuration };
    emit('hint', { x: spot.x, y: spot.y });
    return true;
  }

  function action(type, data = {}) {
    switch (type) {
      case 'start': load(data.level, 'playing'); return true;
      case 'restart': load(state.levelIndex, 'playing'); return true;
      case 'select_level':
        if (!Number.isInteger(data.level)) return false;
        load(data.level, 'ready');
        return true;
      case 'home': load(state.levelIndex, 'ready'); return true;
      case 'next_level':
        if (state.levelIndex === LEVELS.length - 1) return false;
        load(state.levelIndex + 1, 'playing');
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'tap': return tap(data.x, data.y ?? data.z);
      case 'hint': return hint();
      default: return false;
    }
  }

  function getState() {
    const { phase, x, y } = state;
    const result = phase === 'win' || phase === 'loss' ? phase : null;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z: y } }, phase, result };
  }

  function getStats() {
    const { score, levelIndex, tick, remaining, found, level, hints, combo, mistakes } = state;
    return { score, level: levelIndex + 1, tick, timeLeft: remaining, found: found.size, total: level.cows.length, hints, combo, mistakes };
  }

  load(0, 'ready');
  return { state, action, update, getState, getStats, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test(createGame())), detail }; }
    catch (error) { return { pass: false, detail: `${detail}: ${error.message}` }; }
  };
  const firstCow = game => game.state.scene.find(spot => spot.cow);
  return {
    ready: check('Ready state exposes one connected player and a null result.', game => {
      const snapshot = game.getState();
      return snapshot.phase === 'ready' && snapshot.result === null && snapshot.players[snapshot.selfId].connected;
    }),
    tick: check('Only a playing update advances tick and the clock; reads and pause leave them stable.', game => {
      game.update(.04);
      game.action('start');
      game.update(.04);
      const { tick, timeLeft } = game.getStats();
      game.action('pause');
      game.update(.04);
      const paused = game.getStats();
      game.action('resume');
      game.update(.04);
      return tick === 1 && paused.tick === tick && paused.timeLeft === timeLeft && game.getStats().tick === 2;
    }),
    catch: check('A valid cow tap scores once and updates the player position.', game => {
      game.action('start');
      const { x, y } = firstCow(game);
      game.action('tap', { x, y });
      game.action('tap', { x, y });
      return game.getStats().found === 1 && game.getStats().score === RULES.catchPoints && game.getState().players['player-1'].z === y;
    }),
    hints: check('Hints highlight a hidden cow and spend one use; active hints cannot be stacked.', game => {
      game.action('start');
      return game.action('hint') && !game.action('hint') && game.state.hint.id === firstCow(game).id && game.getStats().hints === game.state.level.hints - 1;
    }),
    win: check('Finding every cow wins, and next stage starts with a fresh board.', game => {
      game.action('start');
      for (const spot of game.state.scene.filter(item => item.cow)) game.action('tap', spot);
      return game.getState().result === 'win' && game.action('next_level') && game.getStats().level === 2 && game.getStats().found === 0;
    }),
    loss: check('Wrong taps cost time, expiration loses, and restart resets the score and timer.', game => {
      game.action('start');
      game.action('tap', { x: 0, y: 0 });
      const penalized = game.getStats().timeLeft === game.state.level.time - RULES.missCost;
      while (game.state.phase === 'playing') game.update(RULES.maxDelta);
      return penalized && game.getState().result === 'loss' && game.action('restart') && game.getState().result === null && game.getStats().timeLeft === game.state.level.time;
    }),
    stages: check('Every stage has unique, reachable cow positions and the intended target count.', () => LEVELS.every(level => {
      const scene = buildScene(level);
      const cows = scene.filter(spot => spot.cow);
      return cows.length === level.cows.length && cows.every(cow => cow.x > 0 && cow.x < BOARD.width && cow.y > 0 && cow.y < BOARD.height &&
        cows.every(other => cow === other || Math.hypot(cow.x - other.x, cow.y - other.y) > 45));
    })),
  };
}
