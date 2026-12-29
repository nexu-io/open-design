import { RULES, STAGES } from './config.js';

export const rowOf = (index) => Math.floor(index / 9);
export const colOf = (index) => index % 9;
const boxOf = (index) => Math.floor(rowOf(index) / 3) * 3 + Math.floor(colOf(index) / 3);
const bit = (digit) => 1 << digit;
const indices = Array.from({ length: 81 }, (_, index) => index);
export const PEERS = indices.map((index) => indices.filter((peer) => peer !== index && (
  rowOf(index) === rowOf(peer) || colOf(index) === colOf(peer) || boxOf(index) === boxOf(peer)
)));

export class Sudoku {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level);
  }

  load(level, phase = 'title') {
    this.level = level;
    this.givens = Array.from(STAGES[level].puzzle, Number);
    this.solution = Array.from(STAGES[level].solution, Number);
    this.values = this.givens.slice();
    this.notes = Array(81).fill(0);
    this.dupes = new Set();
    this.selected = phase === 'playing' ? this.givens.indexOf(0) : -1;
    this.phase = phase;
    this.pencil = false;
    this.mistakes = 0;
    this.hints = RULES.hints;
    this.score = 0;
    this.combo = 0;
    this.elapsed = 0;
    this.history = [];
    this.rewarded = new Set();
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.elapsed += dt;
  }

  select(index) {
    if (!Number.isInteger(index) || index < 0 || index > 80) return null;
    this.selected = index;
    return { type: 'select', index };
  }

  move(x, z) {
    const index = Math.max(0, this.selected);
    const row = Math.max(0, Math.min(8, rowOf(index) + z));
    const col = Math.max(0, Math.min(8, colOf(index) + x));
    return this.select(row * 9 + col);
  }

  toggleNotes() {
    this.pencil = !this.pencil;
    return { type: 'notes' };
  }

  canEdit(index = this.selected) {
    return index >= 0 && this.givens[index] === 0;
  }

  snapshot() {
    this.history.push({ values: this.values.slice(), notes: this.notes.slice(), index: this.selected });
  }

  refreshConflicts() {
    this.dupes.clear();
    this.values.forEach((digit, index) => {
      if (digit && PEERS[index].some((peer) => this.values[peer] === digit)) this.dupes.add(index);
    });
  }

  write(digit) {
    const index = this.selected;
    if (!Number.isInteger(digit) || digit < 1 || digit > 9 || !this.canEdit(index)) return null;
    if (!this.pencil) return this.place(index, digit);
    if (this.values[index]) return null;
    this.snapshot();
    this.notes[index] ^= bit(digit);
    return { type: 'note', index, digit };
  }

  place(index, digit, assisted = false) {
    if (this.values[index] === digit) return null;
    this.snapshot();
    this.selected = index;
    this.values[index] = digit;
    this.notes[index] = 0;
    this.refreshConflicts();
    if (digit !== this.solution[index]) {
      this.mistakes += 1;
      this.combo = 0;
      if (this.mistakes >= RULES.mistakeLimit) this.phase = 'gameover';
      return { type: 'error', index, duplicate: this.dupes.has(index) };
    }

    for (const peer of PEERS[index]) this.notes[peer] &= ~bit(digit);
    let points = 0;
    if (!assisted && !this.rewarded.has(index)) {
      this.combo = Math.min(this.combo + 1, RULES.maxCombo);
      points = RULES.points + (this.combo - 1) * RULES.comboStep;
    }
    this.rewarded.add(index);
    if (this.values.every((value, cell) => value === this.solution[cell])) {
      points += RULES.solveBonus;
      this.phase = 'victory';
    }
    this.score += points;
    return { type: assisted ? 'hint' : 'correct', index, digit, points, combo: assisted ? 0 : this.combo };
  }

  hint() {
    if (!this.hints) return null;
    // Prefer the selected cell, then the most constrained unfinished cell.
    let index = this.selected;
    if (index < 0 || this.values[index] === this.solution[index]) {
      let best = -1;
      let mostFilled = -1;
      for (const cell of indices) {
        if (this.values[cell] === this.solution[cell]) continue;
        const filled = PEERS[cell].filter((peer) => this.values[peer] === this.solution[peer]).length;
        if (filled > mostFilled) {
          best = cell;
          mostFilled = filled;
        }
      }
      index = best;
    }
    if (index < 0) return null;
    this.hints -= 1;
    return this.place(index, this.solution[index], true);
  }

  erase() {
    const index = this.selected;
    if (!this.canEdit(index) || (!this.values[index] && !this.notes[index])) return null;
    this.snapshot();
    this.values[index] = 0;
    this.notes[index] = 0;
    this.refreshConflicts();
    return { type: 'erase', index };
  }

  undo() {
    const previous = this.history.pop();
    if (!previous) return null;
    this.values = previous.values;
    this.notes = previous.notes;
    this.selected = previous.index;
    this.refreshConflicts();
    return { type: 'undo', index: this.selected };
  }

  countFilled() {
    return this.values.reduce((count, digit, index) => count + Number(!this.givens[index] && digit === this.solution[index]), 0);
  }
}

