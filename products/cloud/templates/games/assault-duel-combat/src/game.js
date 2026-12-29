import { FIELD, GEAR, STAGES, TUNING as T, UNITS } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const heading = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const idle = () => ({ x: 0, y: 0, fire: false, aim: null });

function segmentBox(a, b, box, padding = 0) {
  let entry = 0;
  let exit = 1;
  for (const [axis, extent] of [['x', box.w], ['y', box.h]]) {
    const lo = box[axis] - extent / 2 - padding;
    const hi = box[axis] + extent / 2 + padding;
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 0.00001) {
      if (a[axis] < lo || a[axis] > hi) return Infinity;
      continue;
    }
    const first = (lo - a[axis]) / delta;
    const last = (hi - a[axis]) / delta;
    entry = Math.max(entry, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (entry > exit) return Infinity;
  }
  return entry;
}

function segmentCircle(a, b, target) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const ox = a.x - target.x, oy = a.y - target.y;
  const c = ox * ox + oy * oy - target.r * target.r;
  if (c <= 0) return 0;
  const span = dx * dx + dy * dy;
  if (!span) return Infinity;
  const dot = ox * dx + oy * dy;
  const d = dot * dot - span * c;
  if (d < 0) return Infinity;
  const entry = (-dot - Math.sqrt(d)) / span;
  return entry >= 0 && entry <= 1 ? entry : Infinity;
}

