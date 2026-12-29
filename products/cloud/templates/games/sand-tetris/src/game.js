import { COLS, ROWS, TILE, STONE, FALL_SPEED, CLEAR_TIME, DANGER_ROWS, SHAPES, LEVELS } from './config.js';

const SIZE = COLS * ROWS;
const shapeNames = Object.keys(SHAPES);
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function makePiece(shape, color) {
  const tiles = SHAPES[shape];
  const w = (Math.max(...tiles.map(([x]) => x)) + 1) * TILE;
  const h = (Math.max(...tiles.map(([, y]) => y)) + 1) * TILE;
  const grains = tiles.flatMap(([x, y]) => Array.from({ length: TILE * TILE }, (_, i) => [
    x * TILE + i % TILE, y * TILE + Math.floor(i / TILE),
  ]));
  return { shape, color, tiles, grains, w, h };
}

export function fits(board, piece, x, y) {
  return x >= 0 && x + piece.w <= COLS && y >= 0 && y + piece.h <= ROWS
    && piece.grains.every(([dx, dy]) => !board[(y + dy) * COLS + x + dx]);
}

export function findBridges(board) {
  const visited = new Uint8Array(SIZE);
  const bridges = [];
  for (let y = 0; y < ROWS; y++) {
    const start = y * COLS;
    const color = board[start];
    if (!color || color === STONE || visited[start]) continue;
    const grains = [start];
    visited[start] = 1;
    let spans = false;
    const visit = (next) => {
      if (!visited[next] && board[next] === color) {
        visited[next] = 1;
        grains.push(next);
      }
    };
    for (let i = 0; i < grains.length; i++) {
      const index = grains[i];
      const x = index % COLS;
      if (x === COLS - 1) spans = true;
      if (x > 0) visit(index - 1);
      if (x < COLS - 1) visit(index + 1);
      if (index >= COLS) visit(index - COLS);
      if (index < SIZE - COLS) visit(index + COLS);
    }
    if (spans) bridges.push({ color, grains });
  }
  return bridges;
}

export function flow(board, reverse) {
  let moved = false;
  for (let y = ROWS - 2; y >= 0; y--) {
    for (let i = 0; i < COLS; i++) {
      const x = reverse ? COLS - 1 - i : i;
      const from = y * COLS + x;
      const color = board[from];
      if (!color || color === STONE) continue;
      const below = from + COLS;
      let to = below;
      if (board[below]) {
        const side = reverse ? -1 : 1;
        const free = (dx) => x + dx >= 0 && x + dx < COLS
          && !board[from + dx] && !board[below + dx];
        if (free(side)) to = below + side;
        else if (free(-side)) to = below - side;
        else continue;
      }
      board[to] = color;
      board[from] = 0;
      moved = true;
    }
  }
  return moved;
}

export class SandGame {
  constructor() {
    this.tick = 0;
    this.start(0);
    this.phase = 'title';
  }

  start(index = this.levelIndex) {
    this.levelIndex = clamp(Number.isInteger(index) ? index : 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.levelIndex];
    this.board = new Uint8Array(SIZE);
    this.random = randomFrom(871 + this.levelIndex * 9337);
    this.tray = this.level.tray.map(([shape, color]) => makePiece(shape, color));
    this.score = this.clears = this.moves = this.combo = this.bestCombo = this.stepNumber = 0;
    this.events = [];
    this.falling = this.clear = null;
    this.settling = false;
    this.phase = 'playing';
    for (let x = 0; x < COLS; x++) {
      const band = Math.floor(x / TILE);
      const height = Number(this.level.terrain[band]);
      for (let y = 0; y < height; y++) this.board[(ROWS - 1 - y) * COLS + x] = STONE;
      const color = Number(this.level.starter[band]);
      if (color) {
        for (let y = height; y < height + TILE; y++) this.board[(ROWS - 1 - y) * COLS + x] = color;
      }
    }
  }

  get canDrop() {
    return this.phase === 'playing' && !this.falling && !this.clear && !this.settling
      && this.moves < this.level.moves;
  }

  position(piece, center) {
    const x = clamp(Math.round(center - piece.w / 2), 0, COLS - piece.w);
    if (!fits(this.board, piece, x, 0)) return { x, y: -1 };
    let y = 0;
    while (fits(this.board, piece, x, y + 1)) y++;
    return { x, y };
  }

  drop(slot, center) {
    if (!this.canDrop || !Number.isInteger(slot) || !this.tray[slot] || !Number.isFinite(center)) return false;
    const piece = this.tray[slot];
    const { x, y } = this.position(piece, center);
    if (y < 0) return false;
    this.moves++;
    this.combo = 0;
    this.falling = { piece, x, y: 0, end: y };
    const colors = this.level.colors;
    const color = this.moves % 3 ? piece.color : colors[Math.floor(this.random() * colors.length)];
    this.tray[slot] = makePiece(shapeNames[Math.floor(this.random() * shapeNames.length)], color);
    this.events.push({ type: 'drop', piece, x });
    return true;
  }

