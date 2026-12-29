import { AXES, GEMS, LEVELS, RULES, SHAPES } from './config.js';

export const cellId = (q, r) => q + ':' + r;

export function makeBoard(radius) {
  const cells = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -radius - q); r <= Math.min(radius, radius - q); r++) {
      cells.push({ q, r, id: cellId(q, r) });
    }
  }
  const groups = AXES.flatMap(axis => Array.from({ length: radius * 2 + 1 }, (_, i) =>
    cells.filter(cell => axis(cell) === i - radius)));
  return { cells, groups };
}

export function makeLevel(index) {
  const level = LEVELS[index];
  const board = makeBoard(level.radius);
  const tiles = new Map();
  for (const [axis, row, holes, color] of level.seams) {
    const group = board.groups[axis * (level.radius * 2 + 1) + row + level.radius];
    group.forEach((cell, position) => {
      if (!holes.includes(position)) tiles.set(cell.id, color);
    });
  }
  for (const [q, r, color] of level.stones) tiles.set(cellId(q, r), color);
  return { level, board, tiles };
}

export const fullLines = (board, tiles, extra = []) =>
  board.groups.filter(group => group.every(({ id }) => tiles.has(id) || extra.includes(id)));

export class HexaGame {
  constructor() {
    this.reset(0, 'title');
  }

  reset(index = this.index, phase = 'playing') {
    this.index = index;
    Object.assign(this, makeLevel(index));
    this.phase = phase;
    this.score = this.lines = this.combo = this.bestCombo = this.moves = this.tick = this.cursor = 0;
    this.result = null;
    this.refill();
  }

  refill() {
    this.tray = Array.from({ length: RULES.slots }, () => {
      const serial = this.cursor++;
      return {
        offsets: SHAPES[this.level.deck[serial % this.level.deck.length]],
        color: (serial + this.index) % GEMS.length,
      };
    });
  }

  step(dt) {
    if (this.phase === 'playing' && dt > 0) this.tick++;
  }

  fits(piece, q, r) {
    if (!piece || !Number.isInteger(q) || !Number.isInteger(r)) return false;
    const { radius } = this.level;
    return piece.offsets.every(([dq, dr]) => {
      const x = q + dq;
      const y = r + dr;
      return Math.max(Math.abs(x), Math.abs(y), Math.abs(x + y)) <= radius && !this.tiles.has(cellId(x, y));
    });
  }

  place(slot, q, r) {
    const piece = this.tray[slot];
    if (this.phase !== 'playing' || !this.fits(piece, q, r)) return null;
    for (const [dq, dr] of piece.offsets) this.tiles.set(cellId(q + dq, r + dr), piece.color);
    const lines = fullLines(this.board, this.tiles);
    const cleared = [...new Set(lines.flat())].map(cell => ({ ...cell, color: this.tiles.get(cell.id) }));
    cleared.forEach(({ id }) => this.tiles.delete(id));

    this.moves++;
    this.combo = lines.length ? this.combo + 1 : 0;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.lines += lines.length;
    const points = piece.offsets.length * RULES.placementPoints
      + (lines.length * RULES.linePoints + cleared.length * RULES.cellPoints) * this.combo;
    this.score += points;

    this.tray[slot] = null;
    if (this.tray.every(piece => piece === null)) this.refill();
    if (this.lines >= this.level.goal) {
      this.phase = 'victory';
      this.result = 'win';
    } else if (!this.hasMove()) {
      this.phase = 'gameover';
      this.result = 'loss';
    }
    return { q, r, color: piece.color, lines, cleared, points, combo: this.combo };
  }

  hasMove() {
    return this.tray.some(piece => piece && this.board.cells.some(({ q, r }) => this.fits(piece, q, r)));
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      const pass = Boolean(test());
      checks[name] = { pass, detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  };

  check('authoredStages', 'Every opening has room to play and starts without a completed line.', () =>
    LEVELS.every((_, i) => {
      const game = new HexaGame();
      game.reset(i);
      return game.hasMove() && fullLines(game.board, game.tiles).length === 0
        && game.board.cells.length === 1 + 3 * game.level.radius * (game.level.radius + 1)
        && [...game.tiles.keys()].every(id => game.board.cells.some(cell => cell.id === id));
    }));
  check('invalidDrop', 'Overlaps and off-board moves leave the score, pieces and board untouched.', () => {
    const game = new HexaGame();
    game.reset();
    const before = [...game.tiles].join();
    return game.place(0, -3, 0) === null && game.place(0, 9, 0) === null
      && game.moves === 0 && game.score === 0 && game.tray[0] && [...game.tiles].join() === before;
  });
  check('threeAxes', 'One intersection clears all three lines and removes each jewel once.', () => {
    const game = new HexaGame();
    game.reset(2);
    const diagonal = game.board.groups.find(group => group.every(({ q, r }) => q + r === 0));
    for (const cell of diagonal) {
      if (cell.id !== '0:0') game.tiles.set(cell.id, 2);
    }
    const move = game.place(0, 0, 0);
    return move.lines.length === 3 && move.cleared.length === 19
      && move.cleared.every(({ id }) => !game.tiles.has(id));
  });
  check('comboAndVictory', 'Consecutive clears build a multiplier and reaching the target wins.', () => {
    const game = new HexaGame();
    game.reset();
    const first = game.place(0, 0, 0);
    const row = game.board.groups.find(group => group.every(({ r }) => r === -game.level.radius));
    row.slice(1).forEach(({ id }) => game.tiles.set(id, 0));
    const second = game.place(1, row[0].q, row[0].r);
    return first.combo === 1 && second.combo === 2 && second.points > first.points
      && game.result === 'win' && game.phase === 'victory';
  });
  check('trayRefill', 'A new trio appears only after every current piece is used.', () => {
    const game = new HexaGame();
    game.reset();
    game.tiles.clear();
    for (let slot = 0; slot < RULES.slots; slot++) {
      const cell = game.board.cells.find(({ q, r }) => game.fits(game.tray[slot], q, r));
      if (!cell || !game.place(slot, cell.q, cell.r) || (slot < 2 && game.tray[slot] !== null)) return false;
    }
    return game.cursor === 6 && game.tray.every(Boolean);
  });
  check('blockedBoard', 'A move that leaves no legal fit ends the stage.', () => {
    const game = new HexaGame();
    game.reset();
    game.tray = [{ offsets: SHAPES.dot, color: 0 }, { offsets: SHAPES.kite, color: 1 }, null];
    game.tiles.clear();
    for (const cell of game.board.cells) {
      if ((cell.q - cell.r + 12) % 3 !== 0) game.tiles.set(cell.id, 0);
    }
    return game.place(0, 0, 0) && game.result === 'loss' && game.phase === 'gameover';
  });
  check('liveTick', 'Only active simulation steps advance the tick.', () => {
    const game = new HexaGame();
    game.step(0.016);
    if (game.tick !== 0) return false;
    game.reset();
    game.step(0.016);
    game.phase = 'paused';
    game.step(0.016);
    return game.tick === 1;
  });
  return checks;
}
