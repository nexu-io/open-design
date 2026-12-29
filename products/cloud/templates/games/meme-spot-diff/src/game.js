import { BOARD, LEVELS, RULES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const resultFor = phase => ({ victory: 'win', gameover: 'loss' })[phase] ?? null;
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

export function createCamera() {
  return {
    x: 0, y: 0, zoom: 1,
    reset() { this.x = 0; this.y = 0; this.zoom = 1; },
    move(dx, dy) {
      this.x = clamp(this.x + dx, BOARD.width * (1 - this.zoom), 0);
      this.y = clamp(this.y + dy, BOARD.height * (1 - this.zoom), 0);
    },
    world(x, y) { return { x: (x - this.x) / this.zoom, y: (y - this.y) / this.zoom }; },
    zoomAt(scale, x, y) {
      const point = this.world(x, y);
      this.zoom = clamp(this.zoom * scale, 1, BOARD.maxZoom);
      this.move(x - point.x * this.zoom - this.x, y - point.y * this.zoom - this.y);
    },
  };
}

export class Game {
  phase = 'title';
  index = 0;
  mode = 'timed';
  tick = 0;

  constructor() { this.clearRound(); }

  get level() { return LEVELS[this.index]; }

  clearRound() {
    this.remaining = this.level.seconds;
    this.score = 0;
    this.found = new Set();
    this.hint = null;
    this.hints = RULES.hints;
    this.combo = 0;
    this.comboTime = 0;
    this.misses = 0;
    this.effects = [];
    this.cursor = { x: 0, y: 0 };
  }

  select(level, mode = this.mode) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level - 1]) return false;
    this.index = level - 1;
    this.mode = mode === 'relaxed' ? 'relaxed' : 'timed';
    this.clearRound();
    return true;
  }

  action(action) {
    const { type, level, mode, x, y } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'select': return this.select(level, mode);
      case 'start':
        if (this.phase !== 'title') return false;
        if (level !== undefined || mode !== undefined) this.select(level ?? this.index + 1, mode);
        this.clearRound();
        this.phase = 'playing';
        return true;
      case 'restart':
        this.clearRound();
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
      case 'next_level':
        if (this.phase !== 'victory' || this.index + 1 >= LEVELS.length) return false;
        this.index++;
        return this.action('restart');
      case 'title':
        this.phase = 'title';
        this.clearRound();
        return true;
      case 'tap': return this.tap(x, y);
      case 'hint': return this.reveal();
      default: return false;
    }
  }

  effect(type, x, y, label, duration, particles) {
    this.effects.push({ type, x, y, label, duration, particles, life: duration });
    if (this.effects.length > 16) this.effects.shift();
  }

  tap(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y) ||
        x < 0 || x > BOARD.width || y < 0 || y > BOARD.height) return false;
    this.cursor = { x, y };
    let target = -1;
    let closest = Infinity;
    this.level.clues.forEach((clue, id) => {
      const distance = Math.hypot(x - clue.x, y - clue.y);
      if (distance <= Math.max(12, clue.size * .55) && distance < closest) {
        target = id;
        closest = distance;
      }
    });
    if (this.found.has(target)) return false;
    if (target < 0) {
      this.misses++;
      this.combo = 0;
      this.comboTime = 0;
      if (this.mode === 'timed') this.remaining = Math.max(0, this.remaining - RULES.missSeconds);
      this.effect('miss', x, y, this.mode === 'timed' ? `−${RULES.missSeconds}s` : 'Try again', .52, 8);
      if (this.remaining === 0) this.phase = 'gameover';
      return { type: 'miss' };
    }
    this.found.add(target);
    if (this.hint?.id === target) this.hint = null;
    this.combo = Math.min(this.combo + 1, RULES.maxCombo);
    this.comboTime = RULES.comboSeconds;
    const points = RULES.baseScore * this.combo;
    this.score += points;
    const clue = this.level.clues[target];
    this.effect('found', clue.x, clue.y, this.combo > 1 ? `+${points}  ×${this.combo}` : `+${points}`, .95, 13);
    if (this.found.size === this.level.clues.length) {
      if (this.mode === 'timed') this.score += Math.ceil(this.remaining) * 5;
      this.phase = 'victory';
    }
    return { type: 'found', clue: clue.label, combo: this.combo };
  }

  reveal() {
    if (this.phase !== 'playing' || this.hints < 1 || this.hint) return false;
    const id = this.level.clues.findIndex((_, index) => !this.found.has(index));
    if (id < 0) return false;
    this.hints--;
    this.hint = { id, life: 4 };
    return { type: 'hint', clue: this.level.clues[id] };
  }

  update(dt) {
    if (this.phase === 'paused' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.maxDt);
    for (const effect of this.effects) effect.life -= dt;
    this.effects = this.effects.filter(effect => effect.life > 0);
    if (this.phase !== 'playing') return;
    this.tick++;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (this.comboTime === 0) this.combo = 0;
    if (this.hint) {
      this.hint.life -= dt;
      if (this.hint.life <= 0) this.hint = null;
    }
    if (this.mode === 'relaxed') return;
    this.remaining = Math.max(0, this.remaining - dt);
    if (this.remaining === 0) this.phase = 'gameover';
  }

  state() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.cursor.x, z: this.cursor.y } },
      phase: phases[this.phase],
      result: resultFor(this.phase),
    };
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick,
      found: this.found.size, total: this.level.clues.length,
      timeLeft: Math.ceil(this.remaining), combo: this.combo, hints: this.hints, misses: this.misses,
      relaxed: Number(this.mode === 'relaxed'),
    };
  }
}

