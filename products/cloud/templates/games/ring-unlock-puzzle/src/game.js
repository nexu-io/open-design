import { COMBO_WINDOW, HINT_TIME, SLIDE_TIME, TAU, stages } from './config.js';

const radians = degrees => degrees * Math.PI / 180;
export const wrap = angle => ((angle % TAU) + TAU) % TAU;
export const angleDelta = (from, to) => wrap(to - from + Math.PI) - Math.PI;

export class RingGame {
  constructor() {
    this.load(0, false, 'ready');
  }

  load(level = this.level, timed = this.timed, phase = 'playing') {
    this.level = level;
    this.timed = timed;
    this.stage = stages[level];
    this.phase = phase;
    this.rings = this.stage.angles.map((angle, id) => ({
      id,
      angle: radians(angle),
      color: this.stage.colors[id],
      gap: radians(this.stage.gap),
      exits: this.stage.exits[id].map(([direction, ...blockers]) => ({
        direction: radians(direction), blockers,
      })),
      status: 'held',
      slide: 0,
    }));
    this.events = [];
    this.score = 0;
    this.tick = 0;
    this.moves = 0;
    this.removed = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.lastRelease = -Infinity;
    this.selected = -1;
    this.hint = null;
    this.position = { x: 0, z: 0 };
  }

  isOpen(exit) {
    return exit.blockers.every(id => this.rings[id].status === 'free');
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.hint && this.elapsed >= this.hint.until) this.hint = null;
    for (const ring of this.rings) {
      if (ring.status !== 'sliding') continue;
      ring.slide += dt / SLIDE_TIME;
      if (ring.slide < 1) continue;
      ring.status = 'free';
      this.removed++;
    }
    if (this.removed === this.rings.length) this.phase = 'win';
    // A ring already past its pin gets time to finish sliding off.
    else if (this.timed && this.elapsed >= this.stage.time &&
      this.rings.some(ring => ring.status === 'held')) this.phase = 'loss';
  }

  turn(id, value, absolute = false) {
    const ring = this.rings[id];
    if (this.phase !== 'playing' || ring?.status !== 'held' || !Number.isFinite(value)) return false;
    this.selected = id;
    ring.angle = wrap(absolute ? value : ring.angle + value);
    return true;
  }

  release(id) {
    const ring = this.rings[id];
    if (this.phase !== 'playing' || ring?.status !== 'held') return false;
    this.moves++;
    const tolerance = radians(this.stage.tolerance);
    const exit = ring.exits.find(item => Math.abs(angleDelta(ring.angle, item.direction)) <= tolerance);
    if (!exit || !this.isOpen(exit)) {
      this.events.push({ type: exit ? 'blocked' : 'miss', id, direction: exit?.direction });
      return false;
    }

    ring.angle = exit.direction;
    ring.status = 'sliding';
    this.combo = this.elapsed - this.lastRelease <= COMBO_WINDOW ? this.combo + 1 : 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.lastRelease = this.elapsed;
    const points = 100 + 50 * (this.combo - 1);
    this.score += points;
    this.events.push({ type: 'release', id, direction: exit.direction, points, combo: this.combo });
    if (this.selected === id) this.selected = -1;
    this.hint = null;
    return true;
  }

  showHint() {
    if (this.phase !== 'playing') return false;
    for (const ring of this.rings) {
      if (ring.status !== 'held') continue;
      const exit = ring.exits.find(item => this.isOpen(item));
      if (!exit) continue;
      this.hint = { id: ring.id, direction: exit.direction, until: this.elapsed + HINT_TIME };
      return true;
    }
    return false;
  }

  shiftSelection(direction) {
    const held = this.rings.filter(ring => ring.status === 'held');
    if (!held.length || this.phase !== 'playing') return;
    const index = held.findIndex(ring => ring.id === this.selected);
    const next = index < 0 ? (direction > 0 ? 0 : held.length - 1) : (index + direction + held.length) % held.length;
    this.selected = held[next].id;
  }

  state() {
    const { phase, position } = this;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: position.x, z: position.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1,
      moves: this.moves, removed: this.removed, total: this.rings.length,
      combo: this.combo, bestCombo: this.bestCombo, elapsed: this.elapsed,
      remaining: this.timed ? Math.max(0, this.stage.time - this.elapsed) : 0,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const turnToExit = (game, id, exit = 0) =>
    game.turn(id, game.rings[id].exits[exit].direction, true) && game.release(id);
  const settle = game => {
    for (let i = 0; i < 40; i++) game.update(1 / 60);
  };

  check('readyBridge', 'Ready phase exposes a connected player with numeric coordinates.', () => {
    const game = new RingGame();
    const state = game.state();
    return state.selfId === 'player-1' && state.players[state.selfId].connected &&
      state.players[state.selfId].x === 0 && state.players[state.selfId].z === 0 &&
      state.phase === 'ready' && state.result === null;
  });
  check('liveTick', 'Only playing simulation frames advance tick. Stats reads are pure.', () => {
    const game = new RingGame();
    game.update(0.016);
    const ready = game.stats().tick;
    game.load();
    game.update(0.016);
    game.phase = 'paused';
    game.update(0.016);
    return ready === 0 && game.stats().tick === 1 && game.stats().tick === 1;
  });
  check('alignment', 'Wrong angles and covered pins hold. An open aligned exit releases.', () => {
    const game = new RingGame();
    game.load();
    const missed = !game.release(0);
    const covered = !turnToExit(game, 1);
    const first = turnToExit(game, 0);
    const stillCovered = !turnToExit(game, 1);
    settle(game);
    return missed && covered && first && stillCovered && turnToExit(game, 1);
  });
  check('hintAndWrap', 'A hint points to a free pin and angles wrap across a full rotation.', () => {
    const game = new RingGame();
    game.load();
    return game.showHint() && game.hint.id === 0 &&
      game.turn(0, TAU + 0.1, true) && Math.abs(game.rings[0].angle - 0.1) < 1e-8 &&
      Math.abs(angleDelta(0.1, TAU - 0.1) + 0.2) < 1e-8;
  });
  check('scoringAndReset', 'Fast releases build a combo. Restart clears score, moves and tick.', () => {
    const game = new RingGame();
    game.load();
    turnToExit(game, 0);
    settle(game);
    turnToExit(game, 1);
    const combo = game.combo === 2 && game.score === 250;
    game.load();
    return combo && game.score === 0 && game.tick === 0 && game.moves === 0;
  });
  check('timeTrial', 'The clock freezes on pause and expiry reports a loss.', () => {
    const game = new RingGame();
    game.load(0, true, 'paused');
    game.update(game.stage.time);
    const paused = game.elapsed === 0;
    game.phase = 'playing';
    for (let i = 0; i < game.stage.time * 60 + 1; i++) game.update(1 / 60);
    return paused && game.state().result === 'loss';
  });
  check('everyStage', 'All authored layouts have a playable release sequence through victory.', () =>
    stages.every((stage, level) => {
      const game = new RingGame();
      game.load(level);
      for (let i = 0; i < stage.angles.length; i++) {
        if (!game.showHint()) return false;
        const { id, direction } = game.hint;
        if (!game.turn(id, direction, true) || !game.release(id)) return false;
        settle(game);
      }
      return game.state().result === 'win' && game.removed === game.rings.length;
    }));
  return checks;
}
