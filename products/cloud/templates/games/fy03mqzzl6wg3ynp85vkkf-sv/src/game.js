import { DEMO, RADII, STAGES, STEPS, TAU } from './config.js';

export const cellId = (ring, step) => step * RADII.length + ring;
export const angleAt = step => step * TAU / STEPS - Math.PI / 2;
const validCell = (ring, step) =>
  Number.isInteger(ring) && ring >= 0 && ring < RADII.length &&
  Number.isInteger(step) && step >= 0 && step < STEPS;

export function cellAt(x, y) {
  const radius = Math.hypot(x, y);
  if (radius < 0.19 || radius > 1) return null;
  const ring = RADII.findIndex((track, index) =>
    index === RADII.length - 1 || radius < (track + RADII[index + 1]) / 2);
  const step = (Math.round((Math.atan2(y, x) + Math.PI / 2) / TAU * STEPS) + STEPS) % STEPS;
  return { ring, step };
}

export class Orbit {
  level = 0;
  mode = 'free';
  phase = 'ready';
  nodes = new Map(DEMO.map(([ring, step]) => [cellId(ring, step), { ring, step }]));
  cursor = -2;
  tick = 0;
  turns = 0;
  hits = 0;
  score = 0;
  combo = 0;
  x = 0;
  z = 0;
  matched = new Set();

  get stage() { return STAGES[this.level]; }
  get speed() { return this.stage.bpm / 60 * 4; }
  get targets() { return this.mode === 'signal' ? this.stage.targets : []; }

  select(level, mode = this.mode) {
    if (this.phase !== 'ready' || !Number.isInteger(level) ||
        level < 0 || level >= STAGES.length || !['free', 'signal'].includes(mode)) return false;
    this.level = level;
    this.mode = mode;
    return true;
  }

  start() {
    this.phase = 'playing';
    this.cursor = -2;
    this.tick = this.turns = this.hits = this.score = this.combo = 0;
    this.x = this.z = 0;
    this.matched.clear();
    this.nodes.clear();
  }

  title() {
    this.start();
    this.phase = 'ready';
    for (const [ring, step] of DEMO) this.nodes.set(cellId(ring, step), { ring, step });
  }

  clear() {
    if (this.phase !== 'playing') return false;
    this.nodes.clear();
    this.matched.clear();
    this.score = this.combo = this.hits = 0;
    return true;
  }

  edit(ring, step, intent) {
    if (this.phase !== 'playing' || !validCell(ring, step)) return null;
    const id = cellId(ring, step);
    const occupied = this.nodes.has(id);
    const adding = intent === 'add' || (intent !== 'erase' && !occupied);
    if (adding === occupied) return null;
    if (adding) {
      this.nodes.set(id, { ring, step });
    } else {
      this.nodes.delete(id);
      if (this.matched.delete(id)) this.combo = this.matched.size;
    }
    this.x = Math.cos(angleAt(step)) * RADII[ring];
    this.z = Math.sin(angleAt(step)) * RADII[ring];
    return { ring, step, adding };
  }

  advance(dt) {
    if ((this.phase !== 'ready' && this.phase !== 'playing') || dt <= 0) return [];
    const playing = this.phase === 'playing';
    if (playing) this.tick++;
    const previous = this.cursor;
    this.cursor += dt * (playing ? this.speed : 4.8);
    const events = [];
    for (let beat = Math.floor(previous) + 1; beat <= Math.floor(this.cursor); beat++) {
      const step = (beat % STEPS + STEPS) % STEPS;
      if (playing && step === 0 && beat > 0) {
        this.turns++;
        this.matched.clear();
        this.combo = 0;
      }
      for (let ring = 0; ring < RADII.length; ring++) {
        const id = cellId(ring, step);
        if (!this.nodes.has(id)) continue;
        const event = { ring, step, points: 0, combo: 0 };
        if (playing) {
          this.hits++;
          if (this.targets.some(([targetRing, targetStep]) => targetRing === ring && targetStep === step)) {
            this.matched.add(id);
            this.combo = this.matched.size;
            event.combo = this.combo;
            event.points = this.combo * 100;
            this.score += event.points;
          }
        }
        events.push(event);
      }
      if (playing && this.targets.length && this.matched.size === this.targets.length) {
        this.phase = 'win';
        this.cursor = beat;
        break;
      }
    }
    return events;
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: this.z } },
      phase: this.phase,
      result: ['win', 'loss'].includes(this.phase) ? this.phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, combo: this.combo,
      nodes: this.phase === 'ready' ? 0 : this.nodes.size, hits: this.hits, turns: this.turns,
    };
  }
}

export function runSelfTests() {
  const checks = {
    'Title state and passive ticks': () => {
      const orbit = new Orbit();
      orbit.advance(1);
      return orbit.getState().phase === 'ready' && orbit.getStats().tick === 0;
    },
    'Tap placement, removal and bounds': () => {
      const orbit = new Orbit();
      orbit.start();
      return cellAt(0, -0.28)?.step === 0 && cellAt(0, 0) === null &&
        orbit.edit(0, 0)?.adding && orbit.getState().players['player-1'].z < 0 &&
        orbit.edit(0, 0)?.adding === false && orbit.edit(5, 0) === null && orbit.nodes.size === 0;
    },
    'Swipe paints idempotently': () => {
      const orbit = new Orbit();
      orbit.start();
      return orbit.edit(2, 4, 'add')?.adding && orbit.edit(2, 4, 'add') === null &&
        orbit.edit(2, 4, 'erase')?.adding === false;
    },
    'Sweep fires exactly once per crossing': () => {
      const orbit = new Orbit();
      orbit.start();
      orbit.edit(0, 0);
      return orbit.advance(2 / orbit.speed).length === 1 && orbit.advance(0.01).length === 0 &&
        orbit.advance(STEPS / orbit.speed).length === 1 && orbit.hits === 2;
    },
    'Paused clock and read-only stats': () => {
      const orbit = new Orbit();
      orbit.start();
      orbit.advance(0.01);
      orbit.phase = 'paused';
      orbit.advance(1);
      return orbit.getStats().tick === 1 && orbit.getStats().tick === 1;
    },
    'Signal stage completes and clears cleanly': () => {
      const orbit = new Orbit();
      orbit.select(0, 'signal');
      orbit.start();
      orbit.edit(1, 0);
      orbit.advance(2 / orbit.speed);
      orbit.clear();
      if (orbit.nodes.size || orbit.score || orbit.combo) return false;
      for (const [ring, step] of orbit.targets) orbit.edit(ring, step);
      orbit.advance((STEPS * 2 + 1) / orbit.speed);
      return orbit.getState().result === 'win' && orbit.combo === 2 && orbit.score === 400 && orbit.turns === 1;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
