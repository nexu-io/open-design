import {
  FIELD, RULES, CLASSES, ENEMIES, ZONES, MODES, MODULES, RESEARCH, clamp, dailySetup, seededRandom,
} from './config.js';

const { width, height, margin } = FIELD;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const capResearch = 5;
const integer = (value, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(value) ? clamp(value, 0, max) : 0;

export function makeProfile(saved = {}) {
  const profile = {
    marks: integer(saved?.marks), unlocked: Math.max(1, integer(saved?.unlocked, ZONES.length)),
    research: {}, records: {}, missions: {}, contract: { date: '', kills: 0, paid: false },
  };
  for (const item of RESEARCH) profile.research[item.id] = integer(saved?.research?.[item.id], capResearch);
  for (const [name, record] of Object.entries(saved?.records ?? {}).sort().slice(-160)) {
    if (!/^(expedition|endless|daily)(:[\d-]+){2}$/.test(name)) continue;
    profile.records[name] = { time: integer(record?.time), score: integer(record?.score) };
  }
  for (const zone of ZONES) if (saved?.missions?.[zone.name] === true) profile.missions[zone.name] = true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(saved?.contract?.date)) {
    profile.contract = { date: saved.contract.date, kills: integer(saved.contract.kills), paid: saved.contract.paid === true };
  }
  return profile;
}

export function researchCost(item, profile) {
  const rank = profile.research[item.id];
  return rank >= capResearch ? null : item.cost + rank * 8;
}

export function purchaseResearch(id, profile) {
  const item = RESEARCH.find(entry => entry.id === id);
  if (!item) return false;
  const cost = researchCost(item, profile);
  if (cost === null || profile.marks < cost) return false;
  profile.marks -= cost;
  profile.research[id]++;
  return true;
}

export function recordId(mode, zone, threat, day) {
  return mode === 'daily' ? `daily:${day}:${threat}` : `${mode}:${zone}:${threat}`;
}

export class Game {
  constructor(profile = makeProfile(), random = Math.random) {
    this.profile = profile;
    this.randomSource = random;
    this.phase = 'title';
    this.tick = 0;
    this.events = [];
    this.options = { mode: 'expedition', zone: 0, classIndex: 0, threat: 0 };
  }

  start(options = this.options, daily = dailySetup()) {
    const mode = MODES.some(item => item.id === options.mode) ? options.mode : 'expedition';
    const zone = mode === 'daily' ? daily.zone : integer(options.zone, this.profile.unlocked - 1);
    const classIndex = mode === 'daily' ? daily.classIndex : integer(options.classIndex, CLASSES.length - 1);
    const threat = mode === 'daily' ? daily.threat : integer(options.threat, RULES.threatScale.length - 1);
    this.options = { mode, zone, classIndex, threat };
    this.zone = ZONES[zone];
    this.kit = CLASSES[classIndex];
    this.threat = RULES.threatScale[threat];
    this.day = daily.date;
    this.random = mode === 'daily' ? seededRandom(daily.seed + 377) : this.randomSource;
    this.limit = mode === 'endless' ? Infinity : mode === 'daily' ? 75 : this.zone.seconds;
    const research = mode === 'daily' ? makeProfile().research : this.profile.research;
    const maxHp = this.kit.hp + research.vitality * 12;
    this.player = {
      x: width / 2, y: height / 2, hp: maxHp, maxHp, speed: this.kit.speed * (1 + research.swiftness * 0.05),
      damage: this.kit.damage * (1 + research.power * 0.08), interval: this.kit.interval, pierce: this.kit.pierce,
      facing: -Math.PI / 2, aim: -Math.PI / 2, dashLeft: 0, dashCharge: 0, dashCycle: RULES.dashCooldown,
      dashX: 0, dashY: 0, invulnerable: 0, pickup: RULES.pickupRadius, fireLeft: 0.22,
    };
    Object.assign(this, {
      phase: 'playing', time: 0, tick: 0, score: 0, kills: 0, rank: 1, essence: 0, combo: 0, bestCombo: 0,
      comboLeft: 0, spawnTimer: 0.32, spawnCount: 0, hazardTimer: this.zone.hazard ? 8 : Infinity,
      nextSentinel: Number.isFinite(this.limit) ? this.limit - 15 : 26,
      enemies: [], shots: [], bolts: [], drops: [], hazards: [], owned: {}, choices: [],
      orbitAngle: 0, novaTimer: 5, events: [], payout: 0, missionPaid: false, contractPaid: false,
    });
    this.emit('start', this.player);
  }

