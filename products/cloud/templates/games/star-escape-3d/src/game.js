import { LEVELS, TRACK, laneX, sectorLength } from './config.js';

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export class Flight {
  constructor() {
    this.level = 0;
    this.endless = false;
    this.tick = 0;
    this.reset('title');
  }

  get sector() { return LEVELS[this.level]; }
  get progress() { return (this.distance - this.origin) / sectorLength(this.sector); }
  get speed() { return this.sector.speed * (this.boost > 0 ? TRACK.boostSpeed : 1); }

  reset(phase) {
    Object.assign(this, {
      phase, x: 0, target: 0, bank: 0, distance: 0, origin: 0, score: 0,
      combo: 0, charges: 0, hull: TRACK.hull, grace: 0, boost: 0,
      row: 0, objects: [], events: [],
    });
    this.fill();
  }

  select(level, endless = false) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.endless = endless;
    this.reset('title');
    return true;
  }

  action(type, value) {
    switch (type) {
      case 'start': if (this.phase !== 'title') return false; this.reset('playing'); return true;
      case 'restart': this.reset('playing'); return true;
      case 'title': this.reset('title'); return true;
      case 'pause': if (this.phase !== 'playing') return false; this.phase = 'paused'; return true;
      case 'resume': if (this.phase !== 'paused') return false; this.phase = 'playing'; return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level === LEVELS.length - 1) return false;
        this.level++;
        this.reset('playing');
        return true;
      case 'left': return this.action('steer', this.target - TRACK.laneWidth);
      case 'right': return this.action('steer', this.target + TRACK.laneWidth);
      case 'steer':
        if (this.phase !== 'playing' || !Number.isFinite(value)) return false;
        this.target = clamp(value, -TRACK.limit, TRACK.limit);
        return true;
      default: return false;
    }
  }

  fill() {
    const { gap, rows } = this.sector;
    while (this.row < rows.length) {
      const z = this.origin + TRACK.firstRow + this.row * gap;
      if (z > this.distance + TRACK.lookAhead) break;
      [...rows[this.row]].forEach((kind, lane) => {
        if (kind !== '.') this.objects.push({ kind, x: laneX(lane), z, seed: this.row * 5 + lane });
      });
      this.row++;
    }
  }

  cross(object) {
    const range = { '+': 0.93, R: 1.06, X: 1.28 }[object.kind];
    if (Math.abs(this.x - object.x) >= range) return;
    if (object.kind === '+') {
      this.charges++;
      this.combo++;
      const points = 100 + 25 * (Math.min(this.combo, 8) - 1);
      this.score += points;
      this.boost = TRACK.boostTime;
      this.events.push({ type: 'charge', x: this.x, points, combo: this.combo });
    } else if (this.grace <= 0) {
      this.hull--;
      this.combo = 0;
      this.grace = TRACK.grace;
      this.boost = 0;
      this.events.push({ type: 'impact', x: this.x });
      if (!this.hull) this.phase = 'gameover';
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    const previous = this.x;
    this.x += (this.target - this.x) * (1 - Math.exp(-TRACK.steering * dt));
    const lean = clamp((this.x - previous) / dt * 0.042, -0.78, 0.78);
    this.bank += (lean - this.bank) * (1 - Math.exp(-10 * dt));
    const travel = this.speed * dt;
    this.distance += travel;
    this.score += travel * 2;
    this.grace -= dt;
    this.boost = Math.max(0, this.boost - dt);
    this.fill();
    for (const object of this.objects) {
      if (object.crossed || object.z > this.distance) continue;
      object.crossed = true;
      this.cross(object);
      if (this.phase !== 'playing') break;
    }
    this.objects = this.objects.filter(object => object.z > this.distance - 14 && !(object.crossed && object.kind === '+'));
    if (this.phase !== 'playing' || this.progress < 1) return;
    if (!this.endless) {
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
      return;
    }
    this.origin += sectorLength(this.sector);
    this.level = (this.level + 1) % LEVELS.length;
    this.row = 0;
    this.fill();
    this.events.push({ type: 'sector' });
  }

  drainEvents() { return this.events.splice(0); }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const flight = new Flight();
  const starts = flight.phase === 'title' && flight.action('start');
  flight.action('right');
  for (let i = 0; i < 10; i++) flight.step(1 / 60);
  const moves = flight.x > 0 && flight.distance > 0 && flight.tick === 10;
  flight.action('pause');
  flight.step(1 / 60);
  const pauses = flight.tick === 10 && flight.action('resume');
  flight.reset('playing');
  while (flight.distance < TRACK.firstRow) flight.step(1 / 60);
  const charges = flight.charges === 1 && flight.boost > 0 && flight.combo === 1;
  for (let i = 0; i < 3; i++) {
    flight.grace = 0;
    flight.cross({ kind: 'X', x: flight.x });
  }
  const loses = flight.phase === 'gameover' && flight.hull === 0;
  flight.action('restart');
  flight.distance = sectorLength(flight.sector);
  flight.step(1 / 60);
  const advances = flight.phase === 'victory' && flight.action('next_level') && flight.level === 1;
  const courses = LEVELS.every((level, index) => {
    if (!level.rows.every(row => /^[RX+.]+$/.test(row) && row.length === TRACK.lanes && row.split('+').length === 2)) return false;
    const pilot = new Flight();
    pilot.select(index);
    pilot.action('start');
    const dt = 1 / 60;
    const frames = Math.ceil(sectorLength(level) / (level.speed * dt)) + 1;
    for (let frame = 0; frame < frames && pilot.phase === 'playing'; frame++) {
      const row = level.rows.findIndex((_, i) => TRACK.firstRow + i * level.gap > pilot.distance);
      if (row >= 0) pilot.action('steer', laneX(level.rows[row].indexOf('+')));
      pilot.step(dt);
    }
    return pilot.phase === 'victory' && pilot.hull === TRACK.hull && pilot.charges === level.rows.length;
  });
  return {
    launch: check(starts, 'Ready enters live flight.'),
    steering: check(moves, 'Right steering, distance and tick advance in simulation.'),
    pause: check(pauses, 'Paused simulation freezes tick and can resume.'),
    charge: check(charges, 'The first charge awards combo points and activates boost.'),
    hull: check(loses, 'Three impacts deplete the hull and end the flight.'),
    finish: check(advances, 'Retry resets the flight and a cleared sector can advance.'),
    courses: check(courses, 'All ten formations mark a traversable charge line.'),
  };
}
