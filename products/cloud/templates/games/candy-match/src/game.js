import { COLUMNS, ROWS, SIZE, CANDIES, LEVELS, TIMING, POINTS, goalsFor } from './config.js';

const TYPES = CANDIES.length;
export const row = index => Math.floor(index / COLUMNS);
export const column = index => index % COLUMNS;
const indexAt = (y, x) => y * COLUMNS + x;
const candy = (color, special = '') => ({ color, special });
const adjacent = (a, b) => Math.abs(row(a) - row(b)) + Math.abs(column(a) - column(b)) === 1;
const swapPieces = (board, a, b) => { [board[a], board[b]] = [board[b], board[a]]; };

function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function findMatches(board) {
  const lines = [];
  function scan(lineCount, cells, position, axis) {
    for (let line = 0; line < lineCount; line++) {
      let run = [];
      let color = -1;
      for (let step = 0; step <= cells; step++) {
        const positionIndex = step < cells ? position(line, step) : -1;
        const next = board[positionIndex]?.color ?? -1;
        if (next < 0 || next !== color) {
          if (run.length >= 3) lines.push({ axis, cells: run });
          run = [];
          color = next;
        }
        if (next >= 0) run.push(positionIndex);
      }
    }
  }
  scan(ROWS, COLUMNS, indexAt, 'row');
  scan(COLUMNS, ROWS, (x, y) => indexAt(y, x), 'column');
  return lines;
}

function canCombine(first, second) {
  return first.special === 'rainbow' || second.special === 'rainbow' || Boolean(first.special && second.special);
}

export function legalMove(board) {
  for (let a = 0; a < SIZE; a++) {
    if (!board[a]) continue;
    const neighbors = [];
    if (column(a) < COLUMNS - 1) neighbors.push(a + 1);
    if (row(a) < ROWS - 1) neighbors.push(a + COLUMNS);
    for (const b of neighbors) {
      if (!board[b]) continue;
      if (canCombine(board[a], board[b])) return [a, b];
      if (board[a].color === board[b].color) continue;
      swapPieces(board, a, b);
      const match = findMatches(board).some(line => line.cells.includes(a) || line.cells.includes(b));
      swapPieces(board, a, b);
      if (match) return [a, b];
    }
  }
  return null;
}

function buildBoard(layout, random, useOpening) {
  const fixed = Array.from(layout, symbol => {
    const color = symbol.charCodeAt(0) - 65;
    return useOpening && color >= 0 && color < TYPES ? candy(color) : null;
  });
  const createsLine = (board, index, color) => {
    const x = column(index);
    const y = row(index);
    for (const [dy, dx] of [[0, 1], [1, 0]]) {
      let length = 1;
      for (const direction of [-1, 1]) {
        let nextY = y + dy * direction;
        let nextX = x + dx * direction;
        while (nextY >= 0 && nextY < ROWS && nextX >= 0 && nextX < COLUMNS
          && board[indexAt(nextY, nextX)]?.color === color) {
          length++;
          nextY += dy * direction;
          nextX += dx * direction;
        }
      }
      if (length >= 3) return true;
    }
    return false;
  };
  for (let attempt = 0; attempt < 80; attempt++) {
    const board = fixed.slice();
    for (let index = 0; index < SIZE; index++) {
      if (layout[index] === '#' || board[index]) continue;
      const available = CANDIES.map((_, color) => color).filter(color => !createsLine(board, index, color));
      board[index] = candy(available[Math.floor(random() * available.length)]);
    }
    if (!findMatches(board).length && legalMove(board)) return board;
  }
  // A quiet two-color pattern has a guaranteed swap wherever a 3×2 patch fits.
  const board = Array.from(layout, (symbol, index) => symbol === '#' ? null : candy((row(index) + column(index)) % 2));
  return board;
}

function groupLines(lines) {
  const groups = [];
  for (const line of lines) {
    const overlapping = groups.filter(group => line.cells.some(index => group.cells.has(index)));
    const cells = new Set(line.cells);
    const joined = [line];
    for (const group of overlapping) {
      group.cells.forEach(index => cells.add(index));
      joined.push(...group.lines);
      groups.splice(groups.indexOf(group), 1);
    }
    groups.push({ cells, lines: joined });
  }
  return groups;
}

export function craftBoosters(lines, board, preferred = []) {
  const crafted = new Map();
  for (const group of groupLines(lines)) {
    const longest = group.lines.reduce((best, line) => line.cells.length > best.cells.length ? line : best);
    const junction = group.lines.length > 1;
    const kind = longest.cells.length >= 5 ? 'rainbow' : junction ? 'wrapped'
      : longest.cells.length === 4 ? (longest.axis === 'row' ? 'stripeRow' : 'stripeColumn') : '';
    if (!kind) continue;
    const intersection = [...group.cells].find(index => group.lines.filter(line => line.cells.includes(index)).length > 1);
    const candidates = kind === 'rainbow' ? longest.cells : [...group.cells];
    const options = [...preferred, intersection, longest.cells[Math.floor(longest.cells.length / 2)], ...candidates];
    const pivot = options.find(index => candidates.includes(index) && !board[index].special);
    if (pivot !== undefined) crafted.set(pivot, candy(kind === 'rainbow' ? -1 : board[pivot].color, kind));
  }
  return crafted;
}

