import { ELEMENTS, ENEMIES, MODES, RULES, STAGES } from './config.js';

export const canMerge = (source, target) =>
  Boolean(source && target && source !== target && source.tier === target.tier && source.tier < RULES.maxTier);

export function buildRoute(points) {
  // Round each corner into short segments so drawing and travel share a centerline.
  const samples = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [before, corner, after] = points.slice(i - 1, i + 2);
    const toward = ([x, y]) => {
      const dx = x - corner[0], dy = y - corner[1];
      const ratio = Math.min(21 / Math.hypot(dx, dy), .45);
      return [corner[0] + dx * ratio, corner[1] + dy * ratio];
    };
    const enter = toward(before), exit = toward(after);
    for (let j = 0; j <= 8; j++) {
      const t = j / 8, u = 1 - t;
      samples.push(enter.map((v, axis) => u * u * v + 2 * u * t * corner[axis] + t * t * exit[axis]));
    }
  }
  samples.push(points.at(-1));
  let length = 0;
  const segments = samples.slice(1).map(([x, y], i) => {
    const [startX, startY] = samples[i], dx = x - startX, dy = y - startY;
    const size = Math.hypot(dx, dy);
    const segment = { start: length, size, startX, startY, dx, dy };
    length += size;
    return segment;
  });
  return { samples, segments, length };
}

function locate(route, enemy) {
  while (enemy.segment < route.segments.length - 1 &&
    enemy.distance >= route.segments[enemy.segment].start + route.segments[enemy.segment].size) enemy.segment++;
  const { start, size, startX, startY, dx, dy } = route.segments[enemy.segment];
  const t = Math.min(1, (enemy.distance - start) / size);
  enemy.x = startX + dx * t;
  enemy.y = startY + dy * t;
  enemy.angle = Math.atan2(dy, dx);
}

export class Game {
  constructor() {
    this.reset(0, 'campaign', 'title');
  }

  reset(index = this.index, mode = this.mode, phase = 'playing') {
    this.index = index;
    this.mode = mode;
    this.phase = phase;
    this.stage = STAGES[index];
    this.route = buildRoute(this.stage.route);
    this.towers = this.stage.pads.map(() => null);
    this.enemies = [];
    this.events = [];
    this.gold = this.stage.gold + MODES[mode].gold;
    this.core = RULES.core;
    this.score = this.kills = this.merges = this.tick = this.combo = this.elapsed = 0;
    this.comboFor = this.income = 0;
    this.wave = 0;
    this.remaining = RULES.firstWaveDelay;
    this.queue = [];
    this.active = false;
    this.spawnIn = 0;
  }

  cost(type) {
    return ELEMENTS[type].cost + Math.min(24, this.merges * RULES.summonStep);
  }

  buy(type, slot) {
    if (this.phase !== 'playing' || !Object.hasOwn(ELEMENTS, type)) return false;
    const index = slot ?? this.towers.indexOf(null);
    if (!Number.isInteger(index) || this.towers[index] !== null || this.gold < this.cost(type)) return false;
    this.gold -= this.cost(type);
    this.towers[index] = { type, tier: 1, cooldown: 0, angle: -Math.PI / 2 };
    const [x, y] = this.stage.pads[index];
    this.events.push({ kind: 'summon', type, x, y });
    return true;
  }

  place(from, to) {
    if (this.phase !== 'playing' || from === to || !Number.isInteger(from) || !Number.isInteger(to)) return false;
    const source = this.towers[from], target = this.towers[to];
    if (!source) return false;
    if (target === null) {
      this.towers[to] = source;
    } else if (canMerge(source, target)) {
      target.tier++;
      target.cooldown = 0;
      this.merges++;
      this.score += target.tier * 60;
      const [x, y] = this.stage.pads[to];
      this.events.push({ kind: 'merge', type: target.type, tier: target.tier, x, y });
    } else {
      return false;
    }
    this.towers[from] = null;
    return true;
  }

