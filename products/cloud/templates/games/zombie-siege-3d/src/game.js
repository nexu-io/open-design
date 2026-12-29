import { ARENA, ENEMIES, LEVELS, ZONES, TAU, clamp, distance } from './config.js';

const origin = { x: 0, z: 0 };
const wallLimit = [0, 44, 75, 110];
const wallDistance = ARENA.wallRadius + 0.35;

export class Siege {
  constructor(level = 0, phase = 'title') {
    this.reset(level, phase);
  }

  reset(level, phase = 'playing') {
    this.level = level;
    this.stage = LEVELS[level];
    this.phase = phase;
    this.time = this.tick = this.score = this.kills = this.combo = 0;
    this.comboTime = this.elapsedWave = 0;
    this.wave = 0;
    this.timer = ARENA.openingTime;
    this.pending = [];
    this.core = ARENA.coreHealth;
    this.scrap = this.stage.scrap;
    this.charge = ARENA.initialCharge;
    this.player = { x: 0, z: 2.75, target: null, angle: Math.PI, moving: false };
    this.salvage = [{ x: 0, z: 5.2, value: 12, until: Infinity }];
    this.builds = ZONES.map(zone => ({ ...zone, rank: 0 }));
    this.walls = Array(8).fill(0);
    this.enemies = [];
    this.events = [];
    this.cooldowns = { player: 0, tower: 0, trap: 0 };
    this.zone = null;
    this.hold = 0;
    this.builtHere = false;
    this.serial = 0;
  }

  move(x, z) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    this.player.target = { x: clamp(x, -ARENA.edge, ARENA.edge), z: clamp(z, -ARENA.edge, ARENA.edge) };
    return true;
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  spawn(type, lane, offset = 0) {
    const angle = lane * TAU / 8 + offset;
    const kind = ENEMIES[type];
    const x = Math.sin(angle) * ARENA.spawn;
    const z = -Math.cos(angle) * ARENA.spawn;
    this.enemies.push({
      id: ++this.serial, type, lane, x, z, health: kind.health, angle: Math.atan2(-x, -z),
      speed: kind.speed, hitAt: -Infinity, strike: 0, moving: true,
    });
  }

  openWave() {
    const groups = this.stage.waves[this.wave++];
    const queues = groups.map(([type, count, lanes], group) =>
      Array.from({ length: count }, (_, i) => ({
        type, lane: Number(lanes[i % lanes.length]),
        offset: Math.sin(i * 2.4 + group) * 0.13,
        at: i * this.stage.interval * (group === 0 ? 1 : 1.65) + group * 1.35,
      })),
    );
    this.pending = queues.flat().sort((a, b) => a.at - b.at);
    this.elapsedWave = 0;
    this.emit('wave', { wave: this.wave });
  }

  damage(enemy, amount) {
    if (enemy.health <= 0) return;
    enemy.health -= amount;
    enemy.hitAt = this.time;
    if (enemy.health > 0) {
      this.emit('hit', { x: enemy.x, z: enemy.z });
      return;
    }
    const kind = ENEMIES[enemy.type];
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 2.65;
    this.kills++;
    const points = kind.score + Math.min(this.combo - 1, 9) * 15;
    this.score += points;
    this.charge = Math.min(100, this.charge + 7);
    this.salvage.push({
      x: clamp(enemy.x, -ARENA.edge, ARENA.edge),
      z: clamp(enemy.z, -ARENA.edge, ARENA.edge),
      value: kind.scrap, until: this.time + 17,
    });
    this.emit('kill', { x: enemy.x, z: enemy.z, points, combo: this.combo, brute: enemy.type === 'brute' });
  }

  pulse() {
    if (this.phase !== 'playing' || this.charge < 100) return false;
    this.charge = 0;
    this.emit('pulse', this.player);
    for (const enemy of this.enemies) {
      if (distance(this.player, enemy) <= ARENA.pulseRadius) this.damage(enemy, 84);
    }
    return true;
  }

