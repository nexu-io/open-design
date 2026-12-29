import { DRIVE, RIDES, STAGES } from './config.js';

const mix = (a, b, t) => a + (b - a) * t;
const limit = (v, low, high) => Math.max(low, Math.min(high, v));
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const between = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];

export function makeTrack(stage) {
  const points = stage.points;
  const bends = points.map((point, i) => {
    const previous = points.at(i - 1);
    const next = points[(i + 1) % points.length];
    const incoming = distance(point, previous), outgoing = distance(point, next);
    const spread = Math.min(stage.radius, incoming * 0.46, outgoing * 0.46);
    const entry = between(point, previous, spread / incoming);
    const exit = between(point, next, spread / outgoing);
    const turn = Math.sign((point[0] - entry[0]) * (exit[1] - point[1]) -
      (point[1] - entry[1]) * (exit[0] - point[0]));
    return { point, entry, exit, turn, start: 0, end: 0 };
  });
  let length = 0;
  const samples = [];
  const add = (position, dx, dz) => {
    const last = samples.at(-1);
    if (last) length += distance(position, [last.x, last.z]);
    const size = Math.hypot(dx, dz);
    samples.push({ x: position[0], z: position[1], dx: dx / size, dz: dz / size, s: length });
  };
  const origin = between(bends[0].exit, bends[1].entry, 0.47);
  const straight = (from, to, first = false) => {
    const pieces = Math.max(1, Math.ceil(distance(from, to) / 2));
    for (let i = first ? 0 : 1; i <= pieces; i++) {
      add(between(from, to, i / pieces), to[0] - from[0], to[1] - from[1]);
    }
  };
  const corners = [...bends.slice(1), bends[0]];
  let from = origin;
  for (const bend of corners) {
    straight(from, bend.entry, from === origin);
    bend.start = length;
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const a = between(bend.entry, bend.point, t);
      const b = between(bend.point, bend.exit, t);
      add(between(a, b, t), b[0] - a[0], b[1] - a[1]);
    }
    bend.end = length;
    from = bend.exit;
  }
  straight(from, origin);
  function sample(at) {
    const s = ((at % length) + length) % length;
    let lo = 0, hi = samples.length - 1;
    while (hi - lo > 1) {
      const middle = (lo + hi) >> 1;
      if (samples[middle].s <= s) lo = middle;
      else hi = middle;
    }
    const a = samples[lo], b = samples[hi], t = (s - a.s) / (b.s - a.s);
    const dx = mix(a.dx, b.dx, t), dz = mix(a.dz, b.dz, t);
    const norm = Math.hypot(dx, dz);
    return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), dx: dx / norm, dz: dz / norm };
  }
  return { samples, corners, length, sample };
}

export class Race {
  constructor(profile = { credits: 0, ride: 0, unlocked: 0, best: 0 }) {
    this.profile = profile;
    this.phase = 'ready';
    this.select(0);
  }

  select(index) {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    this.level = index;
    this.stage = STAGES[index];
    this.track = makeTrack(this.stage);
    this.reset();
    return true;
  }

  reset() {
    this.s = 0;
    this.speed = 18;
    this.offset = 0;
    this.armor = DRIVE.startArmor;
    this.time = this.stage.time;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.lap = 1;
    this.cornerIndex = 0;
    this.coverage = 0;
    this.cornerPeak = 0;
    this.boost = 0;
    this.held = false;
    this.drifting = false;
    this.scraping = false;
    this.turn = 0;
    this.earnings = 0;
    this.events = [];
    this.place();
  }

  start() {
    this.reset();
    this.phase = 'playing';
  }

  place() {
    const { x, z, dx, dz } = this.track.sample(this.s);
    this.x = x - dz * this.offset;
    this.z = z + dx * this.offset;
    this.dx = dx;
    this.dz = dz;
  }

