import { bayPoint, getPins, LEVELS, pinPoint, RULES } from './config.js';

function segmentCovers(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dot = (point.x - start.x) * dx + (point.y - start.y) * dy;
  const cross = (point.x - start.x) * dy - (point.y - start.y) * dx;
  return dot > 0 && dot < dx * dx + dy * dy && Math.abs(cross) / Math.hypot(dx, dy) < 15;
}

export class Game {
  constructor(index = 0, phase = 'ready') {
    this.tick = 0;
    this.reset(index, phase);
  }

  reset(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.pins = getPins(this.level);
    this.links = new Map();
    this.covers = new Map();
    for (const id of this.pins.keys()) {
      const links = [];
      const covers = [];
      this.level.plates.forEach(({ pins }, plateIndex) => {
        if (pins.includes(id)) links.push(plateIndex);
        else if (segmentCovers(pinPoint(id), pinPoint(pins[0]), pinPoint(pins.at(-1)))) covers.push(plateIndex);
      });
      this.links.set(id, links);
      this.covers.set(id, covers);
    }
    this.board = new Set(this.pins.keys());
    this.bays = this.level.bays.map(() => null);
    this.attached = new Set(this.level.plates.keys());
    this.selected = null;
    this.moves = 0;
    this.score = 0;
    this.elapsed = 0;
    this.chain = 0;
    this.sinceDrop = Infinity;
    this.cursor = { x: 0, y: 0 };
    this.history = [];
    this.events = [];
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.sinceDrop += dt;
    if (this.sinceDrop > 4) this.chain = 0;
  }

  blocker(id) {
    const topLink = this.links.get(id)?.findLast(index => this.attached.has(index)) ?? -1;
    return this.covers.get(id)?.find(index => index > topLink && this.attached.has(index));
  }

  fits(id, index) {
    const type = this.level.bays[index];
    return Boolean(type && this.bays[index] === null && (type === 'any' || type === this.pins.get(id)));
  }

  legalMove() {
    return [...this.board].some(id => this.blocker(id) === undefined &&
      this.bays.some((_, index) => this.fits(id, index)));
  }

  select(id) {
    if (this.phase !== 'playing' || !this.board.has(id)) return false;
    this.cursor = pinPoint(id);
    if (this.blocker(id) !== undefined) return this.reject('A plate covers that bolt.', this.cursor);
    this.selected = this.selected === id ? null : id;
    this.events.push({ type: this.selected ? 'select' : 'cancel', point: this.cursor });
    return true;
  }

  reject(message, point) {
    this.events.push({ type: 'reject', message, point });
    return false;
  }

  park(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || index < 0 || index >= this.bays.length) return false;
    const point = bayPoint(index, this.bays.length);
    if (!this.selected) return this.reject('Pick a bolt first.', point);
    if (this.bays[index]) return this.reject('That socket is occupied.', point);
    if (!this.fits(this.selected, index)) return this.reject('Use a matching socket or the silver socket.', point);
    return this.move(this.selected, index);
  }

  move(id, index) {
    if (this.phase !== 'playing' || !this.board.has(id) ||
        this.blocker(id) !== undefined || !this.fits(id, index)) return false;
    this.history.push({
      board: new Set(this.board), bays: [...this.bays], attached: new Set(this.attached),
      moves: this.moves, score: this.score, chain: this.chain, sinceDrop: this.sinceDrop, cursor: this.cursor,
    });
    this.selected = null;
    this.cursor = bayPoint(index, this.bays.length);
    this.board.delete(id);
    this.bays[index] = id;
    this.moves++;
    this.score += RULES.boltPoints;
    this.events.push({ type: 'move', id, index, point: this.cursor });

    let dropped = 0;
    for (const plateIndex of this.attached) {
      const plate = this.level.plates[plateIndex];
      if (plate.pins.some(pin => this.board.has(pin))) continue;
      this.attached.delete(plateIndex);
      dropped++;
      this.chain++;
      this.sinceDrop = 0;
      const points = RULES.platePoints + (this.chain - 1) * RULES.chainPoints;
      this.score += points;
      this.events.push({ type: 'drop', index: plateIndex, points, chain: this.chain });
    }
    if (dropped) {
      this.bays.forEach((pin, bay) => {
        if (!pin || this.links.get(pin).some(link => this.attached.has(link))) return;
        this.bays[bay] = null;
        this.events.push({ type: 'release', id: pin, index: bay, point: bayPoint(bay, this.bays.length) });
      });
    }
    if (!this.attached.size) this.phase = 'win';
    else if (!this.legalMove()) this.phase = 'loss';
    if (this.phase !== 'playing') this.events.push({ type: this.phase });
    return true;
  }

  undo() {
    if (this.phase !== 'playing' && this.phase !== 'loss') return false;
    const prior = this.history.pop();
    if (!prior) return false;
    Object.assign(this, prior, { phase: 'playing', selected: null, events: [{ type: 'undo' }] });
    return true;
  }
}

function solve(game, seen = new Set()) {
  if (game.phase === 'win') return true;
  if (game.phase === 'loss') return false;
  const state = [...game.board].sort().join(',') + '|' + game.bays.join(',');
  if (seen.has(state)) return false;
  seen.add(state);
  for (const id of game.board) {
    for (let index = 0; index < game.bays.length; index++) {
      if (!game.move(id, index)) continue;
      const won = solve(game, seen);
      game.undo();
      if (won) return true;
    }
  }
  return false;
}

export function runSelfTests() {
  const test = (detail, check) => ({ detail, pass: Boolean(check()) });
  return {
    stageSolutions: test('All ten handcrafted stages have a legal escape path.', () =>
      LEVELS.length === 10 && LEVELS.every((_, index) => solve(new Game(index, 'playing')))),
    liveClock: test('Only an advance during play changes the live tick.', () => {
      const game = new Game();
      game.advance(.01);
      game.phase = 'playing';
      game.advance(.02);
      game.phase = 'paused';
      game.advance(.03);
      return game.tick === 1 && game.elapsed === .02;
    }),
    socketFit: test('Keyed and occupied sockets reject incompatible bolts.', () => {
      const game = new Game(1, 'playing');
      return !game.move('A3', 1) && game.move('A3', 0) && !game.move('B1', 0);
    }),
    throughBolt: test('Through-bolts stay parked until both attached plates fall.', () => {
      const game = new Game(2, 'playing');
      return game.move('C2', 2) && game.move('C4', 0) &&
        game.bays[2] === 'C2' && game.bays[0] === 'C4' && !game.attached.has(1);
    }),
    plateCover: test('Removing an upper bar uncovers the bolt below it.', () => {
      const game = new Game(3, 'playing');
      return game.blocker('C3') === 1 && !game.move('C3', 2) && game.move('A3', 2) &&
        game.move('E3', 0) && game.blocker('C3') === undefined;
    }),
    jamAndUndo: test('A jam enters loss and undo restores the board and score.', () => {
      const game = new Game(0, 'playing');
      game.move('A2', 0);
      game.move('C2', 1);
      game.move('B4', 2);
      return game.phase === 'loss' && game.undo() && game.phase === 'playing' &&
        game.bays[2] === null && game.board.has('B4') && game.moves === 2 && game.score === 200;
    }),
    stageReset: test('Restart clears puzzle state while preserving the live tick.', () => {
      const game = new Game(0, 'playing');
      game.advance(.016);
      game.move('A2', 0);
      game.reset(0);
      return game.tick === 1 && game.score === 0 && game.history.length === 0 &&
        game.board.size === 5 && game.bays.every(bay => bay === null);
    }),
  };
}
