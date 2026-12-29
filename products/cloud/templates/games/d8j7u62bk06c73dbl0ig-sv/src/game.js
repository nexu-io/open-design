import { STAGES, STABILITY, PHASES, clamp } from './config.js';

const totalDuration = PHASES.reduce((sum, phase) => sum + phase.duration, 0);

export class Game {
  phase = 'title';
  mode = 'challenge';
  level = 0;
  tick = 0;
  score = 0;
  combo = 0;
  rounds = 0;
  step = 0;
  stability = STABILITY;
  pulse = 0;
  player = { x: 0, z: 0 };
  motion = null;

  get stage() { return STAGES[this.level]; }
  get target() { return this.stage.points[this.step] ?? null; }

  start(level = this.level, mode = this.mode, keepScore = false) {
    this.level = Number.isInteger(level) ? clamp(level, 0, STAGES.length - 1) : this.level;
    this.mode = mode === 'free' ? 'free' : 'challenge';
    this.phase = 'playing';
    this.step = 0;
    this.stability = STABILITY;
    this.pulse = 0;
    this.motion = null;
    this.player = { x: 0, z: 0 };
    if (!keepScore) this.score = this.rounds = this.combo = 0;
    return true;
  }

  action(type, options = {}) {
    switch (type) {
      case 'start':
        return this.phase === 'title' && this.start(options.level, options.mode);
      case 'restart':
        return this.start(options.level, options.mode);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'victory' && this.level < STAGES.length - 1
          && this.start(this.level + 1, this.mode, true);
      case 'menu':
        this.phase = 'title';
        this.motion = null;
        return true;
      case 'hit': {
        const [x, z] = this.target ?? [0, 0];
        return this.hit(options.x ?? x, options.z ?? z);
      }
      default:
        return false;
    }
  }

  hit(x, z) {
    if (this.phase !== 'playing' || this.motion || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    this.player = { x: clamp(x, -1, 1), z: clamp(z, -1, 1) };
    const distance = this.target ? Math.hypot(x - this.target[0], z - this.target[1]) : 0;
    if (this.mode === 'challenge' && distance > this.stage.radius) {
      this.combo = 0;
      this.stability -= 1;
      if (this.stability === 0) this.phase = 'gameover';
      return { type: 'miss', ...this.player };
    }
    const precise = this.mode === 'challenge' && distance < this.stage.radius * .45;
    this.motion = { ...this.player, age: 0, precise };
    return { type: 'bend', precise, ...this.player };
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.pulse += dt;
    if (!this.motion) return;
    this.motion.age += dt * this.stage.pace;
    if (this.motion.age < totalDuration) return;
    const { x, z, precise } = this.motion;
    this.motion = null;
    this.combo += 1;
    this.rounds += 1;
    const points = (this.level + 1) * 25 + (precise ? 75 : 35) + Math.min(this.combo, 12) * 15;
    this.score += points;
    if (this.mode === 'challenge' && ++this.step === this.stage.points.length) this.phase = 'victory';
    return { type: 'round', x, z, precise, points, combo: this.combo };
  }

  get motionPhase() {
    if (!this.motion) return -1;
    const { age } = this.motion;
    if (age < PHASES[0].duration) return 0;
    return age < PHASES[0].duration + PHASES[1].duration ? 1 : 2;
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, ...this.player } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return { score: this.score, tick: this.tick, level: this.level + 1, combo: this.combo,
      rounds: this.rounds, stability: this.stability, target: this.step + Number(this.target !== null) };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, pass, detail) => { checks[name] = { pass: Boolean(pass), detail }; };
  const game = new Game();
  const ready = game.getState();
  check('ready contract', ready.phase === 'ready' && ready.result === null
    && ready.players[ready.selfId].connected, 'Ready state exposes player-1.');
  game.action('start');
  game.update(.02);
  game.action('pause');
  game.update(.02);
  check('live clock', game.getStats().tick === 1 && game.getStats().tick === 1
    && game.getState().phase === 'paused', 'Only playing simulation updates advance tick.');
  game.action('resume');
  game.action('hit');
  const phases = [game.motionPhase];
  game.update(.3);
  phases.push(game.motionPhase);
  game.update(.4);
  phases.push(game.motionPhase);
  game.update(.7);
  check('deformation cycle', phases.join() === '0,1,2' && game.score > 0
    && game.rounds === 1, 'Bend, Stretch and Reveal award one score.');
  game.action('hit');
  game.update(2);
  check('progression', game.getState().result === 'win' && game.action('next_level')
    && game.level === 1 && game.rounds === 2, 'Clear advances one stage and carries the score.');
  for (let strike = 0; strike < STABILITY; strike += 1) game.hit(1, 1);
  check('stability', game.getState().result === 'loss' && game.stability === 0
    && game.combo === 0, 'Misses break the combo and can end the study.');
  game.action('restart', { mode: 'free' });
  const freeHit = game.hit(-.9, -.95);
  game.update(2);
  check('free play', freeHit?.type === 'bend' && game.getState().phase === 'playing'
    && game.stability === STABILITY && game.rounds === 1, 'Free play bends anywhere and resets the run.');
  check('stage catalog', STAGES.length === 10 && STAGES.every((stage, index) => stage.points.length >= 2
    && (!index || stage.radius < STAGES[index - 1].radius)), 'Ten studies tighten the hit radius as you advance.');
  return checks;
}
