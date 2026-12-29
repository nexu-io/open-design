import { LEVELS, PHYSICS, TAU } from './config.js';

const wrap = (angle) => ((angle % TAU) + TAU) % TAU;
export const angleDistance = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

export const rotationAt = (level, time) => wrap(level.speed * time +
  (level.tempo ? level.wave / level.tempo * (1 - Math.cos(level.tempo * time)) : 0));

export class Game {
  constructor({ best = 0, collection = [] } = {}) {
    this.best = best;
    this.collection = new Set(collection);
    this.tick = 0;
    this.events = [];
    this.reset(0, 'title', 0);
  }

  get level() { return LEVELS[this.stage]; }
  get remaining() { return this.level.throws - this.hits; }

  reset(stage, phase, score) {
    this.stage = stage;
    this.phase = phase;
    this.score = this.entryScore = score;
    this.elapsed = this.rotation = this.hits = this.combo = 0;
    this.lastHit = -Infinity;
    this.flight = null;
    this.knives = this.level.pins.map((degrees) => ({ angle: degrees * Math.PI / 180, obstacle: true }));
    this.events.length = 0;
  }

  action(type, stage = this.stage) {
    const validStage = Number.isInteger(stage) && stage >= 0 && stage < LEVELS.length;
    switch (type) {
      case 'select_level':
        if (this.phase !== 'title' || !validStage || stage === this.stage) return false;
        this.reset(stage, 'title', 0);
        return true;
      case 'start':
        if (this.phase !== 'title' || !validStage) return false;
        this.reset(stage, 'playing', 0);
        return true;
      case 'restart':
        this.reset(this.stage, 'playing', this.entryScore);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'title':
        this.reset(this.stage, 'title', 0);
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stage + 1 >= LEVELS.length) return false;
        this.reset(this.stage + 1, 'playing', this.score);
        return true;
      case 'launch':
        if (this.phase !== 'playing' || this.flight !== null) return false;
        this.flight = 0;
        this.events.push({ type: 'throw' });
        return true;
      default:
        return false;
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.elapsed += dt;
    this.rotation = rotationAt(this.level, this.elapsed);
    if (this.flight === null) return;

    this.flight += dt;
    if (this.flight + Number.EPSILON < PHYSICS.flightTime) return;

    const impactTime = this.elapsed - (this.flight - PHYSICS.flightTime);
    const angle = wrap(PHYSICS.hitAngle - rotationAt(this.level, impactTime));
    this.flight = null;

    if (this.knives.some((knife) => angleDistance(knife.angle, angle) < this.level.clearance)) {
      this.phase = 'gameover';
      this.events.push({ type: 'clash' });
      return;
    }

    this.knives.push({ angle, obstacle: false });
    this.hits += 1;
    this.combo = impactTime - this.lastHit <= PHYSICS.comboTime ? this.combo + 1 : 1;
    this.lastHit = impactTime;

    const points = PHYSICS.travelBonus + (this.combo - 1) * PHYSICS.comboBonus;
    this.score += points;
    if (this.remaining === 0) {
      this.score += PHYSICS.clearBonus;
      this.collection.add(this.stage);
      this.phase = 'victory';
    }
    this.best = Math.max(this.best, this.score);
    this.events.push({ type: this.remaining ? 'hit' : 'break', points, combo: this.combo });
  }
}

export function runSelfTests() {
  // Every check uses an isolated simulation, so an active run and saved records stay intact.
  const run = (name, detail, check) => {
    try { return { name, pass: Boolean(check()), detail }; }
    catch (error) { return { name, pass: false, detail: error.message }; }
  };
  const step = (game, seconds) => {
    for (let i = 0; i < Math.ceil(seconds / PHYSICS.step); i += 1) game.step(PHYSICS.step);
  };
  const started = (stage = 0) => {
    const game = new Game();
    game.action('start', stage);
    return game;
  };
  const predictedGap = (game) => {
    const angle = PHYSICS.hitAngle - rotationAt(game.level, game.elapsed + PHYSICS.flightTime);
    return Math.min(...game.knives.map((knife) => angleDistance(knife.angle, angle)));
  };
  const clear = (game) => {
    while (game.phase === 'playing') {
      // Seek the midpoint of a wide gap to keep subsequent shots viable on crowded planets.
      let wait = 0;
      let widest = 0;
      for (let i = 0; i < 800; i += 1) {
        const angle = PHYSICS.hitAngle - rotationAt(game.level, game.elapsed + PHYSICS.flightTime + i * PHYSICS.step);
        const gap = Math.min(...game.knives.map((knife) => angleDistance(knife.angle, angle)));
        if (gap > widest) {
          widest = gap;
          wait = i;
        }
      }
      if (widest <= game.level.clearance) return false;
      for (let i = 0; i < wait; i += 1) game.step(PHYSICS.step);
      game.action('launch');
      step(game, PHYSICS.flightTime + PHYSICS.step);
    }
    return game.phase === 'victory';
  };
  return [
    run('Stage selection', 'Ten stages are available, with bounded stage selection.', () => {
      const game = new Game();
      return LEVELS.length === 10 && !game.action('select_level', -1) &&
        game.action('select_level', 9) && game.action('start') && game.stage === 9;
    }),
    run('Flight and scoring', 'A clear shot embeds one blade and awards points once.', () => {
      const game = started();
      if (predictedGap(game) <= game.level.clearance || !game.action('launch') || game.action('launch')) return false;
      step(game, PHYSICS.flightTime + PHYSICS.step);
      return game.hits === 1 && game.knives.length === 2 && game.score === PHYSICS.travelBonus && game.flight === null;
    }),
    run('Collision across the angle seam', 'A blade across the rotation seam blocks the shot and leaves the score intact.', () => {
      const game = started();
      game.elapsed = (PHYSICS.hitAngle / game.level.speed) - PHYSICS.flightTime;
      game.knives = [{ angle: TAU - .03, obstacle: true }];
      game.action('launch');
      step(game, PHYSICS.flightTime + PHYSICS.step);
      return angleDistance(.03, TAU - .03) < .07 && game.phase === 'gameover' && game.score === 0;
    }),
    run('Pause freezes flight', 'Rotation, flight and the simulation tick stop until resume.', () => {
      const game = started();
      game.action('launch');
      step(game, .08);
      const { tick, flight, rotation } = game;
      game.action('pause');
      step(game, .3);
      if (game.tick !== tick || game.flight !== flight || game.rotation !== rotation || game.action('launch')) return false;
      game.action('resume');
      step(game, .14);
      return game.tick > tick && game.hits === 1;
    }),
    run('Progression and retry', 'A clear unlocks its dagger, advances with score and retries from the stage entry score.', () => {
      const game = started();
      if (game.action('next_level') || !clear(game) || !game.collection.has(0)) return false;
      const score = game.score;
      game.action('next_level');
      game.score += 100;
      game.action('restart');
      return game.stage === 1 && game.phase === 'playing' && game.score === score && game.hits === 0;
    }),
    run('Campaign clearance', 'All ten obstacle layouts have a playable route through their final shot.', () => {
      return LEVELS.every((_, index) => {
        const game = started(index);
        return clear(game) && game.remaining === 0 && game.collection.has(index);
      });
    }),
  ];
}
