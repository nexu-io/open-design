import { RULES, STAGES } from './config.js';

const DIRECTIONS = { E: [1, 0], S: [0, 1], W: [-1, 0], N: [0, -1] };

export function compileStage(stage) {
  const cells = [];
  const words = [];
  const occupied = new Set();
  let x = 0;
  let y = 0;
  stage.words.forEach((word, wordIndex) => {
    const [dx, dy] = DIRECTIONS[stage.route[wordIndex]];
    const path = [];
    [...word].forEach((character, index) => {
      const hidden = stage.masks[wordIndex][index] === '1';
      if (index === 0 && wordIndex > 0) {
        const shared = cells.at(-1);
        if (shared.character !== character) throw new Error('Broken idiom link: ' + word);
        shared.hidden ||= hidden;
        path.push(shared.id);
        return;
      }
      if (index > 0) {
        x += dx;
        y += dy;
      }
      const coordinate = x + ',' + y;
      if (occupied.has(coordinate)) throw new Error('Overlapping idiom path: ' + word);
      occupied.add(coordinate);
      const id = cells.length;
      cells.push({ id, x, y, character, hidden });
      path.push(id);
    });
    words.push(path);
  });
  return { ...stage, cells, words };
}

export const LEVELS = STAGES.map(compileStage);

export class IdiomGame {
  phase = 'title';
  level = 0;
  mode = 'practice';
  tick = 0;
  score = 0;
  combo = 0;
  events = [];

  get stage() { return LEVELS[this.level]; }
  get missing() { return this.blanks.length - this.solved.size; }
  get target() { return this.stage.cells[this.focus]; }
  get clue() {
    const word = this.stage.words.findIndex(path => path.includes(this.focus));
    return this.stage.meanings[word];
  }
  get timed() { return this.mode === 'challenge'; }

  constructor() { this.prepare(); }

  prepare() {
    this.blanks = this.stage.cells.filter(cell => cell.hidden);
    this.solved = new Set();
    this.completed = new Set();
    this.focus = this.blanks[0].id;
    this.seconds = Math.max(RULES.minimumSeconds, this.blanks.length * RULES.secondsPerBlank);
    this.mistakes = 0;
    this.faults = 0;
    this.combo = 0;
    this.score = 0;
    this.events = [];
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.prepare();
    return true;
  }

  setMode(mode) {
    if (this.phase !== 'title' || !['practice', 'challenge'].includes(mode)) return false;
    this.mode = mode;
    return true;
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.prepare();
    this.phase = 'playing';
    return true;
  }

  title() { this.phase = 'title'; this.prepare(); return true; }

  next() {
    return this.phase === 'victory' && this.level + 1 < LEVELS.length && this.start(this.level + 1);
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.timed) {
      this.seconds = Math.max(0, this.seconds - dt);
      if (this.seconds === 0) this.finish(false);
    }
  }

  revealed(id) { return !this.stage.cells[id].hidden || this.solved.has(id); }

  focusCell(id) {
    if (this.phase !== 'playing' || !Number.isInteger(id) || !this.stage.cells[id] || this.revealed(id)) return false;
    this.focus = id;
    return true;
  }

  get candidates() {
    const correct = this.target?.character;
    if (!correct) return [];
    const decoys = [...this.stage.decoys];
    const offset = this.focus % decoys.length;
    const options = [...new Set([
      correct,
      ...decoys.slice(offset, offset + 3),
      ...this.blanks.filter(cell => !this.solved.has(cell.id)).slice(0, 4).map(cell => cell.character),
      ...decoys,
      ...'清意书墨天地山水',
    ])].slice(0, RULES.candidateCount);
    // Shuffle deterministically so a mistake leaves the tray in the same order.
    let seed = (this.level + 1) * 137 + this.focus * 43;
    for (let index = options.length - 1; index > 0; index--) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const other = seed % (index + 1);
      [options[index], options[other]] = [options[other], options[index]];
    }
    return options;
  }

  place(character) {
    if (this.phase !== 'playing' || !this.candidates.includes(character)) return false;
    if (character !== this.target.character) {
      this.combo = 0;
      this.faults++;
      if (this.timed) this.mistakes++;
      this.events.push({ kind: 'miss', id: this.focus, character });
      if (this.mistakes >= RULES.mistakes) this.finish(false);
      return true;
    }

    const id = this.focus;
    this.solved.add(id);
    this.combo++;
    let points = RULES.points + Math.min(this.combo - 1, 8) * RULES.comboBonus;
    const completed = [];
    this.stage.words.forEach((path, index) => {
      if (!this.completed.has(index) && path.every(cellId => this.revealed(cellId))) {
        this.completed.add(index);
        completed.push(index);
        points += RULES.idiomBonus;
      }
    });
    this.score += points;
    this.events.push({ kind: 'ink', id, points, combo: this.combo, words: completed });
    if (this.missing === 0) this.finish(true);
    else {
      const next = this.blanks.find(cell => cell.id > id && !this.solved.has(cell.id));
      this.focus = (next ?? this.blanks.find(cell => !this.solved.has(cell.id))).id;
    }
    return true;
  }

  finish(won) {
    if (won && this.timed) this.score += Math.floor(this.seconds) * RULES.timeBonus;
    this.phase = won ? 'victory' : 'gameover';
    this.events.push({ kind: won ? 'win' : 'loss' });
  }
}