  emit(type, point = this.player, extra = {}) {
    this.events.push({ type, x: point.x, y: point.y, ...extra });
  }

  takeEvents() {
    return this.events.splice(0);
  }

  dash(x, y) {
    const p = this.player;
    if (this.phase !== 'playing' || p.dashCharge > 0) return false;
    const length = Math.hypot(x, y);
    p.dashX = length ? x / length : Math.cos(p.facing);
    p.dashY = length ? y / length : Math.sin(p.facing);
    p.facing = Math.atan2(p.dashY, p.dashX);
    p.dashLeft = RULES.dashDuration;
    p.dashCharge = p.dashCycle;
    p.invulnerable = Math.max(p.invulnerable, RULES.dashDuration + 0.08);
    this.emit('dash');
    return true;
  }

  spawn(kind) {
    const def = ENEMIES[kind];
    const edge = Math.floor(this.random() * 4);
    const along = this.random();
    const x = edge < 2 ? (edge === 0 ? 25 : width - 25) : 65 + along * (width - 130);
    const y = edge >= 2 ? (edge === 2 ? 25 : height - 25) : 65 + along * (height - 130);
    const hp = def.hp * (1 + this.options.zone * 0.045) * Math.sqrt(this.threat);
    this.enemies.push({
      kind, def, x, y, hp, maxHp: hp, angle: 0, stride: this.random() * 7,
      hit: 0, orbitHit: 0, cast: def.cast ? 0.9 + this.random() * 2 : 0,
    });
    this.emit(kind === 'sentinel' ? 'sentinel' : 'spawn', { x, y }, { color: def.glow });
  }

