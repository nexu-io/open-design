import { MODES, RAIDERS, RULES, STAGES, TOWERS } from './config.js';

const mix = (a, b, t) => a + (b - a) * t;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const between = (a, b, t) => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) });

function buildRoute(points) {
  const corners = points.map(([x, y]) => ({ x, y }));
  const route = [{ ...corners[0], at: 0 }];
  const add = p => route.push({ ...p, at: route.at(-1).at + distance(p, route.at(-1)) });
  for (let i = 1; i < corners.length - 1; i++) {
    const corner = corners[i];
    const entry = between(corner, corners[i - 1], .24);
    const exit = between(corner, corners[i + 1], .24);
    add(entry);
    for (let j = 1; j <= 8; j++) {
      const t = j / 8;
      add(between(between(entry, corner, t), between(corner, exit, t), t));
    }
  }
  add(corners.at(-1));
  return route;
}

export class Game {
  constructor() {
    this.stageIndex = 0;
    this.mode = 'standard';
    this.reset('title');
  }

  reset(phase) {
    this.phase = phase;
    this.level = STAGES[this.stageIndex];
    this.route = buildRoute(this.level.path);
    this.pads = this.level.pads.map(([x, y]) => ({ x, y, kind: null, rank: 0, timer: 0, flash: 0, aim: 0 }));
    this.enemies = [];
    this.shots = [];
    this.events = [];
    this.selected = -1;
    this.gold = this.level.gold + MODES[this.mode].gold;
    this.lives = RULES.lives + MODES[this.mode].lives;
    this.maxLives = this.lives;
    this.gate = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.tick = 0;
    this.wave = 0;
    this.waveActive = false;
    this.countdown = RULES.opening;
    this.spawnIndex = 0;
    this.spawnTimer = 0;
    this.rallyCooldown = 0;
    this.guards = null;
  }

  get gatePoint() { return this.route.at(-1); }
  get choice() { return this.pads[this.selected]; }
  get gateCost() { return RULES.gateCosts[this.gate]; }

