import { LEVELS, RULES, SLIMES, VIEW } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const approach = (value, target, change) => value + clamp(target - value, -change, change);
const initialControls = () => ({ left: false, right: false, jump: false, attack: false });

export class Game {
  constructor() {
    this.tick = 0;
    this.select(0);
  }

  load(index, phase, score) {
    this.index = clamp(Math.trunc(index) || 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.index];
    this.phase = phase;
    this.bank = this.score = score;
    this.player = {
      x: 75, y: this.level.ground[0][2], vx: 0, vy: 0, facing: 1, health: RULES.hearts,
      grounded: true, coyote: RULES.coyote, buffer: 0, swing: 0, invincible: 0,
    };
    this.solids = [...this.level.ground, ...this.level.ledges];
    this.width = this.level.ground.at(-1)[1];
    this.enemies = this.level.enemies.map(([type, x, y, left, right], id) => ({
      ...SLIMES[type], id, x, y, left, right, direction: id % 2 ? 1 : -1, hit: 0,
    }));
    this.controls = initialControls();
    this.pulses = { left: 0, right: 0 };
    this.struck = new Set();
    this.events = [];
    this.camera = this.time = this.combo = this.comboLeft = this.defeated = 0;
    this.rune = this.chest = this.checkpoint = false;
    this.hint = 0;
  }

  select(index) { this.load(index, 'title', 0); }
  start() { this.load(this.index, 'playing', 0); }
  restart() { this.load(this.index, 'playing', this.bank); }

  next() {
    if (this.phase === 'victory' && this.index < LEVELS.length - 1) {
      this.load(this.index + 1, 'playing', this.score);
    }
  }

  setPaused(paused) {
    if (this.phase !== (paused ? 'playing' : 'paused')) return;
    this.phase = paused ? 'paused' : 'playing';
    this.clearControls();
  }

  clearControls() {
    this.controls = initialControls();
    this.pulses.left = this.pulses.right = this.player.buffer = 0;
  }

  control(name, held) {
    if (this.phase !== 'playing' || !Object.hasOwn(this.controls, name)) return;
    const pressed = held && !this.controls[name];
    this.controls[name] = held;
    if (pressed && name === 'jump') this.player.buffer = RULES.buffer;
    if (pressed && name === 'attack') this.swing();
  }

  action(name) {
    if (this.phase !== 'playing') return;
    if (name === 'left' || name === 'right') this.pulses[name] = 0.2;
    if (name === 'jump') this.player.buffer = RULES.buffer;
    if (name === 'attack' || name === 'slash') this.swing();
  }

  emit(type, x, y, label = '') { this.events.push({ type, x, y, label }); }

  swing() {
    if (this.player.swing > 0) return;
    const direction = this.moveDirection();
    if (direction) this.player.facing = direction;
    this.player.swing = RULES.swingTime;
    this.struck.clear();
    this.emit('swing', this.player.x, this.player.y - 20);
  }

  damage(fall = false, source = 0) {
    const p = this.player;
    if (!fall && p.invincible > 0) return;
    p.health -= 1;
    this.combo = this.comboLeft = 0;
    this.emit('hurt', p.x, Math.min(p.y - 18, VIEW.height - 35));
    if (!p.health) {
      this.phase = 'gameover';
      this.emit('loss', p.x, p.y);
      return;
    }
    if (fall) {
      [p.x, p.y] = this.checkpoint ? this.level.checkpoint : [75, this.level.ground[0][2]];
      p.vx = p.vy = p.swing = 0;
      p.grounded = true;
      this.camera = clamp(p.x - VIEW.width * 0.33, 0, this.width - VIEW.width);
    } else {
      p.vx = (p.x < source ? -1 : 1) * 235;
      p.vy = -285;
      p.grounded = false;
    }
    p.invincible = RULES.invincible;
  }

  inReach(x, y) {
    const p = this.player;
    const distance = (x - p.x) * p.facing;
    return p.swing > 0 && distance >= -14 && distance <= RULES.swingRange && Math.abs(y - p.y) < 39;
  }

