import { FIELD, RULES, STAGES } from './config.js';

export class Game {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.clearRun();
  }

  get stage() { return STAGES[this.level]; }

  clearRun() {
    this.score = 0;
    this.tick = 0;
    this.energy = RULES.energy;
    this.streak = 0;
    this.bestStreak = 0;
    this.hits = 0;
    this.misses = 0;
    this.shown = 0;
    this.cue = null;
    this.wait = RULES.opening;
    this.x = 0;
    this.z = 0;
    this.events = [];
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    return true;
  }

  start() {
    this.clearRun();
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  act(action) {
    switch (action) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level >= STAGES.length - 1) return false;
        this.level++;
        return this.start();
      case 'title':
        this.clearRun();
        this.phase = 'title';
        return true;
      case 'left':
      case 'right': return this.tap(action);
      default: return false;
    }
  }

  step(delta) {
    if (this.phase !== 'playing' || !Number.isFinite(delta) || delta <= 0) return;
    const dt = Math.min(delta, FIELD.maxFrame);
    this.tick++;
    this.x *= Math.exp(-dt * 7);
    this.z *= Math.exp(-dt * 8);

    if (this.cue) {
      this.cue.left -= dt;
      if (this.cue.left <= 1e-9) this.resolve('miss');
      return;
    }

    this.wait -= dt;
    if (this.wait > 1e-9) return;
    if (this.shown === this.stage.pattern.length) {
      this.finish(this.hits >= this.stage.target);
      return;
    }

    const token = this.stage.pattern[this.shown++];
    const side = token.toUpperCase() === 'L' ? 'left' : 'right';
    const taps = token === token.toLowerCase() ? 2 : 1;
    this.cue = { side, taps, done: 0, left: this.stage.window, duration: this.stage.window };
    this.events.push({ type: 'cue', side, taps });
  }

  tap(side) {
    if (this.phase !== 'playing' || !this.cue) return false;
    if (side !== this.cue.side) {
      this.resolve('wrong');
      return true;
    }

    this.cue.done++;
    if (this.cue.done < this.cue.taps) {
      this.z = 0.4;
      this.events.push({ type: 'tap', side });
    } else {
      this.resolve('hit');
    }
    return true;
  }

  resolve(type) {
    const { side, left, duration } = this.cue;
    let points = 0;
    if (type === 'hit') {
      this.hits++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      points = RULES.points + Math.round(RULES.speedBonus * left / duration)
        + Math.min(this.streak - 1, RULES.streakCap) * RULES.streakBonus;
      this.score += points;
      this.energy = Math.min(RULES.energy, this.energy + RULES.recovery);
      this.x = side === 'left' ? -1 : 1;
      this.z = 1;
    } else {
      this.misses++;
      this.streak = 0;
      this.energy = Math.max(0, this.energy - RULES[type]);
      this.z = -0.9;
    }
    this.events.push({ type, side, points, streak: this.streak });
    this.cue = null;
    if (this.energy === 0) this.finish(false);
    this.wait = this.shown === this.stage.pattern.length ? RULES.finish : this.stage.gap;
  }

  finish(win) {
    this.phase = win ? 'victory' : 'gameover';
    this.events.push({ type: win ? 'win' : 'loss' });
  }

  drain() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const advance = (game, seconds) => {
    for (let time = 0; time < seconds; time += FIELD.maxFrame) game.step(FIELD.maxFrame);
  };
  const playPerfectly = game => {
    for (let frame = 0; frame < 1800 && game.phase === 'playing'; frame++) {
      game.step(FIELD.maxFrame);
      if (game.cue) game.tap(game.cue.side);
    }
  };
  const checks = {
    lifecycle(game) {
      game.act('start');
      advance(game, 0.3);
      const tick = game.tick;
      game.act('pause');
      advance(game, 1);
      const froze = game.phase === 'paused' && game.tick === tick;
      game.act('resume');
      game.step(0.01);
      return froze && game.phase === 'playing' && game.tick === tick + 1;
    },
    singleCue(game) {
      game.start();
      advance(game, 1);
      game.act('left');
      return game.score > 0 && game.streak === 1 && game.hits === 1 && !game.cue && game.x < 0;
    },
    doubleCue(game) {
      game.select(2);
      game.start();
      for (let frame = 0; frame < 100 && game.cue?.taps !== 2; frame++) {
        game.step(FIELD.maxFrame);
        if (game.cue?.taps === 1) game.tap(game.cue.side);
      }
      if (game.cue?.taps !== 2) return false;
      const score = game.score;
      const { side } = game.cue;
      game.tap(side);
      const armed = game.cue?.done === 1 && game.score === score;
      game.tap(side);
      return armed && !game.cue && game.score > score;
    },
    wrongSide(game) {
      game.start();
      advance(game, 1);
      game.act('right');
      return game.misses === 1 && game.energy === RULES.energy - RULES.wrong && game.score === 0;
    },
    drowsiness(game) {
      game.start();
      advance(game, 20);
      return game.phase === 'gameover' && game.misses > 0 && game.energy === 0;
    },
    progression(game) {
      game.start();
      playPerfectly(game);
      return game.phase === 'victory' && game.act('next_level')
        && game.level === 1 && game.phase === 'playing' && game.score === 0 && game.tick === 0;
    },
    stages(game) {
      return STAGES.every((stage, level) => {
        game.act('title');
        game.select(level);
        game.start();
        playPerfectly(game);
        return game.phase === 'victory' && game.hits === stage.pattern.length;
      }) && !game.act('next_level');
    }
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    const pass = check(new Game());
    return [name, { pass, detail: pass ? 'Passed with isolated simulation state.' : 'Simulation assertion failed.' }];
  }));
}
