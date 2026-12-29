import { BASE_SCORE, COMBO_SECONDS, LEVELS, MAX_DT, MODES } from './config.js';

function shuffle(values, seed) {
  const order = [...values];
  for (let index = order.length - 1; index > 0; index--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const swap = seed % (index + 1);
    [order[index], order[swap]] = [order[swap], order[index]];
  }
  if (order.length > 1 && order.every((id, index) => id === values[index])) order.push(order.shift());
  return order;
}

export class Game {
  constructor() {
    this.phase = 'title';
    this.levelIndex = 0;
    this.mode = 'guided';
    this.tick = 0;
    this.events = [];
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.misses = 0;
    this.placed = new Set();
    this.tray = [];
  }

  get level() { return LEVELS[this.levelIndex]; }
  get total() { return this.level.cols * this.level.rows; }
  get remaining() { return Math.max(0, this.level.seconds - this.elapsed); }
  get moved() { return this.placed.size - (this.phase === 'title' ? 0 : this.level.anchors.length); }

  select(stage, mode = this.mode) {
    if (!Number.isInteger(stage) || !LEVELS[stage] || !Object.hasOwn(MODES, mode)) return false;
    this.levelIndex = stage;
    this.mode = mode;
    return true;
  }

  start(stage = this.levelIndex, mode = this.mode) {
    if (!this.select(stage, mode)) return false;
    this.phase = 'playing';
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.misses = 0;
    this.lastMatch = -Infinity;
    this.placed = new Set(this.level.anchors);
    const loose = Array.from({ length: this.total }, (_, id) => id).filter(id => !this.placed.has(id));
    this.tray = shuffle(loose, this.level.seed);
    this.events = [];
    return true;
  }

  menu() {
    this.phase = 'title';
    this.events = [];
    this.placed.clear();
    this.tray = [];
    this.score = this.elapsed = this.combo = this.misses = 0;
    return true;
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

  next() {
    if (this.phase !== 'victory' || this.levelIndex === LEVELS.length - 1) return false;
    return this.start(this.levelIndex + 1);
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += Math.min(dt, MAX_DT);
    if (this.elapsed - this.lastMatch > COMBO_SECONDS) this.combo = 0;
    if (this.mode === 'timed' && this.remaining <= 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
  }

  place(piece, slot) {
    if (this.phase !== 'playing' || !this.tray.includes(piece) || this.placed.has(piece)
      || !Number.isInteger(slot) || slot < 0 || slot >= this.total) return false;
    if (piece !== slot) {
      this.combo = 0;
      this.misses++;
      this.events.push({ type: 'miss', slot });
      return false;
    }
    this.placed.add(piece);
    this.combo++;
    this.lastMatch = this.elapsed;
    const points = BASE_SCORE + Math.min(this.combo - 1, 7) * 40;
    this.score += points;
    this.events.push({ type: 'match', slot, points, combo: this.combo });
    if (this.placed.size === this.total) {
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    }
    return true;
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.levelIndex + 1, tick: this.tick,
      placed: this.placed.size, total: this.total, moved: this.moved, combo: this.combo,
      misses: this.misses, elapsed: this.elapsed, remaining: this.remaining,
    };
  }
}

export function runSelfTests() {
  const game = new Game();
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const ready = check(game.getState().phase === 'ready' && game.getState().result === null, 'Title maps to ready with no result.');
  const stages = check(LEVELS.length === 10 && LEVELS.every((level, index) => {
    game.start(index);
    const count = level.cols * level.rows;
    return game.total === count && new Set([...game.tray, ...game.placed]).size === count
      && game.tray.length + game.placed.size === count;
  }), 'Every stage supplies exactly one piece per film slot.');
  game.start(0, 'guided');
  const piece = game.tray[0];
  const wrong = check(!game.place(piece, 0) && game.score === 0 && game.misses === 1 && !game.placed.has(piece), 'A wrong drop keeps the piece available.');
  const match = check(game.place(piece, piece) && game.score === BASE_SCORE && !game.place(piece, piece), 'A correct piece locks and scores exactly once.');
  const tick = game.getStats().tick;
  game.step(.02);
  game.pause();
  game.step(.02);
  const pause = check(game.getStats().tick === tick + 1 && game.getStats().tick === tick + 1 && game.resume(), 'Only a live step advances tick; reads and paused steps leave it unchanged.');
  for (const id of game.tray) game.place(id, id);
  const win = check(game.getState().result === 'win' && game.next() && game.levelIndex === 1 && game.score === 0, 'Completing the film wins and the next stage starts with a fresh score.');
  game.start(0, 'timed');
  game.elapsed = game.level.seconds - .01;
  game.step(.02);
  const timeout = check(game.getState().result === 'loss' && game.remaining === 0, 'Time attack ends when its clock runs out.');
  return { ready, stages, wrong, match, pause, win, timeout };
}
