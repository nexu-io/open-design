import { FIELD, LEVELS, RULES } from './config.js';

function laneX(lane) {
  return FIELD.firstLane + lane * FIELD.laneGap;
}

export class BalloonGame {
  constructor() {
    this.start(0);
    this.phase = 'title';
  }

  get stage() {
    return LEVELS[this.level];
  }

  start(level) {
    this.level = level;
    this.phase = 'playing';
    this.score = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.chainTime = 0;
    this.charge = 0;
    this.escaped = 0;
    this.popped = 0;
    this.blasts = 0;
    this.rainbow = null;
    this.nextRow = 0;
    this.launchIn = FIELD.rowGap;
    this.balloons = [];
    this.events = [];
    for (let i = 0; i < FIELD.initialRows; i++) {
      this.addRow(FIELD.launch - (FIELD.initialRows - 1 - i) * FIELD.rowGap);
    }
  }

  addRow(y) {
    const row = this.nextRow++;
    const lanes = this.stage.rows[row % this.stage.rows.length];
    for (let lane = 0; lane < FIELD.lanes; lane++) {
      if (lanes[lane] === '.') continue;
      this.balloons.push({ id: row * FIELD.lanes + lane, row, lane, y, color: lanes[lane] });
    }
  }

  position(balloon) {
    return {
      x: laneX(balloon.lane) + Math.sin(this.elapsed * 2.4 + balloon.id * 1.23) * 4,
      y: balloon.y + Math.cos(this.elapsed * 2.1 + balloon.id * .77) * 3,
    };
  }

  onField(balloon) {
    return balloon.y >= FIELD.escape && balloon.y <= FIELD.visibleBottom + 6;
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.chainTime = Math.max(0, this.chainTime - dt);
    if (this.chainTime === 0) this.combo = 0;

    const travel = this.stage.speed * dt;
    for (const balloon of this.balloons) balloon.y -= travel;
    this.launchIn -= travel;
    while (this.launchIn <= 0) {
      this.addRow(FIELD.launch + this.launchIn);
      this.launchIn += FIELD.rowGap;
    }

    const escaping = this.balloons.filter(balloon => balloon.y < FIELD.escape);
    if (!escaping.length) return;
    this.balloons = this.balloons.filter(balloon => balloon.y >= FIELD.escape);
    for (const balloon of escaping) {
      if (balloon === this.rainbow) {
        this.rainbow = null;
      } else {
        this.escaped++;
      }
      this.events.push({ type: 'escape', color: balloon.color, ...this.position(balloon) });
    }
    if (this.escaped >= this.stage.limit) this.phase = 'gameover';
  }

  hit(x, y) {
    if (y < FIELD.escape - 11 || y > FIELD.visibleBottom) return null;
    let hit = null;
    let nearest = 1;
    for (const balloon of this.balloons) {
      if (!this.onField(balloon)) continue;
      const center = this.position(balloon);
      const distance = ((center.x - x) / (FIELD.radius + 3)) ** 2 + ((center.y - y) / (FIELD.radius + 5)) ** 2;
      if (distance > nearest) continue;
      nearest = distance;
      hit = balloon;
    }
    return hit;
  }

  group(origin) {
    if (!origin || !this.onField(origin)) return [];
    if (origin.color === 'R') {
      return this.balloons.filter(balloon => this.onField(balloon) && Math.hypot(
        (balloon.lane - origin.lane) * FIELD.laneGap, balloon.y - origin.y,
      ) <= RULES.blastRadius);
    }

    const visited = new Set([origin]);
    const cluster = [origin];
    for (const member of cluster) {
      for (const candidate of this.balloons) {
        if (candidate.color !== origin.color || visited.has(candidate) || !this.onField(candidate)) continue;
        if (Math.abs(candidate.lane - member.lane) + Math.abs(candidate.row - member.row) !== 1) continue;
        visited.add(candidate);
        cluster.push(candidate);
      }
    }
    return cluster;
  }

  popAt(x, y) {
    return this.pop(this.hit(x, y));
  }

  pop(origin) {
    if (this.phase !== 'playing' || !origin || !this.balloons.includes(origin)) return false;

    const group = this.group(origin);
    const rainbow = origin.color === 'R';
    const center = this.position(origin);
    if (group.length < (rainbow ? 1 : RULES.minGroup)) {
      if (group.length) this.events.push({ type: 'miss', id: origin.id, ...center });
      return false;
    }

    const removed = new Set(group);
    const amount = group.length - Number(rainbow);
    this.balloons = this.balloons.filter(balloon => !removed.has(balloon));
    this.popped += amount;
    this.combo = this.chainTime > 0 ? Math.min(RULES.maxCombo, this.combo + 1) : 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.chainTime = RULES.chainSeconds;
    const points = (amount * RULES.pointsPerBalloon + Math.max(0, amount - 2) * 25 + (rainbow ? 225 : 0)) * this.combo;
    this.score += points;
    this.events.push({
      type: rainbow ? 'blast' : 'pop', points, combo: this.combo, ...center,
      balloons: group.map(balloon => ({ ...this.position(balloon), color: balloon.color })),
    });
    if (rainbow) {
      this.rainbow = null;
      this.blasts++;
    } else {
      this.charge = Math.min(RULES.chargeNeeded, this.charge + amount);
      if (!this.rainbow && this.charge === RULES.chargeNeeded) {
        this.rainbow = { ...origin, color: 'R' };
        this.balloons.push(this.rainbow);
        this.charge = 0;
        this.events.push({ type: 'charge', ...center });
      }
    }
    if (this.score >= this.stage.target) {
      this.phase = 'victory';
      this.events.push({ type: 'victory', x: FIELD.width / 2, y: FIELD.height / 2 });
    }
    return true;
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
