import { FIELD, RULES, STAGES, TROOPS } from './config.js';

export class Clash {
  constructor() {
    this.level = 0;
    this.reset('ready');
  }

  get stage() { return STAGES[this.level]; }

  reset(phase = 'playing') {
    this.phase = phase;
    this.result = null;
    this.time = this.tick = this.score = this.kills = this.combo = this.bestCombo = 0;
    this.lastKill = -Infinity;
    this.gates = [RULES.gateHp, this.stage.hp];
    this.supply = this.stage.supply;
    this.recruit = 'blade';
    this.orderAt = this.rallyUntil = this.rallyAt = 0;
    this.wave = 0;
    this.waveAt = 5.2;
    this.units = [];
    this.shots = [];
    this.events = [];
    this.orderCount = 0;
    this.lastLane = 1;
  }

  selectStage(index) {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    this.level = index;
    this.reset('ready');
    return true;
  }

  act({ type, lane, unit, level }) {
    if (type === 'select_stage' && this.phase !== 'playing') return this.selectStage(level);
    if ((type === 'start' && this.phase === 'ready') || type === 'restart') {
      this.reset();
      return true;
    }
    if (type === 'next_level' && this.phase === 'win' && this.level + 1 < STAGES.length) {
      this.level++;
      this.reset();
      return true;
    }
    if (type === 'title') { this.reset('ready'); return true; }
    if (type === 'pause' && this.phase === 'playing') { this.phase = 'paused'; return true; }
    if (type === 'resume' && this.phase === 'paused') { this.phase = 'playing'; return true; }
    if (this.phase !== 'playing') return false;
    if (type === 'select_unit' && Object.hasOwn(TROOPS, unit)) {
      this.recruit = unit;
      return true;
    }
    if (type === 'deploy') return this.deploy(lane ?? this.lastLane, unit ?? this.recruit);
    if (type === 'rally' && this.supply >= RULES.rallyCost && this.time >= this.rallyAt) {
      this.supply -= RULES.rallyCost;
      this.rallyUntil = this.time + RULES.rallyDuration;
      this.rallyAt = this.time + RULES.rallyCooldown;
      this.events.push({ type: 'rally' });
      return true;
    }
    return false;
  }

  deploy(lane, unit) {
    if (!Number.isInteger(lane) || FIELD.lanes[lane] === undefined || !Object.hasOwn(TROOPS, unit)) return false;
    const { cost } = TROOPS[unit];
    if (this.supply < cost || this.time < this.orderAt) {
      this.events.push({ type: 'denied', lane, cost });
      return false;
    }
    this.supply -= cost;
    this.orderAt = this.time + RULES.orderDelay;
    this.lastLane = lane;
    this.orderCount++;
    this.spawn(0, lane, unit);
    return true;
  }

  spawn(side, lane, kind) {
    const power = side ? this.stage.power : 1;
    const maxHp = Math.round(TROOPS[kind].hp * power);
    const busy = this.units.some(unit => unit.side === side && unit.lane === lane && Math.abs(unit.x - FIELD.spawn[side]) < 8);
    const x = FIELD.spawn[side] - (busy ? 22 : 0) * (side ? -1 : 1);
    this.units.push({ side, lane, kind, x, hp: maxHp, maxHp, power, cooldown: 0, swing: 0, hit: 0, stride: 0, moving: false });
    this.events.push({ type: 'spawn', side, x, lane, kind });
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.time += dt;
    this.tick++;
    this.supply = Math.min(RULES.supplyCap, this.supply + dt * (RULES.supplyPerSecond + this.level * RULES.supplyPerStage));
    if (this.time - this.lastKill > RULES.comboWindow) this.combo = 0;
    if (this.time >= this.waveAt) {
      const wave = this.stage.waves[this.wave++ % this.stage.waves.length];
      for (const [lane, kind] of wave) this.spawn(1, lane, kind);
      this.waveAt += this.stage.clock;
    }
    for (const unit of this.units) {
      if (this.phase !== 'playing') break;
      if (unit.hp > 0) this.move(unit, dt);
    }
    for (const shot of this.shots) {
      if (this.phase !== 'playing') break;
      shot.left = Math.max(0, shot.left - dt);
      if (shot.left === 0) this.strike(shot);
    }
    this.shots = this.shots.filter(shot => shot.left > 0);
    this.units = this.units.filter(unit => unit.hp > 0);
  }

