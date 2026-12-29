import { LEVELS, RULES } from './config.js';

export function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const easeOut = value => 1 - (1 - value) ** 3;

export function makePieces(level) {
  const random = randomFrom(level.seed);
  const tab = () => random() < .5 ? -1 : 1;
  const pieces = [];
  for (let row = 0; row < level.rows; row++) {
    for (let col = 0; col < level.cols; col++) {
      const id = row * level.cols + col;
      pieces.push({
        id, col, row, placed: false,
        edges: [
          row ? -pieces[id - level.cols].edges[2] : 0,
          col < level.cols - 1 ? tab() : 0,
          row < level.rows - 1 ? tab() : 0,
          col ? -pieces[id - 1].edges[1] : 0,
        ],
      });
    }
  }
  const order = pieces.map(piece => piece.id);
  for (let tail = order.length - 1; tail > 0; tail--) {
    const other = Math.floor(random() * (tail + 1));
    [order[tail], order[other]] = [order[other], order[tail]];
  }
  order.forEach((id, slot) => { pieces[id].slot = slot; });
  return pieces;
}

export function tableLayout(width, height, topInset = 0, bottomInset = 0) {
  const shell = Math.min(width, 470);
  const left = (width - shell) / 2 + 22;
  const available = shell - 44;
  const boardTop = (height <= 630 ? 111 : 132) + topInset;
  const controlsTop = height - (height <= 630 ? 47 : 65) - bottomInset;
  const remaining = Math.max(50, controlsTop - boardTop);
  const boardWidth = Math.min(available - 6, remaining * .62 * RULES.artWidth / RULES.artHeight);
  const boardHeight = boardWidth * RULES.artHeight / RULES.artWidth;
  const board = { x: (width - boardWidth) / 2, y: boardTop, w: boardWidth, h: boardHeight };
  const tray = { x: left, y: boardTop + boardHeight + 19, w: available, h: remaining - boardHeight - 19 };
  const trayCols = available > 290 ? 4 : 3;
  const trayRows = tray.h >= 145 ? 2 : 1;
  return { width, height, board, tray, trayCols, trayRows, pageSize: trayCols * trayRows };
}

export class Puzzle {
  constructor() {
    this.phase = 'title';
    this.index = 0;
    this.tick = 0;
    this.layout = tableLayout(390, 844);
    this.reset();
  }

  get level() { return LEVELS[this.index]; }
  get cellWidth() { return this.layout.board.w / this.level.cols; }
  get cellHeight() { return this.layout.board.h / this.level.rows; }

  reset() {
    this.pieces = makePieces(this.level);
    this.events = [];
    this.score = 0;
    this.placed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboTime = 0;
    this.elapsed = 0;
    this.moves = 0;
    this.page = 0;
    this.reference = false;
    this.drag = null;
    this.flight = null;
    this.player = { x: 0, y: 0 };
  }

  select(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.index = index;
    this.reset();
    this.phase = 'title';
    return true;
  }

  start(index = this.index) {
    if (!this.select(index)) return false;
    this.phase = 'playing';
    return true;
  }

  resize(layout) {
    const firstSlot = this.page * this.layout.pageSize;
    this.cancel();
    this.flight = null;
    this.layout = layout;
    this.page = Math.floor(firstSlot / layout.pageSize);
    this.ensurePage();
  }

  target(piece) {
    const { x, y } = this.layout.board;
    return { x: x + (piece.col + .5) * this.cellWidth, y: y + (piece.row + .5) * this.cellHeight, scale: 1 };
  }

  home(piece) {
    const { tray, trayCols, trayRows, pageSize } = this.layout;
    const index = piece.slot % pageSize;
    const w = tray.w / trayCols;
    const h = (tray.h - 34) / trayRows;
    const scale = Math.min((w - 8) / (this.cellWidth * 1.53), (h - 7) / (this.cellHeight * 1.53), 1.6);
    return { x: tray.x + (index % trayCols + .5) * w, y: tray.y + 32 + (Math.floor(index / trayCols) + .5) * h, scale: Math.max(.13, scale) };
  }

  pageNumbers() {
    return [...new Set(this.pieces.filter(piece => !piece.placed)
      .map(piece => Math.floor(piece.slot / this.layout.pageSize)))].sort((a, b) => a - b);
  }

  ensurePage() {
    const pages = this.pageNumbers();
    if (pages.length && !pages.includes(this.page)) this.page = pages.find(page => page > this.page) ?? pages.at(-1);
  }

  turnPage(direction) {
    const pages = this.pageNumbers();
    const next = pages[pages.indexOf(this.page) + direction];
    if (this.phase !== 'playing' || this.drag || next === undefined) return false;
    this.flight = null;
    this.page = next;
    return true;
  }

  trayPieces() {
    return this.pieces.filter(piece => !piece.placed && Math.floor(piece.slot / this.layout.pageSize) === this.page);
  }

