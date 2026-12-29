import { RULES, STAGES } from './config.js';

export class Game {
  constructor() {
    this.stage = 0;
    this.phase = 'title';
    this.score = this.combo = this.tick = this.found = this.misses = 0;
    this.lives = RULES.lives;
    this.events = [];
    this.prepare();
  }

  get level() { return STAGES[this.stage]; }

  prepare() {
    const { cups, balls, swaps } = this.level;
    const rotate = slot => (slot + this.misses) % cups;
    const targets = balls.map(rotate);
    this.cups = Array.from({ length: cups }, (_, slot) => ({ slot, ball: targets.includes(slot), open: false }));
    this.swaps = swaps.map(pair => pair.map(rotate));
    this.step = 'peek';
    this.time = 0;
    this.move = 0;
    this.remaining = balls.length;
    this.lastGuess = null;
    this.attemptPoints = 0;
  }

  start(stage = this.stage) {
    if (!Number.isInteger(stage) || !STAGES[stage]) return false;
    this.stage = stage;
    this.score = this.combo = this.found = 0;
    this.beginStage();
    return true;
  }

  beginStage() {
    this.events.length = 0;
    this.lives = RULES.lives;
    this.misses = 0;
    this.phase = 'playing';
    this.prepare();
    this.events.push({ type: 'peek' });
  }

  action(action) {
    const { type, stage, slot } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'select':
        if (this.phase !== 'title' || !Number.isInteger(stage) || !STAGES[stage]) return false;
        this.stage = stage;
        this.prepare();
        return true;
      case 'start': return this.phase === 'title' && this.start(stage);
      case 'restart': return this.start(stage);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'title':
        this.phase = 'title';
        this.events.length = 0;
        this.prepare();
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stage === STAGES.length - 1) return false;
        this.stage++;
        this.beginStage();
        return true;
      case 'choose':
      case 'tap':
      case 'swipe': return this.choose(slot);
      default: return false;
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.time += dt;
    if (this.step === 'peek' && this.time >= this.level.peek) {
      this.advance('hide');
      this.events.push({ type: 'hide' });
    } else if (this.step === 'hide' && this.time >= RULES.lift) {
      this.advance('shuffle');
      this.events.push({ type: 'swap' });
    } else if (this.step === 'shuffle') {
      while (this.move < this.swaps.length && this.time >= this.level.speed) {
        this.time -= this.level.speed;
        const [a, b] = this.swaps[this.move++];
        for (const cup of this.cups) {
          if (cup.slot === a) cup.slot = b;
          else if (cup.slot === b) cup.slot = a;
        }
        this.events.push({ type: this.move === this.swaps.length ? 'guess' : 'swap' });
      }
      if (this.move === this.swaps.length) this.advance('guess');
    } else if (this.step === 'reveal' && this.time >= RULES.reveal) {
      if (this.remaining === 0) this.phase = 'victory';
      else if (this.lives === 0) this.phase = 'gameover';
      else if (this.lastGuess.ball) this.advance('guess');
      else {
        this.prepare();
        this.events.push({ type: 'peek' });
      }
    }
  }

  advance(step) {
    this.step = step;
    this.time = 0;
  }

  choose(slot) {
    if (this.phase !== 'playing' || this.step !== 'guess' || !Number.isInteger(slot)) return false;
    const cup = this.cups.find(candidate => candidate.slot === slot);
    if (!cup || cup.open) return false;
    cup.open = true;
    this.lastGuess = cup;
    if (cup.ball) {
      this.remaining--;
      this.found++;
      this.combo++;
      const points = 100 * this.combo;
      this.score += points;
      this.attemptPoints += points;
      this.events.push({ type: 'hit', slot, points, combo: this.combo });
    } else {
      this.lives--;
      this.misses++;
      this.score -= this.attemptPoints;
      this.found -= this.level.balls.length - this.remaining;
      this.combo = 0;
      if (this.lives === 0) {
        for (const target of this.cups) if (target.ball) target.open = true;
      }
      this.events.push({ type: 'miss', slot });
    }
    this.advance('reveal');
    return true;
  }
}

export function runSelfTests() {
  const advanceUntil = (game, predicate) => {
    for (let frame = 0; frame < 600 && !predicate(); frame++) game.update(0.05);
    return predicate();
  };
  const checks = {
    stages: ['All ten stages use valid slots and reach the selection phase.', () => STAGES.length === 10 &&
      STAGES.every((level, i) => {
        const game = new Game();
        game.start(i);
        return new Set(level.balls).size === level.balls.length &&
          level.balls.every(slot => slot >= 0 && slot < level.cups) &&
          level.swaps.every(([a, b]) => a !== b && a >= 0 && b >= 0 && a < level.cups && b < level.cups) &&
          advanceUntil(game, () => game.step === 'guess') &&
          new Set(game.cups.map(cup => cup.slot)).size === level.cups;
      })],
    permutation: ['The first stage carries the hidden ball to its expected slot.', () => {
      const game = new Game();
      game.start();
      return !game.choose(1) && advanceUntil(game, () => game.step === 'guess') &&
        game.cups.find(cup => cup.ball).slot === 2;
    }],
    pause: ['A paused game preserves both the phase timer and tick.', () => {
      const game = new Game();
      game.start();
      game.update(0.05);
      game.action('pause');
      game.update(0.05);
      return game.tick === 1 && game.time === 0.05 && game.action('resume') && game.phase === 'playing';
    }],
    combo: ['Two distinct correct picks clear a twin stage and award combo points.', () => {
      const game = new Game();
      game.start(6);
      advanceUntil(game, () => game.step === 'guess');
      const [a, b] = game.cups.filter(cup => cup.ball).map(cup => cup.slot);
      game.choose(a);
      advanceUntil(game, () => game.step === 'guess');
      return !game.choose(a) && game.choose(b) && advanceUntil(game, () => game.phase === 'victory') &&
        game.score === 300 && game.combo === 2;
    }],
    retry: ['A missed twin pick rolls back partial points and starts a fresh attempt.', () => {
      const game = new Game();
      game.start(6);
      advanceUntil(game, () => game.step === 'guess');
      game.choose(game.cups.find(cup => cup.ball).slot);
      advanceUntil(game, () => game.step === 'guess');
      game.choose(game.cups.find(cup => !cup.ball).slot);
      return advanceUntil(game, () => game.step === 'peek') && game.score === 0 &&
        game.found === 0 && game.combo === 0 && game.remaining === 2 && game.lives === 2;
    }],
    loss: ['Three misses exhaust the lives and reveal the last hidden ball.', () => {
      const game = new Game();
      game.start();
      for (let attempt = 0; attempt < RULES.lives; attempt++) {
        if (!advanceUntil(game, () => game.step === 'guess')) return false;
        game.choose(game.cups.find(cup => !cup.ball).slot);
      }
      return advanceUntil(game, () => game.phase === 'gameover') &&
        game.lives === 0 && game.cups.every(cup => !cup.ball || cup.open);
    }],
    progression: ['Next stage keeps the score. Restart clears the score and restores lives.', () => {
      const game = new Game();
      game.start();
      advanceUntil(game, () => game.step === 'guess');
      game.choose(2);
      return advanceUntil(game, () => game.phase === 'victory') && game.action('next_level') &&
        game.stage === 1 && game.score === 100 && game.action('restart') &&
        game.stage === 1 && game.score === 0 && game.lives === RULES.lives;
    }],
  };
  return Object.fromEntries(Object.entries(checks).map(([name, [detail, check]]) => [name, { pass: Boolean(check()), detail }]));
}
