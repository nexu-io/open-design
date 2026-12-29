import { LEVELS, RULES, trayOrder } from './config.js';

export class Jigsaw {
  constructor() {
    this.load(0, 'ready');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.phase = phase;
    this.result = null;
    this.placed = new Set();
    this.score = this.combo = this.bestCombo = this.misses = this.tick = this.elapsed = 0;
    this.lastSnap = -Infinity;
    this.selected = null;
    this.order = trayOrder(level, this.stage.parts.length);
    return true;
  }

  get stage() { return LEVELS[this.level]; }

  choose(level) {
    return Number.isInteger(level) && level >= 0 && level < LEVELS.length && this.load(level, 'ready');
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed - this.lastSnap > RULES.comboSeconds) this.combo = 0;
  }

  select(piece) {
    if (this.phase !== 'playing' || !this.stage.parts[piece] || this.placed.has(piece)) return false;
    this.selected = piece;
    return true;
  }

  place(slot) {
    if (this.phase !== 'playing' || this.selected === null || !this.stage.parts[slot] || this.placed.has(slot)) return null;
    if (this.selected !== slot) {
      this.misses++;
      this.combo = 0;
      return { type: 'miss', slot };
    }
    this.placed.add(slot);
    this.selected = null;
    this.lastSnap = this.elapsed;
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = RULES.points + (this.combo - 1) * RULES.comboBonus;
    this.score += points;
    const complete = this.placed.size === this.stage.parts.length;
    if (complete) {
      this.score += RULES.completionBonus;
      this.phase = this.result = 'win';
    }
    return { type: 'snap', slot, points, combo: this.combo, complete };
  }

  action(type, data = {}) {
    switch (type) {
      case 'start': return this.phase === 'ready' && this.load(this.level);
      case 'restart': return this.load(this.level);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level': return this.load((this.level + 1) % LEVELS.length);
      case 'select_level': return this.choose(data.level);
      case 'menu': return this.load(this.level, 'ready');
      case 'select_piece': return this.select(data.piece);
      case 'place_piece':
        if (data.piece !== undefined && !this.select(data.piece)) return null;
        return this.place(data.slot);
      default: return false;
    }
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: this.phase,
      result: this.result,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, elapsed: this.elapsed,
      placed: this.placed.size, total: this.stage.parts.length, combo: this.combo,
      bestCombo: this.bestCombo, misses: this.misses,
    };
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: error.message }; }
  };
  const fresh = () => {
    const game = new Jigsaw();
    game.action('start');
    return game;
  };
  return {
    catalog: check('Nine valid layouts with complete, unique tray orders.', () =>
      LEVELS.length === 9 && LEVELS.every((stage, level) => {
        const order = trayOrder(level, stage.parts.length);
        return new Set(order).size === stage.parts.length &&
          new Set(stage.parts.map(p => [p.x, p.y, p.z].join(','))).size === stage.parts.length;
      })),
    match: check('A matching piece snaps once and earns points.', () => {
      const game = fresh();
      const snap = game.action('place_piece', { piece: 0, slot: 0 });
      return snap.type === 'snap' && !game.select(0) && game.score === RULES.points;
    }),
    mismatch: check('A wrong slot records a miss and keeps the piece in play.', () => {
      const game = fresh();
      const event = game.action('place_piece', { piece: 0, slot: 1 });
      return event.type === 'miss' && game.placed.size === 0 && game.misses === 1 && game.selected === 0;
    }),
    combo: check('Quick placements build a streak that expires over simulation time.', () => {
      const game = fresh();
      game.action('place_piece', { piece: 0, slot: 0 });
      game.action('place_piece', { piece: 1, slot: 1 });
      game.update(RULES.comboSeconds + 1);
      return game.combo === 0 && game.bestCombo === 2 && game.score === RULES.points * 2 + RULES.comboBonus;
    }),
    clock: check('Stats reads and paused updates leave the clock untouched.', () => {
      const game = fresh();
      game.update(.01);
      const first = game.getStats().tick;
      game.action('pause');
      game.update(.02);
      const paused = game.getStats().tick;
      game.action('resume');
      game.update(.02);
      return first === 1 && paused === first && game.getStats().tick === 2;
    }),
    completion: check('Every stage reaches victory and restarts with an empty board.', () =>
      LEVELS.every((stage, level) => {
        const game = new Jigsaw();
        game.choose(level);
        game.action('start');
        stage.parts.forEach((_, piece) => game.action('place_piece', { piece, slot: piece }));
        const won = game.getState().phase === 'win' && game.getState().result === 'win';
        game.action('restart');
        return won && game.phase === 'playing' && game.placed.size === 0 && game.tick === 0;
      })),
  };
}
