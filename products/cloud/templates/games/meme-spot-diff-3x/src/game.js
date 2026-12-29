import { MODES, RULES, SPOTS, STAGES } from './config.js';

export class Game {
  constructor() {
    this.stageIndex = 0;
    this.mode = 'timed';
    this.tick = 0;
    this.reset('ready');
  }

  get stage() { return STAGES[this.stageIndex]; }
  get timed() { return this.mode === 'timed'; }

  reset(phase, carriedScore = 0) {
    this.phase = phase;
    this.remaining = this.stage.seconds;
    this.elapsed = 0;
    this.found = new Set();
    this.score = carriedScore;
    this.carriedScore = carriedScore;
    this.combo = 0;
    this.lastFind = -Infinity;
    this.hints = RULES.hints;
    this.hintSpot = null;
    this.hintUntil = 0;
    this.misses = 0;
    this.timeoutBand = null;
    this.result = null;
  }

  select(stageIndex = this.stageIndex, mode = this.mode) {
    if (!Number.isInteger(stageIndex) || !STAGES[stageIndex] || !MODES.includes(mode)) return null;
    this.stageIndex = stageIndex;
    this.mode = mode;
    this.reset('ready');
    return { kind: 'ready' };
  }

  start() {
    if (this.phase !== 'ready') return null;
    this.reset('playing');
    return { kind: 'start' };
  }

  restart() {
    this.reset('playing', this.carriedScore);
    return { kind: 'start' };
  }

  pause() {
    if (this.phase !== 'playing') return null;
    this.phase = 'paused';
    return { kind: 'pause' };
  }

  resume() {
    if (this.phase !== 'paused') return null;
    this.phase = 'playing';
    return { kind: 'resume' };
  }

  next() {
    if (this.phase !== 'win' || this.stageIndex >= STAGES.length - 1) return null;
    this.stageIndex++;
    this.reset('playing', this.score);
    return { kind: 'start' };
  }

  lose() {
    this.phase = 'loss';
    this.result = 'loss';
    return { kind: 'loss' };
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return null;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed >= this.hintUntil) this.hintSpot = null;
    if (!this.timed) return null;

    this.remaining = Math.max(0, this.remaining - dt);
    if (this.remaining <= 1e-8) {
      this.remaining = 0;
      return this.lose();
    }
    const band = Math.ceil(this.remaining);
    if (band <= 5 && band !== this.timeoutBand) {
      this.timeoutBand = band;
      return { kind: 'warning', band };
    }
    return null;
  }

  tap(x, y, side) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const slot = this.stage.differences.find(id => {
      const s = SPOTS[id];
      return ((x - s.x) / s.rx) ** 2 + ((y - s.y) / s.ry) ** 2 <= 1;
    });
    if (!slot) {
      this.misses++;
      this.combo = 0;
      this.lastFind = -Infinity;
      if (this.timed) this.remaining = Math.max(0, this.remaining - RULES.missSeconds);
      const outcome = this.remaining === 0 ? this.lose() : null;
      return { kind: 'miss', x, y, side, outcome };
    }
    if (this.found.has(slot)) return { kind: 'repeat', slot };

    this.found.add(slot);
    if (this.hintSpot === slot) this.hintSpot = null;
    this.combo = this.elapsed - this.lastFind <= RULES.comboWindow ? this.combo + 1 : 1;
    this.lastFind = this.elapsed;
    const points = RULES.points + Math.min(RULES.maxComboBonus, this.combo - 1) * RULES.comboStep;
    this.score += points;
    let outcome = null;
    if (this.found.size === this.stage.differences.length) {
      const bonus = this.timed ? Math.ceil(this.remaining) * RULES.timeBonus : 0;
      this.score += bonus;
      this.phase = 'win';
      this.result = 'win';
      outcome = { kind: 'win', bonus };
    }
    return { kind: 'hit', slot, side, points, combo: this.combo, outcome };
  }

  hint() {
    if (this.phase !== 'playing' || this.hints === 0 || this.hintSpot) return null;
    this.hintSpot = this.stage.differences.find(id => !this.found.has(id));
    this.hints--;
    this.hintUntil = this.elapsed + RULES.hintDuration;
    return { kind: 'hint', slot: this.hintSpot };
  }

  snapshot() {
    const selfId = 'player-1';
    return { selfId, players: { [selfId]: { connected: true, x: 0, z: 0 } }, phase: this.phase, result: this.result };
  }

  stats() {
    return {
      score: this.score, level: this.stageIndex + 1, tick: this.tick,
      timeLeft: this.remaining, found: this.found.size, total: this.stage.differences.length,
      combo: this.combo, misses: this.misses, hints: this.hints,
    };
  }
}

