import { LEVELS, MODES, RULES } from './config.js';

const cellId = (x, y) => `${x},${y}`;

function randomizer(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function buildBoard(level, index) {
  const map = new Map();
  const words = level.words.map(([text, x, y, axis, clue], wordIndex) => {
    if ([...text].length !== 4 || !['H', 'V'].includes(axis)) throw new Error(`Invalid idiom: ${text}`);
    const cells = [...text].map((char, offset) => {
      const col = x + (axis === 'H' ? offset : 0);
      const row = y + (axis === 'V' ? offset : 0);
      const id = cellId(col, row);
      if (!map.has(id)) map.set(id, { id, x: col, y: row, char, axes: [], words: [], blank: false, solved: false });
      const cell = map.get(id);
      if (cell.char !== char || cell.axes.includes(axis)) throw new Error(`Invalid crossing: ${text}, ${id}`);
      cell.axes.push(axis);
      cell.words.push(wordIndex);
      return cell;
    });
    return { text, clue, axis, cells, complete: false };
  });

  const cells = [...map.values()].sort((a, b) => a.y - b.y || a.x - b.x);
  const random = randomizer(9427 + index * 151);
  const preference = cells.map(cell => ({
    cell, priority: random() + (cell.words.length === 2 ? (index >= 4 ? 0.34 : -0.7) : 0),
  })).sort((a, b) => b.priority - a.priority).map(item => item.cell);
  const hide = cell => {
    if (cell && !cell.blank && cell.words.every(id => words[id].cells.filter(tile => !tile.blank).length > 1)) {
      cell.blank = true;
    }
  };
  words.forEach(word => {
    if (!word.cells.some(cell => cell.blank)) hide(preference.find(cell => word.cells.includes(cell)));
  });
  let blanks = cells.filter(cell => cell.blank);
  for (const cell of preference) {
    if (blanks.length === level.blanks) break;
    hide(cell);
    blanks = cells.filter(tile => tile.blank);
  }

  const tray = [...blanks.map(cell => cell.char), ...level.decoys]
    .map((char, id) => ({ char, id, used: false, order: random() }))
    .sort((a, b) => a.order - b.order);
  return {
    cells, words, blanks, tray,
    width: Math.max(...cells.map(cell => cell.x)) + 1,
    height: Math.max(...cells.map(cell => cell.y)) + 1,
  };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.revision = 0;
    this.load(0, 'classic', 'title');
  }

  load(index, mode, phase) {
    this.index = index;
    this.level = LEVELS[index];
    this.mode = mode;
    this.board = buildBoard(this.level, index);
    this.phase = phase;
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.filled = 0;
    this.completedWords = 0;
    this.mistakes = MODES[mode].mistakes;
    this.hints = MODES[mode].hints;
    this.remaining = MODES[mode].timed ? RULES.trialBaseSeconds + this.level.blanks * RULES.trialSecondsPerBlank : 0;
    this.endedBy = null;
    this.effects = [];
    this.choose(this.board.blanks.find(cell => cell.words.includes(0)) || this.board.blanks[0]);
    this.revision++;
    return true;
  }

  choose(cell, cycle = false) {
    if (!cell) return;
    const current = cycle && cell === this.selected ? cell.words.indexOf(this.clueIndex) : -1;
    this.clueIndex = cell.words[(current + 1) % cell.words.length];
    this.selected = cell;
  }

  finish(phase, reason) {
    this.phase = phase;
    this.endedBy = reason;
    this.effects.push({ type: phase });
    this.revision++;
  }

  place(tile, assisted = false) {
    const cell = this.selected;
    if (!cell || cell.solved || !tile || tile.used) return false;
    if (tile.char !== cell.char) {
      this.streak = 0;
      this.mistakes--;
      this.effects.push({ type: 'wrong', cell, tile });
      if (!this.mistakes) this.finish('gameover', 'mistakes');
      this.revision++;
      return true;
    }

    const clue = this.board.words[this.clueIndex];
    cell.solved = true;
    tile.used = true;
    this.filled++;
    this.streak = assisted ? 0 : this.streak + 1;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    const solved = cell.words.map(id => this.board.words[id])
      .filter(word => word.cells.every(item => !item.blank || item.solved));
    solved.forEach(word => { word.complete = true; });
    this.completedWords += solved.length;
    const points = assisted ? 0 : RULES.letterPoints + RULES.wordPoints * solved.length
      + RULES.streakPoints * (Math.min(this.streak, RULES.streakLimit) - 1);
    this.score += points;
    this.effects.push({ type: assisted ? 'hint' : 'correct', cell, points, streak: this.streak, solved: solved.length });

    if (this.filled === this.board.blanks.length) {
      this.score += RULES.clearPoints + (MODES[this.mode].timed ? Math.ceil(this.remaining) * 3 : 0);
      this.finish('victory', 'cleared');
    } else {
      const next = clue.cells.find(item => item.blank && !item.solved);
      this.choose(next || this.board.blanks.find(item => !item.solved));
      if (next) this.clueIndex = this.board.words.indexOf(clue);
    }
    this.revision++;
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (MODES[this.mode].timed) {
      this.remaining = Math.max(0, this.remaining - dt);
      if (!this.remaining) this.finish('gameover', 'time');
    }
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action) return false;
    switch (action.type) {
      case 'start': {
        const index = Number.isInteger(action.level) ? action.level - 1 : this.index;
        const mode = action.mode ?? this.mode;
        if (!LEVELS[index] || !Object.hasOwn(MODES, mode)) return false;
        return this.load(index, mode, 'playing');
      }
      case 'restart':
        return this.load(this.index, this.mode, 'playing');
      case 'title':
        return this.load(this.index, this.mode, 'title');
      case 'next_level':
        return this.phase === 'victory' && this.index + 1 < LEVELS.length
          && this.load(this.index + 1, this.mode, 'playing');
      case 'pause':
      case 'resume':
        if (this.phase !== (action.type === 'pause' ? 'playing' : 'paused')) return false;
        this.phase = action.type === 'pause' ? 'paused' : 'playing';
        this.revision++;
        return true;
    }

    if (this.phase !== 'playing') return false;
    if (action.type === 'select_cell') {
      const cell = this.board.blanks.find(tile => tile.id === (action.id ?? cellId(action.x, action.y)) && !tile.solved);
      if (!cell) return false;
      this.choose(cell, true);
      this.revision++;
      return true;
    }
    if (action.type === 'place') {
      const tile = this.board.tray.find(item => !item.used && (action.id === undefined ? item.char === action.char : item.id === action.id));
      return this.place(tile);
    }
    if (action.type === 'hint' && this.hints && this.selected) {
      this.hints--;
      return this.place(this.board.tray.find(item => !item.used && item.char === this.selected.char), true);
    }
    return false;
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.selected?.x ?? 0, z: this.selected?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick, streak: this.streak,
      bestStreak: this.bestStreak, filled: this.filled, target: this.board.blanks.length,
      words: this.completedWords, mistakes: this.mistakes, hints: this.hints, time: Math.ceil(this.remaining),
    };
  }
}
