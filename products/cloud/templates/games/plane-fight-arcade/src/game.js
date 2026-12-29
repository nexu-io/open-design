import { ENEMIES, FIELD, FORMATIONS, PALETTE, PILOT, STAGES } from './config.js';

const { width, height } = FIELD;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const intersects = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (a.radius + b.radius) ** 2;
const newPilot = () => ({ x: width / 2, y: height - 105, radius: 7, bank: 0, hull: PILOT.hull,
  bombs: PILOT.bombs, weapon: 1, fire: 0, shield: 0 });

export class Game {
  constructor() {
    this.level = 0;
    this.begin();
    this.phase = 'title';
  }

  get stage() { return STAGES[this.level]; }
  get boss() { return this.enemies.find(enemy => enemy.type === 'boss'); }

  select(level) {
    if (this.phase === 'title' && Number.isInteger(level)) this.level = clamp(level, 0, STAGES.length - 1);
  }

  begin(level = this.level, carry = null) {
    this.level = level;
    this.phase = 'playing';
    this.player = newPilot();
    if (carry) {
      this.player.weapon = carry.weapon;
      this.player.bombs = Math.min(PILOT.maxBombs, carry.bombs + 1);
    }
    this.elapsed = 0;
    this.tick = 0;
    this.wave = 0;
    this.kills = 0;
    this.score = carry?.score ?? 0;
    this.combo = 0;
    this.comboTime = 0;
    this.bossArrived = false;
    this.supplied = false;
    this.target = null;
    this.enemies = [];
    this.shots = [];
    this.hazards = [];
    this.pickups = [];
    this.events = [];
    this.emit('stage', { text: this.stage.name });
  }

  nextLevel() {
    if (this.phase !== 'victory' || this.level >= STAGES.length - 1) return false;
    const { weapon, bombs } = this.player;
    this.begin(this.level + 1, { score: this.score, weapon, bombs });
    return true;
  }

  setTarget(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.target = { x: clamp(x, 17, width - 17), y: clamp(y, 55, height - 58) };
    return true;
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0 || !Number.isFinite(dt)) return;
    this.tick++;
    this.elapsed += dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    this.updatePilot(dt);
    this.schedule();