  updatePlayer(dt) {
    const player = this.player;
    player.moving = false;
    if (!player.target) return;
    const dx = player.target.x - player.x;
    const dz = player.target.z - player.z;
    const remaining = Math.hypot(dx, dz);
    if (remaining < 0.035) {
      player.target = null;
      return;
    }
    const step = Math.min(remaining, ARENA.playerSpeed * dt) / remaining;
    player.x += dx * step;
    player.z += dz * step;
    player.angle = Math.atan2(dx, dz);
    player.moving = true;
  }

  updateEconomy(dt) {
    this.salvage = this.salvage.filter(drop => {
      if (drop.until <= this.time) return false;
      if (distance(drop, this.player) > ARENA.pickupRadius) return true;
      this.scrap += drop.value;
      this.emit('collect', { x: drop.x, z: drop.z, value: drop.value });
      return false;
    });
    const zone = this.builds.find(build => distance(this.player, build) < 1.04) || null;
    if (zone !== this.zone) {
      this.zone = zone;
      this.hold = 0;
      this.builtHere = false;
    }
    if (!zone || this.builtHere || this.scrap < zone.cost[zone.rank] || zone.rank >= zone.cost.length) return;
    this.hold += dt / 0.48;
    if (this.hold < 1) return;
    this.scrap -= zone.cost[zone.rank++];
    if (zone.id === 'wall') {
      this.walls.fill(wallLimit[zone.rank]);
      this.core = Math.min(ARENA.coreHealth, this.core + 17);
    }
    this.builtHere = true;
    this.emit('build', { x: zone.x, z: zone.z, id: zone.id, rank: zone.rank });
  }

  shoot(source, range, damage, type, height) {
    let target;
    let nearest = range;
    for (const enemy of this.enemies) {
      if (enemy.health <= 0) continue;
      const gap = distance(enemy, source);
      if (gap < nearest) {
        nearest = gap;
        target = enemy;
      }
    }
    if (!target) return false;
    const angle = Math.atan2(target.x - source.x, target.z - source.z);
    source.angle = angle;
    this.emit('shot', {
      x: source.x, z: source.z, toX: target.x, toZ: target.z, angle, height, source: type,
    });
    this.damage(target, damage);
    return true;
  }

  updateDefenses(dt) {
    const [tower, trap, , weapon] = this.builds;
    for (const id of Object.keys(this.cooldowns)) this.cooldowns[id] -= dt;
    if (this.cooldowns.player <= 0 && this.shoot(this.player, 6.5 + weapon.rank * 0.5, 15 + weapon.rank * 6, 'player', 0.86)) {
      this.cooldowns.player = 0.43 - weapon.rank * 0.055;
    }
    if (tower.rank && this.cooldowns.tower <= 0 && this.shoot(tower, 9.5 + tower.rank, 12 + tower.rank * 7, 'tower', 1.78)) {
      this.cooldowns.tower = 0.67 - tower.rank * 0.1;
    }
    if (trap.rank && this.cooldowns.trap <= 0) {
      const targets = this.enemies.filter(enemy => enemy.health > 0 && Math.abs(Math.hypot(enemy.x, enemy.z) - 4.9) < 0.66);
      if (targets.length) {
        this.cooldowns.trap = 1.8 - trap.rank * 0.29;
        for (const enemy of targets) {
          this.emit('trap', { x: enemy.x, z: enemy.z });
          this.damage(enemy, 9 + trap.rank * 11);
        }
      }
    }
  }