  moveDirection() {
    return Number(this.controls.right || this.pulses.right > 0) - Number(this.controls.left || this.pulses.left > 0);
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.time += dt;
    const p = this.player;
    p.invincible = Math.max(0, p.invincible - dt);
    p.swing = Math.max(0, p.swing - dt);
    this.comboLeft = Math.max(0, this.comboLeft - dt);
    if (!this.comboLeft) this.combo = 0;
    const direction = this.moveDirection();
    this.pulses.right -= dt;
    this.pulses.left -= dt;
    if (direction && !p.swing) p.facing = direction;
    p.vx = approach(p.vx, direction * RULES.run, (direction ? RULES.acceleration : RULES.braking) * dt);
    p.x = clamp(p.x + p.vx * dt, 12, this.width - 12);
    p.coyote = p.grounded ? RULES.coyote : Math.max(0, p.coyote - dt);
    if (p.buffer > 0 && p.coyote > 0) {
      p.vy = -RULES.jump;
      p.coyote = p.buffer = 0;
      p.grounded = false;
      this.emit('jump', p.x, p.y);
    }
    p.buffer = Math.max(0, p.buffer - dt);
    const lastY = p.y;
    const wasGrounded = p.grounded;
    p.grounded = false;
    p.vy += RULES.gravity * dt;
    p.y += p.vy * dt;
    if (p.vy >= 0) {
      let surface = Infinity;
      for (const [left, right, y] of this.solids) {
        if (p.x + 8 > left && p.x - 8 < right && lastY <= y && p.y >= y) surface = Math.min(surface, y);
      }
      if (surface !== Infinity) {
        if (!wasGrounded && p.vy > 260) this.emit('land', p.x, surface);
        p.y = surface;
        p.vy = 0;
        p.grounded = true;
      }
    }

    const idealCamera = clamp(p.x - VIEW.width * 0.34, 0, this.width - VIEW.width);
    this.camera += (idealCamera - this.camera) * Math.min(1, 7 * dt);
    if (p.y > VIEW.height + 46) {
      this.damage(true);
      return;
    }
    if (!this.checkpoint && p.x >= this.level.checkpoint[0] && p.x < this.level.checkpoint[0] + 60 && p.grounded && p.y === this.level.checkpoint[1]) {
      this.checkpoint = true;
      this.emit('checkpoint', ...this.level.checkpoint, 'Camp found');
    }
    for (const [left, width, y] of this.level.spikes) {
      if (p.x + 8 > left + 3 && p.x - 8 < left + width - 3 && p.y > y - 13 && p.y - 32 < y) this.damage(false, left + width / 2);
    }
    if (this.phase !== 'playing') return;
    this.updateEnemies(dt);
    if (this.phase !== 'playing') return;
    this.updateLoot();
  }

