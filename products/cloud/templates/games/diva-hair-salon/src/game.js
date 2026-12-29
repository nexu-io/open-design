import { BAD_TOOL_COST, COMBO_WINDOW, LEVELS, MIRRORED_TARGET_ORDER, POINTS_PER_SECTION, PRECISION_ORDER, SERVICES, TARGET_ORDER } from './config.js';

export class SalonGame {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.open(0);
  }

  open(level = this.level, phase = 'title') {
    this.level = Math.min(LEVELS.length - 1, Math.max(0, Number.isInteger(level) ? level : this.level ?? 0));
    this.phase = phase;
    this.time = this.stage.seconds;
    this.score = 0;
    this.tick = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.lastHit = -Infinity;
    this.completed = 0;
    this.mistakes = 0;
    this.clientIndex = 0;
    this.finishDelay = 0;
    this.cut = 'long';
    this.color = null;
    this.style = 'waves';
    this.prepare(0);
    this.emit({ type: 'reset' });
    return true;
  }

  get stage() { return LEVELS[this.level]; }
  get order() { return this.stage.orders[this.clientIndex]; }
  get service() { return SERVICES[this.step]; }
  get ordered() { return this.stage.orderedServices?.includes(this.service.id) ?? false; }

  prepare(step) {
    this.step = step;
    const count = this.order.coverage[step];
    const mirrored = (step + this.clientIndex) % 2;
    const priority = this.ordered ? PRECISION_ORDER : mirrored ? MIRRORED_TARGET_ORDER : TARGET_ORDER;
    this.pending = priority.slice(0, count);
    this.treated = [];
    this.totalSections = this.pending.length;
    this.focus = this.pending[0];
    this.choice = step ? null : this.service.options[0][0];
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick += 1;
    this.elapsed += dt;
    if (this.finishDelay > 0) {
      this.finishDelay -= dt;
      if (this.finishDelay <= 0) this.advance();
      return;
    }
    if (this.elapsed - this.lastHit > COMBO_WINDOW) this.combo = 0;
    this.time = Math.max(0, this.time - dt);
    if (!this.time) this.end('gameover');
  }

  end(phase) {
    this.phase = phase;
    this.emit({ type: phase });
  }

  advance() {
    this.finishDelay = 0;
    if (this.step < SERVICES.length - 1) {
      this.prepare(this.step + 1);
      this.emit({ type: 'step' });
      return;
    }
    this.completed += 1;
    this.score += 500;
    if (this.completed === this.stage.orders.length) {
      this.score += Math.ceil(this.time) * 10;
      this.end('victory');
      return;
    }
    this.clientIndex += 1;
    this.cut = 'long';
    this.color = null;
    this.style = 'waves';
    this.prepare(0);
    this.emit({ type: 'customer' });
  }

  select(option) {
    if (this.phase !== 'playing' || this.finishDelay || !this.service.options.some(([id]) => id === option)) return false;
    this.choice = option;
    this.emit({ type: 'select' });
    return true;
  }

  rotateOption(direction) {
    const options = this.service.options;
    const index = options.findIndex(([id]) => id === this.choice);
    const next = index < 0 ? (direction < 0 ? options.length - 1 : 0) : (index + direction + options.length) % options.length;
    return this.select(options[next][0]);
  }

  rotateFocus(direction) {
    if (this.phase !== 'playing' || !this.pending.length) return false;
    const sections = this.ordered ? this.pending.slice(0, 1) : this.pending;
    this.focus = sections[(sections.indexOf(this.focus) + direction + sections.length) % sections.length];
    return true;
  }

  apply(section = this.focus) {
    if (this.phase !== 'playing' || this.finishDelay || !this.pending.includes(section)) return false;
    if (this.ordered && section !== this.pending[0]) return false;
    if (!this.choice) {
      this.emit({ type: 'choose', section });
      return false;
    }
    const service = this.service.id;
    if (this.choice !== this.order[service]) {
      this.mistakes += 1;
      this.combo = 0;
      this.time = Math.max(0, this.time - BAD_TOOL_COST);
      this.choice = null;
      this.emit({ type: 'miss', section });
      if (!this.time) this.end('gameover');
      return false;
    }
    this.pending = this.pending.filter((index) => index !== section);
    this.treated.push(section);
    this.focus = this.pending[0] ?? section;
    this.combo = Math.min(12, this.combo + 1);
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.lastHit = this.elapsed;
    const points = POINTS_PER_SECTION + 25 * (this.combo - 1);
    this.score += points;
    this.emit({ type: 'hit', section, service, points, combo: this.combo });
    if (!this.pending.length) {
      if (service !== 'wash') this[service] = this.choice;
      this.finishDelay = this.step === 3 ? 0.95 : 0.42;
      this.emit({ type: 'finish', service });
    }
    return true;
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'start': return this.open(action.level ?? this.level, 'playing');
      case 'restart': return this.open(this.level, 'playing');
      case 'title': return this.open(action.level ?? this.level);
      case 'pause': if (this.phase === 'playing') { this.end('paused'); return true; } return false;
      case 'resume': if (this.phase === 'paused') { this.end('playing'); return true; } return false;
      case 'next_level': return this.phase === 'victory' && this.level + 1 < LEVELS.length && this.open(this.level + 1, 'playing');
      case 'select': return this.select(action.option);
      case 'apply': return this.apply(action.section);
      case 'left': return this.rotateFocus(-1);
      case 'right': return this.rotateFocus(1);
      case 'up': return this.rotateOption(-1);
      case 'down': return this.rotateOption(1);
      default: return false;
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: ['win', 'loss'].includes(phase) ? phase : null };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, time: this.time, combo: this.combo, bestCombo: this.bestCombo, orders: this.completed, mistakes: this.mistakes };
  }
}

