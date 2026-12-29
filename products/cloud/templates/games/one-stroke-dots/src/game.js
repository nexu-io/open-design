import { CAMPAIGNS } from './config.js';

export function createGame(emit = () => {}) {
  let state;

  function reset(phase, mode = state?.mode ?? 'story', stageIndex = state?.stageIndex ?? 0) {
    const stages = CAMPAIGNS[mode];
    const index = Number.isInteger(stageIndex) ? Math.max(0, Math.min(stages.length - 1, stageIndex)) : 0;
    state = {
      phase, mode, stageIndex: index, stage: stages[index], path: [], visited: new Set(),
      tick: 0, elapsed: 0, score: 0, combo: 0, reason: '', drawing: false,
    };
  }

  function lose(reason) {
    state.phase = 'loss';
    state.reason = reason;
    state.drawing = false;
    emit('loss', { cell: state.path.at(-1) });
  }

  function begin(cell) {
    if (state.phase !== 'playing' || state.drawing || state.path.length || cell !== 0) return false;
    state.drawing = true;
    state.path.push(cell);
    state.visited.add(cell);
    emit('trace', { cell, combo: 0, score: 0 });
    return true;
  }

  function trace(cell) {
    if (state.phase !== 'playing' || !state.drawing) return false;
    const current = state.path.at(-1);
    if (cell === undefined || cell === current) return false;
    if (state.visited.has(cell)) {
      lose('You crossed your own line.');
      return false;
    }
    if (!state.stage.neighbors[current].includes(cell)) {
      lose('Follow the tiles edge to edge.');
      return false;
    }
    state.path.push(cell);
    state.visited.add(cell);
    state.combo++;
    const score = 10 + Math.floor(state.combo / 5) * 5;
    state.score += score;
    emit('trace', { cell, combo: state.combo, score });
    if (state.path.length === state.stage.cells.length) {
      state.score += 100;
      state.phase = 'win';
      state.drawing = false;
      emit('win', { cell });
    } else if (state.stage.neighbors[cell].every(next => state.visited.has(next))) {
      lose('You reached a dead end.');
    }
    return true;
  }

  function end() {
    if (state.phase !== 'playing' || !state.drawing) return false;
    lose('The line broke before the last tile.');
    return true;
  }

  function action(command, options = {}) {
    switch (command) {
      case 'select': {
        if (state.phase !== 'ready' || !Object.hasOwn(CAMPAIGNS, options.mode)) return false;
        reset('ready', options.mode, options.level - 1);
        return true;
      }
      case 'title':
        reset('ready');
        return true;
      case 'start': {
        const mode = options.mode ?? state.mode;
        if (!Object.hasOwn(CAMPAIGNS, mode)) return false;
        reset('playing', mode, options.level === undefined ? state.stageIndex : options.level - 1);
        return true;
      }
      case 'restart':
        reset('playing');
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        // A physical gesture cannot stay connected across a pause.
        if (state.drawing) {
          state.path = [];
          state.visited.clear();
          state.drawing = false;
          state.score = 0;
          state.combo = 0;
        }
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.stageIndex + 1 >= CAMPAIGNS[state.mode].length) return false;
        reset('playing', state.mode, state.stageIndex + 1);
        return true;
      case 'begin':
        return begin(state.stage.indexAt(options.x, options.y));
      case 'trace':
        return trace(state.stage.indexAt(options.x, options.y));
      case 'end':
        return end();
      default:
        return false;
    }
  }

  function update(dt) {
    if (state.phase !== 'playing' || dt <= 0) return;
    state.elapsed += dt;
    state.tick++;
  }

  reset('ready');
  return { get state() { return state; }, action, update };
}

export function runSelfTests() {
  const checks = {};
  function test(name, detail, check) {
    try {
      checks[name] = { pass: Boolean(check()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  test('all_boards', 'Every board has a valid complete stroke.', () =>
    Object.entries(CAMPAIGNS).every(([mode, stages]) => stages.every((stage, i) => {
      const game = createGame();
      game.action('start', { mode, level: i + 1 });
      game.action('begin', stage.cells[0]);
      stage.cells.slice(1).forEach(cell => game.action('trace', cell));
      return stage.cells.length === stage.cells.filter(({ x, y }, cell) => stage.indexAt(x, y) === cell).length
        && game.state.phase === 'win';
    })));

  test('start_tile', 'Only the marked tile starts a stroke.', () => {
    const game = createGame();
    game.action('start');
    return !game.action('begin', game.state.stage.cells[1]) && game.action('begin', game.state.stage.cells[0]);
  });

  test('orthogonal', 'Jumping across tiles breaks the stroke.', () => {
    const game = createGame();
    game.action('start');
    game.action('begin', game.state.stage.cells[0]);
    game.action('trace', game.state.stage.cells[2]);
    return game.state.phase === 'loss' && game.state.path.length === 1;
  });

  test('no_retrace', 'Re-entering a visited tile ends the attempt.', () => {
    const game = createGame();
    game.action('start');
    const [first, second] = game.state.stage.cells;
    game.action('begin', first);
    game.action('trace', second);
    game.action('trace', first);
    return game.state.phase === 'loss' && game.state.path.length === 2;
  });

  test('release_and_restart', 'An early release breaks the line and retry clears it.', () => {
    const game = createGame();
    game.action('start');
    game.action('begin', game.state.stage.cells[0]);
    game.action('end');
    if (game.state.phase !== 'loss') return false;
    return game.action('restart') && game.state.phase === 'playing' && game.state.path.length === 0;
  });

  test('pause_and_tick', 'Simulation advances only while playing.', () => {
    const game = createGame();
    game.update(0.02);
    if (game.state.tick !== 0) return false;
    game.action('start');
    game.update(0.02);
    game.action('pause');
    game.update(0.02);
    if (game.state.tick !== 1 || game.state.phase !== 'paused') return false;
    game.action('resume');
    game.update(0.02);
    return game.state.tick === 2;
  });

  test('stage_progression', 'Next stage clears attempt and increments the stage number.', () => {
    const game = createGame();
    game.action('start');
    game.action('begin', game.state.stage.cells[0]);
    game.update(0.02);
    return game.action('next_level') && game.state.stageIndex === 1 && game.state.score === 0 && game.state.tick === 0;
  });

  return checks;
}
