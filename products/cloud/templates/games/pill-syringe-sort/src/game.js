import { LEVELS, PALETTE, RULES } from './config.js';

export const makeBoard = layout => layout.map(stack => Array.from(stack, code => code.charCodeAt(0) - 65));
export const top = stack => stack[stack.length - 1];
export const sealed = stack => stack.length === RULES.capacity && stack.every(color => color === stack[0]);
export const complete = board => board.every(stack => !stack.length || sealed(stack));

export function transferCount(source, target) {
  if (!source?.length || !target || source === target || sealed(source)) return 0;
  const color = top(source);
  if (target.length && top(target) !== color) return 0;
  let run = 1;
  while (run < source.length && source[source.length - 1 - run] === color) run++;
  return Math.min(run, RULES.capacity - target.length);
}

export function hasMove(board) {
  // Relocating a single-color stack to an empty syringe leaves the puzzle equivalent.
  return board.some(source => board.some(target => {
    const count = transferCount(source, target);
    return count > 0 && (target.length > 0 || count < source.length);
  }));
}

export class SortGame {
  constructor() {
    this.tick = 0;
    this.load(0);
  }

  load(level, phase = 'title') {
    this.level = level;
    this.phase = phase;
    this.board = makeBoard(LEVELS[level].layout);
    this.goal = new Set(this.board.flat()).size;
    this.selected = -1;
    this.lastIndex = -1;
    this.score = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.lastSeal = -Infinity;
    this.history = [];
  }

  get sorted() {
    return this.board.filter(sealed).length;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  tap(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || !this.board[index]) return null;
    const stack = this.board[index];
    this.lastIndex = index;
    if (index === this.selected) {
      this.selected = -1;
      return { kind: 'deselect', index };
    }
    if (this.selected < 0) {
      if (!stack.length || sealed(stack)) return { kind: 'reject', index };
      this.selected = index;
      return { kind: 'select', index, color: top(stack) };
    }
    return this.transfer(this.selected, index) || { kind: 'reject', index };
  }

  transfer(from, to) {
    if (this.phase !== 'playing' || !Number.isInteger(from) || !Number.isInteger(to)) return null;
    const source = this.board[from];
    const target = this.board[to];
    const count = transferCount(source, target);
    if (!count) return null;

    const color = top(source);
    const sourceStart = source.length - count;
    const targetStart = target.length;
    this.history.push({ from, to, count, score: this.score, combo: this.combo, lastSeal: this.lastSeal });
    target.push(...source.splice(sourceStart, count));
    this.selected = -1;
    this.lastIndex = to;
    this.moves++;
    let points = 0;
    const didSeal = sealed(target);
    if (didSeal) {
      this.combo = this.moves - this.lastSeal <= RULES.comboWindow ? this.combo + 1 : 1;
      this.lastSeal = this.moves;
      points += RULES.sealBonus + (this.combo - 1) * RULES.comboBonus;
    } else if (this.moves - this.lastSeal >= RULES.comboWindow) {
      this.combo = 0;
    }
    this.score += points;

    if (complete(this.board)) this.phase = 'victory';
    else if (!hasMove(this.board)) this.phase = 'gameover';
    return { kind: 'transfer', from, to, count, color, sourceStart, targetStart, points, didSeal, combo: this.combo };
  }

  undo() {
    if (this.phase !== 'playing' && this.phase !== 'gameover') return false;
    const previous = this.history.pop();
    if (!previous) return false;
    const { from, to, count, score, combo, lastSeal } = previous;
    this.board[from].push(...this.board[to].splice(-count));
    this.phase = 'playing';
    this.selected = -1;
    this.lastIndex = from;
    this.moves--;
    this.score = score;
    this.combo = combo;
    this.lastSeal = lastSeal;
    return true;
  }
}

export function runSelfTests() {
  const game = new SortGame();
  const encode = board => board.map(stack => stack.join('')).join('|');
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });

  const stagesValid = LEVELS.every(({ layout }) => {
    const board = makeBoard(layout);
    const counts = new Map();
    for (const color of board.flat()) counts.set(color, (counts.get(color) ?? 0) + 1);
    return board.filter(stack => !stack.length).length === 2
      && board.every(stack => stack.length <= RULES.capacity)
      && [...counts].every(([color, count]) => PALETTE[color] && count === RULES.capacity)
      && !complete(board) && hasMove(board);
  });

  game.load(0, 'playing');
  const opening = encode(game.board);
  game.tap(0);
  const rejected = game.tap(1);
  const invalid = rejected.kind === 'reject' && game.selected === 0 && encode(game.board) === opening
    && !game.transfer(0, 2) && !game.transfer(2, 3) && !game.transfer(0, 0);
  const first = game.tap(3);
  const undo = game.undo() && encode(game.board) === opening && game.score === 0 && game.moves === 0;

  const capacity = transferCount([0, 1, 1, 1], [0, 1, 1]) === 1
    && transferCount([2, 1, 1], []) === 2;

  const path = [[0, 3], [1, 0], [1, 3], [0, 1], [0, 3]];
  const transfers = path.map(([from, to]) => game.transfer(from, to));
  const victory = game.phase === 'victory' && game.sorted === 3 && transfers.every(Boolean)
    && transfers.at(-1)?.combo === 2;

  game.load(4, 'playing');
  const firstSpare = game.transfer(0, 5);
  const beforeDeadEnd = encode(game.board);
  const deadEnd = firstSpare && game.transfer(0, 6) && game.phase === 'gameover' && game.undo()
    && game.phase === 'playing' && game.moves === 1 && encode(game.board) === beforeDeadEnd;

  game.step(0.02);
  game.phase = 'paused';
  game.step(0.02);
  const clock = game.tick === 1 && game.elapsed === 0.02;
  return {
    stageInventory: check(stagesValid, 'All ten layouts have two spares and a full set of each color.'),
    invalidMoves: check(invalid, 'Mismatch, sealed and same-syringe moves leave inventory untouched.'),
    groupedTransfer: check(first?.count === 1 && capacity, 'A top run transfers together, capped by free space.'),
    undo: check(undo, 'Undo restores inventory, score and move count.'),
    victoryCombo: check(victory, 'A complete sort wins and closely spaced seals earn a combo.'),
    deadEndRecovery: check(deadEnd, 'A blocked board ends the round and can be recovered with undo.'),
    liveClock: check(clock, 'The simulation clock advances exclusively during play.'),
  };
}
