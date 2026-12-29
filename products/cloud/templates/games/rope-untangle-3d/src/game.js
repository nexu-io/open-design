import { LEVELS, slotPoint } from './config.js';

const turn = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
const side = n => Math.abs(n) < 1e-7 ? 0 : Math.sign(n);
const within = (a, b, c) => c >= Math.min(a, b) - 1e-7 && c <= Math.max(a, b) + 1e-7;
const touches = (a, b, c) => within(a.x, b.x, c.x) && within(a.z, b.z, c.z);

export function intersects(a, b, c, d) {
  const abC = side(turn(a, b, c));
  const abD = side(turn(a, b, d));
  const cdA = side(turn(c, d, a));
  const cdB = side(turn(c, d, b));
  return (abC * abD < 0 && cdA * cdB < 0) ||
    (abC === 0 && touches(a, b, c)) || (abD === 0 && touches(a, b, d)) ||
    (cdA === 0 && touches(c, d, a)) || (cdB === 0 && touches(c, d, b));
}

export function crossings(endpoints) {
  const points = endpoints.map(slotPoint);
  const pairs = [];
  for (let a = 0; a < points.length; a += 2) {
    for (let b = a + 2; b < points.length; b += 2) {
      if (intersects(points[a], points[a + 1], points[b], points[b + 1])) pairs.push([a / 2, b / 2]);
    }
  }
  return pairs;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0);
  }

  load(index, phase = 'ready') {
    this.index = index;
    this.level = LEVELS[index];
    this.endpoints = this.level.endpoints.slice();
    this.pairs = crossings(this.endpoints);
    this.moves = this.level.moves;
    this.score = 0;
    this.combo = 0;
    this.phase = phase;
    this.drag = null;
    this.lastPoint = { x: 0, z: 0 };
  }

  step() {
    if (this.phase === 'playing') this.tick++;
  }

  get result() {
    return this.phase === 'win' || this.phase === 'loss' ? this.phase : null;
  }

  isPin(pin) {
    return Number.isInteger(pin) && pin >= 0 && pin < this.endpoints.length;
  }

  isOpen(slot) {
    return this.level.sockets.includes(slot) && !this.endpoints.includes(slot);
  }

  grab(pin) {
    if (this.phase !== 'playing' || this.drag || !this.isPin(pin)) return false;
    this.lastPoint = slotPoint(this.endpoints[pin]);
    this.drag = { pin, ...this.lastPoint, target: null };
    return true;
  }

  aim(x, z, slot) {
    if (!this.drag || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.lastPoint = { x, z };
    Object.assign(this.drag, { x, z, target: this.isOpen(slot) ? slot : null });
  }

  drop(slot) {
    const drag = this.drag;
    this.drag = null;
    return drag ? this.move(drag.pin, slot) : null;
  }

  move(pin, to) {
    if (this.phase !== 'playing' || !this.isPin(pin) || !this.isOpen(to)) return null;
    const before = this.pairs.length;
    this.drag = null;
    this.endpoints[pin] = to;
    this.lastPoint = slotPoint(to);
    this.pairs = crossings(this.endpoints);
    this.moves--;
    const freed = before - this.pairs.length;
    this.combo = freed > 0 ? this.combo + 1 : 0;
    const points = freed > 0 ? freed * 100 + (this.combo - 1) * 50 : 0;
    this.score += points;
    if (!this.pairs.length) {
      this.phase = 'win';
      this.score += 250 + this.moves * 75;
    } else if (!this.moves) {
      this.phase = 'loss';
    }
    return { pin, to, points, freed, combo: this.combo, result: this.result };
  }

  action(type, data = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false;
        this.phase = 'playing';
        return true;
      case 'restart':
        this.load(this.index, 'playing');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.drag = null;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.index + 1 >= LEVELS.length) return false;
        this.load(this.index + 1, 'playing');
        return true;
      case 'title':
        this.load(this.index);
        return true;
      case 'select_level':
        if (this.phase !== 'ready' || !LEVELS[data.level - 1]) return false;
        this.load(data.level - 1);
        return true;
      case 'move_pin':
        return this.move(data.pin, data.to);
      default:
        return false;
    }
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, ...this.lastPoint } },
      phase: this.phase,
      result: this.result,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1,
      moves: this.moves, crossings: this.pairs.length, combo: this.combo,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, fn) {
    try {
      checks[name] = { pass: Boolean(fn()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  check('state_contract', 'Ready state exposes one connected player and an empty result.', () => {
    const { phase, result, selfId, players } = new Game().getState();
    return phase === 'ready' && result === null && selfId === 'player-1' && players[selfId].connected;
  });
  check('crossing_geometry', 'Proper crossings and overlaps count while separated cords stay clear.', () =>
    intersects(slotPoint(0), slotPoint(24), slotPoint(4), slotPoint(20)) &&
    intersects(slotPoint(0), slotPoint(4), slotPoint(1), slotPoint(3)) &&
    !intersects(slotPoint(0), slotPoint(4), slotPoint(5), slotPoint(9)));
  check('drag_legality', 'Occupied, inactive and canceled drops leave the move budget intact.', () => {
    const game = new Game();
    game.action('start');
    const moves = game.moves;
    return game.grab(0) && !game.drop(game.endpoints[1]) && !game.move(0, -1) &&
      game.grab(0) && !game.drop(null) && game.moves === moves;
  });
  check('live_clock', 'Simulation steps advance the clock only during active play.', () => {
    const game = new Game();
    game.step();
    game.action('start');
    game.step();
    game.action('pause');
    game.step();
    const paused = game.getStats().tick;
    game.action('resume');
    game.step();
    return paused === 1 && game.getStats().tick === 2 && game.getStats().tick === 2;
  });
  check('stage_solutions', 'Every stage starts tangled and has a legal route within its budget.', () =>
    LEVELS.every((level, index) => {
      const game = new Game();
      game.load(index, 'playing');
      if (!game.pairs.length || level.solution.length > level.moves) return false;
      for (const { pin, to } of level.solution) {
        if (game.phase === 'win') break;
        if (!game.move(pin, to)) return false;
      }
      return game.result === 'win' && game.score > 0;
    }));
  check('loss_and_restart', 'Five wasted moves trigger loss and restart restores the puzzle.', () => {
    const game = new Game();
    game.action('start');
    for (const to of [2, 0, 2, 0, 2]) game.move(0, to);
    const lost = game.getState().result === 'loss';
    game.action('restart');
    return lost && game.moves === LEVELS[0].moves && game.getState().result === null;
  });
  return checks;
}
