import { FIELD, HERO, FOES, MODES, ROOMS, SKILLS } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);

function intersectsWall(a, b, wall, padding = 0) {
  const left = wall.x - padding;
  const right = wall.x + wall.w + padding;
  const top = wall.y - padding;
  const bottom = wall.y + wall.h + padding;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if ((!dx && (a.x < left || a.x > right)) || (!dy && (a.y < top || a.y > bottom))) return false;
  const tx = dx ? [(left - a.x) / dx, (right - a.x) / dx] : [-Infinity, Infinity];
  const ty = dy ? [(top - a.y) / dy, (bottom - a.y) / dy] : [-Infinity, Infinity];
  return Math.max(0, Math.min(...tx), Math.min(...ty)) <= Math.min(1, Math.max(...tx), Math.max(...ty));
}

function segmentHit(from, to, center, radius) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((center.x - from.x) * dx + (center.y - from.y) * dy) / length, 0, 1) : 0;
  return Math.hypot(from.x + t * dx - center.x, from.y + t * dy - center.y) <= radius;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.state = 'title';
    this.startRoom = 1;
    this.mode = 'pilgrimage';
    this.level = 1;
    this.score = 0;
    this.kills = 0;
    this.elapsed = 0;
    this.bestCombo = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.events = [];
    this.skills = {};
    this.draft = [];
    this.selectedSkill = null;
    this.cleared = false;
    this.loadRoom(HERO.hp);
  }

  loadRoom(hp) {
    const room = ROOMS[this.level - 1];
    this.player = { x: 225, y: 614, r: HERO.radius, hp, angle: -Math.PI / 2, moving: false, cooldown: 0.18, invulnerable: 0 };
    this.walls = room.walls.map(([x, y, w, h]) => ({ x, y, w, h }));
    this.enemies = room.foes.map(([type, x, y], id) => {
      const { hp: baseHp, radius: r } = FOES[type];
      const maxHp = Math.round(baseHp * (1 + (this.level - 1) * 0.092) * MODES[this.mode].health);
      return { id, type, x, y, r, hp: maxHp, maxHp, cooldown: 0.85 + id * 0.24,
        angle: Math.PI / 2, windup: 0, charge: 0, flash: 0, burn: 0, burnTick: 0, attack: 0, routeTimer: 0, waypoint: null };
    });
    this.arrows = [];
    this.bolts = [];
    this.input = { x: 0, y: 0 };
    this.roomTime = 0;
  }

  start() {
    this.state = 'playing';
    this.level = this.startRoom;
    this.score = this.kills = this.elapsed = this.bestCombo = this.combo = this.comboTime = 0;
    this.skills = {};
    // Later entry points receive a small starter kit for the steeper rooms.
    if (this.level >= 4) Object.assign(this.skills, { multishot: 1, haste: 1 });
    if (this.level >= 7) Object.assign(this.skills, { blaze: 1, ricochet: 1 });
    this.cleared = false;
    this.draft = [];
    this.selectedSkill = null;
    this.events.length = 0;
    this.loadRoom(HERO.hp);
    this.emit('room', this.player);
  }

  action(command) {
    const { type, x, y, skill, room, mode } = typeof command === 'string' ? { type: command } : command ?? {};
    switch (type) {
      case 'stage':
        if (this.state !== 'title' || ![1, 4, 7].includes(room)) return false;
        this.startRoom = room;
        return true;
      case 'mode':
        if (this.state !== 'title' || !Object.hasOwn(MODES, mode)) return false;
        this.mode = mode;
        return true;
      case 'start':
        if (this.state !== 'title') return false;
        this.start();
        return true;
      case 'restart':
        this.start();
        return true;
      case 'title':
        this.state = 'title';
        this.level = this.startRoom;
        this.events.length = 0;
        this.loadRoom(HERO.hp);
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.input = { x: 0, y: 0 };
        this.player.moving = false;
        this.state = 'paused';
        return true;
      case 'resume':
        if (this.state !== 'paused' || this.cleared) return false;
        this.state = 'playing';
        return true;
      case 'move': {
        if (this.state !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
        const magnitude = Math.hypot(x, y);
        if (!Number.isFinite(magnitude)) return false;
        this.input = magnitude < 0.07 ? { x: 0, y: 0 } : { x: x / Math.max(1, magnitude), y: y / Math.max(1, magnitude) };
        return true;
      }
      case 'stop':
      case 'release':
        this.input = { x: 0, y: 0 };
        return true;
      case 'skill':
        if (!this.cleared || this.state !== 'paused' || !this.draft.includes(skill)) return false;
        this.selectedSkill = skill;
        return true;
      case 'next_level':
        if (!this.cleared || this.state !== 'paused') return false;
        this.advance();
        return true;
      default:
        return false;
    }
  }

  getStats() {
    return {
      score: this.score, level: this.level, hp: this.player.hp, maxHp: HERO.hp, kills: this.kills,
      enemies: this.enemies.length, time: Math.floor(this.elapsed), combo: this.bestCombo,
      roomsCleared: this.state === 'title' ? 0 : this.level - this.startRoom + Number(this.cleared),
      upgrades: Object.values(this.skills).reduce((sum, rank) => sum + rank, 0),
    };
  }

  emit(type, point, extra = {}) {
    this.events.push({ type, x: point.x, y: point.y, ...extra });
  }

  advance() {
    const skill = this.selectedSkill ?? this.draft[0];
    this.skills[skill] = (this.skills[skill] ?? 0) + 1;
    this.level++;
    this.cleared = false;
    this.draft = [];
    this.selectedSkill = null;
    this.loadRoom(Math.min(HERO.hp, this.player.hp + MODES[this.mode].heal));
    this.state = 'playing';
    this.emit('room', this.player);
  }

  clearRoom() {
    this.cleared = true;
    this.score += this.level * 100 + Math.max(0, 250 - Math.floor(this.roomTime * 7));
    this.arrows.length = this.bolts.length = 0;
    this.input = { x: 0, y: 0 };
    this.player.moving = false;
    this.emit('clear', this.player);
    if (this.level === ROOMS.length) {
      this.state = 'victory';
      this.emit('victory', this.player);
      return;
    }
    const available = Object.keys(SKILLS).filter(skill => (this.skills[skill] ?? 0) < SKILLS[skill].max);
    this.draft = [];
    while (this.draft.length < 3 && available.length) {
      this.draft.push(available.splice(Math.floor(this.random() * available.length), 1)[0]);
    }
    this.state = 'paused';
  }

  blocked(a, b, padding = 0) {
    return this.walls.some(wall => intersectsWall(a, b, wall, padding));
  }

  move(unit, dx, dy) {
    const x = clamp(unit.x + dx, FIELD.left + unit.r, FIELD.right - unit.r);
    if (!this.blocked(unit, { x, y: unit.y }, unit.r)) unit.x = x;
    const y = clamp(unit.y + dy, FIELD.top + unit.r, FIELD.bottom - unit.r);
    if (!this.blocked(unit, { x: unit.x, y }, unit.r)) unit.y = y;
  }

  nearest(point, excluded = new Set()) {
    let nearest = null;
    let best = Infinity;
    for (const foe of this.enemies) {
      if (foe.hp <= 0 || excluded.has(foe.id)) continue;
      const range = distance(point, foe);
      if (range < best && !this.blocked(point, foe)) {
        best = range;
        nearest = foe;
      }
    }
    return nearest;
  }

  shoot(target) {
    const player = this.player;
    const angle = angleTo(player, target);
    const extra = this.skills.multishot ?? 0;
    const diagonal = this.skills.diagonal ?? 0;
    const offsets = Array.from({ length: extra + 1 }, (_, index) => (index - extra / 2) * 0.115);
    for (let rank = 1; rank <= diagonal; rank++) offsets.push(-0.36 * rank, 0.36 * rank);
    for (const offset of offsets) {
      this.arrows.push({
        x: player.x, y: player.y, angle: angle + offset, ttl: 1.2,
        damage: offsets.length > 1 ? HERO.damage * 0.81 : HERO.damage,
        pierce: this.skills.piercing ?? 0, bounce: this.skills.ricochet ?? 0, hit: new Set(),
      });
    }
    player.angle = angle;
    this.emit('shoot', player, { angle, blaze: this.skills.blaze ?? 0 });
  }

  updatePlayer(dt) {
    const player = this.player;
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    player.cooldown = Math.max(0, player.cooldown - dt);
    const { x, y } = this.input;
    player.moving = Boolean(x || y);
    if (player.moving) {
      player.angle = Math.atan2(y, x);
      this.move(player, x * HERO.speed * dt, y * HERO.speed * dt);
      return;
    }
    const target = this.nearest(player);
    if (!target) return;
    player.angle = angleTo(player, target);
    if (player.cooldown === 0) {
      this.shoot(target);
      player.cooldown = HERO.cadence / (1.22 ** (this.skills.haste ?? 0));
    }
  }

  hurt(damage) {
    const player = this.player;
    if (player.invulnerable > 0 || player.hp <= 0) return;
    player.hp = Math.max(0, player.hp - Math.round(damage * MODES[this.mode].damage));
    player.invulnerable = 0.67;
    this.emit('hurt', player, { amount: Math.round(damage * MODES[this.mode].damage) });
    if (player.hp === 0) {
      this.state = 'gameover';
      this.input = { x: 0, y: 0 };
      player.moving = false;
      this.emit('defeat', player);
    }
  }

  damage(foe, amount, crit = false, burn = false) {
    if (foe.hp <= 0) return;
    const dealt = Math.round(amount);
    foe.hp -= dealt;
    foe.flash = burn ? 0.07 : 0.13;
    this.emit(burn ? 'burn' : 'hit', foe, { amount: dealt, crit, foe: foe.type });
    if (foe.hp > 0) return;
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 3.2;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.kills++;
    this.score += FOES[foe.type].score + 15 * (this.combo - 1);
    this.emit('kill', foe, { foe: foe.type, combo: this.combo });
  }

  steer(foe, target, dt, speed) {
    foe.routeTimer -= dt;
    if (!this.blocked(foe, target, foe.r)) {
      foe.waypoint = null;
    } else if (foe.routeTimer <= 0) {
      foe.routeTimer = 0.25;
      let cost = Infinity;
      const offset = foe.r + 4;
      foe.waypoint = null;
      for (const wall of this.walls) {
        if (!intersectsWall(foe, target, wall, foe.r)) continue;
        for (const x of [wall.x - offset, wall.x + wall.w + offset]) {
          for (const y of [wall.y - offset, wall.y + wall.h + offset]) {
            const corner = { x, y };
            if (x < FIELD.left + foe.r || x > FIELD.right - foe.r || distance(foe, corner) < 5 || this.blocked(foe, corner, foe.r)) continue;
            const travel = distance(foe, corner) + distance(corner, target);
            if (travel < cost) {
              cost = travel;
              foe.waypoint = corner;
            }
          }
        }
      }
    }
    const goal = foe.waypoint ?? target;
    const heading = angleTo(foe, goal);
    const step = Math.min(speed * dt, distance(foe, goal));
    this.move(foe, Math.cos(heading) * step, Math.sin(heading) * step);
  }

  volley(foe, count, spread, speed, angle = foe.angle) {
    for (let index = 0; index < count; index++) {
      this.bolts.push({ x: foe.x, y: foe.y, angle: angle + (index - (count - 1) / 2) * spread,
        speed: speed * MODES[this.mode].velocity, ttl: 5, foe: foe.type, damage: FOES[foe.type].damage });
    }
    this.emit('volley', foe, { foe: foe.type });
  }

  updateFoe(foe, dt) {
    if (foe.hp <= 0) return;
    foe.flash = Math.max(0, foe.flash - dt);
    if (foe.burn > 0) {
      foe.burn -= dt;
      foe.burnTick -= dt;
      if (foe.burnTick <= 0) {
        foe.burnTick += 0.42;
        this.damage(foe, 3 + 3 * this.skills.blaze, false, true);
        if (foe.hp <= 0) return;
      }
    }
    const player = this.player;
    const range = distance(foe, player);
    const stats = FOES[foe.type];
    if (foe.charge > 0) {
      foe.charge -= dt;
      this.move(foe, Math.cos(foe.angle) * 251 * dt, Math.sin(foe.angle) * 251 * dt);
    } else if (foe.windup > 0) {
      foe.windup -= dt;
      if (foe.windup <= 0) {
        foe.attack++;
        if (foe.type === 'knight') {
          foe.charge = 0.66;
          this.emit('charge', foe);
        } else if (foe.type === 'boss') {
          if (foe.attack % 2) this.volley(foe, this.level === 10 ? 14 : 11, TAU / (this.level === 10 ? 14 : 11), 115, foe.angle);
          else this.volley(foe, 7, 0.16, 186);
        } else {
          this.volley(foe, foe.type === 'mage' && this.level >= 4 ? 3 : 1, 0.22, foe.type === 'mage' ? 145 : 107);
        }
      }
    } else {
      foe.cooldown -= dt;
      foe.angle = angleTo(foe, player);
      const attackRange = { slime: 275, mage: 340, knight: 250, boss: 480 }[foe.type];
      if (foe.cooldown <= 0 && range < attackRange && (foe.type === 'boss' || !this.blocked(foe, player))) {
        foe.windup = foe.type === 'knight' ? 0.62 : 0.43;
        const interval = { slime: 2.9, mage: 2.45, knight: 2.2, boss: 1.65 }[foe.type];
        foe.cooldown = interval - 0.045 * this.level + this.random() * 0.55;
        this.emit('warn', foe, { foe: foe.type });
      } else {
        const desired = { slime: 7, mage: 167, knight: 52, boss: 136 }[foe.type];
        if (range > desired || this.blocked(foe, player)) this.steer(foe, player, dt, stats.speed);
      }
    }
    if (distance(foe, player) < foe.r + player.r) this.hurt(stats.damage);
  }

  updateArrows(dt) {
    for (const arrow of this.arrows) {
      const next = { x: arrow.x + Math.cos(arrow.angle) * HERO.arrowSpeed * dt,
        y: arrow.y + Math.sin(arrow.angle) * HERO.arrowSpeed * dt };
      arrow.ttl -= dt;
      if (this.blocked(arrow, next) || next.x < FIELD.left || next.x > FIELD.right || next.y < FIELD.top || next.y > FIELD.bottom) {
        arrow.ttl = 0;
        this.emit('wall', arrow);
        continue;
      }
      const hit = this.enemies
        .filter(foe => foe.hp > 0 && !arrow.hit.has(foe.id) && segmentHit(arrow, next, foe, foe.r + 3))
        .sort((a, b) => distance(arrow, a) - distance(arrow, b));
      let redirected = false;
      for (const foe of hit) {
        arrow.hit.add(foe.id);
        const crit = this.random() < 0.16;
        this.damage(foe, arrow.damage * (crit ? 1.85 : 1), crit);
        if (this.skills.blaze && foe.hp > 0) {
          if (foe.burn <= 0) foe.burnTick = 0.22;
          foe.burn = 1.45;
        }
        const bounce = arrow.bounce > 0 ? this.nearest(foe, arrow.hit) : null;
        if (bounce) {
          arrow.x = foe.x;
          arrow.y = foe.y;
          arrow.angle = angleTo(foe, bounce);
          arrow.bounce--;
          arrow.ttl = 1.15;
          arrow.damage *= 0.83;
          this.emit('ricochet', foe);
          redirected = true;
          break;
        }
        if (arrow.pierce > 0) {
          arrow.pierce--;
        } else {
          arrow.ttl = 0;
          break;
        }
      }
      if (!redirected) Object.assign(arrow, next);
    }
    this.arrows = this.arrows.filter(arrow => arrow.ttl > 0);
  }

  updateBolts(dt) {
    for (const bolt of this.bolts) {
      const next = { x: bolt.x + Math.cos(bolt.angle) * bolt.speed * dt, y: bolt.y + Math.sin(bolt.angle) * bolt.speed * dt };
      bolt.ttl -= dt;
      if (this.blocked(bolt, next) || next.x < FIELD.left || next.x > FIELD.right || next.y < FIELD.top || next.y > FIELD.bottom) {
        bolt.ttl = 0;
      } else if (segmentHit(bolt, next, this.player, this.player.r + 4)) {
        this.hurt(bolt.damage);
        bolt.ttl = 0;
      }
      Object.assign(bolt, next);
    }
    this.bolts = this.bolts.filter(bolt => bolt.ttl > 0);
  }

  step(dt) {
    if (this.state !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.elapsed += dt;
    this.roomTime += dt;
    this.comboTime -= dt;
    this.updatePlayer(dt);
    this.updateArrows(dt);
    for (const foe of this.enemies) this.updateFoe(foe, dt);
    this.enemies = this.enemies.filter(foe => foe.hp > 0);
    if (this.state !== 'playing') return;
    if (!this.enemies.length) {
      this.clearRoom();
      return;
    }
    this.updateBolts(dt);
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, exercise) {
    try {
      const game = new Game(() => 0.61);
      checks[name] = { pass: Boolean(exercise(game)), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: `${detail} ${error.message}` };
    }
  }
  check('bootAndPause', 'Starts from the selected room and freezes until resumed.', game => {
    const title = game.state === 'title';
    game.action({ type: 'stage', room: 4 });
    game.action('start');
    game.action('pause');
    game.step(1 / 60);
    return title && game.level === 4 && game.elapsed === 0 && game.action('resume') && game.state === 'playing';
  });
  check('moveThenFire', 'Moving suppresses shots. Releasing fires at the nearest visible foe.', game => {
    game.start();
    game.player.cooldown = 0;
    game.action({ type: 'move', x: 1, y: 0 });
    game.step(1 / 60);
    const moved = game.player.x > 225 && !game.arrows.length;
    game.action('release');
    game.step(1 / 60);
    const target = game.nearest(game.player);
    return moved && game.arrows.length === 1 && game.arrows[0].angle === angleTo(game.player, target);
  });
  check('wallCollision', 'An obstacle blocks movement and intercepts both sides’ projectiles.', game => {
    game.startRoom = 3;
    game.start();
    Object.assign(game.player, { x: 225, y: 410 });
    game.move(game.player, 0, -12);
    game.arrows.push({ x: 225, y: 407, angle: -Math.PI / 2, ttl: 1 });
    game.bolts.push({ x: 225, y: 360, angle: Math.PI / 2, ttl: 1, speed: 480 });
    game.updateArrows(1 / 40);
    game.updateBolts(1 / 40);
    return game.player.y === 410 && !game.arrows.length && !game.bolts.length;
  });
  check('skillEffects', 'Stacked skills add arrows, bounce to a new foe and apply burn damage.', game => {
    game.start();
    game.skills = { multishot: 1, diagonal: 1, ricochet: 1, piercing: 1, blaze: 1 };
    const foe = game.enemies[0];
    foe.hp = foe.maxHp = 200;
    Object.assign(game.player, { x: foe.x, y: foe.y + 17 });
    game.shoot(foe);
    const correctVolley = game.arrows.length === 4 && game.arrows[0].pierce === 1;
    game.updateArrows(1 / 60);
    const bounced = game.events.some(event => event.type === 'ricochet');
    const hp = foe.hp;
    game.updateFoe(foe, 0.24);
    return correctVolley && bounced && foe.burn > 0 && foe.hp < hp;
  });
  check('roomRewards', 'Clearing a room presents three distinct blessings, applies one and restores health.', game => {
    game.start();
    game.player.hp = 47;
    game.enemies.length = 0;
    game.step(1 / 60);
    const skill = game.draft[0];
    return game.state === 'paused' && new Set(game.draft).size === 3 && game.action({ type: 'skill', skill }) &&
      game.action('next_level') && game.level === 2 && game.skills[skill] === 1 && game.player.hp === 71;
  });
  check('bossAndVictory', 'The last stone boss launches a radial pattern and clearing room ten wins the run.', game => {
    game.start();
    game.level = ROOMS.length;
    game.loadRoom(HERO.hp);
    const boss = game.enemies.find(foe => foe.type === 'boss');
    boss.windup = 0.01;
    game.step(1 / 60);
    const fired = game.bolts.length === 14;
    for (const foe of game.enemies) game.damage(foe, foe.hp);
    game.step(1 / 60);
    return fired && game.state === 'victory' && game.score > 0;
  });
  check('damageAndRestart', 'Damage honors brief immunity and restart resets combat, score and health.', game => {
    game.start();
    game.hurt(88);
    game.hurt(88);
    const immune = game.player.hp === 12;
    game.player.invulnerable = 0;
    game.hurt(13);
    return immune && game.state === 'gameover' && game.action('restart') &&
      game.state === 'playing' && game.player.hp === HERO.hp && game.score === 0 && !game.bolts.length;
  });
  return checks;
}
