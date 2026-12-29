import { DROP, FIELD, LOOT, MAX_STEP, PLAYER, RING, STAGES, WEAPONS } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mix = (a, b, t) => a + (b - a) * t;
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const PLAYER_ID = 'player-1';

export function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Return the first contact along the segment, or Infinity when it misses.
function boxContact(a, b, [x, y, width, height]) {
  let enter = 0;
  let exit = 1;
  for (const [origin, rate, low, high] of [[a.x, b.x - a.x, x, x + width], [a.y, b.y - a.y, y, y + height]]) {
    if (rate === 0) {
      if (origin < low || origin > high) return Infinity;
      continue;
    }
    const first = (low - origin) / rate;
    const last = (high - origin) / rate;
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return Infinity;
  }
  return enter;
}

function circleContact(a, b, target) {
  const x = a.x - target.x;
  const y = a.y - target.y;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const c = x * x + y * y - target.radius ** 2;
  if (c <= 0) return 0;
  const dot = x * dx + y * dy;
  const disc = dot * dot - length * c;
  if (!length || dot >= 0 || disc < 0) return Infinity;
  const t = (-dot - Math.sqrt(disc)) / length;
  return t <= 1 ? t : Infinity;
}

export class Blitz {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(index, phase) {
    this.index = index;
    this.stage = STAGES[index];
    this.phase = phase;
    this.elapsed = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboUntil = 0;
    this.warning = false;
    this.target = null;
    this.aim = null;
    this.direction = null;
    this.lock = null;
    this.ring = { ...RING };
    this.player = {
      ...DROP, radius: PLAYER.radius, hp: PLAYER.health, armor: PLAYER.armor,
      weapon: 0, kits: 0, angle: -Math.PI / 2, ready: .12, flash: 0,
    };
    this.enemies = this.stage.squads.flatMap(([x, y], squad) =>
      Array.from({ length: this.stage.count }, (_, member) => {
        const enemy = {
          x: x + (member - .75) * 23, y: y + (member % 2 ? 22 : 0),
          radius: 10, hp: 36 + this.stage.threat * 4, squad,
          angle: Math.PI / 2, ready: .8 + this.random(), flash: 0,
          side: member % 2 ? 1 : -1,
        };
        enemy.maxHp = enemy.hp;
        for (let tries = 0; tries < 8 && !this.canStand(enemy.x, enemy.y, enemy.radius); tries++) {
          enemy.y += 18;
        }
        if (!this.canStand(enemy.x, enemy.y, enemy.radius)) {
          enemy.x = FIELD.right - 14;
          enemy.y = y;
        }
        return enemy;
      }));
    this.loot = this.stage.loot.map(([x, y, kind]) => ({ x, y, kind }));
    this.bullets = [];
    this.events = [];
  }

  getState() {
    const phase = PHASES[this.phase];
    return {
      selfId: PLAYER_ID,
      players: { [PLAYER_ID]: { connected: true, x: this.player.x, z: this.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1, kills: this.kills,
      rivals: this.enemies.length, squads: new Set(this.enemies.map((enemy) => enemy.squad)).size,
      health: Math.ceil(this.player.hp), armor: Math.ceil(this.player.armor), medkits: this.player.kits,
      weapon: this.player.weapon + 1, combo: this.combo, elapsed: this.elapsed,
      ringRadius: this.ring.radius, ringTime: Math.max(0, Math.ceil(this.stage.hold + this.stage.close - this.elapsed)),
    };
  }

  action(input) {
    const request = typeof input === 'string' ? { type: input } : input;
    if (!request) return false;
    const { type, x, z, stage, level } = request;
    const y = z ?? request.y;
    switch (type) {
      case 'start': {
        if (this.phase !== 'title') return false;
        const index = stage ?? (level === undefined ? this.index : level - 1);
        if (!Number.isInteger(index) || !STAGES[index]) return false;
        this.reset(index, 'playing');
        this.events.push({ type: 'drop' });
        return true;
      }
      case 'restart':
        this.reset(this.index, 'playing');
        this.events.push({ type: 'drop' });
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.index + 1 >= STAGES.length) return false;
        this.reset(this.index + 1, 'playing');
        this.events.push({ type: 'drop' });
        return true;
      case 'title':
        this.reset(this.index, 'title');
        return true;
      case 'select_level':
        if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level - 1]) return false;
        this.reset(level - 1, 'title');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        this.target = this.direction = this.aim = null;
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
    }
    if (this.phase !== 'playing') return false;
    if (type === 'heal') return this.heal();
    if (type === 'stop') {
      this.target = this.direction = null;
      return true;
    }
    if (type === 'auto_aim') {
      this.aim = null;
      return true;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (type === 'move') {
      this.direction = null;
      this.target = { x: clamp(x, FIELD.x, FIELD.right), y: clamp(y, FIELD.y, FIELD.bottom) };
      return true;
    }
    if (type === 'aim' || type === 'fire') {
      this.aim = { x: clamp(x, FIELD.x, FIELD.right), y: clamp(y, FIELD.y, FIELD.bottom) };
      return true;
    }
    if (type === 'direction') {
      this.target = null;
      this.direction = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
      return true;
    }
    return false;
  }