  updateEnemies(dt) {
    for (const enemy of this.enemies) {
      if (enemy.health <= 0) continue;
      const range = distance(enemy, origin);
      const wall = this.walls[enemy.lane];
      const stoppedByWall = wall > 0 && range >= wallDistance - 0.1;
      const goal = stoppedByWall ? wallDistance : ARENA.coreRadius;
      const step = Math.min(Math.max(0, range - goal), dt * enemy.speed);
      enemy.moving = step > 0.001;
      enemy.x -= enemy.x / range * step;
      enemy.z -= enemy.z / range * step;
      enemy.strike -= dt;
      if (range - step > goal + 0.025 || enemy.strike > 0) continue;
      const damage = ENEMIES[enemy.type].damage;
      enemy.strike = 0.94;
      if (stoppedByWall) this.walls[enemy.lane] = Math.max(0, wall - damage);
      else this.core = Math.max(0, this.core - damage);
      this.emit('impact', { x: enemy.x, z: enemy.z, core: !stoppedByWall });
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.time += dt;
    this.tick++;
    this.charge = Math.min(100, this.charge + dt * 2.15);
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    if (this.timer > 0) {
      this.timer = Math.max(0, this.timer - dt);
      if (!this.timer) this.openWave();
    }
    this.elapsedWave += dt;
    while (this.pending.length && this.pending[0].at <= this.elapsedWave) {
      const { type, lane, offset } = this.pending.shift();
      this.spawn(type, lane, offset);
    }
    this.updatePlayer(dt);
    this.updateEconomy(dt);
    this.updateDefenses(dt);
    this.updateEnemies(dt);
    this.enemies = this.enemies.filter(enemy => enemy.health > 0);
    if (this.core <= 0) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (!this.timer && !this.pending.length && !this.enemies.length) {
      if (this.wave === this.stage.waves.length) {
        this.phase = 'victory';
        this.emit('win');
      } else {
        this.timer = ARENA.breakTime;
        this.scrap += 12;
        this.emit('clear', { wave: this.wave });
      }
    }
  }
}

export function selfTests() {
  const tests = {
    'Live movement and arena bounds': () => {
      const game = new Siege(0, 'playing');
      game.move(80, -80);
      for (let i = 0; i < 120; i++) game.step(1 / 30);
      return game.player.x === ARENA.edge && game.player.z === -ARENA.edge && game.tick === 120;
    },
    'Salvage and build dwell': () => {
      const game = new Siege(0, 'playing');
      const zone = game.builds[2];
      game.player.x = zone.x;
      game.player.z = zone.z;
      game.salvage.push({ ...zone, until: 10, value: 13 });
      for (let i = 0; i < 45; i++) game.step(1 / 60);
      return zone.rank === 1 && game.scrap === game.stage.scrap + 13 - zone.cost[0] && game.walls.every(hp => hp === wallLimit[1]);
    },
    'Auto-fire and scoring': () => {
      const game = new Siege(0, 'playing');
      game.spawn('walker', 4);
      game.enemies[0].z = 5;
      for (let i = 0; i < 61; i++) game.step(1 / 60);
      return game.kills === 1 && game.score === 100 && game.events.some(event => event.type === 'shot');
    },
    'Directional wall absorbs damage': () => {
      const game = new Siege(0, 'playing');
      game.spawn('brute', 0);
      game.enemies[0].z = -wallDistance;
      game.walls[0] = 44;
      game.step(1 / 60);
      return game.core === 100 && game.walls[0] === 29 && game.walls[1] === 0;
    },
    'Pulse has a radius and consumes charge': () => {
      const game = new Siege(0, 'playing');
      game.spawn('runner', 4);
      game.spawn('runner', 0);
      game.enemies[0].z = 4;
      game.charge = 100;
      return game.pulse() && game.charge === 7 && game.kills === 1 && game.enemies[1].health > 0 && !game.pulse();
    },
    'Pause freezes simulation': () => {
      const game = new Siege(0, 'playing');
      game.phase = 'paused';
      game.step(1);
      return game.time === 0 && game.tick === 0 && game.timer === ARENA.openingTime;
    },
    'Stage schedules and terminal outcomes': () => {
      const win = new Siege(9, 'playing');
      win.wave = win.stage.waves.length;
      win.timer = 0;
      win.step(1 / 60);
      const loss = new Siege(0, 'playing');
      loss.core = 5;
      loss.spawn('walker', 0);
      loss.enemies[0].z = -ARENA.coreRadius;
      loss.step(1 / 60);
      return win.phase === 'victory' && loss.phase === 'gameover' && LEVELS.every(level => level.waves.length >= 3);
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified in isolated simulation.' : 'Simulation invariant failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
