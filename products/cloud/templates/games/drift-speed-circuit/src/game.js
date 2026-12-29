import { APEX, LEVELS, RULES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function roadAt(level, z) {
  let offset = 0;
  for (const corner of level.corners) {
    if (z <= corner.start) break;
    const p = clamp((z - corner.start) / corner.length, 0, 1);
    offset = corner.offset + p * p * (3 - 2 * p) * corner.length * corner.severity * RULES.cornerShift;
  }
  return offset;
}

export class Race {
  constructor() {
    this.reset(0);
    this.phase = 'title';
  }

  reset(index) {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = 'playing';
    this.result = null;
    this.reason = '';
    this.tick = 0;
    this.z = 0;
    this.x = 0;
    this.slide = 0;
    this.yaw = 0;
    this.speed = RULES.startSpeed;
    this.time = this.level.time;
    this.health = RULES.health;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.clean = 0;
    this.turbo = 0;
    this.scrape = 0;
    this.cornerIndex = 0;
    this.settled = false;
    this.held = false;
    this.charge = 0;
    this.events = [];
  }

  get corner() { return this.level.corners[this.cornerIndex]; }
  get progress() {
    return this.corner ? (this.z - this.corner.start) / this.corner.length : -Infinity;
  }

  select(index) {
    if (this.phase !== 'title') return;
    this.reset(clamp(index, 0, LEVELS.length - 1));
    this.phase = 'title';
  }

  action(name) {
    switch (name) {
      case 'start':
        if (this.phase === 'title') this.reset(this.index);
        break;
      case 'restart': this.reset(this.index); break;
      case 'next_level':
        if (this.phase === 'victory' && this.index < LEVELS.length - 1) this.reset(this.index + 1);
        break;
      case 'menu':
        this.reset(this.index);
        this.phase = 'title';
        break;
      case 'pause':
        if (this.phase === 'playing') {
          this.held = false;
          this.phase = 'paused';
        }
        break;
      case 'resume':
        if (this.phase === 'paused') this.phase = 'playing';
        break;
      case 'press':
      case 'drift_start':
        if (this.phase === 'playing') this.held = true;
        break;
      case 'release':
      case 'drift_end': this.release(); break;
      case 'cancel': this.held = false; break;
      default: return false;
    }
    return true;
  }

  release() {
    if (!this.held || this.phase !== 'playing') return;
    this.held = false;
    if (this.settled || !this.corner || this.charge <= 0) return;
    const error = Math.abs(this.progress - APEX);
    if (error <= this.level.window && this.charge >= RULES.minHold) {
      this.clean += 1;
      this.combo += 1;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      const earned = (error <= this.level.window * .42 ? 500 : 320) * this.combo;
      this.score += earned;
      this.turbo = RULES.turboTime + Math.min(this.combo, 5) * .14;
      this.settled = true;
      this.events.push({ type: 'boost', label: earned === 500 * this.combo ? 'PERFECT APEX' : 'CLEAN DRIFT', earned });
    } else if (this.progress > APEX + this.level.window) {
      this.miss('LATE RELEASE');
    } else {
      this.charge = 0;
      this.events.push({ type: 'early', label: 'TOO EARLY' });
    }
  }

  miss(label) {
    this.settled = true;
    this.health -= 1;
    this.combo = 0;
    this.turbo = 0;
    this.scrape = .8;
    this.events.push({ type: 'scrape', label });
  }

  finish(result, reason) {
    this.phase = result === 'win' ? 'victory' : 'gameover';
    this.result = result;
    this.reason = reason;
    this.held = false;
    if (result === 'win') this.score += Math.ceil(this.time) * 100 + this.health * 150;
    this.events.push({ type: result });
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.time = Math.max(0, this.time - dt);
    this.turbo = Math.max(0, this.turbo - dt);
    this.scrape = Math.max(0, this.scrape - dt);

    const p = this.progress;
    const severity = this.corner?.severity ?? 0;
    const drifting = this.held && p >= 0 && !this.settled;
    if (drifting) this.charge += dt;
    else if (!this.held) this.charge = 0;

    let target = RULES.cruise + this.level.speedBonus;
    if (this.scrape > 0) target = RULES.scrapeSpeed;
    else if (drifting) target = RULES.driftSpeed + this.level.speedBonus;
    else if (this.turbo > 0) target = RULES.turboSpeed + this.level.speedBonus;
    this.speed += (target - this.speed) * Math.min(1, dt * 3);
    this.z = Math.min(this.level.length, this.z + this.speed * RULES.metersPerSpeed * dt);

    const outside = this.settled ? 0 : clamp(p * 1.4, 0, .92);
    const slide = this.scrape > 0 ? -.90 : drifting ? -.50 : -outside * .65;
    this.slide += (slide * Math.sign(severity) - this.slide) * Math.min(1, dt * 7);
    const yaw = drifting ? severity * .23 : -this.slide * .18;
    this.yaw += (yaw - this.yaw) * Math.min(1, dt * 9);
    this.x = roadAt(this.level, this.z) + this.slide * 31;

    if (this.corner && !this.settled && this.progress > APEX + this.level.window + .12) {
      this.miss(drifting ? 'MISSED APEX' : 'WALL SCRAPE');
    }
    if (this.corner && this.progress >= 1) {
      this.cornerIndex += 1;
      this.settled = false;
      this.charge = 0;
    }

    if (this.health <= 0) this.finish('loss', 'Car integrity depleted');
    else if (this.z >= this.level.length) this.finish('win', '');
    else if (this.time <= 0) this.finish('loss', 'Time ran out');
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try { checks[name] = { pass: Boolean(verify(new Race())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  function drive(race, seconds, input = () => {}) {
    for (let i = 0; i < seconds * 120 && race.phase === 'playing'; i += 1) {
      input(race);
      race.step(1 / 120);
    }
  }
  function cleanInputs(race) {
    if (!race.settled && race.progress >= -.18 && race.progress < APEX) race.action('press');
    if (race.progress >= APEX) race.action('release');
  }
  check('courseGeometry', 'Ten courses have ordered, nonoverlapping bends and a finish beyond the final bend.', () =>
    LEVELS.length === 10 && LEVELS.every(level => level.corners.every((corner, i) =>
      corner.end > corner.start && corner.start >= (level.corners[i - 1]?.end ?? 0) &&
      Number.isFinite(roadAt(level, corner.end))) && level.corners.at(-1).end < level.length));
  check('liveClock', 'Only active steps advance the simulation clock and distance.', race => {
    race.step(.02);
    const ready = race.tick === 0;
    race.action('start');
    race.step(.02);
    race.action('pause');
    const position = race.z;
    race.step(.02);
    race.action('resume');
    const paused = race.tick === 1 && race.z === position;
    race.step(.02);
    return ready && paused && race.tick === 2 && race.z > position;
  });
  check('apexTurbo', 'A charged release at the apex earns points and increases speed.', race => {
    race.action('start');
    drive(race, 7, cleanInputs);
    return race.score >= 500 && race.clean === 1 && race.turbo > 0 && race.speed > RULES.cruise;
  });
  check('earlyRelease', 'An early release can be retried without damage or a free turbo.', race => {
    race.action('start');
    drive(race, 6, sim => {
      if (sim.progress > -.2 && sim.progress < .18) sim.action('press');
      if (sim.progress >= .18) sim.action('release');
    });
    return race.health === RULES.health && race.score === 0 && race.turbo === 0 &&
      race.events.some(event => event.type === 'early');
  });
  check('wallDamage', 'Missing repeated turns causes a loss and restart clears run state.', race => {
    race.action('start');
    drive(race, 40);
    const lost = race.result === 'loss' && race.health === 0;
    race.action('restart');
    return lost && race.z === 0 && race.score === 0 && race.health === RULES.health && race.tick === 0;
  });
  check('tourProgression', 'Every course can be cleared with accurate timing and advances to the next.', race => {
    race.action('start');
    for (const level of LEVELS) {
      if (race.level !== level) return false;
      drive(race, 50, cleanInputs);
      if (race.result !== 'win' || race.clean !== level.corners.length) return false;
      race.action('next_level');
    }
    return race.result === 'win' && race.index === LEVELS.length - 1;
  });
  return checks;
}