  pose(piece) {
    if (this.drag?.piece === piece) return this.drag.pose;
    if (this.flight?.piece === piece) {
      const { from, to, time, duration } = this.flight;
      const t = easeOut(clamp(time / duration, 0, 1));
      return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, scale: from.scale + (to.scale - from.scale) * t };
    }
    return piece.placed ? this.target(piece) : this.home(piece);
  }

  pick(piece, x, y) {
    if (this.phase !== 'playing' || this.drag || !piece || !this.trayPieces().includes(piece)) return false;
    const home = this.pose(piece);
    this.flight = null;
    const offset = { x: (home.x - x) / home.scale, y: (home.y - y) / home.scale };
    this.drag = { piece, offset, pose: { x: x + offset.x, y: y + offset.y, scale: 1 } };
    this.reference = false;
    this.player = { x, y };
    return true;
  }

  move(x, y) {
    if (!this.drag || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const { offset, pose } = this.drag;
    pose.x = x + offset.x;
    pose.y = y + offset.y;
    this.player = { x, y };
    return true;
  }

  canSnap() {
    if (!this.drag) return false;
    const { piece, pose } = this.drag;
    const { x, y } = this.target(piece);
    return Math.abs(pose.x - x) <= Math.max(RULES.minimumSnap, this.cellWidth * RULES.snapRadius)
      && Math.abs(pose.y - y) <= Math.max(RULES.minimumSnap, this.cellHeight * RULES.snapRadius);
  }

  adjacent(piece) {
    return this.pieces.filter(other => other.placed && Math.abs(other.row - piece.row) + Math.abs(other.col - piece.col) === 1).length;
  }

  cancel() {
    if (!this.drag) return false;
    const { piece, pose } = this.drag;
    this.flight = { piece, from: pose, to: this.home(piece), time: 0, duration: RULES.returnTime };
    this.drag = null;
    return true;
  }

  release() {
    if (!this.drag || this.phase !== 'playing') return false;
    this.moves++;
    if (!this.canSnap()) {
      this.combo = 0;
      this.events.push({ type: 'miss' });
      this.cancel();
      return false;
    }
    const { piece, pose } = this.drag;
    const target = this.target(piece);
    const neighbors = this.adjacent(piece);
    this.combo = neighbors && this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 5;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const points = RULES.points + neighbors * RULES.neighborBonus + (this.combo - 1) * 20;
    this.score += points;
    this.placed++;
    piece.placed = true;
    this.drag = null;
    this.flight = { piece, from: pose, to: target, time: 0, duration: RULES.snapTime };
    this.events.push({ type: 'snap', ...target, points, neighbors, combo: this.combo });
    this.ensurePage();
    if (this.placed === this.pieces.length) {
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    }
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (this.flight) {
      this.flight.time += dt;
      if (this.flight.time >= this.flight.duration) this.flight = null;
    }
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.cancel();
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    return this.phase === 'victory' && this.index < LEVELS.length - 1 && this.start(this.index + 1);
  }
}

export function runSelfTests() {
  function check(detail, test) {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  }
  const fit = (game, piece) => {
    const home = game.home(piece);
    const target = game.target(piece);
    return game.pick(piece, home.x, home.y) && game.move(target.x, target.y) && game.release();
  };
  return {
    stages: check('Ten stages increase in piece count with unique shuffled slots.', () => LEVELS.length === 10
      && LEVELS.every((level, index) => {
        const pieces = makePieces(level);
        const previous = LEVELS[index - 1];
        return new Set(pieces.map(piece => piece.slot)).size === pieces.length
          && (!previous || pieces.length > previous.cols * previous.rows);
      })),
    seams: check('Every interior edge complements its neighbor and the perimeter is flat.', () => LEVELS.every(level => {
      const pieces = makePieces(level);
      return pieces.every(({ edges: [top, right, bottom, left], id, col, row }) =>
        (row ? top && top === -pieces[id - level.cols].edges[2] : top === 0)
        && (col ? left && left === -pieces[id - 1].edges[1] : left === 0)
        && (col < level.cols - 1 ? right && right === -pieces[id + 1].edges[3] : right === 0)
        && (row < level.rows - 1 ? bottom && bottom === -pieces[id + level.cols].edges[0] : bottom === 0));
    })),
    placement: check('A matching drop locks in place while an incorrect drop returns to the tray.', () => {
      const game = new Puzzle();
      game.start();
      const piece = game.pieces[0];
      const home = game.home(piece);
      game.pick(piece, home.x, home.y);
      game.move(0, 0);
      const missed = !game.release() && !piece.placed && game.placed === 0;
      game.advance(RULES.returnTime);
      return missed && fit(game, piece) && piece.placed && game.placed === 1;
    }),
    scoring: check('Connected edges add points and advance the combo.', () => {
      const game = new Puzzle();
      game.start();
      return fit(game, game.pieces[0]) && fit(game, game.pieces[1]) && game.combo === 2
        && game.score === RULES.points * 2 + RULES.neighborBonus + 20;
    }),
    paging: check('The largest puzzle has reachable pieces on every tray page.', () => {
      const game = new Puzzle();
      game.start(LEVELS.length - 1);
      const seen = [];
      do { seen.push(...game.trayPieces().map(piece => piece.id)); } while (game.turnPage(1));
      return seen.length === game.pieces.length && new Set(seen).size === seen.length && game.turnPage(-1);
    }),
    clock: check('Only active simulation frames advance the clock.', () => {
      const game = new Puzzle();
      game.advance(.02);
      game.start();
      game.advance(.02);
      game.pause();
      game.advance(.02);
      game.resume();
      game.advance(.02);
      return game.tick === 2 && game.elapsed === .04;
    }),
    completion: check('Finishing the picture wins, and the next stage starts clear.', () => {
      const game = new Puzzle();
      game.start();
      if (!game.pieces.every(piece => fit(game, piece))) return false;
      const won = game.phase === 'victory' && game.placed === game.pieces.length;
      return won && game.next() && game.index === 1 && game.phase === 'playing' && game.score === 0 && !game.drag;
    }),
  };
}
