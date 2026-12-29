import { LEVELS, MODES, SETTINGS } from './config.js';

export const EMPTY = 0;
export const MARK = 1;
export const COW = 2;

const touches = (ar, ac, br, bc) => Math.abs(ar - br) <= 1 && Math.abs(ac - bc) <= 1;

export function solveLevel(level, limit = 2) {
  const { size, regions } = level;
  const solutions = [];
  const trail = [];
  function search(row, columns, zones, previous) {
    if (row === size) {
      solutions.push([...trail]);
      return;
    }
    for (let col = 0; col < size && solutions.length < limit; col++) {
      const cell = row * size + col;
      const column = 1 << col;
      const zone = 1 << regions[cell];
      if (Math.abs(previous - col) <= 1 || (columns & column) || (zones & zone)) continue;
      trail.push(cell);
      search(row + 1, columns | column, zones | zone, col);
      trail.pop();
    }
  }
  search(0, 0, 0, -2);
  return solutions;
}

export function inspect(level, cells) {
  const { size, regions } = level;
  const cows = [];
  const conflicts = new Set();
  const reasons = new Map();
  cells.forEach((mark, i) => { if (mark === COW) cows.push(i); });
  for (let a = 0; a < cows.length; a++) {
    const first = cows[a];
    const ar = Math.floor(first / size), ac = first % size;
    for (let b = a + 1; b < cows.length; b++) {
      const second = cows[b];
      const br = Math.floor(second / size), bc = second % size;
      let reason;
      if (touches(ar, ac, br, bc)) reason = 'These cows are touching.';
      else if (ar === br) reason = 'Only one cow per row.';
      else if (ac === bc) reason = 'Only one cow per column.';
      else if (regions[first] === regions[second]) reason = 'Only one cow per colored field.';
      if (!reason) continue;
      conflicts.add(first);
      conflicts.add(second);
      if (!reasons.has(first)) reasons.set(first, reason);
      if (!reasons.has(second)) reasons.set(second, reason);
    }
  }
  return { cows, conflicts, reasons, safe: cows.length - conflicts.size };
}

export function createGame() {
  let run = fresh(0, 'meadow', 'title');
  let tick = 0;

  function fresh(index, mode, phase) {
    const level = LEVELS[index];
    const cells = Array(level.size ** 2).fill(EMPTY);
    return {
      phase, index, level, mode, cells, report: inspect(level, cells), tool: COW,
      cursor: -1, moves: 0, hints: 0, strikes: 0, streak: 0, elapsed: 0, history: [],
    };
  }

  function edit(cell, value, hinted = false) {
    const previous = run.cells[cell];
    const safeBefore = run.report.safe;
    run.history.push({ cell, previous });
    run.cursor = cell;
    run.cells[cell] = value;
    run.moves++;
    run.report = inspect(run.level, run.cells);
    const conflict = value === COW && run.report.conflicts.has(cell);
    if (conflict) {
      run.streak = 0;
      if (MODES[run.mode].strikes && ++run.strikes >= SETTINGS.strikeLimit) run.phase = 'gameover';
    } else if (value === COW && !hinted) {
      run.streak++;
    }
    if (run.report.safe === run.level.size) run.phase = 'victory';
    const points = value === COW ? Math.max(0, run.report.safe - safeBefore) * SETTINGS.cowPoints : 0;
    return { kind: conflict ? 'conflict' : hinted ? 'hint' : value === COW ? 'cow' : 'mark', cell, points,
      message: run.report.reasons.get(cell), terminal: run.phase !== 'playing' };
  }

  function action(input) {
    const command = typeof input === 'string' ? { type: input } : input;
    if (!command || typeof command !== 'object') return null;
    const { type } = command;
    if (type === 'title') {
      run = fresh(run.index, run.mode, 'title');
      return { kind: 'menu' };
    }
    if (type === 'select_stage' && run.phase === 'title' && LEVELS[command.level - 1]) {
      run = fresh(command.level - 1, run.mode, 'title');
      return { kind: 'menu' };
    }
    if (type === 'select_mode' && run.phase === 'title' && Object.hasOwn(MODES, command.mode)) {
      run.mode = command.mode;
      return { kind: 'menu' };
    }
    if (type === 'restart' || (type === 'start' && run.phase === 'title')) {
      run = fresh(run.index, run.mode, 'playing');
      return { kind: 'start' };
    }
    if (type === 'next_level' && run.phase === 'victory' && run.index + 1 < LEVELS.length) {
      run = fresh(run.index + 1, run.mode, 'playing');
      return { kind: 'start' };
    }
    if (type === 'pause' && run.phase === 'playing') {
      run.phase = 'paused';
      return { kind: 'menu' };
    }
    if (type === 'resume' && run.phase === 'paused') {
      run.phase = 'playing';
      return { kind: 'menu' };
    }
    if (run.phase !== 'playing') return null;
    if (type === 'tool' && (command.tool === 'cow' || command.tool === 'mark')) {
      run.tool = command.tool === 'cow' ? COW : MARK;
      return { kind: 'menu' };
    }
    if (type === 'undo') {
      const last = run.history.pop();
      if (!last) return null;
      run.cells[last.cell] = last.previous;
      run.cursor = last.cell;
      run.report = inspect(run.level, run.cells);
      run.streak = 0;
      return { kind: 'undo', cell: last.cell };
    }
    if (type === 'hint' && run.hints < SETTINGS.hintLimit) {
      const [solution] = solveLevel(run.level, 1);
      if (!solution) return null;
      const wrong = run.report.cows.find(cell => !solution.includes(cell));
      const missing = solution.find(cell => run.cells[cell] !== COW);
      if (wrong === undefined && missing === undefined) return null;
      run.hints++;
      run.streak = 0;
      const event = wrong === undefined ? edit(missing, COW, true) : edit(wrong, EMPTY, true);
      return { ...event, message: wrong === undefined ? 'A cow belongs in this square.' : 'This cow has moved out of the way.' };
    }
    if (type !== 'tap' && type !== 'place' && type !== 'mark' && type !== 'cursor') return null;
    const { size } = run.level;
    const { row, col } = command;
    const cell = command.index ?? (
      Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < size && col >= 0 && col < size
        ? row * size + col : -1
    );
    if (!Number.isInteger(cell) || cell < 0 || cell >= run.cells.length) return null;
    if (type === 'cursor') {
      run.cursor = cell;
      return { kind: 'cursor', cell };
    }
    const tool = type === 'place' ? COW : type === 'mark' ? MARK : run.tool;
    return edit(cell, run.cells[cell] === tool ? EMPTY : tool);
  }

  function step(dt) {
    if (run.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    tick++;
    run.elapsed += dt;
  }

  function getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[run.phase] ?? run.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': {
        connected: true,
        x: run.cursor < 0 ? 0 : run.cursor % run.level.size,
        z: run.cursor < 0 ? 0 : Math.floor(run.cursor / run.level.size),
      } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    const victory = run.phase === 'victory';
    return {
      score: Math.max(0, run.report.safe * SETTINGS.cowPoints + (victory ? SETTINGS.clearBonus : 0) - run.hints * SETTINGS.hintCost),
      level: run.index + 1, size: run.level.size, tick, elapsed: Math.floor(run.elapsed),
      cows: run.report.cows.length, remaining: run.level.size - run.report.safe,
      conflicts: run.report.conflicts.size, moves: run.moves, hints: run.hints, streak: run.streak, strikes: run.strikes,
    };
  }

  return { action, step, getState, getStats, get run() { return run; } };
}

