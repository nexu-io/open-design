import { BOARD, LEVELS, RULES, TRAY, VIEW, randomFrom } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const pointIsValid = (x, y) => Number.isFinite(x) && Number.isFinite(y);

function cutPieces(level) {
  const { cols, rows } = level;
  const w = BOARD.width / cols;
  const h = BOARD.height / rows;
  const random = randomFrom(level.seed);
  const tab = () => random() < .5 ? -1 : 1;
  const pieces = Array.from({ length: cols * rows }, (_, id) => {
    const col = id % cols;
    const row = Math.floor(id / cols);
    return {
      id, w, h, col, row,
      x: BOARD.x + (col + .5) * w,
      y: BOARD.y + (row + .5) * h,
      edges: [0, col < cols - 1 ? tab() : 0, row < rows - 1 ? tab() : 0, 0],
      placed: false,
    };
  });
  for (const piece of pieces) {
    if (piece.row) piece.edges[0] = -pieces[piece.id - cols].edges[2];
    if (piece.col) piece.edges[3] = -pieces[piece.id - 1].edges[1];
  }

  const trayCols = Math.min(4, cols);
  const pageSize = trayCols * 2;
  const cellW = TRAY.width / trayCols;
  const cellH = TRAY.height / 2;
  const shuffle = [...pieces];
  for (let i = shuffle.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffle[i], shuffle[j]] = [shuffle[j], shuffle[i]];
  }
  shuffle.forEach((piece, index) => {
    const depth = Math.min(w, h) * RULES.edgeDepth * 2;
    const slot = index % pageSize;
    piece.page = Math.floor(index / pageSize);
    piece.homeX = TRAY.x + (slot % trayCols + .5) * cellW;
    piece.homeY = TRAY.y + (Math.floor(slot / trayCols) + .5) * cellH;
    piece.scale = Math.min((cellW - TRAY.gap) / (w + depth), (cellH - TRAY.gap) / (h + depth));
  });
  return pieces;
}

export class Puzzle {
  phase = 'ready';
  levelIndex = 0;
  tick = 0;
  placed = 0;
  score = 0;
  combo = 0;
  seconds = 0;
  lastSnap = -Infinity;
  pieces = [];
  page = 0;
  preview = false;
  drag = null;
  cursor = { x: 0, y: 0 };

  get level() { return LEVELS[this.levelIndex]; }
  get total() { return this.level.cols * this.level.rows; }
  get pages() { return [...new Set(this.pieces.filter(piece => !piece.placed).map(piece => piece.page))].sort((a, b) => a - b); }
  get visiblePieces() { return this.pieces.filter(piece => !piece.placed && piece.page === this.page); }

