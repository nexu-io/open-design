import { FIELD, LEVELS, PLAYER, RULES } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const center = FIELD.width / 2;
const lanes = [51, 99, 147, 195, 243, 291, 339];

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.level = 0;
    this.reset('title');
  }

  reset(phase) {
    this.phase = phase;
    this.result = null;
    this.reason = '';
    this.tick = 0;
    this.score = 0;
    this.elapsed = 0;
    this.captured = 0;
    this.combo = 0;
    this.comboLeft = 0;
    this.wave = 0;
    this.volley = 0;
    this.nextVolley = 1.3;
    this.shields = PLAYER.shields;
    this.grace = 0;
    this.player = { x: center, y: 465, vx: 0, vy: 0 };
    this.target = { x: this.player.x, y: this.player.y };
    this.patterns = [];
    this.projectiles = [];
    this.seed = 731 + this.level * 8129;
    this.node = { x: center, y: 344 };
  }

  get stage() { return LEVELS[this.level]; }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
    this.level = index;
    this.reset('title');
    return true;
  }

  transition(action) {
    switch (action) {
      case 'start':
        if (this.phase !== 'title') return false;
        break;
      case 'restart':
        break;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
        this.level++;
        break;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'title':
        this.reset('title');
        return true;
      default:
        return false;
    }
    this.reset('playing');
    this.emit('start');
    return true;
  }

  steer(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.target.x = clamp(x, FIELD.edge, FIELD.width - FIELD.edge);
    this.target.y = clamp(y, FIELD.top, FIELD.bottom);
    return true;
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  spawnNode() {
    const side = this.player.x < center ? 1 : -1;
    const x = center + side * (37 + this.random() * 105);
    const y = clamp(this.player.y + (this.player.y > 409 ? -1 : 1) * (52 + this.random() * 102), 129, 647);
    this.node = { x, y };
  }

  schedule(pattern) {
    const shots = [];
    const flip = this.volley % 2 === 0 ? 1 : -1;
    const x0 = flip === 1 ? -12 : FIELD.width + 12;
    const speed = this.stage.speed * (1 + this.wave * .11);
    const add = (x, y, vx, vy, radius = 8) => shots.push({ x, y, vx, vy, radius });
    const aimed = (x, y, offset, radius) => {
      const angle = Math.atan2(this.player.y - y, this.player.x - x) + offset;
      add(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, radius);
    };
    const wall = (gap, y, direction) => lanes.forEach((x, i) => {
      if (i !== gap && i !== gap + 1) add(x, y, 0, speed * direction, 14);
    });
    const row = (x, y, direction) => {
      for (let i = 0; i < 4; i++) add(x, y + i * 43, speed * direction, 0, 11);
    };

    switch (pattern) {
      case 'gate':
        wall(1 + Math.floor(this.random() * 4), FIELD.top - 15, 1);
        break;
      case 'side':
        row(x0, 167 + this.random() * 326, flip);
        break;
      case 'fan':
        for (let i = -2; i <= 2; i++) aimed(flip === 1 ? 82 : 308, FIELD.top - 15, i * .24, 9);
        break;
      case 'cross':
        row(x0, 145 + this.random() * 120, flip);
        row(FIELD.width - x0, 436 + this.random() * 110, -flip);
        break;
      case 'pinch': {
        const gap = flip === 1 ? 1 : 4;
        wall(gap, FIELD.top - 15, 1);
        wall(5 - gap, FIELD.bottom + 14, -.8);
        break;
      }
      case 'rake':
        for (let i = 0; i < 7; i++) add(x0, 127 + i * 73, flip * speed, (i % 2 ? 1 : -1) * 33, 10);
        break;
      case 'ring': {
        const y = 230 + this.random() * 330;
        for (let i = -2; i <= 2; i++) {
          aimed(x0, y, i * .22, 9);
          aimed(FIELD.width - x0, y + 37, i * .22, 9);
        }
        break;
      }
    }
    this.patterns.push({ shots, left: RULES.warningTime });
  }

  finish(result, reason) {
    this.result = result;
    this.phase = result === 'win' ? 'victory' : 'gameover';
    this.reason = reason;
    if (result === 'win') this.score += 250 + this.shields * 75;
    this.emit(result);
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0) || !Number.isFinite(dt)) return;

    this.tick++;
    this.elapsed += dt;
    this.comboLeft = Math.max(0, this.comboLeft - dt);
    if (!this.comboLeft) this.combo = 0;
    this.grace = Math.max(0, this.grace - dt);

    const p = this.player;
    const dx = this.target.x - p.x;
    const dy = this.target.y - p.y;
    const speedScale = Math.min(PLAYER.response, PLAYER.speed / Math.max(1, Math.hypot(dx, dy)));
    p.vx = dx * speedScale;
    p.vy = dy * speedScale;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    const wave = Math.min(2, Math.floor(this.elapsed * 3 / this.stage.seconds));
    if (wave !== this.wave) {
      this.wave = wave;
      this.volley = 0;
      this.nextVolley = Math.min(this.nextVolley, this.elapsed + .6);
      this.emit('wave', { wave });
    }
    if (this.elapsed >= this.nextVolley) {
      const patterns = this.stage.waves[this.wave];
      this.schedule(patterns[this.volley % patterns.length]);
      this.volley++;
      this.nextVolley = this.elapsed + this.stage.pace * (1 - this.wave * .13);
    }

    for (const pattern of this.patterns) {
      pattern.left -= dt;
      if (pattern.left <= 0) {
        this.projectiles.push(...pattern.shots);
        this.emit('volley');
      }
    }
    this.patterns = this.patterns.filter(pattern => pattern.left > 0);
    this.projectiles = this.projectiles.filter(shot => {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      if (!this.grace && distance(shot, p) < shot.radius + PLAYER.radius) {
        this.grace = PLAYER.grace;
        this.shields--;
        this.combo = this.comboLeft = 0;
        this.emit('hit', { ...p });
        return false;
      }
      return shot.x > -60 && shot.x < FIELD.width + 60 && shot.y > 12 && shot.y < FIELD.height - 16;
    });

    if (!this.shields) {
      this.finish('loss', 'shield');
      return;
    }
    if (distance(this.node, p) < PLAYER.radius + RULES.nodeRadius) {
      const { x, y } = this.node;
      this.captured++;
      this.combo = Math.min(this.combo + 1, RULES.maxCombo);
      this.comboLeft = RULES.comboTime;
      const points = this.combo * 100;
      this.score += points;
      this.spawnNode();
      this.emit('capture', { x, y, points, combo: this.combo, objective: this.captured === this.stage.goal });
    }
    if (this.elapsed >= this.stage.seconds) {
      const cleared = this.captured >= this.stage.goal;
      this.finish(cleared ? 'win' : 'loss', cleared ? 'clear' : 'quota');
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: this.player.x, z: this.player.y } }, phase, result: this.result };
  }

  getStats() {
    return {
      score: this.score, tick: this.tick, level: this.level + 1, wave: this.wave + 1,
      shields: this.shields, captured: this.captured, goal: this.stage.goal, combo: this.combo,
      timeLeft: Math.max(0, this.stage.seconds - this.elapsed),
    };
  }
}