function mostCommonColor(board) {
  const counts = CANDIES.map(() => 0);
  for (const piece of board) if (piece?.color >= 0) counts[piece.color]++;
  return counts.indexOf(Math.max(...counts));
}

export function blast(board, initial, combination = null, protectedCells = new Map()) {
  const cleared = new Set();
  const queue = [];
  const effects = [];
  const spent = new Set(combination ?? []);
  const converted = new Map();
  const add = index => {
    if (!board[index] || cleared.has(index) || protectedCells.has(index)) return;
    cleared.add(index);
    queue.push(index);
  };
  const area = (center, radius) => {
    for (let index = 0; index < SIZE; index++) {
      if (Math.abs(row(index) - row(center)) <= radius && Math.abs(column(index) - column(center)) <= radius) add(index);
    }
  };
  const band = (center, axis, width = 0) => {
    const coordinate = axis === 'row' ? row : column;
    for (let index = 0; index < SIZE; index++) {
      if (Math.abs(coordinate(index) - coordinate(center)) <= width) add(index);
    }
    effects.push({ index: center, axis, width });
  };
  const colorBlast = (center, color, transform) => {
    effects.push({ index: center, axis: 'rainbow' });
    board.forEach((piece, index) => {
      if (piece?.color !== color) return;
      if (transform && !piece.special) {
        converted.set(index, transform === 'wrapped' ? transform : (index % 2 ? 'stripeRow' : 'stripeColumn'));
      }
      add(index);
    });
  };

  initial.forEach(add);
  if (combination) {
    const [a, b] = combination;
    const first = board[a];
    const second = board[b];
    if (first.special === 'rainbow' && second.special === 'rainbow') {
      board.forEach((_, index) => add(index));
      effects.push({ index: b, axis: 'rainbow' });
    } else if (first.special === 'rainbow' || second.special === 'rainbow') {
      const other = first.special === 'rainbow' ? second : first;
      colorBlast(first.special === 'rainbow' ? a : b, other.color, other.special);
    } else if (first.special === 'wrapped' && second.special === 'wrapped') {
      area(b, 2);
      effects.push({ index: b, axis: 'burst' });
    } else {
      const width = first.special === 'wrapped' || second.special === 'wrapped' ? 1 : 0;
      band(b, 'row', width);
      band(b, 'column', width);
    }
  }

  for (const index of queue) {
    if (spent.has(index)) continue;
    const special = converted.get(index) ?? board[index].special;
    if (special === 'stripeRow') band(index, 'row');
    if (special === 'stripeColumn') band(index, 'column');
    if (special === 'wrapped') {
      area(index, 1);
      effects.push({ index, axis: 'burst' });
    }
    if (special === 'rainbow') colorBlast(index, mostCommonColor(board));
  }
  return { cleared, effects };
}