    for (const enemy of this.enemies) {
      this.updateEnemy(enemy, dt);
      if (this.phase !== 'playing') break;
    }
    for (const shot of this.shots) {
      if (this.phase !== 'playing') break;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || !intersects(shot, enemy)) continue;
        shot.dead = true;
        enemy.flash = 0.09;
        enemy.hp -= shot.damage;
        if (enemy.hp <= 0) this.destroy(enemy);
        else this.emit('spark', { x: shot.x, y: shot.y, color: enemy.color });
        break;
      }
    }

    if (this.phase === 'playing') {
      for (const bullet of this.hazards) {
        bullet.x += bullet.vx * dt;
        bullet.y += bullet.vy * dt;
        if (this.player.shield <= 0 && intersects(this.player, bullet)) {
          bullet.dead = true;
          this.hit();
          if (this.phase !== 'playing') break;
        }
      }
    }
    if (this.phase === 'playing') {
      for (const pickup of this.pickups) {
        pickup.y += 66 * dt;
        if (!intersects(pickup, this.player)) continue;
        pickup.dead = true;
        this.collect(pickup);
      }
    }
    const visible = object => !object.dead && object.y > -45 && object.y < height + 45
      && object.x > -45 && object.x < width + 45;
    this.shots = this.shots.filter(visible);
    this.hazards = this.hazards.filter(visible);
    this.pickups = this.pickups.filter(visible);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0 && enemy.y < height + 75);
  }

  updatePilot(dt) {
    const pilot = this.player;
    pilot.shield = Math.max(0, pilot.shield - dt);
    let bank = 0;
    if (this.target) {
      const dx = this.target.x - pilot.x;
      const dy = this.target.y - pilot.y;
      const travel = Math.min(1, PILOT.speed * dt / (Math.hypot(dx, dy) || 1));
      pilot.x += dx * travel;
      pilot.y += dy * travel;
      bank = clamp(dx / 36, -1, 1);
    }
    pilot.bank += (bank - pilot.bank) * Math.min(1, dt * 12);
    pilot.fire -= dt;
    if (pilot.fire > 0) return;
    pilot.fire += PILOT.fireRate;
    this.shots.push({ x: pilot.x, y: pilot.y - 17, vx: 0, vy: -490, radius: 4, damage: 1 });
    for (let wing = 1; wing < pilot.weapon; wing++) {
      for (const side of [-1, 1]) {
        this.shots.push({ x: pilot.x + side * (7 + wing * 5), y: pilot.y - 7,
          vx: side * (wing * 65), vy: -455, radius: 4, damage: 1 });
      }
    }
    this.emit('laser', { weapon: pilot.weapon });
  }

  schedule() {
    const { waves, hp, tint, pace } = this.stage;
    while (this.wave < waves.length && this.elapsed >= waves[this.wave][0]) {
      const [, type, formation, lane = 0.5] = waves[this.wave++];
      for (const [dx, dy] of FORMATIONS[formation]) {
        const spec = ENEMIES[type];
        const x = clamp(width * lane + dx, 23, width - 23);
        this.enemies.push({ ...spec, type, x, home: x, y: -26 + dy, age: 0,
          flash: 0, fire: spec.fireRate / pace + Math.abs(dx) / 105, volley: 0 });
      }
    }
    if (!this.supplied && this.elapsed > 5) {
      this.supplied = true;
      this.pickups.push({ type: 'spread', x: width / 2, y: 100, radius: 12 });
    }
    if (!this.bossArrived && this.elapsed > waves.at(-1)[0] + 6) {
      this.bossArrived = true;
      this.enemies.push({ type: 'boss', x: width / 2, y: -80, age: 0, hp, maxHp: hp,
        radius: 66, fire: 3.2, volley: 0, flash: 0, points: 2500 + this.level * 350, color: tint });
      this.emit('warning', { text: this.stage.boss });
    }
  }

  updateEnemy(enemy, dt) {
    enemy.age += dt;
    enemy.flash = Math.max(0, enemy.flash - dt);
    if (enemy.type === 'boss') {
      enemy.y = Math.min(159, enemy.y + 86 * dt);
      enemy.x = width / 2 + Math.sin(enemy.age * 0.78) * 62;
    } else {
      enemy.y += enemy.speed * this.stage.pace * dt;
      const amplitude = enemy.type === 'sweep' ? 54 : enemy.type === 'scout' ? 14 : 22;
      enemy.x = clamp(enemy.home + Math.sin(enemy.age * 2 + enemy.home) * amplitude, 14, width - 14);
    }

    enemy.fire -= dt;
    if (enemy.fire <= 0 && enemy.y > 25 && enemy.y < height - 70) this.volley(enemy);
    if (this.player.shield <= 0 && intersects(this.player, enemy)) {
      this.hit();
      if (enemy.type !== 'boss') {
        enemy.hp = 0;
        this.emit('burst', { x: enemy.x, y: enemy.y, color: enemy.color });
      }
    }
  }

  volley(enemy) {
    const { pattern, pace } = this.stage;
    const isBoss = enemy.type === 'boss';
    const aim = Math.atan2(this.player.y - enemy.y, this.player.x - enemy.x);
    const speed = (isBoss ? 105 : 103) * pace;
    const add = (angle, velocity = speed, x = enemy.x, y = enemy.y + 8, radius = 4) => {
      this.hazards.push({ x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
        radius, color: enemy.color });
    };
    enemy.volley++;
    if (!isBoss) {
      enemy.fire = enemy.fireRate / pace;
      const count = enemy.type === 'gunship' ? 3 : 1;
      for (let i = 0; i < count; i++) add(aim + (i - (count - 1) / 2) * 0.26);
      return;
    }

    const critical = enemy.hp < enemy.maxHp * 0.45;
    enemy.fire = (critical ? 0.9 : 1.25) / pace;
    if (pattern === 'rings' || (pattern === 'final' && enemy.volley % 2 === 0)) {
      const count = critical ? 20 : 15;
      for (let i = 0; i < count; i++) add(i * Math.PI * 2 / count + enemy.volley * 0.19, speed * 0.93);
    } else if (pattern === 'lanes') {
      for (let i = 0; i < 9; i++) {
        if ((i + enemy.volley) % 5 < 2) continue;
        add(Math.PI / 2, speed * 1.22, 20 + i * 40, enemy.y + 22, 5);
      }
    } else if (pattern === 'cross') {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          add(Math.PI / 2 + side * (0.5 - i * 0.27), speed, enemy.x + side * 46, enemy.y + 18);
        }
      }
    } else {
      const count = critical ? 11 : 7;
      for (let i = 0; i < count; i++) add(aim + (i - (count - 1) / 2) * 0.19, speed * 1.12);
    }
    if (critical) add(aim, speed * 1.62, enemy.x, enemy.y + 24, 6);
    this.emit('volley');
  }

  destroy(enemy) {
    this.kills++;
    this.combo++;
    this.comboTime = 2.3;
    const multiplier = Math.min(4, 1 + Math.floor(this.combo / 4));
    const points = enemy.points * multiplier;
    this.score += points;
    const { x, y, color } = enemy;
    const boss = enemy.type === 'boss';
    this.emit('burst', { x, y, color, boss });
    this.emit('popup', { x, y, color, text: multiplier > 1 ? '+' + points + '  ×' + multiplier : '+' + points });

    if (boss) {
      this.score += this.player.hull * 500;
      this.hazards.length = 0;
      this.phase = 'victory';
      this.emit('victory');
      return;
    }

    const drops = { 3: 'spread', 9: 'bomb', 15: 'repair' };
    const type = drops[this.kills] ?? (this.kills % 8 === 0 ? 'spread' : null);
    if (type) this.pickups.push({ x, y, type, radius: 12 });
  }

  collect(pickup) {
    const { player } = this;
    const { type, x, y } = pickup;
    let text;
    if (type === 'spread') {
      text = player.weapon === PILOT.maxWeapon ? '+300' : 'SPREAD UP';
      if (player.weapon === PILOT.maxWeapon) this.score += 300;
      player.weapon = Math.min(PILOT.maxWeapon, player.weapon + 1);
    } else if (type === 'bomb') {
      text = player.bombs === PILOT.maxBombs ? '+300' : 'BOMB +1';
      if (player.bombs === PILOT.maxBombs) this.score += 300;
      player.bombs = Math.min(PILOT.maxBombs, player.bombs + 1);
    } else {
      text = player.hull === PILOT.hull ? '+300' : 'HULL REPAIRED';
      if (player.hull === PILOT.hull) this.score += 300;
      player.hull = Math.min(PILOT.hull, player.hull + 1);
    }
    this.emit('pickup', { x, y, color: PALETTE[type] });
    this.emit('popup', { x, y, color: PALETTE[type], text });
  }

  hit() {
    const { player } = this;
    player.hull--;
    player.shield = 1.7;
    player.weapon = Math.max(1, player.weapon - 1);
    this.combo = 0;
    if (player.hull === 0) this.phase = 'gameover';
    this.emit('hit', { x: player.x, y: player.y, fatal: player.hull === 0 });
  }

  bomb() {
    const { player } = this;
    if (this.phase !== 'playing' || player.bombs === 0) return false;
    player.bombs--;
    player.shield = Math.max(player.shield, 0.8);
    this.score += this.hazards.length * 10;
    this.hazards.length = 0;
    this.emit('bomb', { x: player.x, y: player.y });
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.hp -= enemy.type === 'boss' ? 23 : 12;
      enemy.flash = 0.15;
      if (enemy.hp <= 0) this.destroy(enemy);
    }
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    return true;
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player.x, z: this.player.y } },
      phase: { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase,
      result: { victory: 'win', gameover: 'loss' }[this.phase] ?? null,
    };
  }

  getStats() {
    const { hull, bombs, weapon } = this.player;
    return { score: this.score, level: this.level + 1, tick: this.tick, hull, bombs, weapon,
      combo: this.combo, kills: this.kills, elapsed: this.elapsed };
  }
}