export function selfTests() {
  const checks = {};
  const check = (name, detail, run) => {
    try { checks[name] = { pass: Boolean(run()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  };
  check('stageData', 'Ten ordered cases with visible, individually hittable clues.', () =>
    LEVELS.length === 10 && LEVELS.every((level, index) => {
      const game = new Game();
      game.action({ type: 'start', level: index + 1 });
      return level.clues.length >= 4 && (!index || level.seconds < LEVELS[index - 1].seconds) &&
        level.clues.every(({ x, y }) => x >= 12 && x <= BOARD.width - 12 && y >= 12 &&
          y <= BOARD.height - 12 && game.action({ type: 'tap', x, y })?.type === 'found') &&
        game.state().result === 'win';
    }));
  check('bridgePhases', 'Ready, paused and restarted snapshots keep the player connected.', () => {
    const game = new Game();
    const ready = game.state();
    game.action('start');
    game.action('pause');
    const paused = game.state().phase;
    return ready.phase === 'ready' && ready.players[ready.selfId].connected && paused === 'paused' &&
      game.action('restart') && game.state().phase === 'playing' && game.stats().score === 0;
  });
  check('tick', 'Only playing simulation updates advance the tick.', () => {
    const game = new Game();
    game.update(.02);
    game.action('start');
    game.update(.02);
    game.stats();
    game.action('pause');
    game.update(.02);
    const paused = game.stats().tick;
    game.action('resume');
    game.update(.02);
    return paused === 1 && game.stats().tick === 2;
  });
  check('scoring', 'Duplicate hits stay neutral, combos score more and misses cost time.', () => {
    const game = new Game();
    game.action('start');
    const [a, b] = game.level.clues;
    game.tap(a.x, a.y);
    const repeat = game.tap(a.x, a.y);
    game.tap(b.x, b.y);
    game.tap(1, 1);
    return !repeat && game.score === RULES.baseScore * 3 && game.combo === 0 &&
      game.remaining === game.level.seconds - RULES.missSeconds;
  });
  check('winAndAdvance', 'Clearing the case wins, and next case resets round data.', () => {
    const game = new Game();
    game.action('start');
    for (const clue of game.level.clues) game.tap(clue.x, clue.y);
    return game.state().phase === 'win' && game.action('next_level') &&
      game.stats().level === 2 && game.stats().found === 0;
  });
  check('timerAndHint', 'The clock can expire, while relaxed rounds hold time and spend hints once.', () => {
    const timed = new Game();
    timed.action('start');
    timed.remaining = .01;
    timed.update(.02);
    const relaxed = new Game();
    relaxed.action({ type: 'start', mode: 'relaxed' });
    relaxed.update(.02);
    return timed.state().result === 'loss' && relaxed.remaining === relaxed.level.seconds &&
      relaxed.action('hint')?.type === 'hint' && !relaxed.action('hint') && relaxed.hints === RULES.hints - 1;
  });
  check('camera', 'Zoom keeps its anchor and clamps the board edges.', () => {
    const camera = createCamera();
    camera.zoomAt(2, 100, 130);
    const point = camera.world(100, 130);
    camera.move(-9999, 9999);
    return point.x === 100 && point.y === 130 && camera.x === -BOARD.width && camera.y === 0;
  });
  return checks;
}
