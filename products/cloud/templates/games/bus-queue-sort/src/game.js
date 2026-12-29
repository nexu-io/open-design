import { COLORS, LEVELS, RULES, bayPosition, busPosition } from './config.js';

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'ready');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.lanes = this.level.lanes.map((lane, column) => lane.split(' ').map(([color, seats], row) => ({
      id: `${column}-${row}`, column, row, color, capacity: Number(seats), filled: 0,
    })));
    this.queue = this.level.queue.replaceAll(' ', '').split('');
    this.total = this.queue.length;
    this.bays = Array(this.level.bays).fill(null);
    this.motion = null;
    this.serial = 0;
    this.score = 0;
    this.streak = 0;
    this.served = 0;
    this.departed = 0;
    this.dispatched = 0;
    this.events = [];
    this.reason = '';
  }

  get lead() { return this.queue[0]; }

  position(bus) {
    return busPosition(bus.column, bus.row, this.lanes.length);
  }

  busAt(x, y) {
    return this.lanes.flat().find(bus => {
      const spot = this.position(bus);
      return Math.abs(x - spot.x) <= 28 && Math.abs(y - spot.y) <= 27;
    });
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  dispatch(id) {
    if (this.phase !== 'playing' || this.motion) return false;
    const bus = this.lanes.flat().find(item => item.id === id);
    if (!bus) return false;
    if (this.lanes[bus.column][0] !== bus) {
      this.emit('blocked', { ...this.position(bus), id });
      return false;
    }
    const slot = this.bays.indexOf(null);
    if (slot < 0) return false;
    this.lanes[bus.column].shift();
    bus.order = this.serial++;
    this.bays[slot] = bus;
    this.dispatched++;
    this.emit('dispatch', { slot, color: bus.color });
    this.startMotion('arrival', slot);
    return true;
  }

  startMotion(type, slot) {
    this.motion = { type, slot, elapsed: 0, duration: RULES[type] };
  }

  settle() {
    const slot = this.bays.reduce((first, bus, index) => {
      if (!bus || bus.color !== this.lead) return first;
      return first < 0 || bus.order < this.bays[first].order ? index : first;
    }, -1);
    if (slot >= 0) {
      this.startMotion('boarding', slot);
      return;
    }
    this.motion = null;
    if (!this.queue.length && this.bays.every(bus => !bus) && this.lanes.every(lane => !lane.length)) {
      this.phase = 'win';
      this.emit('win');
    } else if (this.bays.every(Boolean) || this.lanes.every(lane => !lane.length)) {
      this.phase = 'loss';
      this.reason = 'All bays are waiting for a different color.';
      this.emit('loss');
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    if (!this.motion) return;
    const motion = this.motion;
    motion.elapsed += dt;
    if (motion.elapsed < motion.duration) return;
    const { type, slot } = motion;
    const bus = this.bays[slot];
    const point = bayPosition(slot, this.bays.length);
    if (type === 'boarding') {
      this.queue.shift();
      bus.filled++;
      this.served++;
      this.score += RULES.passengerPoints;
      this.emit('board', { ...point, color: bus.color, seat: bus.filled });
      if (bus.filled === bus.capacity) {
        this.streak = Math.min(this.streak + 1, RULES.maxStreak);
        const points = RULES.busPoints + (this.streak - 1) * RULES.streakPoints;
        this.score += points;
        this.emit('full', { ...point, color: bus.color, points, streak: this.streak });
        this.startMotion('departure', slot);
        return;
      }
    }
    if (type === 'departure') {
      this.bays[slot] = null;
      this.departed++;
      this.emit('depart', { color: bus.color });
    }
    if (type === 'arrival' && !this.bays.some(item => item?.color === this.lead)) this.streak = 0;
    this.settle();
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick, boarded: this.served,
      remaining: this.queue.length, dispatched: this.dispatched, departed: this.departed,
      baysUsed: this.bays.filter(Boolean).length, streak: this.streak,
    };
  }
}

function finishMove(game) {
  for (let step = 0; game.motion && step < 100; step++) game.update(.05);
}

function countsMatch(level) {
  const seats = new Map(Object.keys(COLORS).map(color => [color, 0]));
  for (const [color, count] of level.lanes.join(' ').split(' ')) {
    if (!seats.has(color) || ![2, 3].includes(Number(count))) return false;
    seats.set(color, seats.get(color) + Number(count));
  }
  for (const color of level.queue.replaceAll(' ', '')) {
    if (!seats.has(color)) return false;
    seats.set(color, seats.get(color) - 1);
  }
  return [...seats.values()].every(count => count === 0);
}

export function solveLevel(index) {
  const seen = new Set();
  function search(game, moves) {
    if (game.phase === 'win') return moves;
    if (game.phase === 'loss') return null;
    const waiting = game.bays.filter(Boolean).sort((a, b) => a.order - b.order);
    const signature = JSON.stringify([game.lanes.map(lane => lane.length), game.served,
      waiting.map(bus => [bus.color, bus.capacity - bus.filled])]);
    if (seen.has(signature)) return null;
    seen.add(signature);
    const available = game.lanes.map(lane => lane[0]).filter(Boolean);
    available.sort((a, b) => Number(b.color === game.lead) - Number(a.color === game.lead));
    for (const bus of available) {
      const copy = Object.assign(new Game(), structuredClone(game));
      copy.dispatch(bus.id);
      finishMove(copy);
      copy.events.length = 0;
      const result = search(copy, [...moves, bus.id]);
      if (result) return result;
    }
    return null;
  }
  const game = new Game();
  game.load(index);
  return search(game, []);
}

export function runSelfTests() {
  const report = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new Game();
  const ready = game.getState();
  game.load(0);
  const blocked = !game.dispatch('0-1') && game.dispatched === 0;
  const before = game.getStats().tick;
  game.getStats();
  const read = game.tick === before;
  game.phase = 'paused';
  game.update(.05);
  const frozen = game.tick === before;
  game.phase = 'playing';
  game.dispatch('0-0');
  finishMove(game);
  const boarding = game.served === 2 && game.departed === 1 && game.score === 150 && !game.bays[0];
  const live = game.tick > before;
  const trapped = new Game();
  trapped.load(0);
  for (const id of ['1-0', '2-0']) {
    trapped.dispatch(id);
    finishMove(trapped);
  }
  const reserveHeld = trapped.phase === 'playing' && trapped.bays.filter(Boolean).length === 2;
  trapped.dispatch('0-0');
  finishMove(trapped);
  const recovered = trapped.phase === 'playing' && trapped.departed === 3;
  trapped.load(4);
  for (const id of ['0-0', '2-0']) {
    trapped.dispatch(id);
    finishMove(trapped);
  }
  const unsolved = LEVELS.flatMap((level, index) => countsMatch(level) && solveLevel(index) ? [] : [index + 1]);
  return {
    bridgeShape: report(ready.phase === 'ready' && ready.result === null && ready.players[ready.selfId].connected, 'Ready exposes the connected solo player.'),
    blockedBus: report(blocked, 'A bus behind another bus cannot move.'),
    clock: report(read && frozen && live, 'Stat reads and pauses preserve tick; live updates advance it.'),
    boarding: report(boarding, 'Matching passengers score and a full bus releases its bay.'),
    pressure: report(reserveHeld && recovered && trapped.getState().result === 'loss', 'One free bay permits recovery; all unmatched bays trigger loss.'),
    stageSolutions: report(!unsolved.length, unsolved.length ? `Check stages ${unsolved.join(', ')}.` : `Solved all ${LEVELS.length} authored stages.`),
  };
}
