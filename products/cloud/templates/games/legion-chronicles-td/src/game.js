import { FRONT, LANES, MODES, RULES, STAGES, UNITS, laneX } from './config.js';

export class Game {
  constructor() {
    this.level = 1;
    this.mode = 'campaign';
    this.reset('title');
  }

  get stage() { return STAGES[this.level - 1]; }
  get difficulty() { return MODES[this.mode]; }

  reset(phase = 'playing') {
    this.phase = phase;
    this.result = null;
    this.tick = 0;
    this.time = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.lastKill = -10;
    this.lane = 1;
    this.wave = 0;
    this.unitId = 0;
    this.supply = RULES.startingSupply;
    this.command = RULES.volleyCost;
    this.ward = RULES.ward;
    this.enemyMax = Math.round(this.stage.hp * this.difficulty.health);
    this.enemy = this.enemyMax;
    this.deployment = 0;
    this.rallyUntil = 0;
    this.pending = [];
    this.units = [];
    this.events = [];
  }

  select({ level = this.level, mode = this.mode }) {
    if (!Number.isInteger(level) || !STAGES[level - 1] || !Object.hasOwn(MODES, mode)) return false;
    this.level = level;
    this.mode = mode;
    this.reset('title');
    return true;
  }

  action(type, data = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title' || !this.select(data)) return false;
        this.reset();
        return true;
      case 'select_stage':
      case 'select_mode':
        return this.phase === 'title' && this.select(data);
      case 'restart':
        this.reset();
        return true;
      case 'title':
        this.reset('title');
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level === STAGES.length) return false;
        this.level++;
        this.reset();
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      default:
        return this.phase === 'playing' && this.battleAction(type, data);
    }
  }

  canDeploy(type, lane = this.lane) {
    return Object.hasOwn(UNITS, type) && this.deployment <= 0 && this.supply >= UNITS[type].cost &&
      this.units.filter(unit => unit.side === 'ally' && unit.lane === lane && unit.hp > 0).length < RULES.fieldLimit;
  }

  battleAction(type, data) {
    const lane = data.lane === undefined ? this.lane : data.lane;
    if (!Number.isInteger(lane) || !LANES[lane]) return false;
    if (type === 'select_lane') {
      this.lane = lane;
      return true;
    }
    if (type === 'deploy' || type === 'primary') {
      const unit = data.unit === undefined ? 'knight' : data.unit;
      if (!this.canDeploy(unit, lane)) return false;
      this.lane = lane;
      this.supply -= UNITS[unit].cost;
      this.deployment = RULES.deployDelay;
      this.spawn(unit, 'ally', lane);
      return true;
    }
    if (type === 'skill') return this.skill(data.skill ?? 'volley', lane);
    if (type === 'volley' || type === 'rally') return this.skill(type, lane);
    return false;
  }

  spawn(type, side, lane) {
    const profile = UNITS[type];
    const hp = Math.round(profile.hp * (side === 'ally' ? 1 : this.stage.power * this.difficulty.health));
    const from = side === 'ally' ? FRONT.ally : FRONT.enemy;
    const offset = side === 'ally' ? -1 : 1;
    const blocked = this.units.some(unit => unit.side === side && unit.lane === lane && unit.hp > 0 && Math.abs(unit.y - from) < 15);
    const y = from - (blocked ? offset * 17 : 0);
    const unit = { id: ++this.unitId, type, side, lane, y, hp, maxHp: hp, cooldown: 0.2, attack: 0, flash: 0, moving: false };
    this.units.push(unit);
    this.events.push({ kind: 'spawn', side, type, x: laneX(lane, y), y });
    return unit;
  }

  canSkill(type, lane = this.lane) {
    if (type === 'volley') return this.command >= RULES.volleyCost && this.units.some(unit => unit.side === 'enemy' && unit.lane === lane && unit.hp > 0);
    if (type === 'rally') return this.command >= RULES.rallyCost && this.units.some(unit => unit.side === 'ally' && unit.hp > 0);
    return false;
  }

  skill(type, lane) {
    if (!this.canSkill(type, lane)) return false;
    if (type === 'volley') {
      this.lane = lane;
      this.command -= RULES.volleyCost;
      this.events.push({ kind: 'volley', lane, x: laneX(lane, 385), y: 385, side: 'ally' });
      for (const unit of this.units) {
        if (unit.side === 'enemy' && unit.lane === lane && unit.hp > 0) this.hit(unit, RULES.volleyDamage, 'ally');
      }
    } else {
      this.command -= RULES.rallyCost;
      this.rallyUntil = this.time + RULES.rallyTime;
      this.events.push({ kind: 'rally', x: 195, y: 470, side: 'ally' });
      for (const unit of this.units) {
        if (unit.side === 'ally' && unit.hp > 0) unit.hp = Math.min(unit.maxHp, unit.hp + RULES.rallyHeal);
      }
    }
    return true;
  }

  hit(unit, damage, attacker) {
    unit.hp = Math.max(0, unit.hp - damage);
    unit.flash = 0.13;
    if (unit.hp > 0) return;
    if (attacker === 'ally') {
      this.kills++;
      this.combo = this.time - this.lastKill <= 3.4 ? this.combo + 1 : 1;
      this.lastKill = this.time;
      this.score += 100 * this.combo;
      this.command = Math.min(100, this.command + 5);
    }
    this.events.push({ kind: 'fall', x: laneX(unit.lane, unit.y), y: unit.y, side: unit.side, combo: attacker === 'ally' ? this.combo : 0 });
  }

  attack(unit, target, hitY) {
    const profile = UNITS[unit.type];
    const allied = unit.side === 'ally';
    const rallied = allied && this.time < this.rallyUntil;
    unit.cooldown = profile.interval * (rallied ? 0.72 : 1);
    unit.attack = 0.24;
    const multiplier = allied ? 1 : this.stage.power * this.difficulty.power;
    const counter = target && unit.type === 'archer' && target.type === 'siege' ? 1.45 : 1;
    const siege = !target && unit.type === 'siege' ? 2.15 : 1;
    const damage = Math.round(profile.damage * multiplier * counter * siege);
    this.events.push({ kind: target ? 'strike' : 'gate', type: unit.type, x: laneX(unit.lane, hitY), y: hitY,
      fromX: laneX(unit.lane, unit.y), fromY: unit.y, side: unit.side, damage });
    if (target) {
      this.hit(target, damage, unit.side);
    } else if (allied) {
      this.enemy = Math.max(0, this.enemy - damage);
      this.score += damage * 2;
      if (!this.enemy) this.finish('win');
    } else {
      this.ward = Math.max(0, this.ward - damage);
      if (!this.ward) this.finish('loss');
    }
  }

  finish(result) {
    this.result = result;
    this.phase = result === 'win' ? 'victory' : 'gameover';
    if (result === 'win') this.score += 500 + this.ward;
    this.events.push({ kind: result, x: 195, y: FRONT[result === 'win' ? 'enemy' : 'ally'], side: result === 'win' ? 'ally' : 'enemy' });
  }

  queueWave() {
    const pattern = this.stage.waves[this.wave % this.stage.waves.length];
    this.wave++;
    const gap = 2.45 * this.stage.tempo * this.difficulty.tempo;
    this.pending.push(...pattern.map(([lane, type], index) => ({ lane, type, at: this.time + index * gap })));
    if (this.wave >= 4) this.pending.push({ lane: this.wave % 3, type: 'siege', at: this.time + pattern.length * gap });
    this.events.push({ kind: 'wave', wave: this.wave });
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.time += dt;
    this.supply = Math.min(RULES.supplyCap, this.supply + RULES.income * dt);
    this.command = Math.min(100, this.command + RULES.commandRate * dt);
    this.deployment = Math.max(0, this.deployment - dt);
    if (this.time >= 1.7 + this.wave * RULES.waveLength) this.queueWave();
    while (this.pending.length && this.pending[0].at <= this.time) {
      const { type, lane } = this.pending.shift();
      this.spawn(type, 'enemy', lane);
    }

    // Front-line units act first; alternate which faction opens each simulation step.
    const sideFirst = this.tick % 2 ? 'ally' : 'enemy';
    const ranked = [...this.units].sort((a, b) => {
      if (a.side !== b.side) return a.side === sideFirst ? -1 : 1;
      return a.side === 'ally' ? a.y - b.y : b.y - a.y;
    });
    for (const unit of ranked) {
      if (this.phase !== 'playing') break;
      if (unit.hp > 0) this.advance(unit, ranked, dt);
    }
    this.units = this.units.filter(unit => unit.hp > 0);
  }

  advance(unit, ranked, dt) {
    const allied = unit.side === 'ally';
    const direction = allied ? -1 : 1;
    const gate = allied ? FRONT.enemy - 14 : FRONT.ally + 14;
    const profile = UNITS[unit.type];
    unit.cooldown -= dt;
    unit.attack = Math.max(0, unit.attack - dt);
    unit.flash = Math.max(0, unit.flash - dt);
    unit.moving = false;
    let target;
    let nearest = Infinity;
    let block = Infinity;
    for (const other of ranked) {
      if (other === unit || other.hp <= 0 || other.lane !== unit.lane) continue;
      const distance = (other.y - unit.y) * direction;
      if (distance < 0) continue;
      if (other.side !== unit.side && distance < nearest) {
        nearest = distance;
        target = other;
      }
      if (other.side === unit.side && (distance > 0 || other.id < unit.id)) block = Math.min(block, distance);
    }
    const gateDistance = (gate - unit.y) * direction;
    if (Math.min(nearest, gateDistance) <= profile.range) {
      if (unit.cooldown <= 0) {
        const hasTarget = target && nearest <= gateDistance;
        this.attack(unit, hasTarget ? target : null, hasTarget ? target.y : gate);
      }
      return;
    }
    const travel = Math.max(0, Math.min(profile.speed * dt, block - 17, nearest - 16, gateDistance));
    unit.y += direction * travel;
    unit.moving = travel > 0.04;
  }

  drainEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const checks = {};
  const test = (name, detail, fn) => {
    try { checks[name] = { pass: Boolean(fn(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  };
  test('campaign', 'Ten authored stages and valid mode selection.', game =>
    STAGES.length === 10 && !game.action('start', { level: 11 }) &&
    game.action('start', { level: 10, mode: 'veteran' }) && game.enemy > STAGES[9].hp);
  test('deployment', 'Deployment charges supply, respects cooldown and uses the chosen lane.', game => {
    game.action('start');
    return game.action('deploy', { unit: 'archer', lane: 2 }) && game.units[0].lane === 2 &&
      game.units[0].y === FRONT.ally && game.supply === RULES.startingSupply - UNITS.archer.cost &&
      !game.action('deploy', { unit: 'knight' });
  });
  test('clock', 'Only live simulation advances tick, supply and enemy formations.', game => {
    game.step(1);
    if (game.tick !== 0) return false;
    game.action('start');
    for (let i = 0; i < 120; i++) game.step(1 / 60);
    game.action('pause');
    game.step(1);
    return game.tick === 120 && game.wave === 1 && game.units.some(unit => unit.side === 'enemy') &&
      game.supply > RULES.startingSupply && game.action('resume');
  });
  test('combat', 'Archers counter siege crews and kills increase score.', game => {
    game.action('start');
    const bow = game.spawn('archer', 'ally', 0);
    const cart = game.spawn('siege', 'enemy', 0);
    bow.y = 405;
    cart.y = 340;
    cart.hp = UNITS.archer.damage + 1;
    bow.cooldown = 0;
    game.step(1 / 60);
    return game.kills === 1 && game.score === 100 && game.units.length === 1;
  });
  test('commander', 'Volley affects one lane and Rally heals allied squads.', game => {
    game.action('start');
    const ally = game.spawn('knight', 'ally', 0);
    ally.hp = 50;
    const first = game.spawn('knight', 'enemy', 0);
    const second = game.spawn('knight', 'enemy', 1);
    game.command = 100;
    return game.action('volley', { lane: 0 }) && first.hp < first.maxHp && second.hp === second.maxHp &&
      game.action('rally') && ally.hp === 50 + RULES.rallyHeal && game.command === 6;
  });
  test('victory', 'Siege damage captures the gate and unlocks the next stage.', game => {
    game.action('start');
    const crew = game.spawn('siege', 'ally', 1);
    crew.y = FRONT.enemy + 20;
    crew.cooldown = 0;
    game.enemy = 60;
    game.step(1 / 60);
    return game.result === 'win' && game.action('next_level') && game.level === 2 &&
      game.phase === 'playing' && game.tick === 0;
  });
  test('defeat', 'A fallen ward ends the battle and restart resets progress.', game => {
    game.action('start');
    const raider = game.spawn('knight', 'enemy', 1);
    raider.y = FRONT.ally;
    raider.cooldown = 0;
    game.ward = 1;
    game.step(1 / 60);
    return game.result === 'loss' && !game.action('next_level') && game.action('restart') &&
      game.result === null && game.tick === 0 && game.ward === RULES.ward;
  });
  return checks;
}