export function runSelfTests() {
  const tap = (game, id, side = 0) => game.tap(SPOTS[id].x, SPOTS[id].y, side);
  const finish = game => game.stage.differences.forEach(id => tap(game, id));
  const check = (detail, verify) => {
    try { return { pass: Boolean(verify()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  return {
    authoredStages: check('Ten distinct stages increase the target count and reduce the clock.', () =>
      STAGES.length === 10 && new Set(STAGES.map(stage => stage.title)).size === 10 &&
      STAGES.every((stage, i) => stage.differences.every(id => SPOTS[id]) &&
        new Set(stage.differences).size === stage.differences.length &&
        (!i || (stage.seconds < STAGES[i - 1].seconds && stage.differences.length >= STAGES[i - 1].differences.length)))),
    pairedHitAndCombo: check('Both panels score the same target once. A quick second find adds a combo bonus.', () => {
      const game = new Game();
      game.start();
      const [first, second] = game.stage.differences;
      return tap(game, first, 1).points === RULES.points && tap(game, first).kind === 'repeat' &&
        tap(game, second).combo === 2 && game.score === RULES.points * 2 + RULES.comboStep;
    }),
    clockAndPause: check('Tick advances only during updates while playing. A wrong tap costs time.', () => {
      const game = new Game();
      game.start();
      const time = game.remaining;
      game.tap(1, 1, 0);
      game.pause();
      game.update(1);
      game.stats();
      if (game.tick !== 0 || game.remaining !== time - RULES.missSeconds) return false;
      game.resume();
      game.update(1);
      return game.tick === 1 && game.remaining === time - RULES.missSeconds - 1;
    }),
    lossAndRetry: check('Time expiry ends the stage. Retry resets the stage clock, markers, and score.', () => {
      const game = new Game();
      game.start();
      tap(game, game.stage.differences[0]);
      game.update(game.stage.seconds);
      if (game.snapshot().result !== 'loss' || tap(game, game.stage.differences[1])) return false;
      game.restart();
      return game.phase === 'playing' && game.found.size === 0 && game.remaining === game.stage.seconds && game.score === 0;
    }),
    progression: check('Finding all differences awards a clock bonus, and Next banks the score.', () => {
      const game = new Game();
      game.start();
      finish(game);
      const expected = RULES.points * 3 + RULES.comboStep * 3 + game.stage.seconds * RULES.timeBonus;
      if (game.snapshot().result !== 'win' || game.score !== expected) return false;
      game.next();
      game.restart();
      return game.stageIndex === 1 && game.phase === 'playing' && game.score === expected && game.found.size === 0;
    }),
    chillAndHints: check('Chill keeps the full clock and hints neither solve nor score a target.', () => {
      const game = new Game();
      game.select(9, 'chill');
      game.start();
      const time = game.remaining;
      game.hint();
      const before = game.hintSpot && game.hints === RULES.hints - 1 && game.score === 0;
      game.update(time + 1);
      game.tap(1, 1, 0);
      finish(game);
      return before && game.remaining === time && !game.hintSpot && game.phase === 'win' && game.next() === null;
    }),
  };
}
