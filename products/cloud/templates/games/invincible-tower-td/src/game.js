import { FIELD, FOES, LEVELS, MODES, TOWERS } from './config.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function makeRoute(points) {
  let length = 0;
  const segments = points.slice(1).map(([x, y], i) => {
    const [fromX, fromY] = points[i];
    const dx = x - fromX;
    const dy = y - fromY;
    const size = Math.hypot(dx, dy);
    const start = length;
    length += size;
    return { fromX, fromY, dx, dy, size, start, end: length };
  });
  return { segments, length };
}

export function pointAt(route, progress) {
  const segment = route.segments.find(part => progress <= part.end) ?? route.segments.at(-1);
  const t = Math.max(0, Math.min(1, (progress - segment.start) / segment.size));
  return { x: segment.fromX + segment.dx * t, y: segment.fromY + segment.dy * t, angle: Math.atan2(segment.dy, segment.dx) };
}

export const towerRange = (type, rank) => TOWERS[type].range + (rank - 1) * 12;
export const upgradeCost = ({ type, rank }) => Math.round(TOWERS[type].cost * (.83 + (rank - 1) * .49));

export class Game {
  constructor(level = 0, mode = 'standard', phase = 'title') {
    this.reset(level, mode, phase);
  }

  reset(level, mode, phase = 'playing') {
    this.level = level;
    this.mode = mode;
    this.stage = LEVELS[level];
    this.route = makeRoute(this.stage.path);
    this.nodes = this.stage.nodes.map(([x, y]) => ({ x, y, tower: null }));
    this.phase = phase;
    this.gold = this.stage.gold + MODES[mode].gold;
    this.lives = MODES[mode].lives;
    this.enemies = [];
    this.fields = [];
    this.events = [];
    this.queue = [];
    this.time = 0;
    this.tick = 0;
    this.wave = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboUntil = 0;
    this.prep = 9;
    this.inWave = false;
    this.spawnClock = 0;
    this.hero = 0;
    this.leaks = 0;
  }

  emit(type, point = {}, extra = {}) {
    this.events.push({ type, x: point.x, y: point.y, ...extra });
  }

  build(index, type) {
    const node = this.nodes[index];
    const tower = Object.hasOwn(TOWERS, type) ? TOWERS[type] : null;
    if (this.phase !== 'playing' || !node || node.tower || !tower || this.gold < tower.cost) return false;
    node.tower = { type, rank: 1, cooldown: .1 };
    this.gold -= tower.cost;
    this.emit('build', node, { color: tower.color });
    return true;
  }

  upgrade(index) {
    const node = this.nodes[index];
    const tower = node?.tower;
    if (this.phase !== 'playing' || !tower || tower.rank >= FIELD.maxRank || this.gold < upgradeCost(tower)) return false;
    this.gold -= upgradeCost(tower);
    tower.rank++;
    this.emit('build', node, { color: TOWERS[tower.type].color });
    return true;
  }

  launch() {
    if (this.phase !== 'playing' || this.inWave || this.wave >= this.stage.waves.length) return false;
    const groups = this.stage.waves[this.wave];
    this.queue = groups.flatMap(([type, count]) => Array(count).fill(type));
    this.wave++;
    this.inWave = true;
    this.spawnClock = 0;
    this.emit('wave', {}, { wave: this.wave });
    return true;
  }

  spawn(type) {
    const spec = FOES[type];
    const hp = Math.round(spec.hp * this.stage.strength * MODES[this.mode].strength * (1 + (this.wave - 1) * .085));
    const foe = { ...pointAt(this.route, 0), type, progress: 0, hp, maxHp: hp, slowUntil: 0, exposedUntil: 0, flash: 0 };
    this.enemies.push(foe);
    return foe;
  }

