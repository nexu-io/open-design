import { SIZE, TRAY_SIZE, POINTS_PER_GEM, POINTS_PER_LINE, PALETTE, SHAPES, STAGES, DEAL_POOLS } from './config.js';

const colors = Object.keys(PALETTE);
const indices = Array.from({ length: SIZE }, (_, index) => index);
const validCell = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIZE && y < SIZE;

export function createGame(level = 0, phase = 'title') {
  const stage = STAGES[level];
  const game = {
    level, phase, stage, score: 0, lines: 0, combo: 0, bestCombo: 0, moves: 0,
    tick: 0, elapsed: 0, dealt: 0, seed: 431 + level * 953,
    board: indices.map(y => indices.map(x =>
      stage.rows[y]?.[x] === '#' ? colors[(Math.floor(x / 2) + y + level) % colors.length] : null)),
    tray: [],
  };
  deal(game);
  return game;
}

function deal(game) {
  const { opening, tier } = game.stage;
  const pool = DEAL_POOLS[tier];
  game.tray = Array.from({ length: TRAY_SIZE }, () => {
    const index = game.dealt++;
    game.seed = (Math.imul(game.seed, 1664525) + 1013904223) >>> 0;
    const id = opening[index] ?? pool[Math.floor(game.seed / 4294967296 * pool.length)];
    return { ...SHAPES[id], id, color: colors[(index * 5 + game.level + Math.floor(index / 3)) % colors.length] };
  });
}

export function fits(board, piece, x, y) {
  return !!piece && validCell(x, y) &&
    piece.cells.every(([dx, dy]) => validCell(x + dx, y + dy) && !board[y + dy][x + dx]);
}

export function hasMove(game) {
  return game.tray.some(piece => piece && indices.some(y => indices.some(x => fits(game.board, piece, x, y))));
}

export function completedLines(board, piece, x, y) {
  const occupied = piece ? new Set(piece.cells.map(([dx, dy]) => (y + dy) * SIZE + x + dx)) : null;
  const filled = (col, row) => board[row][col] || occupied?.has(row * SIZE + col);
  return {
    rows: indices.filter(row => indices.every(col => filled(col, row))),
    cols: indices.filter(col => indices.every(row => filled(col, row))),
  };
}

export function place(game, slot, x, y) {
  const piece = game.tray[slot];
  if (game.phase !== 'playing' || !Number.isInteger(slot) || !fits(game.board, piece, x, y)) return null;

  for (const [dx, dy] of piece.cells) game.board[y + dy][x + dx] = piece.color;
  game.tray[slot] = null;
  game.moves++;
  const { rows, cols } = completedLines(game.board);
  const cleared = rows.length + cols.length;
  game.combo = cleared ? game.combo + 1 : 0;
  game.bestCombo = Math.max(game.combo, game.bestCombo);
  game.lines += cleared;

  const shattered = [];
  for (const row of indices) for (const col of indices) {
    if (!rows.includes(row) && !cols.includes(col)) continue;
    shattered.push({ x: col, y: row, color: game.board[row][col] });
    game.board[row][col] = null;
  }

  const earned = piece.cells.length * POINTS_PER_GEM +
    POINTS_PER_LINE * cleared * (game.combo + (cleared - 1) * 0.5);
  game.score += earned;

  if (game.lines >= game.stage.goal) {
    game.phase = 'victory';
  } else {
    if (game.tray.every(pending => !pending)) deal(game);
    if (!hasMove(game)) game.phase = 'gameover';
  }

  return { rows, cols, shattered, cleared, earned, piece, x, y, combo: game.combo };
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick++;
  game.elapsed += dt;
}

export function runSelfTests() {
  const empty = () => indices.map(() => indices.map(() => null));
  const check = (pass, detail) => ({ pass: !!pass, detail });

  const burst = createGame(3, 'playing');
  const crossing = place(burst, 0, 3, 3);

  const first = createGame(0, 'playing');
  const opening = place(first, 0, 6, 3);
  const finish = place(first, 1, 0, 6);

  const invalid = createGame(0, 'playing');
  const before = JSON.stringify(invalid);
  const rejected = place(invalid, 0, 3, 3) === null &&
    place(invalid, 0, 7, 0) === null && place(invalid, 0, 1.5, 0) === null;

  const refill = createGame(0, 'playing');
  refill.board = empty();
  place(refill, 0, 0, 0);
  place(refill, 1, 0, 1);
  place(refill, 2, 0, 2);

  const blocked = createGame(0, 'playing');
  blocked.board = indices.map(y => indices.map(x => (x + y) % 2 ? 'rose' : null));
  blocked.tray[0] = { ...SHAPES.dot, color: 'rose' };
  place(blocked, 0, 0, 0);

  const clock = createGame(0);
  advance(clock, 0.01);
  clock.phase = 'playing';
  advance(clock, 0.02);
  clock.phase = 'paused';
  advance(clock, 0.03);

  return {
    stageOpenings: check(STAGES.length === 10 && STAGES.every((_, level) => {
      const stage = createGame(level);
      const lines = completedLines(stage.board);
      return hasMove(stage) && lines.rows.length === 0 && lines.cols.length === 0;
    }), 'All ten opening boards have a legal move and no pre-cleared lines.'),
    placementGuard: check(rejected && before === JSON.stringify(invalid), 'Overlaps, fractional coordinates, and out-of-bounds drops leave state intact.'),
    intersection: check(crossing?.cleared === 2 && crossing.shattered.length === 15 && burst.lines === 2, 'A row and column clear together, shattering their shared gem once.'),
    comboAndWin: check(opening?.combo === 1 && finish?.combo === 2 && first.score === 265 && first.phase === 'victory', 'Consecutive clears multiply points and meeting the goal wins.'),
    trayRefill: check(refill.dealt === 6 && refill.tray.every(Boolean) && refill.tray[0].id === 'square', 'The next hand arrives after the third piece is placed.'),
    blockedBoard: check(blocked.phase === 'gameover', 'The stage ends when every remaining piece is blocked.'),
    playingClock: check(clock.tick === 1 && clock.elapsed === 0.02, 'Time and ticks advance only during live play.'),
  };
}