  beginWave() {
    if (this.active || this.phase !== 'playing' || this.wave === this.stage.waves.length) return false;
    this.queue = this.stage.waves[this.wave].flatMap(([type, count, gap]) =>
      Array.from({ length: count }, () => ({ type, gap })));
    this.wave++;
    this.spawnIn = 0;
    this.active = true;
    this.events.push({ kind: 'wave', wave: this.wave });
    return true;
  }

  spawn(type) {
    const spec = ENEMIES[type], mode = MODES[this.mode];
    const hp = spec.hp * this.stage.hp * mode.hp * (1 + (this.wave - 1) * .13);
    const enemy = { type, distance: 0, segment: 0, hp, maxHp: hp, slow: 0, flash: 0, speed: spec.speed * mode.speed };
    locate(this.route, enemy);
    this.enemies.push(enemy);
  }

  fire(tower, index, dt) {
    tower.cooldown = Math.max(0, tower.cooldown - dt);
    if (tower.cooldown > 0) return;
    const [x, y] = this.stage.pads[index];
    const spec = ELEMENTS[tower.type];
    const range = spec.range + (tower.tier - 1) * 7;
    let target;
    for (const enemy of this.enemies) {
      if (enemy.hp > 0 && (!target || enemy.distance > target.distance) &&
        (enemy.x - x) ** 2 + (enemy.y - y) ** 2 <= range ** 2) target = enemy;
    }
    if (!target) return;
    tower.angle = Math.atan2(target.y - y, target.x - x);
    tower.cooldown = spec.interval;
    const damage = spec.damage * RULES.tierPower ** (tower.tier - 1);
    target.hp -= damage;
    target.flash = .13;
    if (tower.type === 'frost') target.slow = 1.3 + tower.tier * .22;
    if (tower.type === 'cannon') {
      for (const enemy of this.enemies) {
        if (enemy === target || enemy.hp <= 0 || (enemy.x - target.x) ** 2 + (enemy.y - target.y) ** 2 > 35 ** 2) continue;
        enemy.hp -= damage * .55;
        enemy.flash = .13;
      }
    }
    this.events.push({ kind: 'shot', type: tower.type, x, y: y - 13, tx: target.x, ty: target.y - 5, tier: tower.tier });
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.comboFor = Math.max(0, this.comboFor - dt);
    if (!this.comboFor) this.combo = 0;
    this.income += dt * RULES.income;
    if (this.income >= 1) {
      const amount = Math.floor(this.income);
      this.gold += amount;
      this.income -= amount;
    }
    if (!this.active) {
      this.remaining -= dt;
      if (this.remaining <= 0) this.beginWave();
    }
    this.spawnIn -= dt;
    if (this.queue.length && this.spawnIn <= 0) {
      const { type, gap } = this.queue.shift();
      this.spawn(type);
      this.spawnIn += gap;
    }
    this.towers.forEach((tower, index) => { if (tower) this.fire(tower, index, dt); });
    this.enemies = this.enemies.filter(enemy => {
      if (enemy.hp <= 0) {
        const reward = ENEMIES[enemy.type].reward;
        this.gold += reward;
        this.combo++;
        this.comboFor = RULES.comboTime;
        this.score += reward * 10 + Math.min(this.combo - 1, 8) * 10;
        this.kills++;
        this.events.push({ kind: 'kill', type: enemy.type, x: enemy.x, y: enemy.y, reward, combo: this.combo });
        return false;
      }
      enemy.distance += enemy.speed * (enemy.slow > 0 ? .53 : 1) * dt;
      enemy.slow = Math.max(0, enemy.slow - dt);
      enemy.flash = Math.max(0, enemy.flash - dt);
      locate(this.route, enemy);
      if (enemy.distance < this.route.length) return true;
      this.core = Math.max(0, this.core - (enemy.type === 'boss' ? 3 : 1));
      this.events.push({ kind: 'leak', x: enemy.x, y: enemy.y });
      return false;
    });
    if (!this.core) {
      this.phase = 'gameover';
    } else if (this.active && !this.queue.length && !this.enemies.length) {
      this.active = false;
      this.gold += 24 + 5 * this.wave;
      this.score += 200 * this.wave;
      this.remaining = RULES.waveBreak;
      if (this.wave === this.stage.waves.length) this.phase = 'victory';
    }
  }