function unit(x, y, r) {
  return { x, y, r, angle: 0, flash: 0, hurt: 0, stride: 0, cooldown: 0, burst: 0, burstTime: 0 };
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.phase = 'title';
    this.selected = 0;
    this.mode = 'lock';
    this.score = 0;
    this.kills = 0;
    this.level = 0;
    this.load(0);
  }

  configure(level, mode = this.mode) {
    this.selected = clamp(Math.trunc(level) || 0, 0, STAGES.length - 1);
    this.mode = mode === 'manual' ? 'manual' : 'lock';
    if (this.phase === 'title') this.load(this.selected);
  }

  load(level, carry) {
    this.level = level;
    const stage = STAGES[level];
    this.cover = stage.cover.map(([x, y, w, h]) => ({ x, y, w, h, hp: T.coverHealth, maxHp: T.coverHealth }));
    this.player = Object.assign(unit(260, 366, T.playerRadius), {
      hp: carry ? Math.min(T.health, carry.hp + T.repair) : T.health,
      armor: carry ? Math.max(24, carry.armor) : T.armor,
      gear: 'burst', dash: 0, dashTimer: 0, grenadeTimer: 0, dx: 1, dy: 0,
    });
    const lanes = { 1: [355], 2: [253, 475], 3: [205, 367, 532], 4: [176, 305, 445, 553], 5: [169, 265, 363, 463, 556] };
    this.enemies = stage.squad.map((role, i) => {
      const spec = UNITS[role];
      return Object.assign(unit(1040 + (i % 2) * 66, lanes[stage.squad.length][i], 17), {
        ...spec, role, id: i, angle: Math.PI, maxHp: spec.hp, cooldown: 0.76 + i * 0.3,
        windup: 0, routeTimer: 0, route: null,
      });
    });
    this.bullets = [];
    this.grenades = [];
    this.drops = [];
    this.events = [];
    this.input = idle();
    this.lock = null;
    this.hitstop = 0;
    this.time = 0;
    this.intro = 1.15;
    this.deadDelay = 0;
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, kills: this.kills,
      health: Math.ceil(this.player.hp), armor: Math.ceil(this.player.armor),
      enemies: this.enemies.filter(enemy => enemy.hp > 0).length,
      dash: this.player.dashTimer, grenade: this.player.grenadeTimer,
      weapon: this.player.gear === 'burst' ? 0 : 1,
    };
  }

  action(command, payload = {}) {
    if (command === 'start' && this.phase !== 'title') return false;
    if (command === 'start' || command === 'restart') {
      this.score = this.kills = 0;
      this.load(this.selected);
      this.phase = 'playing';
    } else if (command === 'title') {
      this.phase = 'title';
      this.score = this.kills = 0;
      this.load(this.selected);
    } else if (command === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      this.input = idle();
    } else if (command === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
    } else if (command === 'next_level' && this.phase === 'victory' && this.level + 1 < STAGES.length) {
      this.load(this.level + 1, this.player);
      this.phase = 'playing';
    } else if (this.phase !== 'playing' || this.player.hp <= 0) {
      return false;
    } else if (command === 'move') {
      this.input.x = clamp(Number(payload.x) || 0, -1, 1);
      this.input.y = clamp(Number(payload.y) || 0, -1, 1);
    } else if (command === 'aim') {
      this.input.aim = Number.isFinite(payload.x) && Number.isFinite(payload.y) ? { x: payload.x, y: payload.y } : null;
    } else if (command === 'fire') {
      this.input.fire = payload.active !== false;
    } else if (command === 'lock') {
      this.lock = this.nearest(payload);
    } else if (command === 'swap') {
      this.player.gear = this.player.gear === 'burst' ? 'scatter' : 'burst';
      this.player.burst = 0;
    } else if (command === 'dash') {
      return this.dash();
    } else if (command === 'grenade') {
      return this.throwPlayerGrenade();
    } else {
      return false;
    }
    return true;
  }

  nearest(point, visible = false) {
    let best = null;
    let nearest = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || (visible && this.blocked(this.player, enemy))) continue;
      const gap = distance(point, enemy);
      if (gap < nearest) {
        best = enemy;
        nearest = gap;
      }
    }
    return best;
  }

  target() {
    if (this.mode === 'manual') return this.input.aim ?? this.lock;
    if (this.lock?.hp > 0 && !this.blocked(this.player, this.lock)) return this.lock;
    return this.nearest(this.player, true) ?? this.nearest(this.player);
  }

  dash() {
    const p = this.player;
    if (p.dashTimer > 0) return false;
    const magnitude = Math.hypot(this.input.x, this.input.y);
    p.dx = magnitude > 0 ? this.input.x / magnitude : Math.cos(p.angle);
    p.dy = magnitude > 0 ? this.input.y / magnitude : Math.sin(p.angle);
    p.dash = T.dashTime;
    p.dashTimer = T.dashCooldown;
    this.emit('dash', p);
    return true;
  }

  throwPlayerGrenade() {
    const p = this.player;
    if (p.grenadeTimer > 0) return false;
    const point = this.mode === 'lock' ? this.target() : this.input.aim ?? this.target();
    const angle = point ? heading(p, point) : p.angle;
    const reach = point ? Math.min(680, distance(p, point)) : 270;
    this.lob(p, angle, reach, true);
    p.grenadeTimer = T.grenadeCooldown;
    return true;
  }

  emit(kind, point, extra = {}) {
    this.events.push({ kind, x: point.x, y: point.y, ...extra });
  }

  blocked(a, b, padding = 0) {
    return this.cover.some(box => box.hp > 0 && segmentBox(a, b, box, padding) !== Infinity);
  }

  move(body, dx, dy) {
    const x = clamp(body.x + dx, FIELD.left + body.r, FIELD.right - body.r);
    if (!this.blocked(body, { x, y: body.y }, body.r)) body.x = x;
    const y = clamp(body.y + dy, FIELD.top + body.r, FIELD.bottom - body.r);
    if (!this.blocked(body, { x: body.x, y }, body.r)) body.y = y;
    body.stride += Math.hypot(dx, dy) * 0.05;
  }

  // Find an open approach around the cover corners when a lane closes.
  path(body, goal) {
    const pad = body.r;
    if (!this.blocked(body, goal, pad)) return goal;
    const nodes = [body, goal];
    for (const box of this.cover) {
      if (box.hp <= 0) continue;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const x = box.x + sx * (box.w / 2 + pad + 9);
          const y = box.y + sy * (box.h / 2 + pad + 9);
          if (x > FIELD.left + pad && x < FIELD.right - pad && y > FIELD.top + pad && y < FIELD.bottom - pad) nodes.push({ x, y });
        }
      }
    }
    const costs = nodes.map(() => Infinity);
    const previous = nodes.map(() => -1);
    const open = new Set(nodes.keys());
    costs[0] = 0;
    while (open.size) {
      let current = -1;
      for (const index of open) if (current < 0 || costs[index] < costs[current]) current = index;
      if (!Number.isFinite(costs[current]) || current === 1) break;
      open.delete(current);
      for (const index of open) {
        const cost = costs[current] + distance(nodes[current], nodes[index]);
        if (cost >= costs[index] || this.blocked(nodes[current], nodes[index], pad)) continue;
        costs[index] = cost;
        previous[index] = current;
      }
    }
    if (previous[1] < 0) return null;
    let next = 1;
    while (previous[next] > 0) next = previous[next];
    return nodes[next];
  }

  lob(body, angle, reach, friendly) {
    this.grenades.push({
      fromX: body.x, fromY: body.y,
      x: clamp(body.x + Math.cos(angle) * reach, FIELD.left, FIELD.right),
      y: clamp(body.y + Math.sin(angle) * reach, FIELD.top, FIELD.bottom),
      age: 0, fuse: friendly ? 0.56 : 1.05, friendly,
    });
    this.emit('throw', body);
  }

  fire(body, friendly) {
    const gear = GEAR[body.gear];
    if (body.gear === 'lob') {
      this.lob(body, body.angle, Math.min(600, distance(body, this.player)), false);
      return;
    }
    const angle = body.angle;
    // Start bullets inside the muzzle so flush barricades still catch the shot.
    const muzzle = { x: body.x + Math.cos(angle) * 26, y: body.y + Math.sin(angle) * 26 };
    const count = gear.pellets ?? 1;
    for (let i = 0; i < count; i++) {
      const jitter = count === 1 ? this.random() - 0.5 : i / (count - 1) - 0.5 + (this.random() - 0.5) * 0.15;
      const direction = angle + jitter * gear.spread * (friendly ? 1 : 1.5);
      const speed = gear.speed * (friendly ? 1 : 0.67);
      this.bullets.push({
        x: body.x, y: body.y, vx: Math.cos(direction) * speed, vy: Math.sin(direction) * speed,
        life: gear.range / speed, friendly, damage: friendly ? gear.damage : gear.damage * (count > 1 ? 0.32 : 0.73),
      });
    }
    body.flash = 0.085;
    this.emit('shot', muzzle, { angle, friendly, gear: body.gear });
  }

  weapons(body, dt, requested, friendly) {
    body.cooldown -= dt;
    body.burstTime -= dt;
    if (body.burst > 0 && body.burstTime <= 0) {
      body.burst--;
      body.burstTime = 0.085;
      this.fire(body, friendly);
    } else if (body.burst === 0 && requested && body.cooldown <= 0) {
      const gear = GEAR[body.gear];
      body.cooldown = gear.cadence * (friendly ? 1 : 1.55);
      body.burst = (gear.shots ?? 1) - 1;
      body.burstTime = 0.085;
      this.fire(body, friendly);
    }
  }

  updateEnemy(enemy, dt) {
    const p = this.player;
    const gap = distance(enemy, p);
    const angle = heading(enemy, p);
    const clear = !this.blocked(enemy, p);
    const gear = GEAR[enemy.gear];
    enemy.angle = angle;
    enemy.routeTimer -= dt;
    if (enemy.windup > 0) {
      enemy.windup -= dt;
      if (enemy.windup <= 0) {
        if (clear || enemy.gear === 'lob') this.fire(enemy, false);
        enemy.cooldown = gear.cadence * 1.38;
      }
      return;
    }
    let offset = { x: 0, y: 0 };
    if (!clear || gap > enemy.band + 70) {
      if (enemy.routeTimer <= 0) {
        enemy.route = this.path(enemy, p);
        enemy.routeTimer = 0.17 + enemy.id * 0.013;
      }
      if (enemy.route) {
        const direction = heading(enemy, enemy.route);
        offset = { x: Math.cos(direction), y: Math.sin(direction) };
      }
    } else {
      const side = Math.sin(this.time * 1.75 + enemy.id * 1.77);
      const retreat = gap < enemy.band - 68 ? 0.84 : 0;
      offset = {
        x: Math.sin(angle) * side * 0.61 - Math.cos(angle) * retreat,
        y: -Math.cos(angle) * side * 0.61 - Math.sin(angle) * retreat,
      };
    }
    for (const other of [p, ...this.enemies]) {
      if (other === enemy || other.hp <= 0) continue;
      const spacing = distance(other, enemy);
      if (spacing < 46 && spacing > 0) {
        const force = (46 - spacing) / 36;
        offset.x += (enemy.x - other.x) / spacing * force;
        offset.y += (enemy.y - other.y) / spacing * force;
      }
    }
    this.move(enemy, offset.x * enemy.speed * dt, offset.y * enemy.speed * dt);
    const inRange = gap < gear.range * 0.91;
    if (enemy.gear === 'rail' || enemy.gear === 'lob') {
      enemy.cooldown -= dt;
      if (enemy.cooldown <= 0 && inRange && (clear || enemy.gear === 'lob')) {
        enemy.windup = enemy.gear === 'rail' ? 0.46 : 0.37;
        this.emit('warning', enemy);
      }
    } else {
      this.weapons(enemy, dt, clear && inRange, false);
    }
  }

  damageCover(box, amount, point) {
    box.hp = Math.max(0, box.hp - amount);
    this.emit(box.hp === 0 ? 'break' : 'cover', point);
  }

  damageUnit(body, amount, friendly) {
    if (body.hp <= 0 || (!friendly && body.dash > 0)) return;
    if (!friendly) {
      const absorbed = Math.min(body.armor, amount * 0.72);
      body.armor -= absorbed;
      amount -= absorbed;
    }
    body.hp = Math.max(0, body.hp - amount);
    body.hurt = 0.18;
    this.emit(friendly ? 'hit' : 'damage', body, { amount: Math.round(amount) });
    this.hitstop = Math.max(this.hitstop, body.hp === 0 ? T.hitstop * 1.65 : T.hitstop);
    if (body.hp > 0) return;
    this.emit('down', body, { friendly });
    if (friendly) {
      this.score += 100 + this.level * 25;
      this.kills++;
      const kind = body.role === 'breach' ? 'scatter' : (this.kills % 2 ? 'armor' : 'med');
      this.drops.push({ x: body.x, y: body.y, kind, age: 0 });
    }
  }

  updateBullets(dt) {
    this.bullets = this.bullets.filter(bullet => {
      const next = { x: bullet.x + bullet.vx * dt, y: bullet.y + bullet.vy * dt };
      let time = Infinity;
      let impact = null;
      let cover = false;
      for (const box of this.cover) {
        if (box.hp <= 0) continue;
        const entry = segmentBox(bullet, next, box);
        if (entry < time) {
          time = entry;
          impact = box;
          cover = true;
        }
      }
      for (const actor of bullet.friendly ? this.enemies : [this.player]) {
        if (actor.hp <= 0 || actor.dash > 0) continue;
        const entry = segmentCircle(bullet, next, actor);
        if (entry < time) {
          time = entry;
          impact = actor;
          cover = false;
        }
      }
      if (impact) {
        if (cover) this.damageCover(impact, bullet.damage, {
          x: bullet.x + (next.x - bullet.x) * time, y: bullet.y + (next.y - bullet.y) * time,
        });
        else this.damageUnit(impact, bullet.damage, bullet.friendly);
        return false;
      }
      bullet.x = next.x;
      bullet.y = next.y;
      bullet.life -= dt;
      return bullet.life > 0 && next.x > FIELD.left && next.x < FIELD.right && next.y > FIELD.top && next.y < FIELD.bottom;
    });
  }

  updateGrenades(dt) {
    this.grenades = this.grenades.filter(grenade => {
      grenade.age += dt;
      if (grenade.age < grenade.fuse) return true;
      this.emit('blast', grenade, { friendly: grenade.friendly });
      for (const box of this.cover) {
        if (box.hp > 0 && distance(grenade, box) < T.grenadeRadius + Math.min(box.w, box.h) / 2) this.damageCover(box, 94, box);
      }
      for (const actor of grenade.friendly ? this.enemies : [this.player]) {
        const gap = distance(grenade, actor);
        if (gap >= T.grenadeRadius) continue;
        const strength = 1 - gap / T.grenadeRadius * 0.71;
        this.damageUnit(actor, (grenade.friendly ? T.grenadeDamage : 35) * strength, grenade.friendly);
      }
      return false;
    });
  }

  updateDrops(dt) {
    const p = this.player;
    this.drops = this.drops.filter(drop => {
      drop.age += dt;
      if (drop.age > 18) return false;
      if (distance(p, drop) > 33 || drop.age < 0.23) return true;
      if (drop.kind === 'armor') p.armor = Math.min(T.armor, p.armor + 30);
      else if (drop.kind === 'med') p.hp = Math.min(T.health, p.hp + 36);
      else {
        p.gear = 'scatter';
        p.burst = 0;
      }
      this.emit('pickup', drop, { type: drop.kind });
      return false;
    });
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      return;
    }
    this.time += dt;
    this.intro = Math.max(0, this.intro - dt);
    const p = this.player;
    for (const body of [p, ...this.enemies]) {
      body.flash = Math.max(0, body.flash - dt);
      body.hurt = Math.max(0, body.hurt - dt);
    }
    if (p.hp <= 0 || this.enemies.every(enemy => enemy.hp <= 0)) {
      this.deadDelay += dt;
      if (p.hp > 0) {
        this.move(p, this.input.x * T.playerSpeed * dt, this.input.y * T.playerSpeed * dt);
        this.updateDrops(dt);
      }
      if (this.deadDelay > (p.hp > 0 ? 1.35 : 0.46)) {
        this.phase = p.hp > 0 ? 'victory' : 'gameover';
        this.emit(this.phase, p);
      }
      return;
    }
    const magnitude = Math.max(1, Math.hypot(this.input.x, this.input.y));
    const { dash } = p;
    const speed = dash > 0 ? T.dashSpeed : T.playerSpeed;
    const dx = dash > 0 ? p.dx : this.input.x / magnitude;
    const dy = dash > 0 ? p.dy : this.input.y / magnitude;
    this.move(p, dx * speed * dt, dy * speed * dt);
    p.dash = Math.max(0, p.dash - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.grenadeTimer = Math.max(0, p.grenadeTimer - dt);
    const target = this.target();
    if (target && distance(p, target) > 0.1) p.angle = heading(p, target);
    else if (dx || dy) p.angle = Math.atan2(dy, dx);
    const auto = this.mode === 'lock' && target && !this.blocked(p, target) && distance(p, target) < GEAR[p.gear].range * 0.98;
    this.weapons(p, dt, dash === 0 && (this.input.fire || auto) && this.intro < 0.85, true);
    for (const enemy of this.enemies) if (enemy.hp > 0) this.updateEnemy(enemy, dt);
    this.updateBullets(dt);
    this.updateGrenades(dt);
    this.updateDrops(dt);
  }

  takeEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const fresh = () => { const arena = new Game(() => 0.5); arena.action('start'); return arena; };
  const result = {};
  function check(name, detail, verify) {
    try {
      result[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      result[name] = { pass: false, detail: String(error) };
    }
  }

  check('stateTransitions', 'Start, pause, resume and restart preserve the expected session state.', () => {
    const arena = new Game();
    const title = arena.phase === 'title';
    arena.action('start');
    arena.action('pause');
    arena.update(0.1);
    const frozen = arena.phase === 'paused' && arena.time === 0;
    arena.action('resume');
    arena.update(0.02);
    const resumed = arena.time > 0;
    arena.action('restart');
    return title && frozen && resumed && arena.phase === 'playing' && arena.time === 0;
  });
  check('coverCollision', 'Solid cover stops movement and intercepts a swept shot before it reaches an opponent.', () => {
    const arena = fresh();
    const p = arena.player, box = arena.cover[0], enemy = arena.enemies[0];
    p.x = box.x - box.w / 2 - p.r - 1;
    p.y = enemy.y = box.y;
    enemy.x = box.x + 105;
    const origin = p.x;
    arena.move(p, 9, 0);
    const hp = enemy.hp;
    arena.fire(p, true);
    arena.updateBullets(0.2);
    return p.x === origin && box.hp < T.coverHealth && enemy.hp === hp;
  });
  check('weaponsAndCover', 'Burst rifle emits three rounds, scattergun emits pellets and depleted cover opens the lane.', () => {
    const arena = fresh();
    const p = arena.player, box = arena.cover[0];
    arena.weapons(p, 0.01, true, true);
    arena.weapons(p, 0.09, false, true);
    arena.weapons(p, 0.09, false, true);
    const burst = arena.bullets.length;
    arena.action('swap');
    arena.fire(p, true);
    const from = { x: box.x - 100, y: box.y }, to = { x: box.x + 100, y: box.y };
    const blocked = arena.blocked(from, to);
    arena.damageCover(box, box.hp, box);
    return burst === 3 && arena.bullets.length === 10 && blocked && !arena.blocked(from, to);
  });
  check('dashAndArmor', 'Dash ignores damage while active, then armor absorbs most of an incoming hit.', () => {
    const arena = fresh();
    const p = arena.player;
    arena.action('move', { x: 1, y: 0 });
    arena.action('dash');
    const start = p.x;
    arena.update(0.02);
    arena.damageUnit(p, 20, false);
    const dodged = p.x > start && p.hp === T.health;
    p.dash = 0;
    arena.damageUnit(p, 20, false);
    return dodged && p.hp > 80 && p.hp < 100 && p.armor < T.armor && !arena.action('dash');
  });
  check('grenadeAndPickup', 'A cooked grenade knocks out a scout, earns score and leaves collectible armor.', () => {
    const arena = fresh();
    const scout = arena.enemies[0];
    arena.player.armor = 0;
    arena.lob(scout, TAU, 0, true);
    arena.updateGrenades(1);
    const hit = scout.hp === 0 && arena.score > 0 && arena.drops.length === 1;
    Object.assign(arena.player, { x: scout.x, y: scout.y });
    arena.updateDrops(0.25);
    return hit && arena.player.armor === 30 && arena.drops.length === 0;
  });
  check('campaignProgression', 'Every stage loads a squad, awards victory and advances through the final wave.', () => {
    const arena = fresh();
    for (let level = 0; level < STAGES.length; level++) {
      if (arena.level !== level || arena.enemies.length !== STAGES[level].squad.length) return false;
      if (arena.enemies.some(enemy => arena.blocked(enemy, enemy, enemy.r))) return false;
      for (const enemy of arena.enemies) arena.damageUnit(enemy, enemy.hp, true);
      arena.hitstop = 0;
      arena.update(1.4);
      if (arena.phase !== 'victory') return false;
      if (arena.action('next_level') !== (level + 1 < STAGES.length)) return false;
    }
    return arena.level === 9 && arena.phase === 'victory';
  });
  check('defeatAndRecovery', 'Depleted health shows defeat and restart restores the selected starting stage.', () => {
    const arena = new Game();
    arena.configure(3, 'manual');
    arena.action('start');
    arena.damageUnit(arena.player, 200, false);
    arena.hitstop = 0;
    arena.update(0.5);
    const defeated = arena.phase === 'gameover';
    arena.action('restart');
    return defeated && arena.phase === 'playing' && arena.level === 3 && arena.player.hp === 100 && arena.mode === 'manual';
  });
  return result;
}
