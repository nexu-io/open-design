import { BLOOMS, DISTRACTORS, LEVELS, PHASES, RULES } from './config.js';

const clampLevel = (value) => Math.max(0, Math.min(LEVELS.length - 1, Number.isInteger(value) ? value : 0));
const cellId = (row, col) => row + ':' + col;

function shuffled(items, seed) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(seed / 4294967296 * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function buildBoard(levelIndex) {
  const level = LEVELS[levelIndex];
  const spine = Math.max(...level.across.map(([, offset]) => offset));
  const board = new Map();
  const words = [];
  function addWord([answer, clue], row, col, vertical) {
    const word = { answer, clue, vertical, cells: [] };
    for (const [index, char] of [...answer].entries()) {
      const y = row + (vertical ? index : 0);
      const x = col + (vertical ? 0 : index);
      const id = cellId(y, x);
      if (!board.has(id)) board.set(id, { id, row: y, col: x, char, words: [] });
      if (board.get(id).char !== char) throw new Error('Invalid crossing for ' + answer);
      board.get(id).words.push(words.length);
      word.cells.push(id);
    }
    words.push(word);
  }
  addWord(level.down, 0, spine, true);
  for (const [row, offset, answer, clue] of level.across) addWord([answer, clue], row, spine - offset, false);

  const seed = (levelIndex + 1) * 11989;
  const hidden = new Set();
  for (const word of words) {
    if (!word.cells.some((id) => hidden.has(id))) hidden.add(shuffled(word.cells, seed + hidden.size)[0]);
  }
  const candidates = shuffled([...board.keys()].filter((id) => !hidden.has(id)), seed);
  for (const id of candidates) {
    if (hidden.size >= level.blanks) break;
    const wouldHideWholeWord = board.get(id).words.some((index) =>
      words[index].cells.every((other) => other === id || hidden.has(other)));
    if (!wouldHideWholeWord) hidden.add(id);
  }
  // Advanced grids can leave a whole entry to be inferred from its crossings.
  for (const id of candidates) {
    if (hidden.size >= level.blanks) break;
    hidden.add(id);
  }

  const cells = [...board.values()].sort((a, b) => a.row - b.row || a.col - b.col);
  for (const cell of cells) {
    cell.given = !hidden.has(cell.id);
    cell.filled = cell.given;
  }
  return { cells, words, columns: Math.max(...cells.map((cell) => cell.col)) + 1 };
}

function initialGarden() {
  return { sunlight: 0, water: 0, plots: Array(BLOOMS.length).fill(null) };
}

export function sanitizeGarden(saved) {
  const garden = initialGarden();
  if (!saved || !Array.isArray(saved.plots)) return garden;
  const placed = new Set();
  garden.plots = garden.plots.map((_, index) => {
    const bloom = saved.plots[index];
    if (!Number.isInteger(bloom) || bloom < 0 || bloom >= BLOOMS.length || placed.has(bloom)) return null;
    placed.add(bloom);
    return bloom;
  });
  const sunlight = Number.isFinite(saved.sunlight) ? Math.floor(saved.sunlight) : 0;
  const water = Number.isFinite(saved.water) ? Math.floor(saved.water) : 0;
  garden.sunlight = Math.max(placed.size * RULES.sunlight, sunlight, 0);
  garden.water = Math.max(placed.size * RULES.water, water, 0);
  return garden;
}

export function createGame(savedGarden) {
  const garden = sanitizeGarden(savedGarden);
  let state = { phase: 'title', level: 0, score: 0, tick: 0, elapsed: 0, combo: 0,
    bestCombo: 0, chances: RULES.chances, hints: RULES.hints, moves: 0,
    active: null, board: null, garden };
  let events = [];

  function start(level) {
    level = clampLevel(level);
    const board = buildBoard(level);
    state = { phase: 'playing', level, board, garden, active: board.cells.find((cell) => !cell.given).id,
      score: 0, tick: 0, elapsed: 0, combo: 0, bestCombo: 0, chances: RULES.chances,
      hints: RULES.hints, moves: 0 };
    events = [{ type: 'start' }];
  }

  function fill(char, hint = false) {
    if (state.phase !== 'playing' || typeof char !== 'string') return false;
    const cell = state.board.cells.find((item) => item.id === state.active);
    if (!cell || cell.filled || (!hint && !getOptions().includes(char))) return false;
    state.moves++;
    if (cell.char !== char) {
      state.combo = 0;
      state.chances--;
      events.push({ type: 'miss', id: cell.id, char });
      if (!state.chances) state.phase = 'gameover';
      return true;
    }

    cell.filled = true;
    state.combo = hint ? 0 : state.combo + 1;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const points = hint ? RULES.correctScore / 2
      : RULES.correctScore + (state.combo - 1) * RULES.comboScore;
    state.score += points;
    events.push({ type: 'correct', id: cell.id, points, combo: state.combo, hint });
    const cells = state.board.cells;
    const next = cells.slice(cells.indexOf(cell) + 1).find((item) => !item.filled)
      || cells.find((item) => !item.filled);
    state.active = next?.id ?? null;
    if (next) return true;

    state.phase = 'victory';
    const fresh = !garden.plots.includes(state.level);
    garden.sunlight += RULES.sunlight;
    garden.water += RULES.water;
    if (fresh) garden.plots[garden.plots[state.level] === null ? state.level : garden.plots.indexOf(null)] = state.level;
    events.push({ type: 'bloom', fresh, level: state.level });
    return true;
  }

  function getOptions() {
    const cell = state.board?.cells.find((item) => item.id === state.active);
    if (!cell) return [];
    const level = LEVELS[state.level];
    const seed = (state.level + 1) * 13331 + cell.row * 79 + cell.col * 2153;
    const others = state.board.cells.filter((item) => !item.filled && !item.given).map((item) => item.char);
    const candidates = shuffled(new Set([...others, ...DISTRACTORS]), seed + 23)
      .filter((char) => char !== cell.char);
    const allyCount = Math.min(new Set(others).size - 1, Math.floor(state.level / 2));
    const allies = shuffled(new Set(others), seed + 37).filter((char) => char !== cell.char).slice(0, allyCount);
    const pool = [...new Set([...allies, ...candidates])].slice(0, level.options - 1);
    return shuffled([cell.char, ...pool], seed);
  }

  function action(request) {
    const input = typeof request === 'string' ? { type: request } : request;
    if (!input || typeof input !== 'object') return false;
    switch (input.type) {
      case 'start':
        if (state.phase === 'playing' || state.phase === 'paused') return false;
        start(input.level ?? state.level);
        return true;
      case 'restart':
        start(state.level);
        return true;
      case 'choose_level':
        if (state.phase !== 'title') return false;
        state.level = clampLevel(input.level);
        return true;
      case 'next_level':
        if (state.phase !== 'victory' || state.level >= LEVELS.length - 1) return false;
        start(state.level + 1);
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'title':
        state.phase = 'title';
        return true;
      case 'select': {
        const cell = state.board?.cells.find((item) => item.id === input.id);
        if (state.phase !== 'playing' || !cell || cell.filled) return false;
        state.active = cell.id;
        events.push({ type: 'select', id: cell.id });
        return true;
      }
      case 'place':
        return fill(input.char);
      case 'hint': {
        const cell = state.board?.cells.find((item) => item.id === state.active);
        if (state.phase !== 'playing' || !state.hints || !cell) return false;
        state.hints--;
        return fill(cell.char, true);
      }
      case 'move_bloom': {
        const { from, to } = input;
        if (state.phase !== 'title' || !Number.isInteger(from) || !Number.isInteger(to)
            || from < 0 || to < 0 || from >= BLOOMS.length || to >= BLOOMS.length
            || from === to || garden.plots[from] === null) return false;
        [garden.plots[from], garden.plots[to]] = [garden.plots[to], garden.plots[from]];
        events.push({ type: 'move' });
        return true;
      }
      default:
        return false;
    }
  }

  return {
    action,
    view: () => state,
    getOptions,
    takeEvents() {
      const pending = events;
      events = [];
      return pending;
    },
    step(dt) {
      if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      state.tick++;
      state.elapsed += dt;
    },
    getState() {
      const phase = PHASES[state.phase];
      return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
        phase, result: phase === 'win' || phase === 'loss' ? phase : null };
    },
    getStats() {
      return { score: state.score, level: state.level + 1, tick: state.tick, elapsed: state.elapsed,
        combo: state.combo, bestCombo: state.bestCombo, chances: state.chances, hints: state.hints,
        moves: state.moves, sunlight: garden.sunlight, water: garden.water,
        blossoms: garden.plots.filter((bloom) => bloom !== null).length,
        remaining: state.board?.cells.filter((cell) => !cell.filled).length ?? 0 };
    },
  };
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  const answer = (game) => game.view().board.cells.find((cell) => cell.id === game.view().active).char;
  const solve = (game) => {
    while (game.getState().phase === 'playing') {
      if (!game.action({ type: 'place', char: answer(game) })) return false;
    }
    return game.getState().result === 'win';
  };
  check('authoredGrids', 'Every grid crosses correctly and contains the specified blanks and clues.', () =>
    LEVELS.every((level, index) => {
      const { cells, words } = buildBoard(index);
      return cells.filter((cell) => !cell.given).length === level.blanks
        && words.every((word) => word.clue && word.cells.some((id) => cells.some((cell) => cell.id === id && !cell.given)));
    }));
  check('liveTickAndPause', 'Stats reads never advance ticks. Pausing freezes simulation.', () => {
    const game = createGame();
    if (game.getState().phase !== 'ready') return false;
    game.action('start');
    game.step(0.016);
    game.action('pause');
    game.step(0.016);
    if (game.getStats().tick !== 1 || game.getStats().tick !== 1 || game.getState().phase !== 'paused') return false;
    game.action('resume');
    game.step(0.016);
    return game.getStats().tick === 2;
  });
  check('allStagesPlayable', 'Every missing character can be played from a unique tile tray.', () =>
    LEVELS.every((level, index) => {
      const game = createGame();
      game.action({ type: 'start', level: index });
      while (game.getState().phase === 'playing') {
        const options = game.getOptions();
        if (options.length !== level.options || new Set(options).size !== options.length
            || !game.action({ type: 'place', char: answer(game) })) return false;
      }
      return game.getState().result === 'win' && game.getStats().blossoms === 1;
    }));
  check('gardenAndReplay', 'Completion earns resources, with one collectible per stage and movable plots.', () => {
    const game = createGame();
    game.action('start');
    if (!solve(game)) return false;
    game.action('restart');
    if (!solve(game) || game.getStats().sunlight !== RULES.sunlight * 2 || game.getStats().blossoms !== 1) return false;
    game.action('title');
    return game.action({ type: 'move_bloom', from: 0, to: 9 }) && game.view().garden.plots[9] === 0;
  });
  check('mistakesAndRetry', 'Incorrect tiles use chances and the stage can be retried after a loss.', () => {
    const game = createGame();
    game.action('start');
    const wrong = game.getOptions().find((char) => char !== answer(game));
    for (let i = 0; i < RULES.chances; i++) game.action({ type: 'place', char: wrong });
    if (game.getState().result !== 'loss') return false;
    game.action('restart');
    return game.getStats().chances === RULES.chances && game.getState().result === null;
  });
  check('hintAndCombo', 'A hint fills one tile and clears the combo. Correct plays build it again.', () => {
    const game = createGame();
    game.action('start');
    game.action({ type: 'place', char: answer(game) });
    game.action('hint');
    if (game.getStats().hints !== 0 || game.getStats().combo !== 0 || game.action('hint')) return false;
    game.action({ type: 'place', char: answer(game) });
    return game.getStats().combo === 1 && game.getStats().score > RULES.correctScore * 2;
  });
  check('progressionAndRestore', 'Stage advance and garden restoration preserve the right data.', () => {
    const game = createGame();
    game.action('start');
    if (!solve(game) || !game.action('next_level')) return false;
    const restored = createGame(game.view().garden);
    return game.getStats().level === 2 && restored.getState().phase === 'ready'
      && restored.getStats().blossoms === 1 && restored.getStats().water === RULES.water;
  });
  return results;
}