function connectedFields({ size, regions }) {
  if (regions.length !== size ** 2 || new Set(regions).size !== size) return false;
  for (let zone = 0; zone < size; zone++) {
    const start = regions.indexOf(zone);
    if (start < 0) return false;
    const queue = [start];
    const seen = new Set(queue);
    for (const i of queue) {
      const column = i % size;
      for (const adjacent of [i - size, i + size, column > 0 ? i - 1 : -1, column < size - 1 ? i + 1 : -1]) {
        if (regions[adjacent] !== zone || seen.has(adjacent)) continue;
        queue.push(adjacent);
        seen.add(adjacent);
      }
    }
    if (seen.size !== regions.filter(value => value === zone).length) return false;
  }
  return true;
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: `${detail} ${error.message}` };
    }
  }
  check('connectedFields', 'Every stage is square and has one contiguous field per digit.', () => LEVELS.every(connectedFields));
  check('uniqueSolutions', 'Every stage has exactly one solution and accepts it through normal moves.', () => {
    const test = createGame();
    return LEVELS.every((level, i) => {
      const answers = solveLevel(level);
      if (answers.length !== 1) return false;
      test.action('title');
      test.action({ type: 'select_stage', level: i + 1 });
      test.action('start');
      for (const index of answers[0]) test.action({ type: 'place', index });
      return test.getState().result === 'win' && test.getStats().level === i + 1;
    });
  });
  check('placementRules', 'Rows, columns, fields and diagonal or side contact each register conflicts.', () => {
    const level = LEVELS[0];
    return [[0, 3], [0, 12], [3, 10], [2, 5], [0, 1]].every(([a, b]) => {
      const cells = Array(16).fill(EMPTY);
      cells[a] = cells[b] = COW;
      return inspect(level, cells).conflicts.size === 2;
    });
  });
  check('markUndoAndHint', 'Marking excludes a square, undo restores it, and a hint reveals a valid placement.', () => {
    const test = createGame();
    test.action('start');
    test.action({ type: 'mark', index: 2 });
    if (test.run.cells[2] !== MARK || test.getStats().cows !== 0) return false;
    test.action('undo');
    if (test.run.cells[2] !== EMPTY) return false;
    test.action('hint');
    return test.run.cells[2] === COW && test.getStats().hints === 1;
  });
  check('activeTick', 'Ticks advance only on a playing step, never on reads or paused steps.', () => {
    const test = createGame();
    test.step(0.016);
    if (test.getStats().tick !== 0 || test.getState().phase !== 'ready') return false;
    test.action('start');
    test.step(0.016);
    test.action('pause');
    test.step(0.016);
    if (test.getStats().tick !== 1 || test.getState().phase !== 'paused') return false;
    test.action('resume');
    test.step(0.016);
    return test.getStats().tick === 2 && test.getState().phase === 'playing';
  });
  check('challengeRetry', 'Three conflicting placements lose the challenge; retry clears moves and strikes.', () => {
    const test = createGame();
    test.action({ type: 'select_mode', mode: 'rodeo' });
    test.action('start');
    for (const index of [0, 1, 2, 3]) test.action({ type: 'place', index });
    if (test.getState().result !== 'loss') return false;
    test.action('restart');
    return test.getState().phase === 'playing' && test.getStats().strikes === 0 && test.getStats().moves === 0;
  });
  return checks;
}