  pressure(dt) {
    if (this.time >= this.nextSentinel) {
      this.spawn('sentinel');
      this.nextSentinel += Number.isFinite(this.limit) ? Infinity : 34;
    }
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      const count = (this.zone.pack ?? 2) + Math.min(4, Math.floor(this.time / 18));
      for (let i = 0; i < count && this.enemies.length < RULES.enemyLimit; i++) {
        const kind = this.spawnCount < 8 ? 'thrall' : this.zone.pattern[this.spawnCount % this.zone.pattern.length];
        this.spawnCount++;
        this.spawn(kind);
      }
      this.spawnTimer += Math.max(0.32, this.zone.pace / (this.threat * (1 + this.time * 0.012)));
    }
    this.hazardTimer -= dt;
    if (this.hazardTimer <= 0) {
      const { x, y } = this.player;
      this.hazards.push({ x, y, size: 81, life: 2.2 });
      this.emit('warning', { x, y });
      this.hazardTimer = this.zone.hazard;
    }
  }

  fire() {
    const p = this.player;
    let nearest = null;
    let closest = this.kit.range ** 2;
    for (const enemy of this.enemies) {
      const d = (enemy.x - p.x) ** 2 + (enemy.y - p.y) ** 2;
      if (d < closest) {
        nearest = enemy;
        closest = d;
      }
    }
    if (!nearest) return;
    const angle = Math.atan2(nearest.y - p.y, nearest.x - p.x);
    p.aim = angle;
    const angles = this.kit.id === 'hexer' ? [angle - 0.18, angle, angle + 0.18] : [angle];
    for (const a of angles) {
      this.shots.push({
        x: p.x + Math.cos(a) * 19, y: p.y + Math.sin(a) * 19, vx: Math.cos(a) * 870, vy: Math.sin(a) * 870,
        life: (this.kit.range + 44) / 870, damage: p.damage, pierce: p.pierce, hit: [],
      });
    }
    p.fireLeft = p.interval;
    this.emit('fire', p, { angle, color: this.kit.color, kit: this.kit.id });
  }

  hurtPlayer(amount) {
    if (this.player.invulnerable > 0 || this.player.hp <= 0) return;
    this.player.hp = Math.max(0, this.player.hp - amount * this.threat);
    this.player.invulnerable = 0.64;
    this.emit('hurt');
  }

  hurtEnemy(enemy, amount) {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    enemy.hit = 0.13;
    this.emit('hit', enemy, { amount: Math.round(amount), color: enemy.def.glow });
    if (enemy.hp > 0) return;
    this.kills++;
    this.combo++;
    this.comboLeft = RULES.comboWindow;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = (enemy.kind === 'sentinel' ? 320 : 40) + Math.min(12, this.combo - 1) * 5;
    this.score += points;
    this.drops.push({
      x: enemy.x, y: enemy.y, value: enemy.def.essence, heal: (this.kills % 17 === 0), life: 35,
    });
    this.emit('kill', enemy, { points, combo: this.combo, color: enemy.def.glow, large: enemy.kind === 'sentinel' });
  }

  moveEnemies(dt) {
    const p = this.player;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const { def } = enemy;
      const d = distance(enemy, p);
      enemy.angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
      enemy.hit -= dt;
      enemy.orbitHit -= dt;
      enemy.cast -= dt;
      const caster = !!def.cast;
      const winding = caster && enemy.cast < 0.46 && d < 425;
      if (!winding && (!caster || d > (enemy.kind === 'sentinel' ? 128 : 228))) {
        const pace = def.speed * Math.sqrt(this.threat) * (enemy.hit > 0 ? 0.42 : 1);
        enemy.x += Math.cos(enemy.angle) * pace * dt;
        enemy.y += Math.sin(enemy.angle) * pace * dt;
        enemy.stride += pace * dt * 0.09;
      }
      if (caster && enemy.cast <= 0 && d < 425) {
        const spread = enemy.kind === 'sentinel' ? [-0.23, 0, 0.23] : [0];
        for (const offset of spread) {
          const angle = enemy.angle + offset;
          this.bolts.push({ x: enemy.x, y: enemy.y, vx: Math.cos(angle) * 226, vy: Math.sin(angle) * 226, life: 2.5, damage: def.damage });
        }
        enemy.cast = def.cast;
        this.emit('cast', enemy, { color: def.glow });
      }
      if (d < def.size + 13) this.hurtPlayer(def.damage);
    }
    // A little separation keeps grouped enemies readable without changing their path.
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const gap = (a.def.size + b.def.size) * 0.72;
        const d2 = dx * dx + dy * dy;
        if (d2 >= gap * gap || d2 < 0.001) continue;
        const scale = (gap / Math.sqrt(d2) - 1) * Math.min(0.5, dt * 12);
        a.x -= dx * scale;
        a.y -= dy * scale;
        b.x += dx * scale;
        b.y += dy * scale;
      }
    }
  }

  moveProjectiles(dt) {
    for (const shot of this.shots) {
      const fromX = shot.x;
      const fromY = shot.y;
      const dx = shot.vx * dt;
      const dy = shot.vy * dt;
      shot.x += dx;
      shot.y += dy;
      shot.life -= dt;
      const impacts = [];
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || shot.hit.includes(enemy)) continue;
        const t = clamp(((enemy.x - fromX) * dx + (enemy.y - fromY) * dy) / (dx * dx + dy * dy), 0, 1);
        if (Math.hypot(enemy.x - fromX - t * dx, enemy.y - fromY - t * dy) < enemy.def.size + 4) impacts.push({ enemy, t });
      }
      impacts.sort((a, b) => a.t - b.t);
      for (const { enemy } of impacts) {
        this.hurtEnemy(enemy, shot.damage);
        shot.hit.push(enemy);
        if (--shot.pierce < 0) {
          shot.life = 0;
          break;
        }
      }
    }
    for (const bolt of this.bolts) {
      bolt.x += bolt.vx * dt;
      bolt.y += bolt.vy * dt;
      bolt.life -= dt;
      if (distance(bolt, this.player) < 18) {
        this.hurtPlayer(bolt.damage);
        bolt.life = 0;
      }
    }
    this.shots = this.shots.filter(shot => shot.life > 0);
    this.bolts = this.bolts.filter(bolt => bolt.life > 0);
  }

  getOrbit() {
    const p = this.player;
    const blades = [];
    const count = this.owned.orbit ? Math.min(5, this.owned.orbit + 1) : 0;
    for (let i = 0; i < count; i++) {
      const angle = this.orbitAngle + i * Math.PI * 2 / count;
      blades.push({ x: p.x + Math.cos(angle) * 69, y: p.y + Math.sin(angle) * 69, angle });
    }
    return blades;
  }

  useModules(dt) {
    this.orbitAngle += dt * 2.8;
    const blades = this.getOrbit();
    if (blades.length) {
      for (const enemy of this.enemies) {
        if (enemy.orbitHit <= 0 && blades.some(blade => distance(enemy, blade) < enemy.def.size + 12)) {
          this.hurtEnemy(enemy, 18 + this.owned.orbit * 9);
          enemy.orbitHit = 0.4;
        }
      }
    }
    if (this.owned.nova && (this.novaTimer -= dt) <= 0) {
      const size = 123 + this.owned.nova * 19;
      for (const enemy of this.enemies) {
        if (distance(enemy, this.player) <= size) this.hurtEnemy(enemy, 26 + this.owned.nova * 17);
      }
      this.emit('nova', this.player, { size });
      this.novaTimer = 5;
    }
  }

  collect(dt) {
    const p = this.player;
    for (const drop of this.drops) {
      drop.life -= dt;
      const d = distance(drop, p);
      if (d < 20) {
        this.essence += drop.value;
        if (drop.heal) p.hp = Math.min(p.maxHp, p.hp + 12);
        drop.life = 0;
        this.emit('collect', drop);
      } else if (d < p.pickup) {
        const pull = Math.min(d, (190 + (p.pickup - d) * 3) * dt) / d;
        drop.x += (p.x - drop.x) * pull;
        drop.y += (p.y - drop.y) * pull;
      }
    }
    this.drops = this.drops.filter(drop => drop.life > 0);
  }

  get upgradeCost() {
    return RULES.firstUpgrade + (this.rank - 1) * 4;
  }

  offerUpgrade() {
    this.essence -= this.upgradeCost;
    this.rank++;
    const pool = MODULES.slice();
    this.choices = Array.from({ length: 3 }, () => pool.splice(Math.floor(this.random() * pool.length), 1)[0]);
    this.phase = 'upgrade';
    this.emit('upgrade');
  }

  upgrade(id) {
    if (this.phase !== 'upgrade' || !this.choices.some(item => item.id === id)) return false;
    const p = this.player;
    this.owned[id] = (this.owned[id] ?? 0) + 1;
    if (id === 'fang') {
      p.damage *= 1.35;
      p.pierce++;
    } else if (id === 'clock') {
      p.interval = Math.max(0.1, p.interval * 0.78);
    } else if (id === 'magnet') {
      p.pickup += 42;
      p.hp = Math.min(p.maxHp, p.hp + 18);
    } else if (id === 'stride') {
      p.speed *= 1.13;
      p.dashCycle = Math.max(0.55, p.dashCycle * 0.82);
    }
    this.choices = [];
    this.phase = 'playing';
    this.emit('equip');
    return true;
  }

  finish(won) {
    if (this.phase !== 'playing') return;
    this.phase = won ? 'victory' : 'gameover';
    const { mode, zone, threat } = this.options;
    const p = this.profile;
    const id = recordId(mode, zone, threat, this.day);
    const record = p.records[id] ?? { time: 0, score: 0 };
    record.time = Math.max(record.time, Math.floor(this.time));
    record.score = Math.max(record.score, this.score);
    p.records[id] = record;
    this.payout = Math.floor(this.kills / 9) + (won ? 9 + threat * 4 : 0);
    if (mode === 'expedition' && won) p.unlocked = Math.min(ZONES.length, Math.max(p.unlocked, zone + 2));
    if (mode === 'expedition' && this.kills >= this.zone.goal && !p.missions[this.zone.name]) {
      p.missions[this.zone.name] = true;
      this.payout += 12;
      this.missionPaid = true;
    }
    if (mode === 'daily') {
      if (p.contract.date !== this.day) p.contract = { date: this.day, kills: 0, paid: false };
      p.contract.kills += this.kills;
      if (p.contract.kills >= 70 && !p.contract.paid) {
        p.contract.paid = true;
        this.payout += 20;
        this.contractPaid = true;
      }
    }
    p.marks += this.payout;
    this.emit(won ? 'victory' : 'loss');
  }

  step(dt, input = {}) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.time += dt;
    const p = this.player;
    const { x = 0, y = 0 } = input;
    const magnitude = Math.max(1, Math.hypot(x, y));
    p.invulnerable -= dt;
    p.dashCharge = Math.max(0, p.dashCharge - dt);
    if (p.dashLeft > 0) {
      p.dashLeft -= dt;
      p.x += p.dashX * RULES.dashSpeed * dt;
      p.y += p.dashY * RULES.dashSpeed * dt;
    } else {
      p.x += x / magnitude * p.speed * dt;
      p.y += y / magnitude * p.speed * dt;
      if (x || y) p.facing = Math.atan2(y, x);
    }
    p.x = clamp(p.x, margin, width - margin);
    p.y = clamp(p.y, margin, height - margin);
    if ((this.comboLeft -= dt) <= 0) this.combo = 0;
    this.pressure(dt);
    p.fireLeft -= dt;
    if (p.fireLeft <= 0) this.fire();
    this.moveEnemies(dt);
    this.moveProjectiles(dt);
    this.useModules(dt);
    for (const hazard of this.hazards) {
      if (hazard.life > 0.55 && hazard.life - dt <= 0.55) {
        if (distance(hazard, p) < hazard.size) this.hurtPlayer(28);
        this.emit('blast', hazard, { size: hazard.size });
      }
      hazard.life -= dt;
    }
    this.hazards = this.hazards.filter(hazard => hazard.life > 0);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    this.collect(dt);
    if (p.hp <= 0) this.finish(false);
    else if (this.time >= this.limit) this.finish(true);
    else if (this.essence >= this.upgradeCost) this.offerUpgrade();
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  }
  const fresh = (options, profile = makeProfile(), daily) => {
    const game = new Game(profile, seededRandom(42));
    game.start(options, daily);
    return game;
  };
  check('movement', 'Diagonal movement is normalized and stays inside the arena.', () => {
    const game = fresh();
    const start = { ...game.player };
    game.step(0.03, { x: 1, y: 1 });
    const moved = distance(start, game.player);
    game.player.x = margin;
    game.step(0.03, { x: -1, y: 0 });
    return Math.abs(moved - start.speed * 0.03) < 0.001 && game.player.x === margin;
  });
  check('dash', 'A dash protects the player and cannot be repeated during cooldown.', () => {
    const game = fresh();
    const first = game.dash(1, 0);
    game.hurtPlayer(25);
    return first && !game.dash(1, 0) && game.player.hp === game.player.maxHp;
  });
  check('combat', 'Auto-fire kills in range, adds score and drops essence.', () => {
    const game = fresh();
    game.spawn('thrall');
    Object.assign(game.enemies[0], { x: game.player.x + 82, y: game.player.y });
    game.fire();
    for (let i = 0; i < 5; i++) game.moveProjectiles(0.02);
    return game.kills === 1 && game.score > 0 && game.drops.length === 1;
  });
  check('modules', 'Essence pauses the run with three unique choices and a pick resumes it.', () => {
    const game = fresh();
    game.essence = game.upgradeCost;
    game.step(0.02);
    const choices = game.choices.map(item => item.id);
    const tick = game.tick;
    if (game.phase !== 'upgrade' || new Set(choices).size !== 3) return false;
    game.step(0.02);
    return game.tick === tick && game.upgrade(choices[0]) && game.phase === 'playing' && game.owned[choices[0]] === 1;
  });
  check('progression', 'Surviving unlocks the next gate and awards a mission once.', () => {
    const game = fresh();
    game.kills = game.zone.goal;
    game.time = game.limit - 0.01;
    game.step(0.02);
    const awarded = game.payout;
    game.finish(true);
    return game.phase === 'victory' && game.profile.unlocked === 2 && game.missionPaid && game.profile.marks === awarded;
  });
  check('daily', 'Daily runs use a fixed loadout, and the daily contract pays once.', () => {
    const day = dailySetup('2026-12-09');
    const profile = makeProfile({ research: { vitality: 5 } });
    const first = fresh({ mode: 'daily' }, profile, day);
    const second = fresh({ mode: 'daily' }, profile, day);
    if (first.random() !== second.random() || first.player.hp !== first.kit.hp) return false;
    first.kills = 70;
    first.finish(false);
    second.finish(false);
    return first.contractPaid && !second.contractPaid && profile.contract.kills === 70;
  });
  check('research', 'Research spends marks once and affects the next expedition.', () => {
    const profile = makeProfile({ marks: 12 });
    return purchaseResearch('vitality', profile) && !purchaseResearch('vitality', profile)
      && fresh(undefined, profile).player.maxHp === CLASSES[0].hp + 12;
  });
  return results;
}
