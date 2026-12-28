import { CARS, LANES, RACE, ROAD, STAGES, clamp, mix } from './config.js';

export function freshGarage(data = {}) {
  const count = value => Number.isFinite(value) ? clamp(Math.floor(value), 0, 999999) : 0;
  const cars = CARS.map((_, index) => count(data.cars?.[index]));
  if (!cars.some(Boolean)) cars[0] = 1;
  const equipped = cars[data.equipped] && Number.isInteger(data.equipped)
    ? data.equipped : cars.findIndex(Boolean);
  return {
    cars, equipped,
    credits: Number.isFinite(data.credits) ? count(data.credits) : 120,
    marks: STAGES.map((_, index) => count(data.marks?.[index])),
  };
}

function buildCourse(stage, level) {
  const pads = Array.from({ length: Math.floor((stage.length - 160) / 78) + 1 }, (_, index) => ({
    x: LANES[stage.pads[index % stage.pads.length]],
    z: 86 + index * 78,
    used: false,
  }));
  const traffic = [];
  const interval = 91 - stage.density * 9;
  for (let index = 0; 112 + index * interval < stage.length - 45; index++) {
    const z = 112 + index * interval;
    const nextPad = pads.find(pad => pad.z >= z - 12);
    const avoid = nextPad && Math.abs(z - nextPad.z) < 23 ? LANES.indexOf(nextPad.x) : -1;
    let lane = (index * 2 + Math.floor(index / 3) + level) % LANES.length;
    if (lane === avoid) lane = (lane + 1) % LANES.length;
    traffic.push({ x: LANES[lane], z, color: index % 4, passed: false, lastZ: z, pace: 2.5 + index % 3 });
  }
  return { pads, traffic };
}

export class DriftGame {
  constructor(garage) {
    this.garage = freshGarage(garage);
    this.select(0);
  }

  select(level) {
    this.level = clamp(Math.trunc(level) || 0, 0, STAGES.length - 1);
    this.reset('title');
  }

  reset(phase) {
    this.phase = phase;
    this.stage = STAGES[this.level];
    this.player = { x: 0, z: 0, speed: 29, steer: 0, target: 0, turbo: 0, charge: 0, impact: 0 };
    this.rivals = [
      { x: LANES[2], z: 13, pace: this.stage.rival, offset: 1.2, lane: 2, color: 0 },
      { x: LANES[0], z: 23, pace: this.stage.rival - .7, offset: 3.7, lane: 0, color: 1 },
      { x: LANES[1], z: 32, pace: this.stage.rival - 1.35, offset: 5.6, lane: 1, color: 2 },
    ];
    Object.assign(this, buildCourse(this.stage, this.level));
    this.finalRank = null;
    this.time = 0;
    this.tick = 0;
    this.score = 0;
    this.boosts = 0;
    this.hits = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboTime = 0;
    this.driftTime = 0;
    this.payout = 0;
    this.events = [];
  }

  start() { this.reset('playing'); }
  pause() { if (this.phase === 'playing') this.phase = 'paused'; }
  resume() { if (this.phase === 'paused') this.phase = 'playing'; }
  next() {
    this.level = (this.level + 1) % STAGES.length;
    this.start();
  }

  steer(x) {
    if (this.phase === 'playing' && Number.isFinite(x)) {
      this.player.target = clamp(x, -ROAD.steeringLimit, ROAD.steeringLimit);
    }
  }

  shift(direction) {
    const target = this.player.target;
    const lane = LANES.reduce((nearest, x, index) => Math.abs(x - target) < Math.abs(LANES[nearest] - target) ? index : nearest, 0);
    this.steer(LANES[clamp(lane + direction, 0, LANES.length - 1)]);
  }

  buy() {
    if (this.phase !== 'title' || this.garage.credits < RACE.cratePrice) return false;
    this.garage.credits -= RACE.cratePrice;
    this.garage.cars[0]++;
    return true;
  }

  equip(tier) {
    if (this.phase !== 'title' || !Number.isInteger(tier) || !this.garage.cars[tier]) return false;
    this.garage.equipped = tier;
    return true;
  }

  merge(tier) {
    const { cars } = this.garage;
    if (this.phase !== 'title' || !Number.isInteger(tier) || !CARS[tier + 1] || !(cars[tier] >= 2)) return false;
    cars[tier] -= 2;
    cars[tier + 1]++;
    this.equip(tier + 1);
    return true;
  }

  get rank() {
    return this.finalRank ?? 1 + this.rivals.filter(rival => rival.z > this.player.z).length;
  }

