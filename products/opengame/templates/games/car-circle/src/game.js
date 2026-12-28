import { RULES, STAGES, TAU, TRACK, trackPoint } from './config.js';

export function hazardLane(gate, time) {
  if (gate.kind === 'S' || gate.kind === 'T') {
    return Math.sin(time * 2.5 + gate.at * TAU + (gate.kind === 'T' ? Math.PI : 0)) * 0.94;
  }
  return gate.kind === 'I' ? -1 : 1;
}

function stageGates(stage) {
  return stage.laps.flatMap((pattern, lap) => Array.from(pattern, (kind, slot) => ({
    kind,
    at: lap + 0.125 + slot * 0.111,
    pickup: kind === '.' ? (slot % 2 ? -1 : 1) : kind === 'I' ? 1 : -1,
    hit: false,
    taken: false,
  })));
}

export class Race {
  constructor() {
    this.tick = 0;
    this.reset('title', 0);
  }

  reset(phase, level) {
    Object.assign(this, {
      phase, level, progress: 0, time: 0, lane: -1, held: false, tapTime: 0,
      health: RULES.health, grace: 0, combo: 0, bestCombo: 0, dodges: 0, pickups: 0,
      bonus: 0, events: [], cursor: 0, gates: stageGates(STAGES[level]),
    });
  }

  get stage() { return STAGES[this.level]; }
  get score() { return Math.floor(this.progress * RULES.distanceScore) + this.bonus; }

