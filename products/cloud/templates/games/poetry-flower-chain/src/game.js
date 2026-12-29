import { RULES, STAGES } from './config.js';

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export class PoetryGame {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.load(0, 'title');
  }

  load(level, phase, carry = 0) {
    this.level = level;
    this.stage = STAGES[level];
    this.line = [...this.stage.line];
    this.tiles = shuffle([...this.line, ...this.stage.decoys], this.random)
      .map(char => ({ char, used: false }));
    this.phase = phase;
    this.score = carry;
    this.startScore = carry;
    this.combo = 0;
    this.filled = 0;
    this.mistakes = 0;
    this.time = this.stage.time;
    this.hints = this.stage.hints;
    this.hintTime = 0;
    this.lastTile = -1;
    return { kind: 'load' };
  }

  choose(index) {
    const tile = this.tiles[index];
    if (!Number.isInteger(index) || !tile || tile.used) return null;
    this.lastTile = index;
    if (tile.char !== this.line[this.filled]) {
      this.mistakes++;
      this.combo = 0;
      this.time = Math.max(0, this.time - RULES.wrongSeconds);
      if (!this.time) this.phase = 'gameover';
      return { kind: 'wrong', index };
    }
    tile.used = true;
    this.filled++;
    this.hintTime = 0;
    this.combo++;
    let points = RULES.tileScore + RULES.comboStep * Math.min(this.combo - 1, RULES.comboCap);
    if (this.filled === this.line.length) {
      this.phase = 'victory';
      points += Math.ceil(this.time) * RULES.secondScore;
    }
    this.score += points;
    return { kind: this.phase === 'victory' ? 'win' : 'correct', index, points };
  }

  hint() {
    if (!this.hints || this.hintTime > 0) return null;
    this.hints--;
    this.combo = 0;
    this.score = Math.max(0, this.score - RULES.hintCost);
    this.hintTime = RULES.hintDuration;
    return { kind: 'hint' };
  }

  act(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action || typeof action !== 'object') return null;
    const { level = this.level + 1 } = action;
    const validLevel = Number.isInteger(level) && level >= 1 && level <= STAGES.length;
    switch (action.type ?? action.action) {
      case 'start':
        return this.phase === 'title' && validLevel ? this.load(level - 1, 'playing') : null;
      case 'select_stage':
        return this.phase === 'title' && validLevel ? this.load(level - 1, 'title') : null;
      case 'restart': return this.load(this.level, 'playing', this.startScore);
      case 'menu': return this.load(this.level, 'title');
      case 'next_level':
        return this.phase === 'victory' && this.level < STAGES.length - 1
          ? this.load(this.level + 1, 'playing', this.score) : null;
      case 'pause':
        if (this.phase !== 'playing') return null;
        this.phase = 'paused';
        return { kind: 'pause' };
      case 'resume':
        if (this.phase !== 'paused') return null;
        this.phase = 'playing';
        return { kind: 'resume' };
      case 'tap':
      case 'select_tile':
        return this.phase === 'playing' ? this.choose(action.index) : null;
      case 'hint':
        return this.phase === 'playing' ? this.hint() : null;
      default: return null;
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return null;
    this.tick++;
    this.hintTime = Math.max(0, this.hintTime - dt);
    this.time = Math.max(0, this.time - dt);
    if (this.time > 0) return null;
    this.phase = 'gameover';
    return { kind: 'timeout' };
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    const x = this.lastTile < 0 ? 0 : this.lastTile % RULES.columns;
    const z = this.lastTile < 0 ? 0 : Math.floor(this.lastTile / RULES.columns);
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase,
      result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, time: this.time,
      combo: this.combo, filled: this.filled, hints: this.hints, mistakes: this.mistakes };
  }
}