  canStand(x, y, radius) {
    if (x < FIELD.x + radius || x > FIELD.right - radius || y < FIELD.y + radius || y > FIELD.bottom - radius) return false;
    return !this.stage.cover.some(([left, top, width, height]) =>
      Math.hypot(x - clamp(x, left, left + width), y - clamp(y, top, top + height)) < radius);
  }

  move(actor, dx, dy, step) {
    const length = Math.hypot(dx, dy);
    if (length < .01) return;
    const scale = Math.min(1, step / length);
    const nextX = actor.x + dx * scale;
    const nextY = actor.y + dy * scale;
    if (this.canStand(nextX, actor.y, actor.radius)) actor.x = nextX;
    if (this.canStand(actor.x, nextY, actor.radius)) actor.y = nextY;
  }

  sight(a, b) {
    return !this.stage.cover.some((box) => boxContact(a, b, box) !== Infinity);
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, MAX_STEP);
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed > this.comboUntil) this.combo = 0;
    const progress = clamp((this.elapsed - this.stage.hold) / this.stage.close, 0, 1);
    const [x, y, radius] = this.stage.end;
    this.ring = { x: mix(RING.x, x, progress), y: mix(RING.y, y, progress), radius: mix(RING.radius, radius, progress) };
    if (!this.warning && this.elapsed >= this.stage.hold) {
      this.warning = true;
      this.events.push({ type: 'ring', text: 'RING CLOSING', x: this.player.x, y: this.player.y - 30 });
    }

    this.updatePlayer(dt);
    for (const enemy of this.enemies) this.updateEnemy(enemy, dt);
    this.updateBullets(dt);
    this.enemies = this.enemies.filter((enemy) => enemy.hp > 0);
    if (this.player.hp <= 0) this.finish('gameover');
    else if (!this.enemies.length) this.finish('victory');
  }

  updatePlayer(dt) {
    const p = this.player;
    p.ready -= dt;
    p.flash = Math.max(0, p.flash - dt);
    if (this.direction) this.move(p, this.direction.x * 1000, this.direction.y * 1000, PLAYER.speed * dt);
    if (this.target) this.move(p, this.target.x - p.x, this.target.y - p.y, PLAYER.speed * dt);
    this.collect();
    if (distance(p, this.ring) > this.ring.radius) this.damagePlayer((12 + this.stage.threat * .8) * dt, true);

    const weapon = WEAPONS[p.weapon];
    let best = weapon.range;
    this.lock = null;
    for (const enemy of this.enemies) {
      const gap = distance(p, enemy);
      if (gap < best && this.sight(p, enemy)) {
        this.lock = enemy;
        best = gap;
      }
    }
    const target = this.aim || this.lock;
    if (p.hp <= 0 || !target || distance(p, target) < 2) return;
    p.angle = Math.atan2(target.y - p.y, target.x - p.x);
    if (p.ready <= 0) {
      this.fire(p, weapon, true);
      p.ready = weapon.interval;
    }
  }

  updateEnemy(enemy, dt) {
    const p = this.player;
    enemy.flash = Math.max(0, enemy.flash - dt);
    if (distance(enemy, this.ring) > this.ring.radius) {
      enemy.hp -= (9 + this.stage.threat * .4) * dt;
      if (enemy.hp <= 0) {
        this.events.push({ type: 'stormOut', x: enemy.x, y: enemy.y });
        return;
      }
    }

    const gap = distance(enemy, p);
    const angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
    enemy.angle = angle;
    const clear = this.sight(enemy, p);
    const flank = enemy.side * (clear ? 1.24 : .94);
    let travel = angle + (gap < 88 ? flank + Math.sign(flank) * .75 : gap < 162 || !clear ? flank : 0);
    if (distance(enemy, this.ring) > this.ring.radius - 14) {
      travel = Math.atan2(this.ring.y - enemy.y, this.ring.x - enemy.x);
      if (this.elapsed < enemy.avoidUntil) travel += enemy.side * 1.45;
    }
    const oldX = enemy.x;
    const oldY = enemy.y;
    this.move(enemy, Math.cos(travel) * 1000, Math.sin(travel) * 1000, (47 + this.stage.threat * 3.4) * dt);
    if (Math.abs(enemy.x - oldX) + Math.abs(enemy.y - oldY) < dt * 8 && !(this.elapsed < enemy.avoidUntil)) {
      enemy.side *= -1;
      enemy.avoidUntil = this.elapsed + .55;
    }
    for (const other of this.enemies) {
      const separation = distance(enemy, other);
      if (other !== enemy && separation > .01 && separation < 20 && other.hp > 0) {
        this.move(enemy, enemy.x - other.x, enemy.y - other.y, 32 * dt);
      }
    }
    enemy.ready -= dt;
    if (enemy.ready <= 0 && gap < 197 && clear) {
      enemy.angle += (this.random() - .5) * (.25 - this.stage.threat * .012);
      this.fire(enemy, { damage: 6 + this.stage.threat * .95, speed: 235 + this.stage.threat * 9, range: 215 }, false);
      enemy.ready = 1.24 - this.stage.threat * .057 + this.random() * .62;
    }
  }

  fire(actor, weapon, friendly) {
    const dx = Math.cos(actor.angle);
    const dy = Math.sin(actor.angle);
    this.bullets.push({
      x: actor.x + dx * 7, y: actor.y + dy * 7,
      vx: dx * weapon.speed, vy: dy * weapon.speed, life: weapon.range / weapon.speed,
      damage: weapon.damage, friendly, color: weapon.color,
    });
    this.events.push({ type: 'shot', x: actor.x + dx * 21, y: actor.y + dy * 21, angle: actor.angle, friendly, color: weapon.color });
  }

  updateBullets(dt) {
    const survivors = [];
    for (const bullet of this.bullets) {
      const duration = Math.min(dt, bullet.life);
      const next = { x: bullet.x + bullet.vx * duration, y: bullet.y + bullet.vy * duration };
      let hit = Infinity;
      let target = null;
      for (const box of this.stage.cover) hit = Math.min(hit, boxContact(bullet, next, box));
      for (const actor of bullet.friendly ? this.enemies : [this.player]) {
        if (actor.hp <= 0) continue;
        const contact = circleContact(bullet, next, actor);
        if (contact < hit) {
          hit = contact;
          target = actor;
        }
      }
      if (hit !== Infinity) {
        this.events.push({ type: 'impact', x: mix(bullet.x, next.x, hit), y: mix(bullet.y, next.y, hit), friendly: bullet.friendly, actor: !!target });
        if (target && bullet.friendly) this.damageEnemy(target, bullet.damage);
        else if (target) this.damagePlayer(bullet.damage, false);
        continue;
      }
      bullet.x = next.x;
      bullet.y = next.y;
      bullet.life -= dt;
      if (bullet.life > 0) survivors.push(bullet);
    }
    this.bullets = survivors;
  }

  damageEnemy(enemy, damage) {
    enemy.hp = Math.max(0, enemy.hp - damage);
    enemy.flash = .14;
    if (enemy.hp) {
      this.events.push({ type: 'hit', text: String(damage), x: enemy.x, y: enemy.y - 14 });
      return;
    }
    this.kills++;
    this.combo++;
    this.comboUntil = this.elapsed + 5;
    const points = 100 + (this.combo - 1) * 50;
    this.score += points;
    this.events.push({ type: 'kill', text: '+' + points + (this.combo > 1 ? '  /  ×' + this.combo : ''), x: enemy.x, y: enemy.y });
    if (!this.enemies.some((rival) => rival.squad === enemy.squad && rival.hp > 0)) {
      this.loot.push({ x: enemy.x, y: enemy.y, kind: enemy.squad % 2 ? 'armor' : 'med' });
    }
  }

  damagePlayer(amount, storm) {
    const p = this.player;
    const absorbed = storm ? 0 : Math.min(p.armor, amount * .8);
    p.armor -= absorbed;
    p.hp = Math.max(0, p.hp - (amount - absorbed));
    if (!storm) {
      p.flash = .18;
      this.events.push({ type: 'damage', x: p.x, y: p.y });
    }
  }

  collect() {
    const p = this.player;
    this.loot = this.loot.filter((item) => {
      if (distance(p, item) > 24) return true;
      const spec = LOOT[item.kind];
      if (spec.weapon !== undefined) {
        if (spec.weapon <= p.weapon) return true;
        p.weapon = spec.weapon;
      } else if (item.kind === 'armor') {
        if (p.armor >= PLAYER.armorCap) return true;
        p.armor = Math.min(PLAYER.armorCap, p.armor + 35);
      } else {
        if (p.kits >= 3) return true;
        p.kits++;
      }
      this.events.push({ type: 'loot', x: item.x, y: item.y, text: spec.name, color: spec.color });
      return false;
    });
  }

  heal() {
    const p = this.player;
    if (!p.kits || p.hp >= PLAYER.health) return false;
    p.kits--;
    p.hp = Math.min(PLAYER.health, p.hp + PLAYER.medkit);
    this.events.push({ type: 'loot', text: 'HEALTH RESTORED', x: p.x, y: p.y - 12 });
    return true;
  }

  finish(phase) {
    this.phase = phase;
    this.lock = null;
    this.target = this.direction = this.aim = null;
    if (phase === 'victory') this.score += 500;
    this.events.push({ type: phase, x: this.player.x, y: this.player.y });
  }
}