  move(unit, dt) {
    const troop = TROOPS[unit.kind], direction = unit.side ? -1 : 1;
    const gate = FIELD.gates[1 - unit.side];
    let target, distance = (gate - unit.x) * direction;
    let space = Infinity;
    for (const other of this.units) {
      if (other === unit || other.hp <= 0 || other.lane !== unit.lane) continue;
      const ahead = (other.x - unit.x) * direction;
      if (other.side === unit.side) {
        if (ahead > 0) space = Math.min(space, ahead);
      } else if (ahead >= -4 && ahead < distance) {
        distance = Math.max(0, ahead);
        target = other;
      }
    }
    unit.cooldown = Math.max(0, unit.cooldown - dt);
    unit.swing = Math.max(0, unit.swing - dt);
    unit.hit = Math.max(0, unit.hit - dt);
    unit.moving = distance > troop.range && space > 16;
    if (unit.moving) {
      const distanceMoved = Math.min(troop.speed * dt, distance - troop.range, space - 16);
      unit.x += direction * distanceMoved;
      unit.stride += distanceMoved * 0.105;
    }
    if (distance > troop.range || unit.cooldown > 0) return;
    unit.cooldown = troop.cycle;
    unit.swing = troop.reach;
    const boosted = !unit.side && this.time < this.rallyUntil;
    const damage = troop.damage * unit.power * (boosted ? RULES.rallyPower : 1);
    if (unit.kind === 'bow') {
      const end = target?.x ?? gate;
      const duration = Math.max(0.10, Math.abs(end - unit.x) / 465);
      this.shots.push({ side: unit.side, lane: unit.lane, from: unit.x, end, duration, left: duration, target, damage });
      this.events.push({ type: 'arrow', side: unit.side });
    } else {
      this.strike({ side: unit.side, lane: unit.lane, target, damage });
    }
  }

  strike({ side, lane, target, damage }) {
    if (target && target.hp <= 0) return;
    const gateSide = 1 - side;
    const x = target?.x ?? FIELD.gates[gateSide];
    this.events.push({ type: target ? 'hit' : 'gate', side, lane, x });
    if (target) {
      target.hp -= damage;
      target.hit = 0.16;
      if (target.hp > 0) return;
      let points = 0;
      if (side === 0) {
        this.kills++;
        this.combo = this.time - this.lastKill <= RULES.comboWindow ? this.combo + 1 : 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        this.lastKill = this.time;
        points = 80 + Math.min(10, this.combo) * 20;
        this.score += points;
        this.supply = Math.min(RULES.supplyCap, this.supply + RULES.killSupply);
      }
      this.events.push({ type: 'fall', side: target.side, lane, x, points, combo: this.combo });
      return;
    }
    this.gates[gateSide] = Math.max(0, this.gates[gateSide] - damage);
    if (this.gates[gateSide] > 0) return;
    this.phase = this.result = side === 0 ? 'win' : 'loss';
    if (side === 0) this.score += 500 + (this.level + 1) * 100;
    this.events.push({ type: this.result, side, lane, x });
  }

  getState() {
    const front = this.units.reduce((lead, unit) => !unit.side && (!lead || unit.x > lead.x) ? unit : lead, null);
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: front?.x ?? 0, z: front ? FIELD.lanes[front.lane] : 0 } },
      phase: this.phase,
      result: this.result,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, kills: this.kills, combo: this.combo,
      bestCombo: this.bestCombo, supply: Math.floor(this.supply), elapsed: this.time,
      gateHp: Math.ceil(this.gates[0]), enemyGateHp: Math.ceil(this.gates[1]),
    };
  }
}

export function runSelfTests() {
  const checks = {
    'Ready and campaign selection': game => game.getState().phase === 'ready' && game.selectStage(9) &&
      game.getStats().level === 10 && !game.selectStage(10),
    'Deployment consumes supply': game => game.act({ type: 'start' }) &&
      game.act({ type: 'deploy', lane: 2, unit: 'bow' }) && game.supply === game.stage.supply - TROOPS.bow.cost &&
      game.getState().players['player-1'].z === FIELD.lanes[2] && !game.act({ type: 'deploy', lane: 1 }),
    'Only a live step moves tick': game => {
      game.step(0.02);
      game.act({ type: 'start' });
      game.step(0.02);
      game.act({ type: 'pause' });
      game.step(0.02);
      const paused = game.getStats().tick === 1 && game.getStats().tick === 1;
      game.act({ type: 'resume' });
      game.step(0.02);
      return paused && game.getStats().tick === 2;
    },
    'Scripted waves and movement': game => {
      game.reset();
      for (let frame = 0; frame < 200; frame++) game.step(0.03);
      return game.wave === 1 && game.units.some(unit => unit.side && unit.x < FIELD.spawn[1]);
    },
    'Rally has a cost and cooldown': game => game.act({ type: 'start' }) && game.act({ type: 'rally' }) &&
      !game.act({ type: 'rally' }) && game.supply === game.stage.supply - RULES.rallyCost &&
      game.rallyUntil === RULES.rallyDuration,
    'Battle scores and advances': game => {
      game.reset();
      game.spawn(1, 1, 'blade');
      game.strike({ side: 0, lane: 1, target: game.units[0], damage: 999 });
      game.strike({ side: 0, lane: 1, damage: 999 });
      return game.getState().result === 'win' && game.getStats().score === 700 &&
        game.act({ type: 'next_level' }) && game.level === 1 && game.getStats().tick === 0;
    },
    'Defeat and restart clear state': game => {
      game.reset();
      game.strike({ side: 1, lane: 1, damage: 999 });
      return game.getState().result === 'loss' && game.act({ type: 'restart' }) &&
        game.getState().result === null && game.gates[0] === RULES.gateHp && game.units.length === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check(new Clash()));
      return [name, { pass, detail: pass ? 'Passed on an isolated battle.' : 'Unexpected battle state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
