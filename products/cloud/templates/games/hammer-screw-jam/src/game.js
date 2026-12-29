import { HIT_RADIUS, STAGES } from './config.js';

export class ScrewGame {
  constructor(level = 0, phase = 'title') {
    this.tick = 0;
    this.load(level, phase);
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.sockets = this.stage.sockets.map((socket) => ({
      ...socket,
      layers: this.stage.plates.filter((plate) => covers(plate, socket)).reverse(),
    }));
    this.plates = this.stage.plates.map((plate) => ({ ...plate, falling: false }));
    this.occupied = new Set(this.sockets.filter((socket) => socket.occupied).map(({ id }) => id));
    this.remaining = this.plates.length;
    this.moves = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.selected = null;
    this.history = [];
    this.events = [];
    this.finish = null;
  }

  get movesLeft() {
    return this.stage.moves - this.moves;
  }

  exposed(socket) {
    const surface = socket.layers.find(({ id }) => !this.plates[id].falling);
    return !surface || surface.anchors.includes(socket.id);
  }

  hit(x, y) {
    let nearest = null;
    let distance = HIT_RADIUS;
    for (const socket of this.sockets) {
      const gap = Math.hypot(x - socket.x, y - socket.y);
      if (gap < distance) {
        nearest = socket;
        distance = gap;
      }
    }
    return nearest;
  }

  tap(id) {
    if (this.phase !== 'playing' || this.finish) return false;
    const socket = this.sockets.find((entry) => entry.id === id);
    if (!socket) {
      this.selected = null;
      return false;
    }
    if (!this.exposed(socket) || (!this.occupied.has(id) && !this.selected)) {
      this.events.push({ type: 'blocked', socket });
      return false;
    }

    if (this.occupied.has(id)) {
      this.selected = this.selected === id ? null : id;
      if (this.selected) this.events.push({ type: 'lift', socket });
      return true;
    }
    return this.relocate(this.selected, socket);
  }

  relocate(from, target) {
    const source = this.sockets.find(({ id }) => id === from);
    this.history.push({
      occupied: new Set(this.occupied), falling: this.plates.map(({ falling }) => falling),
      moves: this.moves, remaining: this.remaining, score: this.score,
      combo: this.combo, bestCombo: this.bestCombo,
    });
    this.occupied.delete(from);
    this.occupied.add(target.id);
    this.moves += 1;
    this.selected = null;
    this.events.push({ type: 'seat', socket: target, source });

    const released = this.plates.filter((plate) =>
      !plate.falling && plate.anchors.every((id) => !this.occupied.has(id)));
    this.combo = released.length ? this.combo + released.length : 0;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    for (const plate of released) {
      plate.falling = true;
      this.remaining -= 1;
      const points = 250 + (this.combo - 1) * 100;
      this.score += points;
      this.events.push({ type: 'drop', plate, points, combo: this.combo });
    }

    if (!this.remaining) {
      this.score += this.movesLeft * 75;
      this.finish = { phase: 'victory', delay: 0.72 };
    } else if (!this.movesLeft ||
      !this.sockets.some((socket) => !this.occupied.has(socket.id) && this.exposed(socket)) ||
      !this.sockets.some((socket) => this.occupied.has(socket.id) && this.exposed(socket))) {
      this.finish = { phase: 'gameover', delay: released.length ? 0.65 : 0.24 };
    }
    return true;
  }

  undo() {
    if (!['playing', 'gameover'].includes(this.phase) || !this.history.length) return false;
    const snapshot = this.history.pop();
    const { falling, ...state } = snapshot;
    Object.assign(this, state);
    this.plates.forEach((plate, index) => { plate.falling = falling[index]; });
    this.phase = 'playing';
    this.finish = null;
    this.selected = null;
    this.events = [{ type: 'undo' }];
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    if (this.finish) {
      this.finish.delay -= dt;
      if (this.finish.delay <= 0) {
        this.phase = this.finish.phase;
        this.events.push({ type: this.phase });
        this.finish = null;
      }
    }
  }

  drainEvents() {
    return this.events.splice(0);
  }
}

