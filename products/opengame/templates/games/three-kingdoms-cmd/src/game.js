import { FIELD, SKILLS, STAGES, TROOPS } from './config.js';

export class Game {
  constructor(stage = 0) {
    this.stage = stage;
    this.reset('title');
  }

  reset(phase = 'playing') {
    this.phase = phase;
    this.units = [];
    this.events = [];
    this.lane = 1;
    this.orders = FIELD.initialOrders;
    this.wall = [STAGES[this.stage].wall, FIELD.playerWall];
    this.cooldowns = { guan: 0, zhao: 0 };
    this.rally = 0;
    this.elapsed = 0;
    this.tick = 0;
    this.wave = 0;
    this.nextWave = STAGES[this.stage].waves[0][0];
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.deployLock = 0;
    this.serial = 0;
  }

  selectLane(lane) {
    if (!Number.isInteger(lane) || lane < 0 || lane >= FIELD.lanes.length) return false;
    this.lane = lane;
    return true;
  }

  spawn(kind, lane, side) {
    const spec = TROOPS[kind];
    const strength = side === 0 ? STAGES[this.stage].strength : 1;
    const y = FIELD.gates[side] + (side === 0 ? 12 : -12);
    const unit = { id: ++this.serial, kind, lane, side, y, hp: spec.hp * strength,
      maxHp: spec.hp * strength, strength, attack: 0, flash: 0 };
    this.units.push(unit);
    this.events.push({ type: 'deploy', side, lane, y, kind });
    return unit;
  }

  deploy(kind, lane = this.lane) {
    if (!Object.hasOwn(TROOPS, kind) || this.phase !== 'playing' || this.deployLock ||
        this.orders < TROOPS[kind].cost || !this.selectLane(lane)) return false;
    this.orders -= TROOPS[kind].cost;
    this.deployLock = 0.26;
    this.spawn(kind, lane, 1);
    return true;
  }

  skill(name, lane = this.lane) {
    if (!Object.hasOwn(SKILLS, name) || this.phase !== 'playing' || this.cooldowns[name] ||
        this.orders < SKILLS[name].cost || !this.selectLane(lane)) return false;
    const skill = SKILLS[name];
    this.orders -= skill.cost;
    this.cooldowns[name] = skill.cooldown;
    this.events.push({ type: name, lane, side: 1, y: 340 });
    if (name === 'guan') {
      for (const unit of this.units) {
        if (unit.side === 0 && unit.lane === lane && unit.hp > 0) this.damageUnit(unit, skill.damage);
      }
      this.damageGate(0, 8, lane);
    } else {
      this.rally = skill.duration;
      for (const unit of this.units) {
        if (unit.side === 1 && unit.hp > 0) unit.hp = Math.min(unit.maxHp, unit.hp + skill.healing);
      }
    }
    return true;
  }

  damageUnit(unit, damage) {
    unit.hp -= damage;
    unit.flash = 0.14;
    if (unit.hp > 0) return;
    this.events.push({ type: 'defeat', lane: unit.lane, y: unit.y, side: unit.side });
    if (unit.side !== 0) return;
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 3.2;
    this.kills++;
    const points = 100 + 25 * (this.combo - 1);
    this.score += points;
    this.events.push({ type: 'points', lane: unit.lane, y: unit.y, points, combo: this.combo });
  }

  damageGate(side, damage, lane) {
    this.wall[side] = Math.max(0, this.wall[side] - damage);
    this.events.push({ type: 'gate', side, lane, y: FIELD.gates[side], damage });
    if (this.wall[side] > 0) return;
    this.phase = side === 0 ? 'victory' : 'gameover';
    if (side === 0) this.score += 500 + Math.ceil(this.wall[1]);
  }

