import { HEROES, RAIDERS, RULES, STAGES, TOWERS, tile } from './config.js';

export function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function buildRoute(cells) {
  const points = cells.map(tile);
  const rounded = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const turn = points[i];
    const before = points[i - 1];
    const after = points[i + 1];
    const lead = 15 / distance(turn, before);
    const exit = 15 / distance(turn, after);
    const a = { x: turn.x + (before.x - turn.x) * lead, y: turn.y + (before.y - turn.y) * lead };
    const b = { x: turn.x + (after.x - turn.x) * exit, y: turn.y + (after.y - turn.y) * exit };
    for (let j = 0; j <= 6; j++) {
      const t = j / 6;
      const u = 1 - t;
      rounded.push({ x: u * u * a.x + 2 * t * u * turn.x + t * t * b.x, y: u * u * a.y + 2 * t * u * turn.y + t * t * b.y });
    }
  }
  rounded.push(points.at(-1));
  let length = 0;
  const nodes = rounded.map((point, index) => {
    if (index) length += distance(point, rounded[index - 1]);
    return { ...point, length };
  });
  return { nodes, length };
}

export function atDistance(route, progress) {
  const point = Math.max(0, Math.min(route.length, progress));
  const { nodes } = route;
  let low = 1;
  let high = nodes.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (nodes[mid].length < point) low = mid + 1;
    else high = mid;
  }
  const a = nodes[low - 1];
  const b = nodes[low];
  const t = (point - a.length) / (b.length - a.length);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

export const STAGE_MAPS = STAGES.map(stage => ({
  route: buildRoute(stage.route),
  plots: stage.plots.map(tile),
}));

export function towerStats(kind, rank) {
  const tower = TOWERS[kind];
  return {
    ...tower,
    range: tower.range + (rank - 1) * 9,
    damage: tower.damage * (1 + (rank - 1) * 0.64),
    cadence: tower.cadence * 0.91 ** (rank - 1),
  };
}

export class DefenseGame {
  constructor() {
    this.reset(0, 'title');
  }

  reset(stageIndex, phase = 'playing') {
    this.stageIndex = stageIndex;
    this.stage = STAGES[stageIndex];
    this.route = STAGE_MAPS[stageIndex].route;
    this.plots = STAGE_MAPS[stageIndex].plots.map(point => ({ ...point, tower: null }));
    this.phase = phase;
    this.gold = this.stage.gold;
    this.lives = RULES.lives;
    this.score = this.kills = this.tick = this.elapsed = 0;
    this.wave = this.spawnIndex = 0;
    this.waveActive = false;
    this.spawnIn = 0;
    this.enemies = [];
    this.events = [];
    this.combo = this.comboTime = 0;
    this.cooldowns = { flare: 0, freeze: 0 };
    this.selected = null;
  }

  launchWave() {
    if (this.phase !== 'playing' || this.waveActive || this.wave >= this.stage.waves.length) return false;
    this.wave += 1;
    this.waveActive = true;
    this.spawnIndex = 0;
    this.spawnIn = 0.2;
    this.selected = null;
    this.events.push({ type: 'wave', boss: this.stage.waves[this.wave - 1].includes('b') });
    return true;
  }

