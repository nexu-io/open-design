import { BOOSTERS, CHAIN_SECONDS, LEVELS, TRAY_SIZE } from './config.js';

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shuffled(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function isAvailable(tile, board) {
  return !board.some(other => other.layer > tile.layer &&
    Math.abs(other.x - tile.x) < 0.94 && Math.abs(other.y - tile.y) < 0.94);
}

function legalOrder(board, random) {
  const pending = [...board];
  const order = [];
  while (pending.length) {
    const available = pending.filter(tile => isAvailable(tile, pending));
    const chosen = available[Math.floor(random() * available.length)];
    order.push(chosen);
    pending.splice(pending.indexOf(chosen), 1);
  }
  return order;
}

export function buildBoard(level) {
  const { layers, seed, mix, kinds } = LEVELS[level];
  const board = [];
  layers.forEach((rows, layer) => {
    rows.forEach((row, y) => {
      [...row].forEach((cell, x) => {
        if (cell !== 'X') return;
        board.push({
          id: board.length + 1,
          x: x - (row.length - 1) / 2 + layer * 0.27,
          y: y - (rows.length - 1) / 2 - layer * 0.19,
          layer
        });
      });
    });
  });
  const random = randomSource(seed);
  const order = legalOrder(board, random);
  const faces = [...Array(kinds).keys()];
  const triplets = [];
  while (triplets.length < board.length / 3) {
    triplets.push(...shuffled(faces, random).slice(0, board.length / 3 - triplets.length));
  }
  for (let i = 0; i < triplets.length; i += mix) {
    const batch = triplets.slice(i, i + mix);
    const symbols = shuffled([...batch, ...batch, ...batch], random);
    symbols.forEach((kind, index) => { order[i * 3 + index].kind = kind; });
  }
  return { board, solution: order.map(tile => tile.id) };
}

export function createGame() {
  const state = { level: 0, tick: 0 };
  let undoTile;
  let shuffleRandom;

  function reset(level, phase) {
    const { board } = buildBoard(level);
    Object.assign(state, {
      phase, level, board, total: board.length, tray: [], score: 0, elapsed: 0,
      combo: 0, bestCombo: 0, lastMatch: -Infinity, boosters: { ...BOOSTERS }
    });
    undoTile = null;
    shuffleRandom = randomSource(LEVELS[level].seed + 1703);
    return { type: 'reset' };
  }

  function pick(id) {
    const tile = state.board.find(candidate => candidate.id === id);
    if (!tile) return null;
    if (!isAvailable(tile, state.board)) return { type: 'blocked', tile };
    state.board = state.board.filter(candidate => candidate !== tile);
    const prior = state.tray.findLastIndex(candidate => candidate.kind === tile.kind);
    const slot = prior < 0 ? state.tray.length : prior + 1;
    state.tray.splice(slot, 0, tile);
    undoTile = tile;
    const matched = state.tray.filter(candidate => candidate.kind === tile.kind);
    if (matched.length === 3) {
      const slots = matched.map(candidate => state.tray.indexOf(candidate));
      state.tray = state.tray.filter(candidate => candidate.kind !== tile.kind);
      state.combo = state.elapsed - state.lastMatch <= CHAIN_SECONDS ? state.combo + 1 : 1;
      state.bestCombo = Math.max(state.combo, state.bestCombo);
      state.lastMatch = state.elapsed;
      const points = state.combo * 100;
      state.score += points;
      undoTile = null;
      if (!state.board.length) state.phase = 'win';
      return { type: 'match', tile, slot, slots, matched, points, combo: state.combo };
    }
    if (state.tray.length === TRAY_SIZE) state.phase = 'loss';
    return { type: 'pick', tile, slot };
  }

  function undo() {
    if (!undoTile || !state.boosters.undo) return null;
    const tile = undoTile;
    const slot = state.tray.indexOf(tile);
    state.tray.splice(slot, 1);
    state.board.push(tile);
    state.boosters.undo--;
    undoTile = null;
    return { type: 'undo', tile, slot };
  }

  function shuffle() {
    if (!state.boosters.shuffle || state.board.length < 2) return null;
    const order = legalOrder(state.board, shuffleRandom);
    const kinds = state.board.map(tile => tile.kind);
    const held = [...new Set(state.tray.map(tile => tile.kind))].sort((a, b) =>
      state.tray.filter(tile => tile.kind === b).length - state.tray.filter(tile => tile.kind === a).length);
    const first = [];
    for (const kind of held) {
      const needed = 3 - state.tray.filter(tile => tile.kind === kind).length;
      for (let i = 0; i < needed; i++) first.push(...kinds.splice(kinds.indexOf(kind), 1));
    }
    // Complete the held triplets first, then deal the remainder in reachable triples.
    const tail = shuffled([...new Set(kinds)], shuffleRandom).flatMap(kind => kinds.filter(value => value === kind));
    [...first, ...tail].forEach((kind, index) => { order[index].kind = kind; });
    state.boosters.shuffle--;
    undoTile = null;
    return { type: 'shuffle' };
  }

  function send(action) {
    const { type, level = state.level } = typeof action === 'string' ? { type: action } : action ?? {};
    const validLevel = Number.isInteger(level) && level >= 0 && level < LEVELS.length;
    if (type === 'select_level' && validLevel && state.phase === 'ready') return reset(level, 'ready');
    if (type === 'start' && validLevel) return reset(level, 'playing');
    if (type === 'restart') return reset(state.level, 'playing');
    if (type === 'title') return reset(state.level, 'ready');
    if (type === 'next_level' && state.phase === 'win' && state.level + 1 < LEVELS.length) {
      return reset(state.level + 1, 'playing');
    }
    if (type === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
      return { type: 'resume' };
    }
    if (state.phase !== 'playing') return null;
    if (type === 'pause') {
      state.phase = 'paused';
      return { type: 'pause' };
    }
    if (type === 'pick' || type === 'tap') return pick(Number(action.id));
    if (type === 'undo') return undo();
    if (type === 'shuffle') return shuffle();
    return null;
  }

  function step(dt) {
    if (state.phase !== 'playing') return;
    state.tick++;
    state.elapsed += dt;
    if (state.elapsed - state.lastMatch > CHAIN_SECONDS) state.combo = 0;
  }

  reset(0, 'ready');
  return {
    state, send, step,
    canUndo: () => !!undoTile && state.boosters.undo > 0,
    getState: () => ({
      selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: state.phase, result: ['win', 'loss'].includes(state.phase) ? state.phase : null
    }),
    getStats: () => ({
      score: state.score, level: state.level + 1, tick: state.tick, remaining: state.board.length,
      tray: state.tray.length, combo: state.combo, bestCombo: state.bestCombo,
      elapsed: state.elapsed, undo: state.boosters.undo, shuffle: state.boosters.shuffle
    })
  };
}

export function runSelfTests() {
  const check = (test, detail) => {
    try { return { pass: !!test(), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  return {
    phaseTransitions: check(() => {
      const game = createGame();
      const ready = game.getState().phase === 'ready';
      game.send('start');
      game.step(0.02);
      game.send('pause');
      game.step(0.02);
      game.getStats();
      const paused = game.getStats().tick === 1 && game.getState().phase === 'paused';
      game.send('resume');
      game.step(0.02);
      return ready && paused && game.getStats().tick === 2 && game.getState().phase === 'playing';
    }, 'The clock advances during playing and ignores reads and paused frames.'),
    coveredTiles: check(() => {
      const game = createGame();
      game.send({ type: 'start', level: 9 });
      const tile = game.state.board.find(candidate => !isAvailable(candidate, game.state.board));
      return game.send({ type: 'pick', id: tile.id }).type === 'blocked' && !game.state.tray.length;
    }, 'A covered tile cannot enter the tray.'),
    stages: check(() => LEVELS.every((_, level) => {
      const game = createGame();
      const { board, solution } = buildBoard(level);
      game.send({ type: 'start', level });
      if (board.some(tile => !Number.isInteger(tile.kind)) || board.length % 3) return false;
      solution.forEach(id => game.send({ type: 'pick', id }));
      if (game.getState().result !== 'win' || game.state.tray.length || game.state.score < 400) return false;
      if (level < LEVELS.length - 1) return !!game.send('next_level') && game.state.level === level + 1;
      return !game.send('next_level');
    }), 'All ten authored boards can be cleared without boosters.'),
    chains: check(() => {
      const game = createGame();
      const { solution } = buildBoard(0);
      game.send('start');
      solution.slice(0, 6).forEach(id => game.send({ type: 'pick', id }));
      if (game.state.score !== 300 || game.state.combo !== 2) return false;
      game.step(CHAIN_SECONDS + 0.01);
      solution.slice(6, 9).forEach(id => game.send({ type: 'pick', id }));
      return game.state.score === 400 && game.state.combo === 1;
    }, 'Consecutive melds multiply points, then expire on the simulation clock.'),
    undo: check(() => {
      const game = createGame();
      game.send('start');
      const id = buildBoard(0).solution[0];
      game.send({ type: 'pick', id });
      return game.send('undo').tile.id === id && !game.state.tray.length &&
        game.state.board.some(tile => tile.id === id) && game.state.boosters.undo === BOOSTERS.undo - 1;
    }, 'Undo returns the last unmatched pickup to its original board position.'),
    shuffle: check(() => {
      const game = createGame();
      game.send({ type: 'start', level: 9 });
      game.send({ type: 'pick', id: buildBoard(9).solution[0] });
      const counts = () => game.state.board.map(tile => tile.kind).sort((a, b) => a - b).join(',');
      const before = counts();
      return game.send('shuffle').type === 'shuffle' && before === counts() &&
        game.state.tray.length === 1 && game.state.boosters.shuffle === BOOSTERS.shuffle - 1;
    }, 'Shuffle preserves the remaining tile counts and the tray.'),
    fullTray: check(() => {
      const game = createGame();
      game.send({ type: 'start', level: 9 });
      while (game.state.phase === 'playing') {
        const tile = game.state.board.find(candidate => isAvailable(candidate, game.state.board) &&
          game.state.tray.filter(held => held.kind === candidate.kind).length < 2);
        if (!tile) return false;
        game.send({ type: 'pick', id: tile.id });
      }
      const lost = game.getState().result === 'loss' && game.state.tray.length === TRAY_SIZE;
      game.send('restart');
      return lost && game.getState().phase === 'playing' && game.state.tray.length === 0;
    }, 'Seven unmatched tiles end the round, and restart clears the tray.')
  };
}