  strike(point) {
    const live = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.phase !== 'playing' || this.hero > 0 || !live.length) return false;
    const target = point ?? live.reduce((best, enemy) => enemy.progress > best.progress ? enemy : best);
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) ||
        target.x < 0 || target.y < 0 || target.x > FIELD.width || target.y > FIELD.height) return false;
    this.hero = FIELD.heroCooldown;
    for (const foe of live) {
      if (distance(foe, target) > FIELD.heroRadius) continue;
      this.hit(foe, 116 + this.level * 9);
      foe.slowUntil = this.time + 2.8;
      foe.exposedUntil = this.time + 2.8;
    }
    this.emit('hero', target, { radius: FIELD.heroRadius });
    this.sweep();
    return true;
  }

  hit(foe, damage) {
    foe.hp -= damage;
    foe.flash = .14;
  }

  fire(node, target) {
    const { type, rank } = node.tower;
    const spec = TOWERS[type];
    const damage = spec.damage * (1 + (rank - 1) * .73);
    const radius = (spec.splash ?? 0) + (rank - 1) * 6;
    node.tower.cooldown = spec.rate / (1 + (rank - 1) * .17);
    this.emit(type, node, { toX: target.x, toY: target.y, color: spec.color, radius });
    if (type === 'spark') {
      this.hit(target, damage);
      return;
    }
    if (type === 'frost') this.fields.push({ x: target.x, y: target.y, radius, until: this.time + 1.45 });
    for (const foe of this.enemies) {
      if (foe.hp <= 0 || distance(foe, target) > radius) continue;
      if (type === 'frost') {
        foe.slowUntil = this.time + 1.65;
        foe.exposedUntil = this.time + 2.05;
      }
      const amplified = type === 'ember' && foe.exposedUntil > this.time;
      this.hit(foe, damage * (amplified ? 1.48 : 1));
    }
  }

  sweep() {
    this.enemies = this.enemies.filter(foe => {
      const spec = FOES[foe.type];
      if (foe.hp <= 0) {
        this.combo = this.time <= this.comboUntil ? this.combo + 1 : 1;
        this.comboUntil = this.time + 1.6;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        this.kills++;
        this.gold += spec.gold;
        this.score += spec.gold * 10 + Math.min(16, this.combo) * 5;
        this.emit('kill', foe, { gold: spec.gold, combo: this.combo, color: spec.color });
        return false;
      }
      if (foe.progress < this.route.length) return true;
      this.leaks++;
      this.lives = Math.max(0, this.lives - spec.leak);
      this.emit('leak', foe);
      return false;
    });
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, FIELD.maxStep);
    this.tick++;
    this.time += dt;
    this.hero = Math.max(0, this.hero - dt);
    if (this.time > this.comboUntil) this.combo = 0;
    if (!this.inWave) {
      this.prep -= dt;
      if (this.prep <= 0) this.launch();
    }
    if (this.queue.length) {
      this.spawnClock -= dt;
      if (this.spawnClock <= 0) {
        this.spawn(this.queue.shift());
        this.spawnClock += Math.max(.29, this.stage.interval - (this.wave - 1) * .038);
      }
    }
    this.fields = this.fields.filter(field => field.until > this.time);
    for (const foe of this.enemies) {
      if (this.fields.some(field => distance(foe, field) <= field.radius)) {
        foe.slowUntil = Math.max(foe.slowUntil, this.time + .22);
        foe.exposedUntil = Math.max(foe.exposedUntil, this.time + .45);
      }
      const slow = foe.slowUntil > this.time ? TOWERS.frost.slow : 1;
      foe.progress += FOES[foe.type].speed * slow * dt;
      foe.flash = Math.max(0, foe.flash - dt);
      Object.assign(foe, pointAt(this.route, foe.progress));
    }
    for (const node of this.nodes) {
      if (!node.tower) continue;
      node.tower.cooldown -= dt;
      if (node.tower.cooldown > 0) continue;
      const range = towerRange(node.tower.type, node.tower.rank);
      let target;
      for (const foe of this.enemies) {
        if (foe.hp <= 0 || foe.progress >= this.route.length || distance(node, foe) > range) continue;
        if (!target || foe.progress > target.progress) target = foe;
      }
      if (target) this.fire(node, target);
    }
    this.sweep();
    if (!this.lives) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (this.inWave && !this.queue.length && !this.enemies.length) {
      this.inWave = false;
      this.score += 140 * this.wave;
      if (this.wave === this.stage.waves.length) {
        this.phase = 'victory';
        this.emit('win');
      } else {
        this.gold += 32 + this.wave * 8;
        this.prep = 7;
        this.emit('clear');
      }
    }
  }
}

export function runGameChecks() {
  const check = (detail, test) => {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: detail + ' · ' + error.message };
    }
  };
  const fresh = () => new Game(0, 'standard', 'playing');
  return {
    stageRoutes: check('All ten stages have valid wave rosters and separated build sites', () => LEVELS.length === 10 && LEVELS.every((stage, index) => {
      const game = new Game(index);
      const route = game.route;
      return route.length > 900 && stage.waves.flat().every(([type, count]) => FOES[type] && count > 0) &&
        stage.nodes.every(([x, y]) => route.segments.every(seg => {
          const t = Math.max(0, Math.min(1, ((x - seg.fromX) * seg.dx + (y - seg.fromY) * seg.dy) / (seg.size ** 2)));
          return Math.hypot(x - seg.fromX - t * seg.dx, y - seg.fromY - t * seg.dy) >= 38;
        }));
    })),
    economy: check('Build and upgrade charge once, and duplicate or unaffordable purchases are rejected', () => {
      const game = fresh();
      const initial = game.gold;
      if (!game.build(1, 'spark') || game.build(1, 'ember')) return false;
      const cost = upgradeCost(game.nodes[1].tower);
      return game.upgrade(1) && game.nodes[1].tower.rank === 2 && game.gold === initial - TOWERS.spark.cost - cost &&
        !game.build(2, 'ember');
    }),
    elementalCombo: check('Frost applies slow and makes Ember blasts deal extra damage', () => {
      const game = fresh();
      const foe = game.spawn('brute');
      game.build(0, 'frost');
      game.build(1, 'ember');
      game.fire(game.nodes[0], foe);
      const hp = foe.hp;
      game.fire(game.nodes[1], foe);
      return foe.slowUntil > game.time && game.fields.length === 1 && hp - foe.hp > TOWERS.ember.damage;
    }),
    liveClock: check('Spawns and ticks advance during play and freeze while paused', () => {
      const game = fresh();
      game.launch();
      game.step(1 / 60);
      game.phase = 'paused';
      game.step(1 / 60);
      return game.tick === 1 && game.wave === 1 && game.enemies.length === 1 && game.enemies[0].progress > 0;
    }),
    heroStrike: check('Hero strike pays its kill reward and enters cooldown', () => {
      const game = fresh();
      const foe = game.spawn('grunt');
      return game.strike(foe) && game.kills === 1 && game.score > 0 && game.hero === FIELD.heroCooldown && !game.strike(foe);
    }),
    outcomes: check('The last cleared wave wins and a breached gate loses', () => {
      const won = fresh();
      won.wave = won.stage.waves.length;
      won.inWave = true;
      won.step(.02);
      const lost = fresh();
      lost.lives = 1;
      lost.spawn('grunt').progress = lost.route.length - .1;
      lost.step(.02);
      return won.phase === 'victory' && lost.phase === 'gameover';
    }),
  };
}