export function runSelfTests() {
  const report = {};
  function check(name, detail, test) {
    try {
      report[name] = { pass: Boolean(test(new Sudoku(0))), detail };
    } catch (error) {
      report[name] = { pass: false, detail: error.message };
    }
  }
  check('stage_data', 'Ten distinct stages with valid solutions, matching clues, and decreasing clue counts.', () => {
    let lastCount = 82;
    return new Set(STAGES.map(({ solution }) => solution)).size === 10 && STAGES.every((_, level) => {
      const stage = new Sudoku(level);
      const count = stage.givens.filter(Boolean).length;
      const valid = count < lastCount && stage.solution.every((digit, index) => digit >= 1 && digit <= 9 &&
        PEERS[index].every((peer) => stage.solution[peer] !== digit) &&
        (!stage.givens[index] || stage.givens[index] === digit));
      lastCount = count;
      return valid;
    });
  });
  check('clock', 'Only playing simulation updates advance time and tick.', (game) => {
    game.update(0.05);
    if (game.tick !== 0) return false;
    game.load(0, 'playing');
    game.update(0.05);
    game.phase = 'paused';
    game.update(0.05);
    return game.tick === 1 && game.elapsed === 0.05;
  });
  check('givens_and_conflicts', 'Givens are locked, duplicate entries are marked, and three mistakes end the round.', (game) => {
    game.load(0, 'playing');
    const index = game.selected;
    const given = PEERS[index].find((peer) => game.givens[peer]);
    game.select(given);
    if (game.write(9) !== null) return false;
    game.select(index);
    const duplicate = game.write(game.givens[given]);
    const other = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((digit) => digit !== game.givens[given] && digit !== game.solution[index]);
    game.write(other);
    game.write(game.givens[given]);
    return duplicate.duplicate && game.dupes.has(given) && game.mistakes === 3 && game.phase === 'gameover';
  });
  check('pencil_and_undo', 'Pencil notes toggle, correct plays clear peer notes, and undo restores them.', (game) => {
    game.load(0, 'playing');
    const index = game.givens.findIndex((value, cell) => !value && PEERS[cell].some((peer) => !game.givens[peer]));
    const peer = PEERS[index].find((cell) => !game.givens[cell]);
    const digit = game.solution[peer];
    game.select(index);
    game.toggleNotes();
    game.write(digit);
    game.toggleNotes();
    game.select(peer);
    game.write(digit);
    if (game.notes[index] !== 0) return false;
    game.undo();
    return game.notes[index] === bit(digit) && game.values[peer] === 0;
  });
  check('hints', 'Hints place a valid digit, spend one hint, and award no placement points.', (game) => {
    game.load(0, 'playing');
    const event = game.hint();
    return event.type === 'hint' && game.values[event.index] === game.solution[event.index] &&
      game.hints === RULES.hints - 1 && game.score === 0;
  });
  check('score_and_victory', 'Undo cannot farm points and a completed board earns a clear bonus.', (game) => {
    game.load(0, 'playing');
    const digit = game.solution[game.selected];
    game.write(digit);
    game.undo();
    game.write(digit);
    if (game.score !== RULES.points) return false;
    game.givens.forEach((value, index) => {
      if (value || game.values[index]) return;
      game.select(index);
      game.write(game.solution[index]);
    });
    return game.phase === 'victory' && game.countFilled() === game.givens.filter((value) => !value).length &&
      game.score >= RULES.solveBonus;
  });
  return report;
}
