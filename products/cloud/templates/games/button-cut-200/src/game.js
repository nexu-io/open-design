import { DIRECTIONS, RULES, STAGES, TOTAL_LEVELS } from './config.js';

export function cutLine(board, from, to) {
  const size = board.length;
  if (![from, to].every(index => Number.isInteger(index) && index >= 0 && index < size * size)) return [];
  if (from === to) return [];
  const x = from % size;
  const y = Math.floor(from / size);
  const dx = to % size - x;
  const dy = Math.floor(to / size) - y;
  if (dx && dy && Math.abs(dx) !== Math.abs(dy)) return [];
  const color = board[y][x];
  if (!color || board[Math.floor(to / size)][to % size] !== color) return [];
  const cells = [];
  const distance = Math.max(Math.abs(dx), Math.abs(dy));
  for (let step = 0; step <= distance; step++) {
    const col = x + step * Math.sign(dx);
    const row = y + step * Math.sign(dy);
    const value = board[row][col];
    if (value && value !== color) return [];
    if (value) cells.push(row * size + col);
  }
  return cells;
}

export function legalCuts(board) {
  const size = board.length;
  const moves = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const color = board[y][x];
      if (!color) continue;
      const from = y * size + x;
      for (const [dx, dy] of DIRECTIONS) {
        const cells = [from];
        for (let col = x + dx, row = y + dy; board[row] && col >= 0 && col < size; col += dx, row += dy) {
          const value = board[row][col];
          if (value && value !== color) break;
          if (value) {
            cells.push(row * size + col);
            moves.push([...cells]);
          }
        }
      }
    }
  }
  return moves;
}

const cleared = (board, cells) => {
  const next = board.map(row => [...row]);
  for (const cell of cells) next[Math.floor(cell / board.length)][cell % board.length] = null;
  return next;
};

export function findSolution(board, budget = 4500) {
  const visited = new Set();
  function search(current) {
    const signature = current.flat().map(value => value || '.').join('');
    if (visited.has(signature) || --budget < 0) return null;
    const counts = Object.create(null);
    for (const value of signature) {
      if (value !== '.') counts[value] = (counts[value] || 0) + 1;
    }
    const totals = Object.values(counts);
    if (!totals.length) return [];
    if (totals.includes(1)) return null;
    visited.add(signature);
    const moves = legalCuts(current);
    const value = cells => {
      const color = signature[cells[0]];
      return counts[color] === cells.length ? cells.length + 6 : cells.length;
    };
    moves.sort((a, b) => value(b) - value(a));
    for (const cells of moves) {
      const next = search(cleared(current, cells));
      if (next) return [cells, ...next];
    }
    return null;
  }
  return search(board);
}

export function levelInfo(level) {
  const stage = Math.floor((level - 1) / RULES.levelsPerStage);
  return { stage, pattern: (level - 1) % RULES.levelsPerStage + 1 };
}

function seededRandom(seed) {
  return max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * max);
  };
}

export function makeLevel(level) {
  const { stage, pattern } = levelInfo(level);
  const { rows, colors, groups, longest } = STAGES[stage];
  const size = rows.length;
  const board = rows.map(row => [...row].map(value => value === '.' ? null : value));
  if (pattern === 1) return board;

  // Rotate/reflect the authored opening and vary the colors, then sew in
  // additional groups. Clearing these groups in reverse leaves the opening.
  const random = seededRandom(level * 7919 + 154);
  const rotated = Array.from({ length: size }, () => Array(size).fill(null));
  const turn = random(4);
  const flip = random(2);
  const offset = random(colors.length);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      let x = flip ? size - col - 1 : col;
      let y = row;
      for (let rotation = 0; rotation < turn; rotation++) [x, y] = [size - y - 1, x];
      const color = board[row][col];
      if (color) rotated[y][x] = colors[(colors.indexOf(color) + offset) % colors.length];
    }
  }
  const target = Math.min(size * size - 2, groups * 2 + Math.floor(pattern / 4));
  let filled = rotated.flat().filter(Boolean).length;
  for (let attempt = 0; filled < target && attempt < 160; attempt++) {
    const [dx, dy] = DIRECTIONS[random(DIRECTIONS.length)];
    const len = 2 + random(longest - 1);
    const x = random(size);
    const y = random(size);
    const line = Array.from({ length: len }, (_, step) => [x + dx * step, y + dy * step]);
    if (!line.every(([col, row]) => rotated[row]?.[col] === null)) continue;
    const color = colors[random(colors.length)];
    for (const [step, [col, row]] of line.entries()) {
      if (step === 0 || step === len - 1 || random(3)) {
        rotated[row][col] = color;
        filled++;
      }
    }
  }
  return rotated;
}

export class Game {
  constructor(level = 1) {
    this.tick = 0;
    this.load(level, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.board = makeLevel(level);
    this.remaining = this.board.flat().filter(Boolean).length;
    this.total = this.remaining;
    this.phase = phase;
    this.score = 0;
    this.combo = 0;
    this.cuts = 0;
    this.elapsed = 0;
    this.history = [];
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  cut(from, to) {
    if (this.phase !== 'playing') return null;
    const cells = cutLine(this.board, from, to);
    if (!cells.length) return null;
    const { board, remaining, score, combo, cuts } = this;
    this.history.push({ board, remaining, score, combo, cuts });
    const color = board[Math.floor(from / board.length)][from % board.length];
    this.board = cleared(board, cells);
    this.remaining -= cells.length;
    this.cuts++;
    this.combo = cells.length > 2 ? Math.min(combo + 1, RULES.maxCombo) : 0;
    const points = cells.length * RULES.pointsPerButton + Math.max(0, cells.length - 2) * RULES.longCutBonus * this.combo;
    this.score += points;
    if (!this.remaining) this.phase = 'victory';
    else if (!legalCuts(this.board).length) this.phase = 'gameover';
    return { cells, color, points, combo: this.combo };
  }

  undo() {
    if (!['playing', 'gameover'].includes(this.phase) || !this.history.length) return false;
    Object.assign(this, this.history.pop(), { phase: 'playing' });
    return true;
  }

  hint() {
    if (this.phase !== 'playing') return [];
    return findSolution(this.board)?.[0] || [];
  }

  action(type, level) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.load(this.level);
        return true;
      case 'restart':
        this.load(this.level);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level === TOTAL_LEVELS) return false;
        this.load(this.level + 1);
        return true;
      case 'select_level':
        if (!Number.isInteger(level) || level < 1 || level > TOTAL_LEVELS) return false;
        this.load(level, 'title');
        return true;
      case 'title':
        this.load(this.level, 'title');
        return true;
      default:
        return false;
    }
  }
}