export function runSelfTests() {
  const game = new SalonGame();
  const result = {};
  const check = (name, pass, detail) => { result[name] = { pass: Boolean(pass), detail }; };
  check('ready_bridge', game.getState().phase === 'ready' && game.getState().players['player-1'].connected, 'Ready state exposes a connected player.');
  game.action('start');
  const tick = game.getStats().tick;
  game.update(0.016);
  const liveTick = game.getStats().tick;
  game.action('pause');
  game.update(1);
  check('live_tick', liveTick === tick + 1 && game.getStats().tick === liveTick && game.getState().phase === 'paused', 'Only active updates advance the counter.');
  game.action('resume');
  game.apply();
  game.apply();
  check('wash_combo', game.score === 225 && game.combo === 2 && game.pending.length === 1, 'Distinct sections build the combo and award points.');
  game.apply();
  game.update(0.5);
  game.select('bob');
  const time = game.time;
  check('wrong_tool', !game.apply() && game.mistakes === 1 && game.time === time - BAD_TOOL_COST, 'A mismatched cut costs time and leaves hair unchanged.');
  for (let step = 1; step < SERVICES.length; step += 1) {
    game.select(game.order[game.service.id]);
    for (const section of game.pending) game.apply(section);
    game.update(1);
  }
  check('complete_order', game.getState().result === 'win' && game.completed === 1 && game.action('next_level') && game.level === 1, 'Finishing the look wins and opens the next stage.');
  game.update(game.time + 1);
  const loss = game.getState().result === 'loss';
  game.action('restart');
  check('timeout_restart', loss && game.phase === 'playing' && game.tick === 0 && game.score === 0, 'Timeout loses and restart resets the active stage.');
  game.open(LEVELS.length - 1, 'playing');
  game.prepare(1);
  game.select(game.order.cut);
  const pending = game.pending.length;
  const rejected = !game.apply(game.pending[1]) && game.pending.length === pending;
  check('precision_order', rejected && game.apply(game.pending[0]) && game.pending.length === pending - 1, 'Precision stations accept sections in the displayed order.');
  return result;
}