  get cue() {
    const corner = this.track.corners[this.cornerIndex];
    if (!corner) return 'straight';
    const remaining = corner.end - this.s;
    if (this.s >= corner.start && remaining > 0) return remaining <= DRIVE.release ? 'release' : 'hold';
    return corner.start - this.s <= DRIVE.approach ? 'hold' : 'straight';
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.time = Math.max(0, this.time - dt);
    this.boost = Math.max(0, this.boost - dt);
    const corner = this.track.corners[this.cornerIndex];
    const inBend = !!corner && this.s >= corner.start && this.s < corner.end;
    const ride = RIDES[this.profile.ride];
    const wasDrifting = this.drifting;
    this.drifting = this.held && inBend;
    this.turn = inBend ? corner.turn : 0;
    if (wasDrifting && !this.held && inBend && corner.end - this.s <= DRIVE.release + 2) {
      this.boost = DRIVE.boostSeconds;
      this.events.push({ type: 'boost', text: 'EXIT BOOST' });
    }

    const target = this.drifting ? DRIVE.driftSpeed : this.held ? DRIVE.slowSpeed :
      this.boost ? DRIVE.boostSpeed : DRIVE.cruise;
    this.speed = mix(this.speed, target + ride.speed, 1 - Math.exp(-dt * 3.8));
    const halfway = inBend ? (this.s - corner.start) / (corner.end - corner.start) : 0;
    const pressure = inBend ? 0.55 + Math.sin(halfway * Math.PI) * 0.65 : 0;
    const edge = this.stage.width * 0.5 - 0.65;
    if (inBend && !this.drifting) {
      const push = DRIVE.edgeGrip * (this.boost ? 0.48 : 1) - ride.grip;
      this.offset -= corner.turn * push * pressure * dt;
    } else {
      const desired = this.drifting ? corner.turn * -1.65 : 0;
      this.offset = mix(this.offset, desired, 1 - Math.exp(-dt * (this.drifting ? DRIVE.driftGrip : 7)));
    }
    this.scraping = Math.abs(this.offset) > edge;
    if (this.scraping) {
      this.offset = limit(this.offset, -edge, edge);
      this.armor = Math.max(0, this.armor - DRIVE.scrapeDamage * dt);
      this.speed = Math.max(15, this.speed - dt * 16);
    }
    if (inBend) this.cornerPeak = Math.max(this.cornerPeak, Math.abs(this.offset) / edge);

    const next = this.s + this.speed * dt;
    if (corner && this.held) {
      this.coverage += Math.max(0, Math.min(next, corner.end) - Math.max(this.s, corner.start));
    }
    this.s = next;
    if (corner && this.s >= corner.end) {
      const clean = this.coverage >= (corner.end - corner.start) * 0.54 && this.cornerPeak < 0.99;
      if (clean) {
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        const points = 100 + Math.min(8, this.combo - 1) * 30;
        this.score += points;
        this.events.push({ type: 'score', text: '+' + points + (this.combo > 1 ? '  /  ×' + this.combo : '') });
      } else if (this.combo) {
        this.combo = 0;
        this.events.push({ type: 'chain', text: 'CHAIN BROKEN' });
      }
      this.coverage = 0;
      this.cornerPeak = 0;
      this.cornerIndex++;
    }
    if (this.s >= this.track.length) {
      this.s -= this.track.length;
      if (this.armor > 0 && this.time > 0 && this.lap === this.stage.laps) {
        this.finish(this.score >= this.stage.target, 'Score target missed');
      } else if (this.lap < this.stage.laps) {
        this.lap++;
        this.events.push({ type: 'lap', text: 'LAP ' + this.lap });
      }
      this.cornerIndex = 0;
    }
    if (this.phase === 'playing' && (this.time <= 0 || this.armor <= 0)) {
      this.finish(false, this.armor <= 0 ? 'Bodywork totaled' : 'Time expired');
    }
    this.place();
  }

  finish(win, reason) {
    this.phase = win ? 'win' : 'loss';
    this.reason = win ? 'Stage cleared' : reason;
    this.held = this.drifting = this.scraping = false;
    this.profile.best = Math.max(this.profile.best, this.score);
    if (win) {
      this.earnings = 3 + (this.maxCombo >= 7 ? 1 : 0);
      this.profile.credits += this.earnings;
      this.profile.unlocked = Math.max(this.profile.unlocked, Math.min(this.level + 1, STAGES.length - 1));
    }
  }
}