  select(index) {
    if (this.phase !== 'ready' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.levelIndex = index;
    return true;
  }

  start() {
    this.pieces = cutPieces(this.level);
    this.phase = 'playing';
    this.tick = this.placed = this.score = this.combo = this.seconds = this.page = 0;
    this.lastSnap = -Infinity;
    this.drag = null;
    this.preview = false;
    this.cursor = { x: 0, y: 0 };
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.drag = null;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  gallery() {
    this.phase = 'ready';
    this.pieces = [];
    this.drag = null;
    this.preview = false;
    this.tick = this.placed = this.score = this.combo = this.seconds = this.page = 0;
    this.cursor = { x: 0, y: 0 };
    return true;
  }

  next() {
    if (this.phase !== 'win') return false;
    if (this.levelIndex === LEVELS.length - 1) return this.gallery();
    this.levelIndex++;
    return this.start();
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.seconds += dt;
    if (this.seconds - this.lastSnap > RULES.comboSeconds) this.combo = 0;
  }

  changePage(direction) {
    if (this.phase !== 'playing' || this.drag) return false;
    const pages = this.pages;
    const next = pages[pages.indexOf(this.page) + Math.sign(direction)];
    if (next === undefined || next === this.page) return false;
    this.page = next;
    return true;
  }

  pick(id, x, y) {
    if (this.phase !== 'playing' || this.drag || !pointIsValid(x, y)) return false;
    const piece = this.pieces[id];
    if (!piece || piece.placed || piece.page !== this.page) return false;
    this.drag = {
      piece, x: piece.homeX, y: piece.homeY,
      offsetX: (x - piece.homeX) / piece.scale,
      offsetY: (y - piece.homeY) / piece.scale,
    };
    return this.move(x, y);
  }

  move(x, y) {
    if (this.phase !== 'playing' || !this.drag || !pointIsValid(x, y)) return false;
    this.cursor = { x: clamp(x, 0, VIEW.width), y: clamp(y, 0, VIEW.height) };
    this.drag.x = this.cursor.x - this.drag.offsetX;
    this.drag.y = this.cursor.y - this.drag.offsetY;
    return true;
  }

  cancel() {
    if (!this.drag) return false;
    this.drag = null;
    return true;
  }

  canSnap() {
    if (!this.drag) return false;
    const { piece, x, y } = this.drag;
    return Math.hypot(x - piece.x, y - piece.y) <= Math.min(piece.w, piece.h) * this.level.snap;
  }

  drop(x, y) {
    if (!this.move(x, y)) return null;
    const { piece, x: fromX, y: fromY } = this.drag;
    const snapped = this.canSnap();
    this.drag = null;
    if (!snapped) {
      this.combo = 0;
      return { type: 'return', piece, fromX, fromY };
    }
    piece.placed = true;
    this.placed++;
    this.combo++;
    this.lastSnap = this.seconds;
    const cleared = this.placed === this.total;
    const points = RULES.piecePoints + (this.combo - 1) * RULES.comboPoints + (cleared ? RULES.clearPoints : 0);
    this.score += points;
    if (cleared) this.phase = 'win';
    else if (!this.visiblePieces.length) this.page = this.pages[0];
    return { type: cleared ? 'win' : 'snap', piece, points, combo: this.combo };
  }

  stats() {
    return {
      score: this.score, level: this.levelIndex + 1, tick: this.tick,
      placed: this.placed, pieces: this.total, combo: this.combo, seconds: Math.floor(this.seconds),
    };
  }
}

export function runSelfTests() {
  const report = {};
  function check(name, detail, test) {
    try {
      const puzzle = new Puzzle();
      puzzle.start();
      report[name] = { pass: Boolean(test(puzzle)), detail };
    } catch (error) {
      report[name] = { pass: false, detail: error.message };
    }
  }
  const place = (puzzle, piece, x = piece.x, y = piece.y) => {
    puzzle.pick(piece.id, piece.homeX, piece.homeY);
    return puzzle.drop(x, y);
  };

  check('stageProgression', 'Ten paintings increase from four to thirty-six pieces.', () =>
    LEVELS.length === 10 && LEVELS.every(({ cols, rows }, i) => i === 0 || cols * rows > LEVELS[i - 1].cols * LEVELS[i - 1].rows));
  check('matchingEdges', 'Inside edges interlock and outside edges stay flat on every painting.', () =>
    LEVELS.every(level => {
      const pieces = cutPieces(level);
      return pieces.every(({ col, row, id, edges: [top, right, bottom, left] }) =>
        (row ? top === -pieces[id - level.cols].edges[2] : top === 0) &&
        (col ? left === -pieces[id - 1].edges[1] : left === 0) &&
        (row === level.rows - 1 ? bottom === 0 : Math.abs(bottom) === 1) &&
        (col === level.cols - 1 ? right === 0 : Math.abs(right) === 1));
    }));
  check('missReturnsPiece', 'A drop on the wrong cell leaves the piece in its tray and awards no points.', puzzle => {
    const [piece, wrong] = puzzle.pieces;
    return place(puzzle, piece, wrong.x, wrong.y)?.type === 'return' && !piece.placed && puzzle.score === 0;
  });
  check('comboAndSnap', 'Nearby pieces snap in, earn a combo and cannot be placed twice.', puzzle => {
    const [first, second] = puzzle.pieces;
    const snap = place(puzzle, first, first.x + 5);
    const combo = place(puzzle, second);
    return snap?.type === 'snap' && combo?.combo === 2 && combo.points > snap.points &&
      !puzzle.pick(first.id, first.homeX, first.homeY);
  });
  check('liveClock', 'Playing advances the clock while paused steps and stat reads leave it unchanged.', puzzle => {
    puzzle.step(.016);
    puzzle.pause();
    puzzle.step(.016);
    const paused = puzzle.stats().tick === 1 && puzzle.stats().tick === 1;
    puzzle.resume();
    puzzle.step(.016);
    return paused && puzzle.stats().tick === 2;
  });
  check('trayPaging', 'Tray navigation reaches every piece and advances when a tray is cleared.', puzzle => {
    puzzle.gallery();
    puzzle.select(9);
    puzzle.start();
    const first = puzzle.visiblePieces;
    if (puzzle.pages.length !== 5 || first.length !== 8 || !puzzle.changePage(1) || !puzzle.changePage(-1)) return false;
    for (const piece of first) place(puzzle, piece);
    return puzzle.page === 1 && puzzle.pages.length === 4;
  });
  check('winAndAdvance', 'A finished painting reports a win and advancing creates a fresh next puzzle.', puzzle => {
    let event;
    for (const piece of puzzle.pieces) event = place(puzzle, piece);
    return event?.type === 'win' && puzzle.phase === 'win' && puzzle.next() &&
      puzzle.phase === 'playing' && puzzle.stats().level === 2 && puzzle.placed === 0 && puzzle.tick === 0;
  });
  return report;
}