  frame() {
    if (this.phase === 'playing') this.tick++;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    if (this.falling) {
      const fall = this.falling;
      fall.y = Math.min(fall.y + dt * FALL_SPEED, fall.end);
      if (fall.y < fall.end) return;
      for (const [dx, dy] of fall.piece.grains) {
        this.board[(fall.end + dy) * COLS + fall.x + dx] = fall.piece.color;
      }
      this.events.push({ type: 'impact', ...fall });
      this.falling = null;
      this.settling = true;
      return;
    }

    if (this.clear) {
      this.clear.time -= dt;
      if (this.clear.time > 0) return;
      for (const bridge of this.clear.bridges) {
        for (const i of bridge.grains) this.board[i] = 0;
      }
      this.clear = null;
      return;
    }

    if (!this.settling || flow(this.board, this.stepNumber++ % 2 === 0)) return;
    const bridges = findBridges(this.board);
    if (bridges.length) {
      this.combo++;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      this.clears += bridges.length;
      const points = bridges.reduce((sum, bridge) => sum + 100 + bridge.grains.length * 2, 0) * this.combo;
      this.score += points;
      this.clear = { bridges, time: CLEAR_TIME };
      this.events.push({ type: 'clear', bridges, points, combo: this.combo });
      return;
    }

    this.settling = false;
    if (this.clears >= this.level.goal) this.phase = 'victory';
    else if (this.moves >= this.level.moves || this.board.subarray(0, COLS * DANGER_ROWS).some(Boolean)) {
      this.phase = 'gameover';
    }
    if (this.phase !== 'playing') this.events.push({ type: this.phase });
  }
}

export function runSelfTests() {
  const check = (name, detail, test) => {
    try {
      return [name, { pass: Boolean(test()), detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  };
  const drain = (game) => {
    for (let i = 0; i < 500 && game.phase === 'playing' && !game.canDrop; i++) game.step(1 / 120);
  };

  return Object.fromEntries([
    check('stageLayouts', 'All ten handcrafted stages have valid footprints and three blocks.', () =>
      LEVELS.length === 10 && LEVELS.every((level, i) => {
        const game = new SandGame();
        game.start(i);
        return level.terrain.length === COLS / TILE && level.starter.length === COLS / TILE
          && game.tray.length === 3 && game.tray.every((piece) => piece.grains.length === TILE * TILE * 4);
      })),
    check('impactAndFlow', 'A falling block becomes 64 grains, which sand flow preserves.', () => {
      const game = new SandGame();
      game.start();
      game.board.fill(0);
      game.drop(0, 24);
      drain(game);
      return game.board.filter(Boolean).length === 64 && game.canDrop;
    }),
    check('edgeConnectivity', 'Only orthogonally connected sand of the same color can span both walls.', () => {
      const board = new Uint8Array(SIZE);
      board.fill(1, SIZE - COLS);
      const all = findBridges(board).length === 1;
      board[SIZE - 3] = 2;
      board[SIZE - COLS - 3] = 1;
      return all && !findBridges(board).length;
    }),
    check('firstStageVictory', 'A centered amber beam clears the starter gap and wins the first stage.', () => {
      const game = new SandGame();
      game.start();
      game.drop(0, 24);
      drain(game);
      return game.phase === 'victory' && game.clears === 1 && game.score > 0;
    }),
    check('cascade', 'Grains above a removed bridge settle into a second scoring chain.', () => {
      const game = new SandGame();
      game.start(2);
      game.board.fill(0);
      const bottom = SIZE - COLS;
      game.board.fill(1, bottom);
      game.board.fill(2, bottom - COLS, bottom);
      game.board[bottom - 10] = 1;
      // Separate the second color until the first wave drops it into the gap.
      game.board[bottom - COLS - 10] = 2;
      game.settling = true;
      drain(game);
      return game.clears === 2 && game.bestCombo === 2;
    }),
    check('lossAndRestart', 'An exhausted drop budget ends the stage and restart resets the board.', () => {
      const game = new SandGame();
      game.start();
      game.moves = game.level.moves;
      game.settling = true;
      drain(game);
      const lost = game.phase === 'gameover';
      game.start();
      return lost && game.canDrop && game.score === 0 && game.moves === 0;
    }),
    check('pauseAndTick', 'Paused frames preserve both the simulation tick and the falling piece.', () => {
      const game = new SandGame();
      game.start();
      game.drop(0, 24);
      game.frame();
      game.phase = 'paused';
      game.frame();
      game.step(.05);
      return game.tick === 1 && game.falling.y === 0;
    }),
  ]);
}
