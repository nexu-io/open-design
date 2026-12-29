import { HOLES, POINTS, ROUND_SECONDS, STAGES, TARGET } from './config.js';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function exposure(target) {
  const t = clamp(Math.min(target.age / TARGET.rise, (target.hold - target.age) / TARGET.fall), 0, 1);
  return t * t * (3 - 2 * t);
}

export class Game {
  constructor({ best = 0, random = Math.random, onHit = () => {}, onEnd = () => {} } = {}) {
    this.best = best;
    this.random = random;
    this.onHit = onHit;
    this.onEnd = onEnd;
    this.tick = 0;
    this.reset('title', 0);
  }

  reset(phase, level) {
    this.phase = phase;
    this.level = level;
    this.stage = STAGES[level];
    this.remaining = ROUND_SECONDS;
    this.score = 0;
    this.combo = 0;
    this.peakCombo = 0;
    this.hits = 0;
    this.decoys = 0;
    this.wave = 0;
    this.spawnIn = 0.18;
    this.targets = HOLES.map(() => null);
    this.x = 0;
    this.z = 0;
    this.newBest = false;
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    this.reset('title', level);
    return true;
  }

  start() {
    this.reset('playing', this.level);
    return true;
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'start':
        return this.phase === 'title' && this.start();
      case 'restart':
        return this.start();
      case 'title':
        this.reset('title', this.level);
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
        if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.level++;
        return this.start();
      case 'select_level':
        return this.select(action.level);
      case 'hit':
      case 'tap':
      case 'swipe':
        if (Number.isInteger(action.hole)) return this.hit(action.hole);
        if (Number.isFinite(action.x) && Number.isFinite(action.y)) return this.hitAt(action.x, action.y);
        return false;
      default:
        return false;
    }
  }

  spawn(preferred, kind) {
    for (let offset = 0; offset < HOLES.length; offset++) {
      const index = (preferred + offset) % HOLES.length;
      if (this.targets[index]) continue;
      this.targets[index] = { kind, age: 0, hold: this.stage.hold };
      return;
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.remaining = Math.max(0, this.remaining - dt);
    if (this.remaining <= 0.000001) {
      this.remaining = 0;
      this.phase = this.score >= this.stage.goal ? 'victory' : 'gameover';
      this.targets.fill(null);
      this.newBest = this.score > this.best;
      this.best = Math.max(this.best, this.score);
      this.onEnd(this.stats(), this.state().result);
      return;
    }

    this.targets.forEach((target, index) => {
      if (!target) return;
      target.age += dt;
      if (target.age < target.hold) return;
      if (target.kind !== 'decoy' && !target.spent) this.combo = 0;
      this.targets[index] = null;
    });

    this.spawnIn -= dt;
    if (this.spawnIn > 0) return;
    const { trail, beat, pair, decoy } = this.stage;
    const step = this.wave++;
    const index = trail[step % trail.length];
    const kind = step % 12 === 4 ? 'crown' : step > 1 && this.random() < decoy ? 'decoy' : 'mouse';
    this.spawn(index, kind);
    if (pair && (step + 1) % pair === 0) {
      this.spawn((index + 5) % HOLES.length, this.random() < decoy ? 'decoy' : 'mouse');
    }
    this.spawnIn += beat * (1 - 0.19 * (1 - this.remaining / ROUND_SECONDS));
  }

  hitAt(x, y) {
    if (this.phase !== 'playing') return false;
    this.x = x;
    this.z = y;
    let nearest = -1;
    let distance = Infinity;
    HOLES.forEach((hole, index) => {
      const target = this.targets[index];
      if (!target || target.spent || exposure(target) < 0.38) return;
      const height = TARGET.heights[target.kind] * exposure(target);
      if (Math.abs(x - hole.x) > TARGET.radiusX || y < hole.y - height || y > hole.y + 12) return;
      const delta = Math.hypot(x - hole.x, y - (hole.y - height / 2));
      if (delta < distance) {
        nearest = index;
        distance = delta;
      }
    });
    return nearest !== -1 && this.hit(nearest);
  }

  hit(index) {
    if (this.phase !== 'playing') return false;
    const target = this.targets[index];
    if (!target || target.spent || exposure(target) < 0.38) return false;
    const { kind } = target;
    const { x, y } = HOLES[index];
    target.spent = true;
    target.age = Math.max(target.age, target.hold - TARGET.fall * 0.7);
    this.score += POINTS[kind];
    this.x = x;
    this.z = y;
    if (kind === 'decoy') {
      this.decoys++;
      this.combo = 0;
    } else {
      this.hits++;
      this.combo++;
      this.peakCombo = Math.max(this.combo, this.peakCombo);
    }
    this.onHit({ kind, x, y, points: POINTS[kind], combo: this.combo });
    return true;
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: this.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, remaining: this.remaining,
      best: this.best, goal: this.stage.goal, combo: this.combo, peakCombo: this.peakCombo,
      hits: this.hits, decoys: this.decoys,
    };
  }
}