  advance(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.elapsed += dt;
    this.orders = Math.min(FIELD.maxOrders, this.orders + FIELD.recovery * dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    this.deployLock = Math.max(0, this.deployLock - dt);
    this.rally = Math.max(0, this.rally - dt);
    for (const name of Object.keys(this.cooldowns)) this.cooldowns[name] = Math.max(0, this.cooldowns[name] - dt);

    const stage = STAGES[this.stage];
    if (this.elapsed >= this.nextWave) {
      const opening = stage.waves[this.wave];
      const [, lane, kind] = opening || [0, ...stage.loop[(this.wave - stage.waves.length) % stage.loop.length]];
      this.spawn(kind, lane, 0);
      this.wave++;
      this.nextWave = stage.waves[this.wave]?.[0] ?? this.nextWave + stage.interval;
    }

    for (const unit of this.units) {
      if (unit.hp <= 0 || this.phase !== 'playing') continue;
      const spec = TROOPS[unit.kind];
      const direction = unit.side === 0 ? 1 : -1;
      const rivalGate = 1 - unit.side;
      let distance = Math.abs(FIELD.gates[rivalGate] - unit.y);
      let target = null;
      for (const rival of this.units) {
        if (rival.side === unit.side || rival.lane !== unit.lane || rival.hp <= 0) continue;
        const gap = Math.abs(rival.y - unit.y);
        if (gap > distance) continue;
        distance = gap;
        target = rival;
      }
      unit.flash = Math.max(0, unit.flash - dt);
      const rallied = unit.side === 1 && this.rally > 0;
      unit.attack = Math.max(0, unit.attack - dt * (rallied ? 1.5 : 1));
      const range = target ? spec.range : Math.min(spec.range, 44);
      if (distance > range) {
        const heading = target ? Math.sign(target.y - unit.y) : direction;
        unit.y += heading * Math.min(distance - range, dt * spec.speed * (rallied ? 1.28 : 1));
      } else if (unit.attack === 0) {
        unit.attack = spec.rate;
        const multiplier = target ? (spec.beats === target.kind ? 1.65 : 1) : (unit.kind === 'siege' ? 2 : 1);
        const damage = spec.damage * unit.strength * multiplier;
        this.events.push({ type: 'attack', kind: unit.kind, side: unit.side, lane: unit.lane,
          from: unit.y, y: target?.y ?? FIELD.gates[rivalGate] });
        if (target) this.damageUnit(target, damage);
        else this.damageGate(rivalGate, damage * FIELD.gateDamage[unit.side], unit.lane);
      }
    }
    this.units = this.units.filter(unit => unit.hp > 0);
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, verify) => {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  };
  check('stageBalance', 'Ten stages have valid lane and troop assignments and escalating walls.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) =>
      (!index || stage.wall > STAGES[index - 1].wall) &&
      [...stage.waves, ...stage.loop.map(wave => [0, ...wave])].every(([,lane,kind]) =>
        Number.isInteger(lane) && lane >= 0 && lane < FIELD.lanes.length && Object.hasOwn(TROOPS, kind))));
  check('deployment', 'Deployment spends orders once and validates lanes and troop types.', () => {
    const game = new Game();
    game.reset();
    return !game.deploy('siege', 3) && !game.deploy('constructor') && game.deploy('siege', 2) &&
      !game.deploy('archers') && game.orders === 2 && game.units[0].lane === 2;
  });
  check('counter', 'Cavalry deals bonus damage to archers.', () => {
    const game = new Game();
    game.reset();
    const cavalry = game.spawn('cavalry', 0, 1);
    const archers = game.spawn('archers', 0, 0);
    cavalry.y = archers.y + 15;
    game.advance(1 / 60);
    return game.kills === 1 && game.score === 100;
  });
  check('cleave', 'Jade Cleave hits the selected lane and starts its cooldown.', () => {
    const game = new Game();
    game.reset();
    const other = game.spawn('archers', 0, 0);
    game.spawn('archers', 1, 0);
    return game.skill('guan', 1) && !game.skill('guan', 1) && other.hp === other.maxHp && game.kills === 1;
  });
  check('rally', 'Silver Rally heals allied formations and activates the speed bonus.', () => {
    const game = new Game();
    game.reset();
    const ally = game.spawn('siege', 1, 1);
    ally.hp -= 20;
    return game.skill('zhao') && ally.hp === ally.maxHp && game.rally === SKILLS.zhao.duration;
  });
  check('clock', 'Only advancing a live battle moves the clock or opens a hostile wave.', () => {
    const game = new Game();
    game.advance(1);
    if (game.tick !== 0) return false;
    game.reset();
    for (let frame = 0; frame < 250; frame++) game.advance(1 / 60);
    game.phase = 'paused';
    game.advance(1);
    return game.tick === 250 && game.units.some(unit => unit.side === 0);
  });
  check('outcomes', 'Both gates resolve correctly and a restart clears battle state.', () => {
    const game = new Game();
    game.reset();
    game.damageGate(0, 999, 1);
    if (game.phase !== 'victory' || game.score <= 500) return false;
    game.reset();
    game.damageGate(1, 999, 1);
    return game.phase === 'gameover' && game.wall[1] === 0 && game.score === 0;
  });
  return checks;
}