  drainEvents() {
    return this.events.splice(0);
  }

  getState() {
    const phase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }[this.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  getStats() {
    return { score: this.score, level: this.index + 1, tick: this.tick, wave: this.wave, gold: this.gold,
      core: this.core, kills: this.kills, merges: this.merges, towers: this.towers.filter(Boolean).length };
  }

  action(action) {
    const { type, level, mode, element, from, to, slot } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset();
        return true;
      case 'restart':
        this.reset();
        return true;
      case 'title':
        this.reset(this.index, this.mode, 'title');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.index === STAGES.length - 1) return false;
        this.reset(this.index + 1);
        return true;
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level - 1]) return false;
        this.reset(level - 1, this.mode, 'title');
        return true;
      case 'select_mode':
        if (this.phase !== 'title' || !Object.hasOwn(MODES, mode)) return false;
        this.reset(this.index, mode, 'title');
        return true;
      case 'summon':
      case 'buy':
        return this.buy(element ?? 'laser', slot);
      case 'merge':
        return canMerge(this.towers[from], this.towers[to]) && this.place(from, to);
      case 'move':
        return this.towers[to] === null && this.place(from, to);
      case 'next_wave':
        return this.beginWave();
      default:
        return false;
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  };
  check('lifecycle', 'Ready, play, pause and resume preserve a live-only tick.', game => {
    if (game.getState().phase !== 'ready' || !game.action('start')) return false;
    game.step(.03);
    game.action('pause');
    game.step(.03);
    return game.getStats().tick === 1 && game.getStats().tick === 1 &&
      game.getState().phase === 'paused' && game.action('resume') && game.getState().phase === 'playing';
  });
  check('purchase', 'Summoning charges the correct cost and rejects an occupied pad.', game => {
    game.action('start');
    const balance = game.gold;
    return game.buy('frost', 0) && !game.buy('laser', 0) && game.gold === balance - ELEMENTS.frost.cost;
  });
  check('merge', 'Equal tiers fuse into the destination element and mismatched tiers stay put.', game => {
    game.action('start');
    game.buy('laser', 0);
    game.buy('frost', 1);
    game.buy('cannon', 2);
    return game.place(0, 1) && game.towers[1].tier === 2 && game.towers[1].type === 'frost' &&
      game.towers[0] === null && !game.place(2, 1) && game.place(2, 3);
  });
  check('elementalCombat', 'Frost slows, cannon splashes and laser hits its target.', game => {
    game.action('start');
    game.buy('frost', 0); game.buy('cannon', 1); game.buy('laser', 2);
    for (let i = 0; i < 2; i++) game.spawn('armor');
    for (const enemy of game.enemies) Object.assign(enemy, { x: 194, y: 220 });
    game.towers.forEach((tower, index) => { if (tower) game.fire(tower, index, .03); });
    return game.enemies[0].slow > 0 && game.enemies[1].hp < game.enemies[1].maxHp &&
      game.events.filter(event => event.kind === 'shot').length === 3;
  });
  check('waveVictory', 'A cleared final wave wins and advances to the next stage.', game => {
    game.action('start');
    game.wave = game.stage.waves.length - 1;
    game.beginWave();
    game.queue = [];
    game.step(.03);
    return game.getState().result === 'win' && game.action('next_level') && game.getStats().level === 2;
  });
  check('coreLoss', 'A boss breach can destroy the core, and restart restores the stage.', game => {
    game.action('start');
    game.core = 2;
    game.spawn('boss');
    game.enemies[0].distance = game.route.length;
    game.step(.03);
    return game.getState().result === 'loss' && game.action('restart') && game.core === RULES.core && game.tick === 0;
  });
  return checks;
}