  select(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || !this.plots[index]) return false;
    this.selected = this.selected === index ? null : index;
    return true;
  }

  build(index, kind) {
    const plot = this.plots[index];
    if (this.phase !== 'playing' || !plot || plot.tower || !Object.hasOwn(TOWERS, kind)) return false;
    if (!this.purchase(TOWERS[kind].cost, plot)) return false;
    plot.tower = { kind, rank: 1, cooldown: 0, angle: -Math.PI / 2 };
    return true;
  }

  upgrade(index) {
    const plot = this.plots[index];
    const tower = plot?.tower;
    if (this.phase !== 'playing' || !tower || tower.rank >= RULES.maxRank) return false;
    if (!this.purchase(RULES.upgradeCosts[tower.rank], plot)) return false;
    tower.rank += 1;
    return true;
  }

  purchase(cost, plot) {
    if (this.gold < cost) return false;
    this.gold -= cost;
    this.selected = null;
    this.events.push({ type: 'build', x: plot.x, y: plot.y });
    return true;
  }

  spawn(kind) {
    const spec = RAIDERS[kind];
    const maxHp = Math.round(spec.hp * this.stage.threat * (1 + (this.wave - 1) * 0.075));
    this.enemies.push({
      kind, progress: 0, ...atDistance(this.route, 0), hp: maxHp, maxHp,
      slow: 0, frozen: 0, hit: 0, seed: this.spawnIndex * 1.71,
    });
  }

  damage(enemy, amount, pierce = false) {
    if (enemy.hp <= 0) return;
    const spec = RAIDERS[enemy.kind];
    enemy.hp -= pierce ? amount : amount * (1 - (spec.armor ?? 0));
    enemy.hit = 0.14;
    if (enemy.hp > 0) return;
    this.kills += 1;
    this.gold += spec.bounty;
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = RULES.comboWindow;
    this.score += spec.bounty * (10 + Math.min(5, this.combo - 1) * 2);
    this.events.push({ type: 'kill', x: enemy.x, y: enemy.y, kind: enemy.kind, bounty: spec.bounty, combo: this.combo });
  }

  cast(kind) {
    if (this.phase !== 'playing' || !Object.hasOwn(HEROES, kind) || this.cooldowns[kind] > 0) return false;
    const targets = this.enemies.filter(enemy => enemy.hp > 0);
    if (!targets.length) return false;
    const hero = HEROES[kind];
    this.cooldowns[kind] = hero.cooldown;
    this.selected = null;
    if (kind === 'freeze') {
      for (const enemy of targets) {
        enemy.frozen = hero.freeze;
        this.damage(enemy, hero.damage, true);
      }
      this.events.push({ type: 'freeze' });
      return true;
    }
    const clusters = targets.map(center => targets.filter(enemy => distance(center, enemy) <= hero.radius));
    const best = clusters.reduce((largest, cluster, index) => {
      const value = cluster.length + (cluster.some(enemy => enemy.kind === 'b') ? 1 : 0);
      return value > largest.value || (value === largest.value && targets[index].progress > targets[largest.index].progress)
        ? { value, index } : largest;
    }, { value: 0, index: 0 });
    const center = targets[best.index];
    this.events.push({ type: 'flare', x: center.x, y: center.y, radius: hero.radius });
    for (const enemy of clusters[best.index]) this.damage(enemy, hero.damage, true);
    return true;
  }

  fire(plot, dt) {
    const tower = plot.tower;
    if (!tower) return;
    tower.cooldown = Math.max(0, tower.cooldown - dt);
    if (tower.cooldown > 0) return;
    const spec = towerStats(tower.kind, tower.rank);
    let target = null;
    for (const enemy of this.enemies) {
      if (enemy.hp > 0 && (!target || target.progress < enemy.progress) && distance(plot, enemy) <= spec.range) target = enemy;
    }
    if (!target) return;
    tower.angle = Math.atan2(target.y - plot.y, target.x - plot.x);
    tower.cooldown = spec.cadence;
    this.events.push({ type: 'shot', kind: tower.kind, x: plot.x, y: plot.y - 22, tx: target.x, ty: target.y - 8 });
    this.damage(target, spec.damage);
    if (spec.slow) target.slow = Math.max(target.slow, spec.slow);
    if (spec.splash) {
      for (const enemy of this.enemies) {
        if (enemy !== target && distance(target, enemy) <= spec.splash) this.damage(enemy, spec.damage * 0.72);
      }
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick += 1;
    this.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    for (const kind of Object.keys(this.cooldowns)) this.cooldowns[kind] = Math.max(0, this.cooldowns[kind] - dt);
    if (!this.waveActive) return;

    const wave = this.stage.waves[this.wave - 1];
    this.spawnIn -= dt;
    while (this.spawnIndex < wave.length && this.spawnIn <= 0) {
      const kind = wave[this.spawnIndex++];
      this.spawn(kind);
      this.spawnIn += kind === 'b' ? 1.45 : kind === 's' ? 0.43 : 0.68;
    }
    for (const plot of this.plots) this.fire(plot, dt);
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const spec = RAIDERS[enemy.kind];
      const speed = enemy.frozen > 0 ? (enemy.kind === 'b' ? 0.28 : 0) : enemy.slow > 0 ? 0.55 : 1;
      enemy.progress += spec.speed * speed * dt;
      enemy.frozen = Math.max(0, enemy.frozen - dt);
      enemy.slow = Math.max(0, enemy.slow - dt);
      enemy.hit = Math.max(0, enemy.hit - dt);
      Object.assign(enemy, atDistance(this.route, enemy.progress));
      if (enemy.progress < this.route.length) continue;
      enemy.hp = 0;
      this.lives = Math.max(0, this.lives - spec.leak);
      this.events.push({ type: 'leak', x: enemy.x, y: enemy.y, lives: spec.leak });
      if (!this.lives) {
        this.phase = 'gameover';
        this.events.push({ type: 'loss' });
        break;
      }
    }
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.phase !== 'playing' || this.spawnIndex < wave.length || this.enemies.length) return;

    this.waveActive = false;
    const bonus = RULES.waveBonus + this.wave * 4;
    this.gold += bonus;
    this.score += bonus * 5;
    if (this.wave === this.stage.waves.length) {
      this.phase = 'victory';
      this.score += this.lives * 100;
      this.events.push({ type: 'win' });
    } else {
      this.events.push({ type: 'clear', bonus });
    }
  }
}