  select(level) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.reset('title', level);
    return true;
  }

  action(type) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing', this.level);
        return true;
      case 'restart':
        this.reset('playing', this.level);
        return true;
      case 'menu':
        return this.select(this.level);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        this.release();
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.reset('playing', this.level + 1);
        return true;
      case 'press':
      case 'tap':
        if (this.phase !== 'playing') return false;
        if (type === 'press') this.held = true;
        this.tapTime = RULES.tapSeconds;
        return true;
      case 'release':
        this.held = false;
        return true;
      default:
        return false;
    }
  }

  release() {
    this.held = false;
    this.tapTime = 0;
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick += 1;
    this.time += dt;
    this.grace = Math.max(0, this.grace - dt);
    const target = this.held || this.tapTime > 0 ? 1 : -1;
    this.lane += (target - this.lane) * (1 - Math.exp(-dt * RULES.laneResponse));
    this.tapTime = Math.max(0, this.tapTime - dt);
    const previous = this.progress;
    this.progress = Math.min(this.stage.laps.length, previous + dt * this.stage.speed);

    while (this.cursor < this.gates.length && this.phase === 'playing') {
      const gate = this.gates[this.cursor];
      if (this.progress < gate.at - RULES.collisionReach) break;
      this.cross(gate);
      if (this.progress <= gate.at + RULES.collisionReach) break;
      this.cursor += 1;
    }

    if (this.phase !== 'playing') return;
    if (this.progress >= this.stage.laps.length) {
      this.bonus += RULES.finishScore * this.health;
      this.finish('victory');
    } else if (Math.floor(this.progress) > Math.floor(previous)) {
      this.events.push({ type: 'lap' });
    }
  }

  cross(gate) {
    const hasBarrier = gate.kind !== '.';
    const inReach = this.progress <= gate.at + RULES.collisionReach;
    if (inReach && hasBarrier && !gate.hit &&
        Math.abs(this.lane - hazardLane(gate, this.time)) < RULES.collisionLane) {
      gate.hit = true;
      if (this.grace === 0) {
        this.health -= 1;
        this.combo = 0;
        this.grace = RULES.crashGrace;
        this.events.push({ type: 'hit' });
        if (this.health === 0) this.finish('gameover');
        return;
      }
    }

    const sliding = gate.kind === 'S' || gate.kind === 'T';
    if (inReach && !sliding && !gate.hit && !gate.taken && Math.abs(this.lane - gate.pickup) < RULES.pickupLane) {
      gate.taken = true;
      this.pickups += 1;
      this.bonus += RULES.pickupScore;
      this.events.push({ type: 'pickup', points: RULES.pickupScore });
    }
    if (!inReach && hasBarrier && !gate.hit) {
      this.dodges += 1;
      this.combo += 1;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      const points = RULES.dodgeScore + 15 * Math.min(this.combo - 1, 7);
      this.bonus += points;
      this.events.push({ type: 'dodge', points, combo: this.combo });
    }
  }

  finish(phase) {
    this.phase = phase;
    this.release();
    this.events.push({ type: phase });
  }

  drainEvents() {
    return this.events.splice(0);
  }

  state() {
    const point = trackPoint(this.progress, this.lane);
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: point.x - TRACK.x, z: point.y - TRACK.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score,
      level: this.level + 1,
      lap: Math.min(this.stage.laps.length, Math.floor(this.progress) + 1),
      laps: this.stage.laps.length,
      distance: this.progress,
      health: this.health,
      combo: this.combo,
      bestCombo: this.bestCombo,
      dodges: this.dodges,
      pickups: this.pickups,
      tick: this.tick,
    };
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test(new Race()));
      results[name] = { pass, detail: pass ? detail : 'Assertion failed: ' + detail };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  }
  const advance = (race, seconds) => {
    for (let frame = 0; frame < Math.round(seconds * 120); frame += 1) race.update(1 / 120);
  };

  check('readyState', 'Ready exposes a connected player and finite track coordinates.', (race) => {
    const state = race.state();
    const player = state.players[state.selfId];
    return state.phase === 'ready' && state.result === null && player.connected &&
      Number.isFinite(player.x) && Number.isFinite(player.z);
  });
  check('tickAndPause', 'Only live updates move the clock or the player.', (race) => {
    race.update(0.01);
    race.action('start');
    race.update(0.01);
    const distance = race.stats().distance;
    race.action('pause');
    race.update(0.02);
    if (race.stats().tick !== 1 || race.stats().distance !== distance || race.state().phase !== 'paused') return false;
    race.action('resume');
    race.update(0.01);
    return race.stats().tick === 2 && race.stats().distance > distance;
  });
  check('steering', 'A tap briefly moves outward, holding sustains it, and release returns inward.', (race) => {
    race.action('start');
    race.action('tap');
    advance(race, 0.24);
    if (race.lane < 0.8) return false;
    race.action('press');
    advance(race, 0.53);
    if (race.lane < 0.9) return false;
    race.action('release');
    advance(race, 0.34);
    return race.lane < -0.9;
  });
  check('dodgeAndScore', 'Dodging the first barrier earns one pickup, one dodge and a combo.', (race) => {
    race.action('start');
    race.action('press');
    advance(race, 1.22);
    return race.health === RULES.health && race.dodges === 1 && race.pickups === 1 && race.combo === 1;
  });
  check('collisionAndRestart', 'Three separate impacts cause a loss, and restart clears the damage and score.', (race) => {
    race.action('start');
    advance(race, 7);
    if (race.state().result !== 'loss' || race.health !== 0) return false;
    race.action('restart');
    return race.state().phase === 'playing' && race.score === 0 && race.health === RULES.health;
  });
  check('finishAndAdvance', 'A clean race wins and loads the next circuit from the grid.', (race) => {
    race.action('start');
    while (race.phase === 'playing' && race.time < 10) {
      const gate = race.gates[race.cursor];
      race.held = gate?.kind === 'I' && gate.at - race.progress < 0.055;
      race.update(1 / 120);
    }
    return race.state().result === 'win' && race.health === RULES.health &&
      race.action('next_level') && race.stats().level === 2 && race.progress === 0;
  });
  check('stageData', 'Every circuit has valid barriers, rows and a finish line.', (race) =>
    STAGES.length >= 8 && STAGES.length <= 12 && STAGES.every((stage, index) =>
      race.select(index) && stage.speed > 0 && stage.laps.length > 0 &&
      stage.laps.every((lap) => /^[IOTS.]{6,8}$/.test(lap)) &&
      race.gates.at(-1).at + RULES.collisionReach < stage.laps.length));

  return results;
}
