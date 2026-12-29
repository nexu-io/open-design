import { BOARD_SIZE, MIN_CHAIN, POINTS_PER_ORB, STAGES, TIMING } from './config.js';

const SIZE = BOARD_SIZE;
export const rowOf = (cell) => Math.floor(cell / SIZE);
export const colOf = (cell) => cell % SIZE;
const validCell = (cell) => Number.isInteger(cell) && cell >= 0 && cell < SIZE * SIZE;
const adjacent = (a, b) => Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b)) === 1;

export function cluster(board, first) {
  const color = board[first];
  if (!validCell(first) || color < 0) return [];
  const found = new Set([first]);
  for (const cell of found) {
    for (const next of [cell - SIZE, cell + SIZE, cell - 1, cell + 1]) {
      if (validCell(next) && adjacent(cell, next) && board[next] === color) found.add(next);
    }
  }
  return [...found];
}

export function lines(board) {
  const found = new Set();
  for (const step of [1, SIZE]) {
    for (let lane = 0; lane < SIZE; lane++) {
      let run = [];
      for (let index = 0; index <= SIZE; index++) {
        const cell = step === 1 ? lane * SIZE + index : index * SIZE + lane;
        if (index === SIZE || board[cell] < 0 || board[cell] !== board[run[0]]) {
          if (run.length >= MIN_CHAIN) run.forEach((match) => found.add(match));
          run = [];
        }
        if (index < SIZE && board[cell] >= 0) run.push(cell);
      }
    }
  }
  return [...found];
}

export function findMove(board) {
  const scanned = new Set();
  let best = [];
  for (let cell = 0; cell < board.length; cell++) {
    if (scanned.has(cell)) continue;
    const group = cluster(board, cell);
    group.forEach((member) => scanned.add(member));
    if (group.length >= MIN_CHAIN && group.length > best.length) best = group;
  }
  return best;
}

