import { OBJECTS, STAGES, TRUCK } from './config.js';

const symbols = { C: 'crate', R: 'rival', B: 'barrier' };
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const objectLane = object => object.lane + (object.type === 'rival'
  ? Math.sin(object.position * .11 + object.z * .06) * .19 : 0);

export class Game {
  constructor() {
    this.load(0, 'ready');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.x = 0;
    this.lane = 0;
    this.z = 0;
    this.tick = 0;
    this.score = 0;
    this.hits = 0;
    this.combo = 0;
    this.chain = 0;
    this.hull = TRUCK.hull;
    this.charge = 100;
    this.boostTime = 0;
    this.brakeTime = 0;
    this.speed = this.stage.speed;
    this.events = [];
    this.objects = this.stage.rows.flatMap(([z, row]) => [...row].flatMap((symbol, lane) =>
      symbols[symbol] ? [{ position: z, z, lane: lane - 1, type: symbols[symbol], spent: false }] : []));
  }

  act(action) {
    switch (action) {
      case 'start':
      case 'restart':
        this.load(this.level);
        return true;
      case 'select_previous':
      case 'select_next':
        if (this.phase !== 'ready') return false;
        this.load(clamp(this.level + (action === 'select_next' ? 1 : -1), 0, STAGES.length - 1), 'ready');
        return true;
      case 'title':
        this.load(this.level, 'ready');
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.level === STAGES.length - 1) return false;
        this.load(this.level + 1);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
    }

    if (this.phase !== 'playing') return false;
    switch (action) {
      case 'left':
      case 'right':
        this.lane = clamp(this.lane + (action === 'left' ? -1 : 1), -1, 1);
        return true;
      case 'center':
        this.lane = 0;
        return true;
      case 'brake':
        this.brakeTime = .65;
        return true;
      case 'boost':
      case 'slam':
        if (this.charge < TRUCK.boostCost || this.boostTime > 0) return false;
        this.charge -= TRUCK.boostCost;
        this.boostTime = TRUCK.boostSeconds;
        this.events.push({ type: 'boost' });
        return true;
      default:
        return false;
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.x += (this.lane - this.x) * (1 - Math.exp(-TRUCK.laneRate * dt));
    this.chain = Math.max(0, this.chain - dt);
    if (!this.chain) this.combo = 0;

    const boosted = this.boostTime > 0;
    this.boostTime = Math.max(0, this.boostTime - dt);
    this.charge = clamp(this.charge + TRUCK.recharge * dt, 0, 100);
    const multiplier = boosted ? TRUCK.boostSpeed : this.brakeTime > 0 ? TRUCK.brakeSpeed : 1;
    this.brakeTime = Math.max(0, this.brakeTime - dt);
    this.speed += (this.stage.speed * multiplier - this.speed) * (1 - Math.exp(-7 * dt));

    const previous = this.z;
    this.z = Math.min(this.stage.length, previous + this.speed * dt);
    for (const object of this.objects) {
      const oldPosition = object.z;
      // Rivals pull slowly away as the truck approaches their row.
      if (object.type === 'rival' && oldPosition - previous < 50 && oldPosition - previous > 1) {
        object.z = Math.min(object.position + 7, object.z + 5 * dt);
      }
      if (object.spent || object.z > this.z) continue;
      object.spent = true;
      if (oldPosition >= previous && Math.abs(this.x - objectLane(object)) <= OBJECTS[object.type].width) {
        this.collide(object, boosted);
        if (this.hull === 0) break;
      }
    }

    if (this.hull === 0 || this.z >= this.stage.length) {
      this.phase = this.hull > 0 && this.hits >= this.stage.goal ? 'win' : 'loss';
      this.events.push({ type: this.phase });
    }
  }

  collide(object, boosted) {
    const spec = OBJECTS[object.type];
    const damage = boosted ? 0 : spec.damage;
    if (damage) {
      this.hull = Math.max(0, this.hull - damage);
      this.combo = 0;
      this.chain = 0;
      this.speed *= .69;
      this.brakeTime = .35;
      this.events.push({ type: 'damage', x: this.x, damage, color: spec.color });
      return;
    }
    this.hits++;
    this.combo++;
    this.chain = TRUCK.chainSeconds;
    const points = spec.points * Math.min(5, this.combo);
    this.score += points;
    this.events.push({ type: 'hit', x: this.x, points, combo: this.combo, color: spec.color, object: object.type });
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: this.z } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, hits: this.hits, goal: this.stage.goal,
      combo: this.combo, hull: this.hull, distance: this.z, speed: this.speed, charge: this.charge };
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new Game();
  const initial = game.getState();
  const ready = check(initial.phase === 'ready' && initial.result === null && initial.players[initial.selfId].connected,
    'A new simulation exposes a connected player at the title.');
  const playable = STAGES.every(stage => {
    let last = 0;
    const enough = stage.rows.filter(([, row]) => row.includes('C')).length >= stage.goal;
    return enough && stage.rows.every(([distance, row]) => {
      const valid = distance > last && distance < stage.length && /^[CRB.]{3}$/.test(row);
      last = distance;
      return valid;
    });
  });
  const stages = check(playable && STAGES.length >= 8 && STAGES.length <= 12, 'Every stage has ordered rows and a reachable smash target.');
  game.act('start');
  game.step(1 / 60);
  const tick = game.getStats().tick;
  game.act('pause');
  game.step(1 / 60);
  const paused = game.getStats().tick === tick;
  game.act('resume');
  game.step(1 / 60);
  const clock = check(paused && game.getStats().tick === tick + 1 && game.getStats().tick === game.getStats().tick,
    'Simulation advances ticks only during live play.');
  game.act('left');
  for (let frame = 0; frame < 150; frame++) game.step(1 / 60);
  const steering = check(game.x < -.9 && game.hits === 1 && game.score === OBJECTS.crate.points,
    'Steering into a crate registers a smash and awards points.');
  const rival = game.objects.find(object => object.type === 'rival');
  game.load(0);
  game.x = objectLane(rival);
  game.lane = game.x;
  game.z = rival.z - .1;
  game.act('boost');
  game.step(1 / 60);
  const boost = check(game.hull === TRUCK.hull && game.hits === 1 && game.charge < 100,
    'Slam spends charge and protects the hull on impact.');
  game.z = game.stage.length - .1;
  game.step(1 / 60);
  const lost = game.getState().result === 'loss';
  game.act('restart');
  game.hits = game.stage.goal;
  game.z = game.stage.length - .1;
  game.step(1 / 60);
  const won = game.getState().result === 'win';
  game.act('next_level');
  const results = check(lost && won && game.level === 1 && game.tick === 0 && game.score === 0,
    'Finish checks the objective and advances to a clean stage after a win.');
  return { ready, stages, clock, steering, boost, results };
}