export function runSelfTests() {
  const checks = {
    'Ready bridge state'() {
      const game = new Game();
      const state = game.getState();
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
    },
    'Tick follows simulation'() {
      const game = new Game();
      game.update(1 / 60);
      if (game.getStats().tick !== 0) return false;
      game.begin();
      game.update(1 / 60);
      game.phase = 'paused';
      game.update(1 / 60);
      return game.getStats().tick === 1 && game.getStats().tick === 1;
    },
    'Flight and automatic fire'() {
      const game = new Game();
      game.begin();
      game.setTarget(310, 460);
      game.update(1 / 60);
      const { x, z } = game.getState().players['player-1'];
      return x > width / 2 && z < height - 105 && game.shots.length === 1;
    },
    'Spread collection'() {
      const game = new Game();
      game.begin();
      game.pickups.push({ ...game.player, type: 'spread' });
      game.update(1 / 60);
      game.update(PILOT.fireRate);
      return game.player.weapon === 2 && game.pickups.length === 0 && game.shots.length === 4;
    },
    'Bomb clears hostile fire'() {
      const game = new Game();
      game.begin();
      game.hazards.push({ x: 20, y: 20 });
      return game.bomb() && game.player.bombs === PILOT.bombs - 1 && !game.hazards.length && game.score === 10;
    },
    'Boss win and campaign advance'() {
      const game = new Game();
      game.begin();
      game.enemies.push({ type: 'boss', x: 180, y: 130, hp: 1, points: 2500 });
      game.bomb();
      return game.getState().result === 'win' && game.nextLevel() && game.level === 1
        && game.phase === 'playing' && game.score > 2500 && game.tick === 0;
    },
    'Hull loss and restart'() {
      const game = new Game();
      game.begin();
      game.player.hull = 1;
      game.hazards.push({ ...game.player, vx: 0, vy: 0 });
      game.update(1 / 60);
      if (game.getState().phase !== 'loss' || game.getState().result !== 'loss') return false;
      game.begin();
      return game.getState().result === null && game.player.hull === PILOT.hull;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