  pointAt(at) {
    let lo = 0, hi = this.route.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.route[mid].at <= at) lo = mid;
      else hi = mid;
    }
    const a = this.route[lo], b = this.route[hi];
    const p = between(a, b, Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at))));
    return { ...p, heading: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  emit(type, point, text = '') {
    this.events.push({ type, x: point.x, y: point.y, text });
  }

  action(input) {
    const { type, stage, mode, pad, tower } = typeof input === 'string' ? { type: input } : input ?? {};
    if (type === 'select_stage' || type === 'start') {
      if (type === 'select_stage' && this.phase !== 'title') return false;
      if (stage !== undefined && (!Number.isInteger(stage) || !STAGES[stage])) return false;
      if (mode !== undefined && !Object.hasOwn(MODES, mode)) return false;
      this.stageIndex = stage ?? this.stageIndex;
      this.mode = mode ?? this.mode;
      this.reset(type === 'start' ? 'playing' : 'title');
      return true;
    }
    if (type === 'restart' || type === 'title') {
      this.reset(type === 'title' ? 'title' : 'playing');
      return true;
    }
    if (type === 'next_level' && this.phase === 'victory' && STAGES[this.stageIndex + 1]) {
      this.stageIndex++;
      this.reset('playing');
      return true;
    }
    if (type === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing') return false;

    switch (type) {
      case 'select_pad':
        if (pad !== -1 && (!Number.isInteger(pad) || !this.pads[pad])) return false;
        this.selected = pad;
        return true;
      case 'build':
      case 'upgrade':
        return this.improve(type, pad ?? this.selected, tower);
      case 'reinforce_gate':
        if (!(this.gold >= this.gateCost)) return false;
        this.gold -= this.gateCost;
        this.gate++;
        this.emit('build', this.gatePoint, 'PALISADE REINFORCED');
        return true;
      case 'reinforcements':
        return this.rally(pad ?? this.selected);
      case 'send_wave':
        if (this.waveActive) return false;
        this.beginWave();
        return true;
      default:
        return false;
    }
  }

  improve(type, index, tower) {
    const pad = this.pads[index];
    if (!Number.isInteger(index) || !pad || (type === 'build' ? pad.rank : !pad.rank)) return false;
    const kind = pad.kind ?? tower;
    if (!Object.hasOwn(TOWERS, kind)) return false;
    const cost = TOWERS[kind].cost[pad.rank];
    if (!(this.gold >= cost)) return false;
    this.selected = index;
    this.gold -= cost;
    pad.kind = kind;
    pad.rank++;
    this.emit('build', pad, pad.rank > 1 ? 'UPGRADED' : 'BUILT');
    return true;
  }

  rally(index) {
    if (this.rallyCooldown > 0 || (index !== -1 && (!Number.isInteger(index) || !this.pads[index]))) return false;
    const anchor = this.pads[index] ?? this.pointAt(this.gatePoint.at - 86);
    const post = this.route
      .filter(p => p.at > 44 && p.at < this.gatePoint.at - 22)
      .reduce((best, current) => distance(anchor, current) < distance(anchor, best) ? current : best,
        this.pointAt(this.gatePoint.at - 75));
    this.guards = { x: post.x, y: post.y, time: RULES.rallyTime, timer: 0, flash: 0 };
    this.rallyCooldown = RULES.rallyCooldown;
    this.emit('rally', post, 'VILLAGERS RALLIED');
    return true;
  }

  beginWave() {
    this.wave++;
    this.waveActive = true;
    this.spawnIndex = 0;
    this.spawnTimer = .25;
    const entry = this.route[0];
    this.emit('wave', { x: entry.x, y: entry.y + 28 }, 'WAVE ' + this.wave);
  }

  spawn(kind) {
    const unit = RAIDERS[kind];
    const hp = Math.round(unit.hp * this.level.strength * MODES[this.mode].health);
    this.enemies.push({ kind, hp, maxHp: hp, at: 0, flash: 0, slow: 0, ...this.pointAt(0) });
  }

  hit(enemy, amount) {
    if (enemy.hp <= 0) return;
    const unit = RAIDERS[enemy.kind];
    enemy.hp -= Math.max(2, amount - unit.armor);
    enemy.flash = .13;
    this.emit('hit', enemy);
    if (enemy.hp > 0) return;
    this.gold += unit.reward;
    this.kills++;
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 2.3;
    this.score += unit.reward * 10 + Math.min(this.combo - 1, 9) * 18;
    this.emit('kill', enemy, '+' + unit.reward + (this.combo >= 3 ? '  ×' + this.combo : ''));
  }

  target(from, range) {
    let best = null;
    for (const enemy of this.enemies) {
      if (enemy.hp > 0 && (!best || enemy.at > best.at) && distance(from, enemy) <= range) best = enemy;
    }
    return best;
  }

  updateDefense(dt) {
    for (const pad of this.pads) {
      if (!pad.rank) continue;
      pad.flash = Math.max(0, pad.flash - dt);
      pad.timer -= dt;
      const tower = TOWERS[pad.kind];
      const rank = pad.rank - 1;
      const target = pad.timer <= 0 && this.target(pad, tower.range[rank]);
      if (!target) continue;
      pad.timer = tower.interval;
      pad.flash = .16;
      pad.aim = Math.atan2(target.y - pad.y + 28, target.x - pad.x);
      this.shots.push({
        x: pad.x, y: pad.y - 29, tx: target.x, ty: target.y, target, kind: pad.kind,
        age: 0, duration: pad.kind === 'bow' ? .15 : .28, power: tower.power[rank],
      });
    }
    for (const shot of this.shots) {
      shot.age += dt;
      const { target, kind, power } = shot;
      if (target.hp > 0) {
        shot.tx = target.x;
        shot.ty = target.y;
      }
      if (shot.age < shot.duration) continue;
      if (kind === 'bow') this.hit(target, power);
      else {
        for (const enemy of this.enemies) {
          if (enemy.hp > 0 && distance(enemy, target) <= TOWERS.sling.splash) {
            this.hit(enemy, enemy === target ? power : power * .76);
            enemy.slow = .8;
          }
        }
        this.emit('stone', target);
      }
    }
    this.shots = this.shots.filter(shot => shot.age < shot.duration);

    const guards = this.guards;
    if (!guards) return;
    guards.time -= dt;
    guards.timer -= dt;
    guards.flash = Math.max(0, guards.flash - dt);
    if (guards.time <= 0) {
      this.guards = null;
      return;
    }
    const target = guards.timer <= 0 && this.target(guards, RULES.rallyRange);
    if (target) {
      guards.timer = .57;
      guards.flash = .18;
      target.slow = .8;
      this.hit(target, RULES.rallyDamage);
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.rallyCooldown = Math.max(0, this.rallyCooldown - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (!this.waveActive) {
      this.countdown -= dt;
      if (this.countdown <= 0) this.beginWave();
    }
    if (this.waveActive) {
      const formation = this.level.waves[this.wave - 1];
      this.spawnTimer -= dt;
      if (this.spawnIndex < formation.length && this.spawnTimer <= 0) {
        this.spawn(formation[this.spawnIndex++]);
        this.spawnTimer += this.level.cadence;
      }
    }
    this.updateDefense(dt);
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.slow = Math.max(0, enemy.slow - dt);
      const unit = RAIDERS[enemy.kind];
      const nearGate = enemy.at > this.gatePoint.at - 120;
      const slow = Math.min(enemy.slow > 0 ? .64 : 1, nearGate ? 1 - this.gate * .19 : 1);
      enemy.at += unit.speed * MODES[this.mode].speed * slow * dt;
      Object.assign(enemy, this.pointAt(enemy.at));
      if (enemy.at >= this.gatePoint.at) {
        const damage = Math.max(1, unit.breach - this.gate);
        this.lives = Math.max(0, this.lives - damage);
        enemy.hp = 0;
        this.emit('breach', this.gatePoint, '−' + damage + ' VILLAGE');
      }
    }
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.lives <= 0) {
      this.phase = 'gameover';
      this.emit('loss', this.gatePoint);
      return;
    }
    if (!this.waveActive || this.enemies.length || this.spawnIndex < this.level.waves[this.wave - 1].length) return;
    this.score += this.wave * 100;
    if (this.wave === this.level.waves.length) {
      this.phase = 'victory';
      this.emit('win', this.gatePoint);
      return;
    }
    const earnings = 24 + this.wave * 5;
    this.gold += earnings;
    this.waveActive = false;
    this.countdown = RULES.respite;
    this.emit('clear', this.gatePoint, 'WAVE CLEAR   +' + earnings);
  }
}

export function runSelfTests() {
  const check = (detail, exercise) => {
    try {
      const game = new Game();
      return { pass: Boolean(exercise(game)), detail };
    } catch (error) {
      return { pass: false, detail: detail + ' — ' + error.message };
    }
  };
  return {
    clock: check('Only active simulation steps advance the tick', game => {
      game.step(.02);
      game.action('start');
      game.step(.02);
      game.action('pause');
      game.step(.02);
      game.action('resume');
      game.step(.02);
      return game.tick === 2;
    }),
    economy: check('Build and upgrade charge once, and unaffordable builds are rejected', game => {
      game.action('start');
      const gold = game.gold;
      const built = game.action({ type: 'build', pad: 0, tower: 'bow' });
      const upgraded = game.action({ type: 'upgrade', pad: 0 });
      const denied = !game.action({ type: 'build', pad: 1, tower: 'sling' });
      return built && upgraded && denied && game.pads[0].rank === 2 && game.gold === gold - 111;
    }),
    combat: check('A tower projectile defeats a raider and grants a bounty', game => {
      game.action('start');
      game.action({ type: 'build', pad: 0, tower: 'bow' });
      const gold = game.gold;
      game.spawn('s');
      for (let i = 0; i < 105; i++) game.step(.02);
      return game.kills === 1 && game.gold > gold && game.score > 0;
    }),
    rally: check('Rallied villagers slow and damage raiders, then leave on cooldown', game => {
      game.action('start');
      game.action('reinforcements');
      game.spawn('b');
      const enemy = game.enemies[0];
      enemy.at = game.gatePoint.at - 86;
      Object.assign(enemy, game.pointAt(enemy.at));
      game.step(.02);
      const hit = enemy.slow > 0 && enemy.hp < enemy.maxHp;
      for (let i = 0; i < 360; i++) game.step(.02);
      return hit && !game.guards && game.rallyCooldown > 0 && !game.action('reinforcements');
    }),
    barricade: check('A reinforced palisade reduces breach damage and zero lives ends the run', game => {
      game.action('start');
      game.action('reinforce_gate');
      game.spawn('b');
      game.enemies[0].at = game.gatePoint.at - .1;
      game.step(.02);
      if (game.lives !== game.maxLives - 1) return false;
      game.lives = 1;
      game.spawn('c');
      game.enemies[0].at = game.gatePoint.at - .1;
      game.step(.02);
      return game.phase === 'gameover';
    }),
    progression: check('Wave clear pays gold, final clear wins, and next stage starts fresh', game => {
      game.action('start');
      game.action('send_wave');
      game.spawnIndex = game.level.waves[0].length;
      game.spawn('r');
      game.hit(game.enemies[0], 999);
      game.step(.02);
      if (game.waveActive || game.countdown !== RULES.respite || game.gold <= game.level.gold) return false;
      game.wave = game.level.waves.length - 1;
      game.action('send_wave');
      game.spawnIndex = game.level.waves.at(-1).length;
      game.step(.02);
      return game.phase === 'victory' && game.action('next_level') && game.stageIndex === 1 && game.tick === 0;
    }),
    stages: check('Every handcrafted route has waves and usable defense pads', () => STAGES.every((stage, index) => {
      const game = new Game();
      game.action({ type: 'start', stage: index, mode: 'veteran' });
      return stage.waves.length >= 3 && game.gatePoint.at > 700 &&
        game.pads.every(pad => game.route.some(point => distance(point, pad) < TOWERS.bow.range[0]));
    })),
  };
}