export function covers(plate, { x, y }) {
  const dx = x - plate.x;
  const dy = y - plate.y;
  const along = dx * Math.cos(plate.angle) + dy * Math.sin(plate.angle);
  const across = -dx * Math.sin(plate.angle) + dy * Math.cos(plate.angle);
  return Math.hypot(Math.max(0, Math.abs(along) - plate.length / 2), across) < plate.radius;
}

const solutions = [
  'A3:P1 E3:P2 C2:A3 C4:E3',
  'C2:P1 C4:P2 A5:C2 E5:C4 A3:A5 C3:E5 E3:E2',
  'B1:P1 B5:P2 A2:B1 E2:B5 D5:A2 A4:E2 E4:D2',
  'A5:P1 E5:P2 A2:A5 E2:E5 B2:A2 B5:E2 A3:B2 E3:B5 C2:A3',
  'A2:P1 E2:P2 A1:A2 E5:E2 B2:A1 B5:E5 A4:B2 E4:B5 A5:A4 E1:E4',
  'A5:P1 E5:P2 A2:A5 E2:E5 D2:A2 D6:E2 B1:D2 B4:D4 C1:B1 C5:B2 A3:B4 C3:D6 E3:C1',
  'A1:P1 E5:P2 B1:A1 B5:E5 A5:B1 E1:B5 A4:A5 E4:E1 D2:A4 A3:D2 E3:D5',
  'A6:P1 E6:P2 C1:A6 C6:E6 A2:C1 E2:C6 B1:A2 B5:C2 A4:E2 E4:B1 D1:A4 D5:C4',
  'E4:P1 A3:P2 E3:E4 D6:A3 A2:D6 E2:E3 A6:A2 A5:E2 E1:A4 A1:A5 E5:E1',
  'C1:P1 C5:P2 A6:C1 E6:C5 A3:A6 E3:C6 D6:E6 A1:D6 E5:A3 A2:A1 E2:E5 A5:A2 E1:C2 B1:E2 B4:A5',
];

export function runSelfTests() {
  const tests = {};
  const report = (name, pass, detail) => { tests[name] = { pass: Boolean(pass), detail }; };
  const game = new ScrewGame(0, 'playing');
  const move = (session, from, to) => session.tap(from) && session.tap(to);
  const blocked = new ScrewGame(1, 'playing');
  report('occlusion', !blocked.tap('C3') && blocked.selected === null, 'Solid top plates hide lower screws.');
  const lifted = game.tap('A3');
  report('pickupAndCancel', lifted && game.selected === 'A3' && game.occupied.has('A3') &&
    game.tap('A3') && game.selected === null && game.moves === 0, 'Pickup is provisional until a screw is seated.');
  report('support', move(game, 'A3', 'P1') && game.remaining === 2 &&
    move(game, 'E3', 'P2') && game.remaining === 1 && game.score === 250, 'The last screw releases the plate and awards points.');
  report('undo', game.undo() && game.remaining === 2 && game.moves === 1 &&
    game.occupied.has('E3') && !game.occupied.has('P2') && game.score === 0, 'Undo restores holes, plates, moves and score.');
  game.update(.016);
  game.phase = 'paused';
  game.update(.016);
  report('simulationClock', game.tick === 1 && !game.tap('E3'), 'Paused sessions ignore taps and do not tick.');
  const loss = new ScrewGame(0, 'playing');
  for (let i = 0; i < 2; i++) {
    move(loss, 'A3', 'P1');
    move(loss, 'P1', 'A3');
  }
  loss.update(1);
  report('moveBudget', loss.phase === 'gameover' && loss.movesLeft === 0, 'Using the last move with boards still mounted ends the round.');

  const wins = solutions.filter((solution, index) => {
    const stage = new ScrewGame(index, 'playing');
    const legal = solution.split(' ').every((pair) => move(stage, ...pair.split(':')));
    stage.update(1);
    return legal && stage.phase === 'victory' && stage.movesLeft >= 0;
  }).length;
  report('stageSolutions', wins === STAGES.length, wins + '/' + STAGES.length + ' stages cleared inside their move limits.');
  return tests;
}