export function createGame() {
  let randomState;
  const state = { phase: 'ready', tick: 0, events: [] };

  function random(max) {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return Math.floor(randomState / 4294967296 * max);
  }

  function reset(level, phase = 'ready') {
    const stage = STAGES[level];
    randomState = stage.seed;
    Object.assign(state, {
      level, stage, phase, score: 0, moves: stage.moves, popped: 0, combo: 0, bestCombo: 0,
      board: stage.opening.join('').split('').map(Number), step: 'idle', elapsed: 0, idle: 0,
      hint: [], clearing: [], drops: [], events: [], lastCell: -1,
    });
  }

  function gravity() {
    const next = Array(SIZE * SIZE).fill(-1);
    const drops = Array(SIZE * SIZE).fill(0);
    for (let col = 0; col < SIZE; col++) {
      let dest = SIZE - 1;
      for (let row = SIZE - 1; row >= 0; row--) {
        const color = state.board[row * SIZE + col];
        if (color < 0) continue;
        const index = dest * SIZE + col;
        next[index] = color;
        drops[index] = dest - row;
        dest--;
      }
      const missing = dest + 1;
      for (let row = dest; row >= 0; row--) {
        const index = row * SIZE + col;
        next[index] = random(state.stage.colors);
        drops[index] = missing;
      }
    }
    state.board = next;
    state.drops = drops;
    state.step = 'fall';
  }

  function pop(cells, combo) {
    const points = cells.length * POINTS_PER_ORB * combo;
    state.score += points;
    state.popped += cells.length;
    state.bestCombo = Math.max(state.bestCombo, combo);
    state.combo = combo;
    state.step = 'pop';
    state.clearing = cells;
    state.hint = [];
    state.elapsed = 0;
    state.events.push({ type: 'pop', cells: cells.map((cell) => ({ cell, color: state.board[cell] })), combo, points });
  }

  function settle() {
    if (state.score >= state.stage.target || state.moves === 0) {
      state.phase = state.score >= state.stage.target ? 'win' : 'loss';
      state.step = 'idle';
      state.events.push({ type: state.phase });
      return;
    }
    if (findMove(state.board).length) {
      state.step = 'idle';
      state.idle = 0;
      return;
    }
    // Keep a dead board from costing a move. Reject refills with free clears.
    for (let attempt = 0; attempt < 32; attempt++) {
      const board = state.board.map(() => random(state.stage.colors));
      if (findMove(board).length && !lines(board).length) {
        state.board = board;
        break;
      }
    }
    if (!findMove(state.board).length) state.board = state.stage.opening.join('').split('').map(Number);
    state.step = 'shuffle';
    state.events.push({ type: 'shuffle' });
  }

  function update(dt) {
    if (state.phase !== 'playing' || dt <= 0) return;
    state.tick++;
    if (state.step === 'idle') {
      state.idle += dt;
      if (!state.hint.length && state.idle >= TIMING.hint) showHint();
      return;
    }
    state.elapsed += dt;
    if (state.elapsed < TIMING[state.step]) return;
    state.elapsed = 0;
    if (state.step === 'pop') {
      for (const cell of state.clearing) state.board[cell] = -1;
      state.clearing = [];
      gravity();
    } else if (state.step === 'fall') {
      const match = lines(state.board);
      if (match.length) pop(match, state.combo + 1);
      else settle();
    } else {
      state.step = 'idle';
      state.idle = 0;
    }
  }

  function showHint() {
    if (state.phase !== 'playing' || state.step !== 'idle') return false;
    state.hint = findMove(state.board);
    return !!state.hint.length;
  }

  function clear(cells, first) {
    if (state.phase !== 'playing' || state.step !== 'idle' || !validCell(first)) return false;
    if (cells.length < MIN_CHAIN) {
      state.events.push({ type: 'miss', cell: first });
      return false;
    }
    state.lastCell = first;
    state.moves--;
    pop(cells, 1);
    return true;
  }

  function tap(cell) {
    return clear(cluster(state.board, cell), cell);
  }

  function swipe(path) {
    if (!Array.isArray(path) || !path.length || path.length > state.board.length) return false;
    const first = path[0];
    if (!path.every((cell, index) => validCell(cell) && state.board[cell] === state.board[first]
      && (index === 0 || adjacent(cell, path[index - 1]))) || new Set(path).size !== path.length) return false;
    return clear(path, first);
  }

  function action(type, payload = {}) {
    switch (type) {
      case 'start':
        if (state.phase !== 'ready') return false;
        reset(state.level, 'playing');
        return true;
      case 'restart':
        reset(state.level, 'playing');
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
        if (state.phase !== 'win' || state.level + 1 >= STAGES.length) return false;
        reset(state.level + 1, 'playing');
        return true;
      case 'select_stage':
        if (state.phase !== 'ready' || !Number.isInteger(payload.level)
          || payload.level < 1 || payload.level > STAGES.length) return false;
        reset(payload.level - 1);
        return true;
      case 'title':
        reset(state.level);
        return true;
      case 'tap':
      case 'pop':
        return tap(payload.cell);
      case 'swipe':
        return swipe(payload.path);
      case 'hint':
        return showHint();
      default:
        return false;
    }
  }

  reset(0);
  return { state, update, action };
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, verify) {
    try {
      results[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  }
  function play() {
    const game = createGame();
    game.action('start');
    return game;
  }
  function finish(game) {
    for (let frame = 0; frame < 900 && game.state.step !== 'idle'; frame++) game.update(1 / 30);
  }

  check('openings', 'Every stage starts with a playable cluster, valid colors and no preformed line.', () =>
    STAGES.every((stage) => {
      const board = stage.opening.join('').split('').map(Number);
      return stage.opening.length === SIZE && stage.opening.every((row) => row.length === SIZE)
        && board.every((color) => Number.isInteger(color) && color >= 0 && color < stage.colors)
        && findMove(board).length >= MIN_CHAIN && !lines(board).length;
    }));
  check('tap_cluster', 'A tap clears the orthogonal group and costs one move.', () => {
    const game = play();
    const match = findMove(game.state.board);
    return game.action('tap', { cell: match[0] }) && game.state.score === match.length * POINTS_PER_ORB
      && game.state.moves === STAGES[0].moves - 1 && game.state.clearing.length === match.length;
  });
  check('swipe_path', 'A valid same-color path scores. A jump and repeat are rejected.', () => {
    const game = play();
    return !game.action('swipe', { path: [9, 15, 16] })
      && !game.action('swipe', { path: [9, 16, 9] })
      && game.action('swipe', { path: [9, 16, 15] }) && game.state.score === 30;
  });
  check('gravity_and_chain', 'Falling orbs refill the board and line clears score at double value.', () => {
    const game = play();
    game.state.board[0] = game.state.board[1] = game.state.board[2] = 3;
    game.action('tap', { cell: 9 });
    while (game.state.step === 'pop') game.update(1 / 30);
    game.state.board[0] = game.state.board[1] = game.state.board[2] = 3;
    while (game.state.step === 'fall') game.update(1 / 30);
    const cascade = game.state.events.find((event) => event.combo === 2);
    finish(game);
    return cascade?.points === cascade?.cells.length * POINTS_PER_ORB * 2
      && game.state.board.every((color) => color >= 0) && !lines(game.state.board).length;
  });
  check('pause_and_tick', 'Pausing freezes motion and tick until play resumes.', () => {
    const game = play();
    game.update(1 / 60);
    game.action('pause');
    game.update(1 / 60);
    const tick = game.state.tick;
    game.action('resume');
    game.update(1 / 60);
    return tick === 1 && game.state.tick === 2;
  });
  check('win_and_next', 'Finishing the target opens the next stage with a fresh score.', () => {
    const game = play();
    game.state.score = game.state.stage.target;
    game.action('tap', { cell: 9 });
    finish(game);
    return game.state.phase === 'win' && game.action('next_level')
      && game.state.level === 1 && game.state.score === 0;
  });
  check('loss_and_restart', 'Running out of moves below the target allows a clean retry.', () => {
    const game = play();
    game.state.moves = 1;
    game.action('tap', { cell: 9 });
    finish(game);
    return game.state.phase === 'loss' && game.action('restart')
      && game.state.moves === STAGES[0].moves && game.state.score === 0;
  });
  return results;
}
