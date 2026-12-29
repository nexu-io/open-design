import { BIOMES, HEIGHT, PICKUPS, RULES, STAGES, TIERS, WIDTH, clamp } from './config.js';

const TAU = Math.PI * 2;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function creature(tier, x, y, angle = 0, size = 1) {
  return { tier, x, y, angle, vx: 0, vy: 0, size, radius: TIERS[tier].radius * size, chomp: 0 };
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.state = 'title';
    this.biome = 0;
    this.index = 0;
    this.unlocked = 1;
    this.events = [];
    this.resetStage(0, 0);
    this.events.length = 0;
  }

  get stage() { return STAGES[this.index]; }

  resetStage(index, score) {
    this.index = index;
    this.score = score;
    this.xp = 0;
    this.eaten = 0;
    this.elapsed = 0;
    this.player = {
      ...creature(index + 1, WIDTH / 2, HEIGHT * .58, -.25),
      health: RULES.health, shield: false, magnet: 0, boost: 0, cooldown: 0, grace: RULES.threatGrace,
    };
    this.target = null;
    this.direction = { x: 0, y: 0 };
    this.prey = Array.from({ length: this.stage.prey }, () => this.spawnPrey());
    this.hunters = Array.from({ length: this.stage.hunters }, (_, slot) => this.spawnHunter(slot));
    this.pickups = [];
    this.pickupTimer = 3.6;
    this.pickupIndex = 0;
    this.spawnTimer = 0;
    this.boss = null;
    this.events.length = 0;
    this.emit('stage', this.player, this.stage.name);
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, tier: this.player.tier, xp: this.xp, xpGoal: this.stage.goal,
      health: this.player.health, maxHealth: RULES.health, eaten: this.eaten, biome: this.biome + 1,
      unlocked: this.unlocked, boost: this.player.boost, boostCooldown: this.player.cooldown,
      magnet: this.player.magnet, shield: Number(this.player.shield), bossHealth: this.boss?.marks ?? 0,
    };
  }

  emit(type, entity, label = '', color = '') {
    this.events.push({ type, x: entity.x, y: entity.y, label, color });
  }

  selectBiome(index) {
    if (this.state !== 'title' || !Number.isInteger(index) || !BIOMES[index]) return false;
    this.biome = index;
    return true;
  }

  selectStage(index) {
    if (this.state !== 'title' || !Number.isInteger(index) || index < 0 || index >= this.unlocked) return false;
    this.resetStage(index, 0);
    return true;
  }

  action(type) {
    switch (type) {
      case 'start':
        if (this.state !== 'title') return false;
        this.resetStage(this.index, 0);
        this.state = 'playing';
        return true;
      case 'restart':
        this.resetStage(this.index, 0);
        this.state = 'playing';
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        this.target = null;
        this.direction = { x: 0, y: 0 };
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.index + 1 >= STAGES.length) return false;
        this.resetStage(this.index + 1, this.score);
        this.state = 'playing';
        return true;
      case 'title':
        this.state = 'title';
        this.resetStage(this.index, 0);
        return true;
      case 'boost':
      case 'dash':
        if (this.state !== 'playing' || this.player.cooldown > 0) return false;
        this.player.boost = RULES.boostTime;
        this.player.cooldown = RULES.boostCooldown;
        this.emit('boost', this.player);
        return true;
      default:
        return false;
    }
  }

  steer(x, y) {
    if (this.state !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.target = { x: clamp(x, 0, WIDTH), y: clamp(y, 0, HEIGHT) };
    return true;
  }

  spawnPrey() {
    const tier = Math.max(0, this.player.tier - 1 - Number(this.random() < .38));
    let x = 22 + this.random() * (WIDTH - 44);
    let y = 97 + this.random() * (HEIGHT - 167);
    if (distance({ x, y }, this.player) < 42) {
      x = WIDTH - x;
      y = y < HEIGHT / 2 ? HEIGHT - 95 : 108;
    }
    const prey = creature(tier, x, y, this.random() * TAU, .51 + this.random() * .25);
    prey.seed = this.random() * TAU;
    return prey;
  }

  spawnHunter(slot) {
    const tier = Math.min(8, this.player.tier + 1 + (slot % 2));
    const x = slot % 2 === 0 ? 44 : WIDTH - 44;
    const y = slot < 2 ? 130 + slot * 105 : HEIGHT - 142 - (slot - 2) * 100;
    const size = this.player.tier === 8 ? 1.19 : slot === 0 ? 1.13 : 1;
    const hunter = creature(tier, x, y, slot % 2 === 0 ? .4 : Math.PI, size);
    hunter.seed = this.random() * TAU;
    return hunter;
  }

  spawnPickup() {
    const kinds = Object.keys(PICKUPS);
    const kind = kinds[this.pickupIndex++ % kinds.length];
    let x = 58 + this.random() * (WIDTH - 116);
    const y = 140 + this.random() * (HEIGHT - 280);
    if (distance({ x, y }, this.player) < 65) x = this.player.x < WIDTH / 2 ? WIDTH - 67 : 67;
    this.pickups.push({ x, y, kind, time: 12 });
  }

  collect(pickup) {
    const p = this.player;
    if (pickup.kind === 'speed') {
      p.boost = .8;
      p.cooldown = 0;
    } else if (pickup.kind === 'magnet') {
      p.magnet = RULES.magnetTime;
    } else {
      p.shield = true;
    }
    const item = PICKUPS[pickup.kind];
    this.emit('pickup', pickup, item.name, item.color);
  }

  move(entity, x, y, speed, response, dt) {
    const length = Math.hypot(x, y);
    const blend = 1 - Math.exp(-response * dt);
    const scale = length > 0 ? speed / length : 0;
    entity.vx += (x * scale - entity.vx) * blend;
    entity.vy += (y * scale - entity.vy) * blend;
    const margin = entity.radius * .8 + 5;
    entity.x = clamp(entity.x + entity.vx * dt, margin, WIDTH - margin);
    entity.y = clamp(entity.y + entity.vy * dt, margin, HEIGHT - margin);
    if (Math.hypot(entity.vx, entity.vy) > 12) entity.angle = Math.atan2(entity.vy, entity.vx);
  }

  swim(dt) {
    const p = this.player;
    for (const timer of ['grace', 'boost', 'cooldown', 'magnet', 'chomp']) {
      p[timer] = Math.max(0, p[timer] - dt);
    }
    let { x, y } = this.direction;
    let speed = RULES.cruise + (p.tier - 1) * 3;
    if (this.target || p.boost > 0) {
      if (this.target) {
        x = this.target.x - p.x;
        y = this.target.y - p.y;
      }
      const length = Math.hypot(x, y);
      if (p.boost > 0) {
        speed = RULES.boostSpeed;
        if (length < 14) {
          x = Math.cos(p.angle);
          y = Math.sin(p.angle);
        }
      } else {
        speed *= Math.min(1, length / 49);
      }
    }
    this.move(p, x, y, speed, 11, dt);
  }

  bite(prey) {
    const value = 5 + prey.tier * 2;
    this.xp = Math.min(this.stage.goal, this.xp + value);
    this.score += value * 10;
    this.eaten += 1;
    this.player.chomp = .24;
    this.emit('bite', prey, '+' + value, TIERS[prey.tier].light);
  }

  hurt(enemy) {
    const p = this.player;
    if (p.grace > 0) return;
    p.grace = RULES.damageGrace;
    if (p.shield) {
      p.shield = false;
      this.emit('pickup', p, 'Shield broken', PICKUPS.shield.color);
    } else {
      p.health -= 1;
      this.emit('hit', p, '−1', '#ff9d9d');
    }
    const angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
    p.vx = Math.cos(angle) * 310;
    p.vy = Math.sin(angle) * 310;
    if (p.health === 0) this.state = 'gameover';
  }

  spawnBoss() {
    const data = this.stage.boss;
    this.boss = {
      ...creature(data.tier, WIDTH / 2, 132, Math.PI / 2, 1.54),
      ...data, phase: 'aim', timer: 1.25, lock: this.player.angle,
    };
    this.emit('boss', this.boss, data.name, '#ff9c8c');
  }

  updateBoss(dt) {
    const b = this.boss;
    const p = this.player;
    b.timer -= dt;
    if (b.phase === 'aim') {
      b.angle = Math.atan2(p.y - b.y, p.x - b.x);
      if (b.timer <= 0) {
        b.lock = b.angle;
        b.phase = 'charge';
        b.timer = .85;
      }
    } else if (b.phase === 'charge') {
      this.move(b, Math.cos(b.lock), Math.sin(b.lock), b.charge, 15, dt);
      if (b.timer <= 0) {
        b.phase = 'open';
        b.timer = 3.15;
        this.emit('open', b, 'BITE NOW', '#fff29a');
      }
    } else if (distance(b, p) < b.radius * .75 + p.radius && b.phase === 'open') {
      b.marks -= 1;
      p.chomp = .24;
      this.score += 300;
      this.emit('bite', b, '+300', '#fff29a');
      if (b.marks === 0) this.clear();
      else {
        b.phase = 'recover';
        b.timer = .7;
      }
    } else if (b.timer <= 0) {
      b.phase = 'aim';
      b.timer = 1.1;
    }
    if ((b.phase === 'charge' || b.phase === 'aim') && distance(b, p) < b.radius * .73 + p.radius * .73) {
      this.hurt(b);
    }
  }

  clear() {
    this.state = 'victory';
    this.unlocked = Math.max(this.unlocked, Math.min(STAGES.length, this.index + 2));
    this.score += 500 + this.index * 100;
    this.emit('clear', this.player, this.index === STAGES.length - 1 ? 'APEX KING' : 'EVOLUTION', '#ffef9c');
  }

  update(dt) {
    if (this.state !== 'playing') return;
    this.elapsed += dt;
    const p = this.player;
    this.swim(dt);
    const t = this.elapsed;

    for (let i = this.prey.length - 1; i >= 0; i--) {
      const food = this.prey[i];
      const gap = distance(food, p);
      const angle = food.seed + Math.sin(t * .62 + food.seed) * 1.65;
      if (p.magnet > 0 && gap < 128) this.move(food, p.x - food.x, p.y - food.y, 146, 8, dt);
      else this.move(food, Math.cos(angle), Math.sin(angle), 22 + food.tier * 2, 3, dt);
      if (gap < p.radius * .94 + food.radius + 4) {
        this.bite(food);
        this.prey.splice(i, 1);
      }
    }

    for (const enemy of this.hunters) {
      const gap = distance(enemy, p);
      const detecting = p.grace < .3 && gap < 124 + this.index * 5;
      const angle = enemy.seed + t * .44 + Math.sin(t * .81 + enemy.seed) * .63;
      if (detecting) this.move(enemy, p.x - enemy.x, p.y - enemy.y, (85 + enemy.tier * 4) * this.stage.aggression, 3, dt);
      else this.move(enemy, Math.cos(angle), Math.sin(angle), 51 * this.stage.aggression, 2, dt);
      if (gap < p.radius * .76 + enemy.radius * .72) this.hurt(enemy);
    }
    if (this.state !== 'playing') return;

    this.spawnTimer -= dt;
    if (this.prey.length < this.stage.prey && this.spawnTimer <= 0) {
      this.prey.push(this.spawnPrey());
      this.spawnTimer = RULES.respawnTime;
    }
    this.pickupTimer -= dt;
    if (this.pickupTimer <= 0) {
      this.spawnPickup();
      this.pickupTimer = RULES.pickupTime;
    }
    this.pickups = this.pickups.filter((item) => {
      item.time -= dt;
      if (distance(item, p) < p.radius + 13) {
        this.collect(item);
        return false;
      }
      return item.time > 0;
    });

    if (this.xp >= this.stage.goal && !this.boss) {
      if (this.stage.boss) this.spawnBoss();
      else this.clear();
    }
    if (this.boss) this.updateBoss(dt);
  }
}