export function runSelfTests() {
  const run = (name, detail, check) => {
    try {
      return [name, { pass: Boolean(check(new Game({ random: () => 0.99 }))), detail }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  };
  const prime = (game, kind) => {
    game.targets[4] = { kind, age: 0.3, hold: 1 };
  };
  return Object.fromEntries([
    run('readyState', 'A fresh session exposes the connected player, ready phase and numeric stats.', game =>
      game.state().players['player-1'].connected && game.state().phase === 'ready' &&
      game.state().result === null && Object.values(game.stats()).every(Number.isFinite)),
    run('liveTick', 'Only an update during play advances tick. Pause freezes the round.', game => {
      game.update(0.5);
      if (game.stats().tick !== 0) return false;
      game.action('start');
      game.update(0.04);
      game.action('pause');
      const before = game.stats();
      game.update(0.5);
      if (before.tick !== 1 || game.stats().tick !== 1 || game.remaining !== before.remaining) return false;
      game.action('resume');
      game.update(0.04);
      return game.stats().tick === 2 && game.remaining < before.remaining;
    }),
    run('mouseAndCombo', 'A visible mouse awards two points once. Consecutive hits build a combo.', game => {
      game.start();
      prime(game, 'mouse');
      if (!game.hitAt(195, 376) || game.hit(4) || game.score !== 2) return false;
      prime(game, 'mouse');
      return game.hit(4) && game.score === 4 && game.combo === 2;
    }),
    run('crownAndDecoy', 'Crowns award ten. Decoys take away three and clear the combo.', game => {
      game.start();
      prime(game, 'crown');
      if (!game.hit(4) || game.score !== 10) return false;
      prime(game, 'decoy');
      return game.hit(4) && game.score === 7 && game.combo === 0 && game.decoys === 1;
    }),
    run('roundEnd', 'The timer ends once, reports the result and keeps the highest score.', game => {
      let finishes = 0;
      game.onEnd = () => finishes++;
      game.start();
      game.score = game.stage.goal;
      game.remaining = 0.01;
      game.update(0.02);
      game.update(0.02);
      if (game.state().result !== 'win' || game.best !== game.score || finishes !== 1) return false;
      game.action('restart');
      game.remaining = 0.01;
      game.update(0.02);
      return game.state().result === 'loss' && game.best === STAGES[0].goal && finishes === 2;
    }),
    run('stageAdvance', 'Stage selection, victory advancement and replay keep the intended stage.', game => {
      if (!game.action({ type: 'select_level', level: 2 }) || game.select(99)) return false;
      game.start();
      if (game.action('next_level')) return false;
      game.score = game.stage.goal;
      game.remaining = 0.01;
      game.update(0.02);
      if (!game.action('next_level') || game.stats().level !== 4) return false;
      game.action('restart');
      return game.stats().level === 4 && game.score === 0 && game.remaining === ROUND_SECONDS;
    }),
  ]);
}