  award(type, points) {
    if (points) {
      this.combo++;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.comboTime = 5;
      points *= Math.min(this.combo, 5);
      this.score += points;
    }
    this.events.push({ type, points, combo: this.combo });
  }

  boost(manual = true) {
    if (this.phase !== 'playing' || (manual && this.player.charge < 1)) return false;
    this.player.charge = manual ? 0 : Math.min(1, this.player.charge + .28);
    this.player.turbo = RACE.turboTime;
    this.boosts++;
    this.award('boost', 100);
    return true;
  }

  finish(rank = this.rank) {
    this.finalRank = rank;
    const won = rank === 1;
    this.phase = won ? 'victory' : 'gameover';
    this.payout = 45 + (4 - rank) * 18 + Math.min(50, this.boosts * 5) + (won ? 35 : 0);
    this.garage.credits += this.payout;
    if (won) this.garage.marks[this.level] = Math.max(this.garage.marks[this.level], this.score);
    this.award(won ? 'win' : 'loss', 0);
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.time += dt;
    const { player, stage } = this;
    const car = CARS[this.garage.equipped];
    const oldX = player.x;
    const oldZ = player.z;
    player.x = mix(oldX, player.target, 1 - Math.exp(-car.grip * dt));
    player.steer = (player.x - oldX) / dt;
    player.impact = Math.max(0, player.impact - dt);
    player.turbo = Math.max(0, player.turbo - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;

    const draft = this.rivals.some(rival => rival.z - player.z > 3 && rival.z - player.z < 15 && Math.abs(rival.x - player.x) < 1.15);
    const sliding = Math.abs(player.steer) > RACE.driftThreshold;
    this.driftTime = sliding ? this.driftTime + dt : Math.max(0, this.driftTime - dt * 1.8);
    if (this.driftTime >= .43) {
      this.driftTime = 0;
      this.award('drift', 35);
    }
    player.charge = Math.min(1, player.charge + dt * (draft ? .16 : sliding ? .085 : .028));
    const speedLimit = (car.speed + (player.turbo > 0 ? RACE.turboSpeed : 0) + (draft ? 2.5 : 0)) * (player.impact > 0 ? .65 : 1);
    player.speed += clamp(speedLimit - player.speed, -35 * dt, (player.turbo > 0 ? 42 : RACE.acceleration) * dt);
    player.z += player.speed * dt;

    for (const pad of this.pads) {
      if (!pad.used && oldZ <= pad.z + 3.2 && player.z >= pad.z - 3.2 && Math.abs(player.x - pad.x) < RACE.padWidth) {
        pad.used = true;
        this.boost(false);
      }
    }

    for (const traffic of this.traffic) {
      if (traffic.passed) continue;
      traffic.lastZ = traffic.z;
      traffic.z += traffic.pace * dt;
      const gap = traffic.z - player.z;
      const lateral = Math.abs(traffic.x - player.x);
      if (gap < 2.25 && traffic.lastZ - oldZ > -2.25 && lateral < RACE.collisionWidth) {
        traffic.passed = true;
        this.hits++;
        this.combo = 0;
        player.impact = .82;
        player.speed *= .56;
        player.turbo = 0;
        this.award('hit', 0);
      } else if (gap < -2.25) {
        traffic.passed = true;
        if (lateral < 2.18) this.award('close', 60);
      }
    }

    let finishAhead = 0;
    const finishing = player.z >= stage.length;
    const fraction = finishing ? (stage.length - oldZ) / (player.z - oldZ) : 1;
    for (const rival of this.rivals) {
      const previous = rival.z;
      rival.x = LANES[rival.lane]
        + Math.sin(this.time * .86 + rival.offset) * .48;
      rival.z += (rival.pace + Math.sin(this.time * .71 + rival.offset) * 2) * dt;
      if (previous > oldZ && rival.z <= player.z) this.award('pass', 85);
      if (finishing && mix(previous, rival.z, fraction) >= stage.length) finishAhead++;
    }
    if (finishing) {
      player.z = stage.length;
      this.finish(1 + finishAhead);
    }
  }

  stats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1, rank: this.rank,
      speed: Math.round(this.player.speed * 7.2), distance: Math.round(this.player.z * RACE.metersPerUnit),
      progress: this.player.z / this.stage.length, time: this.time, boosts: this.boosts,
      combo: this.combo, bestCombo: this.bestCombo, hits: this.hits,
      charge: this.player.charge, credits: this.garage.credits,
    };
  }
}