export function runSelfTests() {
  const checks = {};
  const verify = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test(new Game(() => .37))), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  verify('lifecycle', 'Start, pause, resume and restart respect game states.', (g) =>
    g.state === 'title' && g.action('start') && g.action('pause') && !g.action('pause')
      && g.action('resume') && g.action('restart') && g.player.health === RULES.health);
  verify('steering', 'Input moves the swimmer and clamps targets to the arena.', (g) => {
    g.action('start');
    const x = g.player.x;
    if (g.steer(NaN, 0) || !g.steer(WIDTH + 500, g.player.y)) return false;
    g.swim(.045);
    return g.player.x > x && g.target.x === WIDTH;
  });
  verify('feeding', 'A real prey collision awards XP and score, then removes the prey.', (g) => {
    g.action('start');
    g.prey = [creature(0, g.player.x, g.player.y)];
    g.spawnTimer = 1;
    g.update(.016);
    return g.xp === 5 && g.score === 50 && g.prey.length === 0;
  });
  verify('defense', 'A shield absorbs one hit, grace prevents repeats, and lethal hits end play.', (g) => {
    g.action('start');
    g.collect({ x: 0, y: 0, kind: 'shield' });
    g.player.grace = 0;
    g.hurt({ x: 0, y: 0 });
    g.hurt({ x: 0, y: 0 });
    if (g.player.shield || g.player.health !== RULES.health) return false;
    g.player.grace = 0;
    g.player.health = 1;
    g.hurt({ x: 0, y: 0 });
    return g.state === 'gameover';
  });
  verify('powerups', 'Dash has a cooldown and the speed and magnet pickups apply their effects.', (g) => {
    g.action('start');
    if (!g.action('boost') || g.action('boost')) return false;
    g.collect({ x: 0, y: 0, kind: 'magnet' });
    g.collect({ x: 0, y: 0, kind: 'speed' });
    return g.player.magnet === RULES.magnetTime && g.player.boost > RULES.boostTime && g.player.cooldown === 0;
  });
  verify('evolution', 'All eight tiers progress in order and the final clear ends the campaign.', (g) => {
    g.action('start');
    for (let i = 0; i < STAGES.length; i++) {
      if (g.player.tier !== i + 1) return false;
      g.clear();
      if (i < STAGES.length - 1 && !g.action('next_level')) return false;
    }
    return g.state === 'victory' && !g.action('next_level') && g.unlocked === 8;
  });
  verify('boss', 'The hunt opens at the XP goal and a bite during recovery clears the stage.', (g) => {
    g.resetStage(2, 0);
    g.action('start');
    g.xp = g.stage.goal;
    g.update(.016);
    const b = g.boss;
    if (!b || b.phase !== 'aim') return false;
    g.updateBoss(1.3);
    g.updateBoss(.9);
    Object.assign(g.player, { x: b.x, y: b.y });
    g.updateBoss(.016);
    return b.marks === 0 && g.state === 'victory';
  });
  return checks;
}