export class Game {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.state = 'title';
    this.level = 0;
    this.phase = 'idle';
    this.board = [];
    this.jelly = [];
    this.collected = CANDIES.map(() => 0);
    this.score = 0;
    this.moves = 0;
    this.combo = 0;
    this.time = 0;
    this.duration = 0;
    this.selection = null;
    this.idleTime = 0;
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    const config = LEVELS[level];
    this.level = level;
    this.layout = config.rows.join('');
    this.random = randomSource(config.seed);
    this.board = buildBoard(this.layout, this.random, true);
    this.jelly = Array.from(this.layout, cell => Number(cell) || 0);
    this.collected = CANDIES.map(() => 0);
    this.goals = goalsFor(config);
    this.score = 0;
    this.moves = config.moves;
    this.combo = 0;
    this.selection = null;
    this.result = null;
    this.swapped = null;
    this.hint = null;
    this.state = 'playing';
    this.motion = new Map(this.board.flatMap((piece, index) => piece ? [[index, -1.3 - row(index) * .22]] : []));
    this.transition('intro', TIMING.intro);
    this.onEvent({ type: 'start' });
    return true;
  }

  transition(phase, duration = 0) {
    this.phase = phase;
    this.duration = duration;
    this.time = 0;
    if (phase === 'idle') {
      this.idleTime = 0;
      this.hint = null;
    }
  }

  select(index) {
    if (this.state !== 'playing' || this.phase !== 'idle' || !Number.isInteger(index) || !this.board[index]) return false;
    if (this.selection === index) {
      this.selection = null;
    } else if (this.selection !== null && adjacent(index, this.selection)) {
      return this.swap(this.selection, index);
    } else {
      this.selection = index;
      this.onEvent({ type: 'select' });
    }
    this.idleTime = 0;
    return true;
  }

  swap(a, b) {
    if (this.state !== 'playing' || this.phase !== 'idle' || !Number.isInteger(a) || !Number.isInteger(b)
      || !this.board[a] || !this.board[b] || !adjacent(a, b)) return false;
    this.selection = null;
    this.combo = 0;
    this.swapped = [a, b];
    this.combination = canCombine(this.board[a], this.board[b]) ? this.swapped : null;
    this.onEvent({ type: 'swap' });
    this.transition('swap', TIMING.swap);
    return true;
  }

  update(dt) {
    if (this.state !== 'playing') return;
    if (this.phase === 'idle') {
      this.idleTime += dt;
      if (this.idleTime >= 4.5 && !this.hint) this.hint = legalMove(this.board);
      return;
    }
    this.time += dt;
    if (this.time < this.duration) return;
    if (this.phase === 'intro' || this.phase === 'shuffle') {
      this.motion.clear();
      this.transition('idle');
    } else if (this.phase === 'swap') {
      const [a, b] = this.swapped;
      swapPieces(this.board, a, b);
      const lines = findMatches(this.board);
      if (lines.length || this.combination) {
        this.moves--;
        this.resolve(lines, this.combination, [b, a]);
      } else {
        this.onEvent({ type: 'invalid' });
        this.transition('back', TIMING.swap);
      }
    } else if (this.phase === 'back') {
      swapPieces(this.board, ...this.swapped);
      this.transition('idle');
    } else if (this.phase === 'clear') {
      this.refill();
    } else if (this.phase === 'fall') {
      this.motion.clear();
      const lines = findMatches(this.board);
      if (lines.length && this.combo < 20) this.resolve(lines);
      else this.settle(lines.length > 0);
    }
  }

  resolve(lines, combination = null, preferred = []) {
    this.combo++;
    const matched = new Set(lines.flatMap(line => line.cells));
    const crafted = combination ? new Map() : craftBoosters(lines, this.board, preferred);
    const initial = combination ? [...combination, ...matched] : [...matched];
    const { cleared, effects } = blast(this.board, initial, combination, crafted);
    const affected = new Set([...cleared, ...crafted.keys()]);
    const pieces = [];
    let earned = 0;
    const multiplier = Math.min(this.combo, 5);
    for (const index of affected) {
      const piece = this.board[index];
      pieces.push({ index, color: piece.color });
      if (cleared.has(index) && piece.color >= 0) this.collected[piece.color]++;
      earned += POINTS.candy * multiplier;
      if (this.jelly[index] > 0) {
        this.jelly[index]--;
        earned += POINTS.jelly;
      }
    }
    earned += (crafted.size + effects.length) * POINTS.booster;
    this.score += earned;
    this.result = { cleared, crafted };
    this.transition('clear', TIMING.clear);
    this.onEvent({ type: 'clear', pieces, effects, crafted: [...crafted], earned, combo: this.combo });
  }

  refill() {
    for (const index of this.result.cleared) this.board[index] = null;
    for (const [index, piece] of this.result.crafted) this.board[index] = piece;
    const motion = new Map();
    for (let x = 0; x < COLUMNS; x++) {
      const slots = [];
      const remaining = [];
      for (let y = ROWS - 1; y >= 0; y--) {
        const index = indexAt(y, x);
        if (this.layout[index] === '#') continue;
        slots.push(index);
        if (this.board[index]) remaining.push({ piece: this.board[index], y });
      }
      slots.forEach((index, slot) => {
        const old = remaining[slot];
        this.board[index] = old?.piece ?? candy(Math.floor(this.random() * TYPES));
        const origin = old?.y ?? row(slots.at(-1)) - (slot - remaining.length + 1);
        if (origin !== row(index)) motion.set(index, origin - row(index));
      });
    }
    this.motion = motion;
    this.result = null;
    this.transition('fall', TIMING.fall + Math.min(.22, Math.max(0, ...Array.from(motion.values(), value => -value)) * .045));
  }

  goalRemaining(goal) {
    if (goal.kind === 'jelly') return this.jelly.reduce((sum, layers) => sum + layers, 0);
    const current = goal.kind === 'score' ? this.score : this.collected[goal.color];
    return Math.max(0, goal.count - current);
  }

  settle(forceShuffle = false) {
    if (this.goals.every(goal => this.goalRemaining(goal) === 0)) {
      this.state = 'victory';
      this.onEvent({ type: 'victory' });
    } else if (this.moves <= 0) {
      this.state = 'gameover';
      this.onEvent({ type: 'gameover' });
    } else if (forceShuffle || !legalMove(this.board)) {
      this.board = buildBoard(this.layout, this.random, false);
      this.motion = new Map();
      this.transition('shuffle', TIMING.shuffle);
      this.onEvent({ type: 'shuffle' });
      return;
    }
    this.transition('idle');
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    return true;
  }

  stats() {
    const remaining = this.goals?.reduce((sum, goal) => sum + this.goalRemaining(goal), 0) ?? 0;
    return { level: this.level + 1, score: this.score, moves: this.moves, combo: this.combo, remaining };
  }
}
