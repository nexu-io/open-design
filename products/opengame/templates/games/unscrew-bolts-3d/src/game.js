import { COLORS, LEVELS, TUNING } from './config.js';

export const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

export class Game {
  constructor(level = 0, phase = 'title') {
    this.tick = 0;
    this.load(level, phase);
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.layout = LEVELS[level];
    this.phase = phase;
    this.selected = null;
    this.moves = 0;
    this.score = 0;
    this.combo = 0;
    this.finishIn = null;
    this.events = [];
    this.holes = new Map(this.layout.holes.map(hole => [hole.id, hole]));
    this.bolts = this.layout.bolts.map((hole, id) => ({ id, hole, color: COLORS.bolts[id % COLORS.bolts.length] }));
    this.plates = this.layout.plates.map((pins, id) => ({ id, pins, released: false }));
  }

  boltAt(id) {
    return this.bolts.find(bolt => bolt.hole === id);
  }

  cancel() {
    if (this.phase !== 'playing' || this.selected === null) return false;
    this.selected = null;
    this.events.push({ type: 'cancel' });
    return true;
  }

  tap(id) {
    if (this.phase !== 'playing' || this.finishIn !== null || !this.holes.has(id)) return false;
    const bolt = this.boltAt(id);
    if (bolt) {
      if (this.selected === id) return this.cancel();
      this.selected = id;
      this.events.push({ type: 'lift', bolt });
      return true;
    }
    if (this.selected === null) {
      this.events.push({ type: 'miss' });
      return false;
    }

    const from = this.selected;
    const moving = this.boltAt(from);
    moving.hole = id;
    this.selected = null;
    this.moves++;
    this.events.push({ type: 'place', bolt: { ...moving }, from, to: id });
    const released = this.plates.filter(plate => !plate.released && plate.pins.every(pin => !this.boltAt(pin)));
    for (const plate of released) plate.released = true;
    if (released.length) {
      const points = TUNING.platePoints * released.length + TUNING.comboPoints * (released.length - 1);
      this.combo = Math.max(this.combo, released.length);
      this.score += points;
      this.events.push({ type: 'drop', plates: released, points });
    }
    if (this.plates.every(plate => plate.released)) {
      this.score += (this.layout.moves - this.moves) * TUNING.spareMovePoints;
      this.finishIn = TUNING.settleTime;
    } else if (this.moves >= this.layout.moves) {
      this.finishIn = released.length ? TUNING.settleTime : 0.22;
    }
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.finishIn === null) return;
    this.finishIn -= dt;
    if (this.finishIn <= 0) {
      this.phase = this.plates.every(plate => plate.released) ? 'victory' : 'gameover';
      this.events.push({ type: this.phase });
    }
  }

  takeEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, fn) => {
    try {
      tests[name] = { pass: Boolean(fn()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };

  check('authoredStages', 'Ten stages use unique mounts, finite budgets, and collinear fasteners.', () =>
    LEVELS.length === 10 && LEVELS.every(level => {
      const holes = new Map(level.holes.map(hole => [hole.id, hole]));
      return holes.size === level.holes.length && level.moves >= level.bolts.length &&
        level.plates.every(pins => {
          const a = holes.get(pins[0]);
          const b = holes.get(pins.at(-1));
          return pins.length >= 2 && pins.every(id => {
            const p = holes.get(id);
            return p && Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) < 0.001;
          });
        });
    }));
  check('liftAndCancel', 'A lifted bolt stays in its hole until it is moved. Tapping again cancels.', () => {
    const game = new Game(0, 'playing');
    return game.tap(0) && game.boltAt(0) && game.tap(0) && game.selected === null && game.moves === 0;
  });
  check('transfer', 'A transfer consumes one move and preserves the bolt identity.', () => {
    const game = new Game(0, 'playing');
    const bolt = game.boltAt(0);
    return !game.tap(12) && game.tap(0) && game.tap(12) && !game.boltAt(0) &&
      game.boltAt(12) === bolt && game.moves === 1;
  });
  check('sharedFasteners', 'The same bolt can release several overlapping plates and score a combo.', () => {
    const game = new Game(0, 'playing');
    for (const [from, to] of [[2, 12], [3, 13], [0, 14]]) {
      game.tap(from);
      game.tap(to);
    }
    return game.plates[0].released && game.plates[1].released &&
      !game.plates[2].released && game.combo === 2 && game.score === TUNING.platePoints * 2 + TUNING.comboPoints;
  });
  check('victory', 'Clearing the board awards the spare-move bonus and finishes on simulation time.', () => {
    const game = new Game(0, 'playing');
    for (const [from, to] of [[2, 12], [3, 13], [0, 14], [6, 0], [10, 2], [7, 3], [11, 6]]) {
      game.tap(from);
      game.tap(to);
    }
    game.update(TUNING.settleTime + 0.01);
    return game.phase === 'victory' && game.moves === 7 && game.score > 5 * TUNING.platePoints;
  });
  check('lossAndRestart', 'Spending the last move loses. Restart restores all fasteners and move counters.', () => {
    const game = new Game(0, 'playing');
    for (let i = 0; i < game.layout.moves; i++) {
      game.tap(i % 2 ? 12 : 0);
      game.tap(i % 2 ? 0 : 12);
    }
    game.update(0.25);
    const lost = game.phase === 'gameover';
    game.load(0);
    return lost && game.moves === 0 && game.boltAt(0) && game.plates.every(plate => !plate.released);
  });
  check('liveTicks', 'Only playing simulation updates advance the tick, including across stage changes.', () => {
    const game = new Game();
    game.update(0.01);
    const ready = game.tick === 0;
    game.load(0);
    game.update(0.01);
    game.phase = 'paused';
    game.update(0.01);
    game.load(1);
    return ready && game.tick === 1;
  });
  return tests;
}
