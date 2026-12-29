import { LEVELS, SCORE, VIEW } from './config.js';

export function neighbors(index, cols, rows = cols) {
  const col = index % cols;
  const row = Math.floor(index / cols);
  return [
    col > 0 ? index - 1 : -1,
    col < cols - 1 ? index + 1 : -1,
    row > 0 ? index - cols : -1,
    row < rows - 1 ? index + cols : -1,
  ].filter(cell => cell >= 0);
}

function flip(cells, index, size) {
  for (const cell of [index, ...neighbors(index, size)]) cells[cell] ^= 1;
}

export function buildPuzzle(level) {
  if (level.mode === 'fit') {
    const pieces = new Map();
    level.rows.forEach((row, y) => Array.from(row).forEach((id, x) => {
      if (!pieces.has(id)) pieces.set(id, []);
      pieces.get(id).push([x, y]);
    }));
    return {
      cols: level.rows[0].length, rows: level.rows.length, placements: {},
      pieces: Array.from(pieces, ([id, points]) => {
        const x = Math.min(...points.map(point => point[0]));
        const y = Math.min(...points.map(point => point[1]));
        const cells = points.map(([px, py]) => [px - x, py - y]);
        return { id, cells, x, y, w: Math.max(...cells.map(p => p[0])) + 1, h: Math.max(...cells.map(p => p[1])) + 1 };
      }),
    };
  }
  const { size } = level;
  const cells = Array.from({ length: size * size }, (_, i) => level.mode === 'slide' ? (i + 1) % (size * size) : 0);
  if (level.mode === 'slide') {
    for (const index of level.path) {
      const gap = cells.indexOf(0);
      if (!neighbors(gap, size).includes(index)) throw new Error('Invalid sliding stage');
      [cells[gap], cells[index]] = [cells[index], cells[gap]];
    }
  } else {
    for (const index of level.switches) flip(cells, index, size);
  }
  return { cols: size, rows: size, cells };
}

export class Game {
  constructor() {
    this.phase = 'title';
    this.tick = 0;
    this.cleared = new Set();
    this.load(0);
  }

  load(index) {
    this.index = index;
    this.level = LEVELS[index];
    this.board = buildPuzzle(this.level);
    this.score = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.lastGain = -Infinity;
    this.best = this.progress();
    this.history = [];
    this.effect = null;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += Math.min(dt, VIEW.maxDt);
    this.tick++;
  }

  progress() {
    const { pieces, placements, cells } = this.board;
    switch (this.level.mode) {
      case 'fit': return pieces.reduce((sum, piece) => sum + (placements[piece.id] ? piece.cells.length : 0), 0);
      case 'slide': return cells.filter((value, index) => value === (index + 1) % cells.length).length;
      case 'logic': return cells.filter(value => !value).length;
    }
  }

  canPlace(id, col, row) {
    const { pieces, placements, cols, rows } = this.board;
    const piece = pieces?.find(item => item.id === id);
    if (!piece || !Number.isInteger(col) || !Number.isInteger(row) ||
        col < 0 || row < 0 || col + piece.w > cols || row + piece.h > rows) return false;
    const occupied = new Set();
    for (const other of pieces) {
      const origin = placements[other.id];
      if (!origin || other === piece) continue;
      for (const [x, y] of other.cells) occupied.add((origin.row + y) * cols + origin.col + x);
    }
    return piece.cells.every(([x, y]) => !occupied.has((row + y) * cols + col + x));
  }

  snapshot() {
    const { cells, placements } = this.board;
    return {
      layout: cells ? { cells: [...cells] } : { placements: { ...placements } },
      score: this.score, moves: this.moves, best: this.best, combo: this.combo, lastGain: this.lastGain,
    };
  }

  move(action) {
    const { type, id, col, row, index } = action;
    const { cells, placements, cols, rows } = this.board;
    const mode = this.level.mode;
    const previous = this.snapshot();
    let location = index;
    if (mode === 'fit') {
      if (type === 'return_piece' && Object.hasOwn(placements, id)) {
        delete placements[id];
        location = -1;
      } else if (type === 'place' && this.canPlace(id, col, row) &&
        (placements[id]?.col !== col || placements[id]?.row !== row)) {
        placements[id] = { col, row };
        location = row * cols + col;
      } else return false;
    } else {
      if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
      if (mode === 'slide' && (type === 'slide' || type === 'tap')) {
        const gap = cells.indexOf(0);
        if (!neighbors(gap, cols).includes(index)) return false;
        [cells[index], cells[gap]] = [cells[gap], cells[index]];
        location = gap;
      } else if (mode === 'logic' && (type === 'toggle' || type === 'tap')) {
        flip(cells, index, cols);
      } else return false;
    }
    this.history.push(previous);
    this.moves++;
    const progress = this.progress();
    const gain = Math.max(0, progress - this.best);
    if (gain) {
      this.combo = this.elapsed - this.lastGain <= 4 ? this.combo + 1 : 1;
      this.lastGain = this.elapsed;
      this.best = progress;
    }
    const win = progress === cols * rows;
    const award = gain * SCORE.progress + (gain ? (this.combo - 1) * SCORE.combo : 0) + (win ? SCORE.clear : 0);
    this.score += award;
    this.effect = { location, source: index, award, combo: gain ? this.combo : 0, win, mode };
    if (win) {
      this.phase = 'victory';
      this.cleared.add(this.index);
    }
    return true;
  }

