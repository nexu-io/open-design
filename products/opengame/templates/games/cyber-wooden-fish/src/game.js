import { AUTO_INTERVAL, STAGES } from './config.js';

export class Game {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.mode = 'journey';
    this.tick = 0;
    this.resetRound();
  }

  get stage() { return STAGES[this.level]; }
  get goal() { return this.mode === 'journey' ? this.stage.goal : 0; }
  get comboWindow() { return this.mode === 'journey' ? this.stage.window : STAGES[0].window; }

  resetRound() {
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.lastStrike = -Infinity;
    this.auto = false;
    this.nextAuto = Infinity;
  }

  selectLevel(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
    this.level = index;
    return true;
  }

  start() {
    this.resetRound();
    this.phase = 'playing';
    return true;
  }

  strike(source = 'manual') {
    if (this.phase !== 'playing') return false;
    this.combo = this.elapsed - this.lastStrike <= this.comboWindow ? this.combo + 1 : 1;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.lastStrike = this.elapsed;
    this.score += 1;
    if (this.goal && this.score >= this.goal) {
      this.phase = 'victory';
      this.auto = false;
    }
    return { source, score: this.score, combo: this.combo };
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return false;
    this.tick += 1;
    this.elapsed += dt;
    if (this.elapsed - this.lastStrike > this.comboWindow) this.combo = 0;
    if (!this.auto || this.elapsed < this.nextAuto) return false;
    this.nextAuto += AUTO_INTERVAL;
    return this.strike('auto');
  }

  action(type) {
    switch (type) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'strike':
      case 'tap': return this.strike();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'victory' && this.selectLevel(this.level + 1) && this.start();
      case 'toggle_auto':
        if (this.phase !== 'playing') return false;
        this.auto = !this.auto;
        this.nextAuto = this.auto ? this.elapsed + AUTO_INTERVAL : Infinity;
        return true;
      case 'menu':
        this.resetRound();
        this.phase = 'title';
        return true;
      default: return false;
    }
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
      score: this.score,
      level: this.level + 1,
      tick: this.tick,
      combo: this.combo,
      bestCombo: this.bestCombo,
      target: this.goal,
      auto: Number(this.auto),
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const test = (name, detail, check) => {
    const game = new Game();
    try { checks[name] = { pass: Boolean(check(game)), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };

  test('ready_and_start', 'Ready exposes a connected player and starts a clean round.', (game) => {
    const initial = game.getState();
    return initial.phase === 'ready' && initial.players[initial.selfId].connected &&
      game.action('start') && game.getState().phase === 'playing' && game.score === 0;
  });
  test('merit_and_combo', 'Each strike adds one merit and combo expires outside the timing window.', (game) => {
    game.start();
    game.strike();
    game.update(0.1);
    game.strike();
    const chained = game.combo === 2 && game.score === 2;
    game.update(game.stage.window + 0.01);
    return chained && game.combo === 0 && game.bestCombo === 2;
  });
  test('tick_and_pause', 'Only playing updates advance the tick. Paused strikes and stats reads do not.', (game) => {
    game.update(0.02);
    game.start();
    game.update(0.02);
    game.action('pause');
    game.update(0.02);
    const frozen = game.getStats().tick === 1 && !game.strike() && game.getStats().tick === 1;
    game.action('resume');
    game.update(0.02);
    return frozen && game.getStats().tick === 2;
  });
  test('auto_cadence', 'Auto-chant waits a beat, taps once, and stops on request.', (game) => {
    game.start();
    game.action('toggle_auto');
    const early = !game.update(AUTO_INTERVAL / 2);
    const beat = game.update(AUTO_INTERVAL / 2);
    game.action('toggle_auto');
    game.update(AUTO_INTERVAL * 2);
    return early && beat.source === 'auto' && game.score === 1;
  });
  test('victory_and_next', 'A completed stage reports a win and opens the next stage.', (game) => {
    game.start();
    for (let i = 0; i < game.stage.goal; i++) game.strike();
    const won = game.getState().phase === 'win' && game.getState().result === 'win';
    return won && game.action('next_level') && game.level === 1 && game.score === 0;
  });
  test('free_play_and_restart', 'Free play has no finish line and restart clears the round.', (game) => {
    game.mode = 'free';
    game.start();
    for (let i = 0; i < 90; i++) game.strike();
    const endless = game.goal === 0 && game.phase === 'playing' && game.score === 90;
    return endless && game.action('restart') && game.score === 0 && game.mode === 'free';
  });
  test('stage_bounds', 'Invalid stage indices leave the current selection intact.', (game) =>
    game.selectLevel(STAGES.length - 1) && !game.selectLevel(STAGES.length) &&
    !game.selectLevel(-1) && !game.selectLevel(1.5) && game.level === STAGES.length - 1);
  return checks;
}
