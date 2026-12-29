import { COLORS, RULES, STAGES } from './config.js';

const { boardSize, slots, pointsPerRing, linkBonus, streakBonus } = RULES;
const cellCount = boardSize ** 2;
const lines = [];
for (let i = 0; i < boardSize; i++) {
  lines.push(
    Array.from({ length: boardSize }, (_, j) => i * boardSize + j),
    Array.from({ length: boardSize }, (_, j) => j * boardSize + i),
  );
}
lines.push(
  Array.from({ length: boardSize }, (_, i) => i * (boardSize + 1)),
  Array.from({ length: boardSize }, (_, i) => (i + 1) * (boardSize - 1)),
);

function parse(piece = '') {
  return Array.from({ length: slots }, (_, i) => COLORS[piece[i]] ? piece[i] : null);
}

export function fits(cell, piece) {
  return Boolean(cell && piece?.some(Boolean) && piece.every((color, slot) => !color || !cell[slot]));
}

function findMatches(board) {
  const groups = [];
  for (const line of lines) {
    for (const color of new Set(board[line[0]].filter(Boolean))) {
      if (!line.every(cell => board[cell].includes(color))) continue;
      groups.push({
        line,
        rings: line.flatMap(cell => board[cell].flatMap((ring, slot) => ring === color ? [{ cell, slot, color }] : [])),
      });
    }
  }
  board.forEach((rings, cell) => {
    if (rings[0] && rings.every(color => color === rings[0])) {
      groups.push({ line: [cell], rings: rings.map((color, slot) => ({ cell, slot, color })) });
    }
  });
  return groups;
}

function random(session) {
  session.seed = (Math.imul(session.seed, 1664525) + 1013904223) >>> 0;
  return session.seed / 4294967296;
}

function draw(session, stage) {
  const authored = stage.supply[session.draw++];
  if (authored) return parse(authored);
  const piece = parse();
  const count = 1 + Number(random(session) < 0.25 + session.level * 0.035);
  for (let i = 0; i < count; i++) {
    let slot = Math.floor(random(session) * slots);
    while (piece[slot]) slot = (slot + 1) % slots;
    piece[slot] = stage.colors[Math.floor(random(session) * stage.colors.length)];
  }
  return piece;
}

export function createGame(level = 0, phase = 'ready', stages = STAGES) {
  const stage = stages[level];
  const session = {
    level, phase, stage, tick: 0, score: 0, cleared: 0, streak: 0, bestStreak: 0, moves: 0,
    turns: stage.turns, goal: stage.goal, lastCell: -1, draw: 0,
    seed: 0xd1a66ac3 ^ (level + 1),
    board: Array.from({ length: cellCount }, (_, i) => parse(stage.board[i])),
  };
  session.piece = draw(session, stage);
  session.next = draw(session, stage);
  return session;
}

export function stepGame(game, dt) {
  if (game.phase === 'playing' && dt > 0) game.tick++;
}

export function place(game, cell) {
  if (game.phase !== 'playing' || !Number.isInteger(cell) || !fits(game.board[cell], game.piece)) return null;
  game.board[cell] = game.board[cell].map((color, slot) => color ?? game.piece[slot]);
  game.lastCell = cell;
  game.moves++;
  game.turns--;
  const groups = findMatches(game.board);
  const seen = new Set();
  const waves = groups.map(group => ({
    line: group.line,
    color: group.rings[0].color,
    rings: group.rings.filter(({ cell, slot }) => {
      const id = cell * slots + slot;
      if (seen.has(id)) return false;
      seen.add(id);
      game.board[cell][slot] = null;
      return true;
    }),
  }));
  game.streak = groups.length ? game.streak + 1 : 0;
  game.bestStreak = Math.max(game.bestStreak, game.streak);
  const points = groups.length
    ? seen.size * pointsPerRing + (groups.length - 1) * linkBonus + (game.streak - 1) * streakBonus
    : 0;
  game.score += points;
  game.cleared += seen.size;
  game.piece = game.next;
  game.next = draw(game, game.stage);
  if (game.cleared >= game.goal) game.phase = 'win';
  else if (game.turns === 0 || !game.board.some(peg => fits(peg, game.piece))) game.phase = 'loss';
  return { cell, waves, points, streak: game.streak };
}

export function runSelfTests() {
  const fixture = (board, supply, goal = 99, turns = 4) => createGame(0, 'playing', [
    { board, supply, goal, turns, colors: 'vcl' },
  ]);
  const check = (detail, rule) => {
    try {
      return { pass: Boolean(rule()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail} (${error.message})` };
    }
  };
  return {
    slotCollision: check('A conflicting size rejects the entire piece without consuming a turn.', () => {
      const game = fixture(['v..'], ['c.l']);
      return place(game, 0) === null && game.moves === 0 && game.board[0].join('') === 'v';
    }),
    mixedSizeLine: check('A row clears the same color across three different sizes.', () => {
      const game = fixture(['v..', '.v.'], ['..v']);
      return place(game, 2)?.points === 300 && game.board.slice(0, 3).every(cell => cell.every(color => !color));
    }),
    inPegMatch: check('A matching stack clears all three sizes on its peg.', () => {
      const game = fixture(['vv.'], ['..v']);
      return place(game, 0)?.waves[0].rings.length === 3 && game.cleared === 3;
    }),
    intersectingLines: check('Both diagonals can intersect without double-counting a ring.', () => {
      const game = fixture(['v..', '', 'v..', '', '', '', '..v', '', '..v'], ['.v.']);
      const result = place(game, 4);
      return result?.waves.length === 2 && result.points === 650 && game.cleared === 5;
    }),
    consecutiveClears: check('Consecutive clearing moves increase the score bonus.', () => {
      const game = fixture(['v..', 'v..', '', 'c..', 'c..'], ['.v.', '..c']);
      place(game, 2);
      return place(game, 5)?.points === 400 && game.bestStreak === 2;
    }),
    terminalOutcomes: check('A last-turn clear can win, while a blocked or spent board loses.', () => {
      const win = fixture(['v..', 'v..'], ['.v.'], 3, 1);
      const spent = fixture([], ['v..'], 3, 1);
      const blocked = fixture(['v..', 'c..', 'l..', 'l..', 'v..', 'c..', 'v..', 'c..', 'l..'], ['.c.', 'v..']);
      place(win, 2);
      place(spent, 0);
      place(blocked, 0);
      return win.phase === 'win' && spent.phase === 'loss' && blocked.phase === 'loss';
    }),
    liveTick: check('Only active simulation steps advance tick.', () => {
      const game = createGame();
      stepGame(game, 0.02);
      game.phase = 'playing';
      stepGame(game, 0);
      stepGame(game, 0.02);
      game.phase = 'paused';
      stepGame(game, 0.02);
      return game.tick === 1;
    }),
  };
}