export function runSelfTests() {
  const check = (name, detail, test) => {
    try { return [name, { pass: Boolean(test(new Blitz(randomFrom(73)))), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  };
  return Object.fromEntries([
    check('bridgeLifecycle', 'Ready, play, pause and resume preserve live-only ticks.', (g) => {
      if (g.getState().phase !== 'ready' || g.getStats().tick !== 0) return false;
      g.action('start');
      g.update(.02);
      g.action('pause');
      g.update(.02);
      if (g.getState().phase !== 'paused' || g.getStats().tick !== 1 || g.getStats().tick !== 1) return false;
      return g.action('resume') && g.getState().phase === 'playing';
    }),
    check('movementAndCover', 'Drag moves the live player and solid cover blocks traversal.', (g) => {
      g.action('start');
      const before = g.getState().players[PLAYER_ID].x;
      g.action({ type: 'move', x: 225, z: DROP.y });
      g.update(.04);
      const moved = g.getState().players[PLAYER_ID].x > before;
      Object.assign(g.player, { x: 46, y: 259 });
      g.move(g.player, 100, 0, 15);
      return moved && g.player.x === 46 && !g.canStand(63, 259, 11) &&
        !g.sight({ x: 35, y: 259 }, { x: 145, y: 259 }) && g.getState().players[PLAYER_ID].z === 259;
    }),
    check('lootAndHeal', 'Rifles upgrade, armor stacks, and medkits restore health.', (g) => {
      g.action('start');
      g.loot = ['pulse', 'armor', 'med'].map((kind) => ({ ...DROP, kind }));
      g.player.hp = 51;
      g.update(.02);
      return g.player.weapon === 1 && g.player.armor === 60 && g.action('heal') &&
        g.player.hp === 91 && g.player.kits === 0 && g.loot.length === 0;
    }),
    check('ringAndLoss', 'The ring drifts and contracts, and storm damage can end a match.', (g) => {
      g.action('start');
      g.elapsed = g.stage.hold + g.stage.close / 2;
      Object.assign(g.player, { x: 30, y: 643, hp: .1 });
      g.update(.04);
      return g.ring.radius < RING.radius && g.ring.x < RING.x && g.getState().result === 'loss';
    }),
    check('combatAndVictory', 'Live bullets eliminate rivals and the last elimination awards victory.', (g) => {
      g.action('start');
      g.enemies = [{ x: 204, y: 515, hp: 12, radius: 10, squad: 0, ready: 10, side: 1, flash: 0 }];
      g.player.ready = 0;
      for (let i = 0; i < 12; i++) g.update(.02);
      return g.getState().result === 'win' && g.kills === 1 && g.score === 600;
    }),
    check('stagesAndRestart', 'All ten stages load and victory unlocks the next deployment.', (g) => {
      if (STAGES.length !== 10 || !STAGES.every((_, index) => {
        g.reset(index, 'title');
        return g.enemies.every((enemy) => g.canStand(enemy.x, enemy.y, enemy.radius)) &&
          g.loot.every((loot) => g.canStand(loot.x, loot.y, 4));
      })) return false;
      g.reset(0, 'victory');
      return g.action('next_level') && g.getStats().level === 2 && g.action('restart') &&
        g.phase === 'playing' && g.elapsed === 0;
    }),
  ]);
}