export function runSelfTests() {
  const nearPlayer = game => ({ ...game.player, vx: 0, vy: 0, radius: 8 });
  const checks = {
    'Clean start and valid bridge state': game => {
      const ready = game.getState();
      return ready.phase === 'ready' && ready.result === null && ready.players[ready.selfId].connected &&
        game.transition('start') && game.getState().phase === 'playing' && game.getStats().tick === 0;
    },
    'Read-only stats and paused clock': game => {
      game.transition('start');
      game.update(.016);
      const { tick, timeLeft } = game.getStats();
      game.transition('pause');
      game.update(.02);
      const paused = game.getStats();
      game.transition('resume');
      game.update(.016);
      return tick === 1 && paused.tick === tick && paused.timeLeft === timeLeft && game.getStats().tick === 2;
    },
    'Bounded and smooth steering': game => {
      game.transition('start');
      const x = game.player.x;
      game.steer(1000, 1200);
      game.update(.016);
      return game.target.x === FIELD.width - FIELD.edge && game.target.y === FIELD.bottom &&
        game.player.x > x && game.player.x < game.target.x && !game.steer(NaN, 0);
    },
    'Capture, combo and score': game => {
      game.transition('start');
      for (let i = 0; i < 2; i++) {
        game.node = { ...game.player };
        game.update(.016);
      }
      return game.captured === 2 && game.combo === 2 && game.score === 300 && distance(game.node, game.player) > 25;
    },
    'Telegraph before a volley': game => {
      game.transition('start');
      game.schedule('gate');
      game.update(.02);
      if (!game.patterns.length || game.projectiles.length) return false;
      for (let i = 0; i < 44; i++) game.update(.016);
      return game.projectiles.length === 5 && game.patterns.length === 0;
    },
    'Shield grace and defeat': game => {
      game.transition('start');
      game.projectiles = [nearPlayer(game), nearPlayer(game)];
      game.update(.016);
      if (game.shields !== 2) return false;
      game.grace = 0;
      game.shields = 1;
      game.update(.016);
      return game.getState().phase === 'loss' && game.getState().result === 'loss';
    },
    'Victory, progression and clean restart': game => {
      game.transition('start');
      game.captured = game.stage.goal;
      game.elapsed = game.stage.seconds - .01;
      game.update(.016);
      if (game.getState().result !== 'win' || game.score <= 0 || !game.transition('next_level')) return false;
      game.update(.016);
      return game.level === 1 && game.transition('restart') &&
        game.getStats().tick === 0 && game.score === 0 && game.shields === PLAYER.shields;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check(new Game()));
      return [name, { pass, detail: pass ? 'Verified in an isolated simulation.' : 'Unexpected simulation state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