  send(action) {
    const command = typeof action === 'string' ? { type: action } : action;
    this.effect = null;
    switch (command?.type) {
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isInteger(command.level) || !LEVELS[command.level - 1]) return false;
        this.load(command.level - 1);
        return true;
      case 'collection':
        this.phase = 'title';
        this.load(this.index);
        return true;
      case 'start':
      case 'restart':
        this.load(this.index);
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (!LEVELS[this.index + 1]) return false;
        this.load(this.index + 1);
        this.phase = 'playing';
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'undo': {
        if (this.phase !== 'playing' || !this.history.length) return false;
        const { layout, ...stats } = this.history.pop();
        Object.assign(this.board, layout);
        Object.assign(this, stats);
        return true;
      }
      default:
        return this.phase === 'playing' && this.move(command ?? {});
    }
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return { score: this.score, level: this.index + 1, moves: this.moves, elapsed: this.elapsed,
      combo: this.combo, progress: this.progress(), cleared: this.cleared.size, tick: this.tick };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  function start(index) {
    const game = new Game();
    game.send({ type: 'select_stage', level: index + 1 });
    game.send('start');
    return game;
  }
  check('fit_solutions', 'Every inlay can be fully tiled with its authored pieces.', () =>
    LEVELS.every(({ mode }, index) => {
      if (mode !== 'fit') return true;
      const game = start(index);
      return game.board.pieces.every(piece => game.send({ type: 'place', id: piece.id, col: piece.x, row: piece.y })) &&
        game.state().result === 'win';
    }));
  check('slide_solutions', 'All scrambles are legal and reverse to the ordered layout.', () =>
    LEVELS.every((level, index) => {
      if (level.mode !== 'slide') return true;
      const game = start(index);
      const reverse = [level.size ** 2 - 1, ...level.path.slice(0, -1)].reverse();
      return reverse.every(cell => game.send({ type: 'slide', index: cell })) && game.state().phase === 'win';
    }));
  check('logic_solutions', 'Each lantern pattern can be switched completely off.', () =>
    LEVELS.every((level, index) => {
      if (level.mode !== 'logic') return true;
      const game = start(index);
      return level.switches.every(cell => game.send({ type: 'toggle', index: cell })) && game.state().phase === 'win';
    }));
  check('invalid_moves', 'Overlaps, out-of-bounds placements and nonadjacent slides preserve the board.', () => {
    const fit = start(0);
    const slide = start(4);
    return fit.send({ type: 'place', id: 'A', col: 0, row: 0 }) &&
      !fit.send({ type: 'place', id: 'B', col: 0, row: 0 }) &&
      !fit.send({ type: 'place', id: 'C', col: -1, row: 0 }) && fit.moves === 1 &&
      !slide.send({ type: 'slide', index: 0 }) && slide.moves === 0;
  });
  check('undo_restart', 'Undo restores the board and score. Restart clears the move history.', () => {
    const game = start(7);
    const initial = game.board.cells.join('');
    game.send({ type: 'toggle', index: 0 });
    const undone = game.send('undo') && game.board.cells.join('') === initial && game.score === 0;
    game.send({ type: 'toggle', index: 0 });
    return undone && game.send('restart') && !game.history.length && game.board.cells.join('') === initial;
  });
  check('bridge_phases', 'Reads leave tick unchanged. Only playing simulation steps advance it.', () => {
    const game = new Game();
    game.step(0.02);
    const ready = game.state();
    if (!ready.players[ready.selfId].connected || ready.phase !== 'ready' || game.stats().tick !== 0) return false;
    game.send('start');
    game.step(0.02);
    game.send('pause');
    game.step(0.02);
    if (game.stats().tick !== 1 || game.state().phase !== 'paused') return false;
    game.send('resume');
    game.step(0.02);
    return game.stats().tick === 2 && game.send('next_level') && game.stats().level === 2;
  });
  return checks;
}
