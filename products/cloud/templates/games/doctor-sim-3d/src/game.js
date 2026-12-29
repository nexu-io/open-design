import { LEVELS, SETTINGS, SPOTS, TOOLS } from './config.js';

export class ClinicGame {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.mode = 'relaxed';
    this.tick = 0;
    this.resetCase();
  }

  get patient() { return LEVELS[this.level]; }
  get step() { return this.patient.steps[this.stepIndex]; }

  resetCase(score = 0) {
    this.score = score;
    this.stepIndex = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.misses = 0;
    this.timeLeft = this.patient.time;
    this.treatment = null;
    this.settle = 0;
    this.events = [];
  }

  preview(level, mode) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.mode = mode === 'timed' ? 'timed' : 'relaxed';
    this.resetCase();
    return true;
  }

  start(level = this.level, mode = this.mode, score = 0) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.mode = mode === 'timed' ? 'timed' : 'relaxed';
    this.resetCase(score);
    this.phase = 'playing';
    return true;
  }

  treat(tool, spot = this.step?.spot) {
    if (this.phase !== 'playing' || this.treatment || this.settle || !this.step || !Object.hasOwn(TOOLS, tool) || !Object.hasOwn(SPOTS, spot)) return false;
    if (tool !== this.step.tool || spot !== this.step.spot) {
      this.misses += 1;
      this.combo = 0;
      this.events.push({ type: 'miss', spot });
      if (this.misses >= SETTINGS.chances) this.finish('gameover');
      return false;
    }
    this.treatment = { tool, spot, elapsed: 0, duration: TOOLS[tool].duration };
    this.events.push({ type: 'apply', tool, spot });
    return true;
  }

  finish(phase) {
    this.phase = phase;
    this.treatment = null;
    this.events.push({ type: phase });
  }

  update(elapsed) {
    if (this.phase !== 'playing' || !Number.isFinite(elapsed) || elapsed <= 0) return;
    const dt = Math.min(elapsed, SETTINGS.maxDelta);
    this.tick += 1;

    if (this.settle > 0) {
      this.settle = Math.max(0, this.settle - dt);
      if (!this.settle && !this.step) this.finish('victory');
      return;
    }

    if (this.mode === 'timed') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (!this.timeLeft) {
        this.finish('gameover');
        return;
      }
    }

    const work = this.treatment;
    if (!work) return;
    work.elapsed += dt;
    if (work.elapsed < work.duration) return;
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = SETTINGS.points + Math.min(this.combo - 1, SETTINGS.comboLimit - 1) * SETTINGS.comboPoints;
    this.score += points;
    this.events.push({ type: 'complete', tool: work.tool, spot: work.spot, points, combo: this.combo });
    this.stepIndex += 1;
    this.treatment = null;
    this.settle = SETTINGS.settleSeconds;
  }

  drainEvents() { return this.events.splice(0); }

  getState() {
    const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
    const phase = phases[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, step: this.stepIndex,
      totalSteps: this.patient.steps.length, combo: this.combo, bestCombo: this.bestCombo,
      chances: SETTINGS.chances - this.misses, timeLeft: Math.ceil(this.timeLeft),
    };
  }

  sendAction(action) {
    const { type, level, mode, tool, spot } = typeof action === 'string' ? { type: action } : (action ?? {});
    switch (type) {
      case 'start': return this.phase === 'title' && this.start(level === undefined ? this.level : level - 1, mode);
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
        return this.phase === 'victory' && this.level < LEVELS.length - 1 && this.start(this.level + 1, this.mode, this.score);
      case 'title':
        this.phase = 'title';
        this.resetCase();
        return true;
      case 'treat':
      case 'drop': return this.treat(tool, spot);
      default: return Object.hasOwn(TOOLS, type) ? this.treat(type) : false;
    }
  }
}

export function runSelfTests() {
  const tests = [
    ['Bridge and frame tick', () => {
      const game = new ClinicGame();
      const ready = game.getState();
      const before = game.getStats().tick;
      game.update(.016);
      if (ready.phase !== 'ready' || !ready.players[ready.selfId].connected || game.getStats().tick !== before) return false;
      game.sendAction('start');
      game.update(.016);
      return game.getStats().tick === before + 1 && game.getStats().tick === before + 1;
    }],
    ['Every case reaches discharge', () => LEVELS.every((level, index) => {
      const game = new ClinicGame();
      game.sendAction({ type: 'start', level: index + 1, mode: 'timed' });
      for (const step of level.steps) {
        if (!game.treat(step.tool, step.spot)) return false;
        for (let frame = 0; frame < 28; frame += 1) game.update(.05);
      }
      return game.getState().result === 'win' && game.score >= SETTINGS.points * level.steps.length;
    })],
    ['Pause freezes treatment and clock', () => {
      const game = new ClinicGame();
      game.sendAction({ type: 'start', mode: 'timed' });
      game.treat(game.step.tool);
      game.sendAction('pause');
      const { tick } = game.getStats();
      game.update(.05);
      return game.treatment.elapsed === 0 && game.timeLeft === game.patient.time &&
        game.getStats().tick === tick && game.sendAction('resume');
    }],
    ['Wrong instrument costs a chance', () => {
      const game = new ClinicGame();
      game.sendAction('start');
      for (let miss = 0; miss < SETTINGS.chances; miss += 1) game.treat('scope');
      return game.getState().result === 'loss' && game.getStats().chances === 0 && game.stepIndex === 0;
    }],
    ['Timed mode expires', () => {
      const game = new ClinicGame();
      game.sendAction({ type: 'start', mode: 'timed' });
      game.timeLeft = .04;
      game.update(1);
      return game.getState().result === 'loss' && game.timeLeft === 0;
    }],
    ['Next patient and retry reset the case', () => {
      const game = new ClinicGame();
      game.sendAction('start');
      game.score = 100;
      game.finish('victory');
      return game.sendAction('next_level') && game.level === 1 && game.score === 100 &&
        game.sendAction('restart') && game.level === 1 && game.score === 0 && game.stepIndex === 0;
    }],
  ];
  return Object.fromEntries(tests.map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? name : 'Expected clinic state was not reached.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