  updateEnemies(dt) {
    const p = this.player;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.hit = Math.max(0, enemy.hit - dt);
      enemy.x += enemy.direction * enemy.speed * dt;
      if (enemy.x <= enemy.left || enemy.x >= enemy.right) {
        enemy.x = clamp(enemy.x, enemy.left, enemy.right);
        enemy.direction *= -1;
      }
      if (this.inReach(enemy.x, enemy.y) && !this.struck.has(enemy.id)) {
        this.struck.add(enemy.id);
        enemy.hp--;
        enemy.hit = 0.15;
        enemy.x = clamp(enemy.x + p.facing * 12, enemy.left, enemy.right);
        if (enemy.hp) this.emit('hit', enemy.x, enemy.y - 16);
        else {
          this.combo++;
          this.comboLeft = RULES.comboTime;
          this.defeated++;
          const points = 100 * this.combo;
          this.score += points;
          this.emit('slime', enemy.x, enemy.y - 16, this.combo > 1 ? '+' + points + '  ×' + this.combo : '+' + points);
        }
      }
      if (enemy.hp > 0 && !enemy.hit && Math.abs(p.x - enemy.x) < enemy.width * 0.43 + 8 && p.y > enemy.y - enemy.height + 4 && p.y - 32 < enemy.y) {
        this.damage(false, enemy.x);
        if (this.phase !== 'playing') return;
      }
    }
  }

  updateLoot() {
    const p = this.player;
    const [rx, ry] = this.level.rune;
    if (!this.rune && Math.abs(p.x - rx) < 22 && Math.abs(p.y - ry) < 35) {
      this.rune = true;
      this.score += RULES.runeScore;
      this.emit('rune', rx, ry - 21, '+' + RULES.runeScore + '  Rune found');
    }
    const [cx, cy] = this.level.chest;
    if (!this.chest && this.inReach(cx, cy)) {
      this.chest = true;
      this.score += RULES.chestScore;
      this.emit('chest', cx, cy - 17, '+' + RULES.chestScore + '  Treasure');
    }
    const [gx, gy] = this.level.gate;
    this.hint = !this.rune && Math.abs(p.x - gx) < 55 ? 1 : 0;
    if (this.rune && Math.abs(p.x - gx) < 25 && Math.abs(p.y - gy) < 24) {
      this.phase = 'victory';
      this.score += RULES.clearScore;
      this.emit('win', gx, gy - 48);
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const test = (name, detail, verify) => {
    try { checks[name] = { pass: Boolean(verify(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  };
  const step = (g, count = 1) => {
    for (let i = 0; i < count; i++) g.step(RULES.step);
  };
  test('liveClock', 'Only active simulation advances the tick.', g => {
    step(g); g.start(); step(g, 3); g.setPaused(true); step(g); return g.tick === 3;
  });
  test('moveAndJump', 'Held movement and a buffered jump both change position.', g => {
    g.start(); g.control('right', true); g.action('jump'); step(g, 12);
    return g.player.x > 75 && g.player.y < 420;
  });
  test('oneWayLanding', 'A descending hero lands on a ledge above the floor.', g => {
    g.start(); Object.assign(g.player, { x: 270, y: 350, vy: 190 }); step(g, 22);
    return g.player.grounded && g.player.y === 369;
  });
  test('swordHit', 'One swing scores a defeat and cannot repeatedly hit a tougher slime.', g => {
    g.start();
    const [first, second] = g.enemies;
    g.player.x = 275; first.x = 309; g.action('attack'); step(g, 6);
    second.x = 310; second.y = 444; second.left = 308; second.right = 330; second.hp = 3;
    step(g, 12);
    return first.hp === 0 && second.hp === 2 && g.score === 100 && g.defeated === 1;
  });
  test('treasureAndGate', 'The gate requires a rune, and a chest can award points once.', g => {
    g.start();
    [g.player.x, g.player.y] = g.level.gate; step(g);
    if (g.phase !== 'playing' || !g.hint) return false;
    [g.player.x, g.player.y] = g.level.chest; g.action('attack'); step(g, 2);
    [g.player.x, g.player.y] = g.level.rune; step(g);
    [g.player.x, g.player.y] = g.level.gate; step(g);
    return g.chest && g.phase === 'victory' && g.score === RULES.chestScore + RULES.runeScore + RULES.clearScore;
  });
  test('fallAndRetry', 'A camp respawn costs a heart, and retry restores the attempt.', g => {
    g.start(); g.checkpoint = true; g.player.y = 620; step(g);
    if (g.player.x !== g.level.checkpoint[0] || g.player.health !== 2) return false;
    g.player.health = 1; g.player.y = 620; step(g);
    if (g.phase !== 'gameover') return false;
    g.restart();
    return g.phase === 'playing' && g.player.health === RULES.hearts && !g.checkpoint && g.score === 0;
  });
  test('stageProgression', 'Advancing banks the clear score; the final gate ends the quest.', g => {
    g.start(); g.score = 710; g.phase = 'victory'; g.next();
    if (g.index !== 1 || g.score !== 710 || g.phase !== 'playing') return false;
    g.select(LEVELS.length - 1); g.start(); g.phase = 'victory'; g.next();
    return g.index === LEVELS.length - 1 && g.phase === 'victory';
  });
  return checks;
}
