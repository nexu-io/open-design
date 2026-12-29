import { LEVELS, RULES } from './config.js';

const COLORS = 'RJGBV';
const NEIGHBORS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export function createBoard(rows) {
  return rows.map((row, y) => [...row].map((color, x) =>
    color === '.' ? null : { id: y * row.length + x, color: COLORS.indexOf(color), x, y }));
}

export function findGroup(board, x, y) {
  const first = board[y]?.[x];
  if (!first) return [];
  const group = [first];
  const visited = new Set([first.id]);
  for (const tile of group) {
    for (const [dx, dy] of NEIGHBORS) {
      const next = board[tile.y + dy]?.[tile.x + dx];
      if (next?.color !== first.color || visited.has(next.id)) continue;
      visited.add(next.id);
      group.push(next);
    }
  }
  return group;
}

export function availableGroups(board) {
  const groups = [];
  const visited = new Set();
  for (const row of board) {
    for (const tile of row) {
      if (!tile || visited.has(tile.id)) continue;
      const group = findGroup(board, tile.x, tile.y);
      for (const member of group) visited.add(member.id);
      if (group.length >= RULES.minimumGroup) groups.push(group);
    }
  }
  return groups;
}

export function compact(board, removed) {
  const height = board.length;
  const width = board[0].length;
  const result = Array.from({ length: height }, () => Array(width).fill(null));
  let column = 0;
  for (let x = 0; x < width; x++) {
    let row = height - 1;
    for (let y = height - 1; y >= 0; y--) {
      const tile = board[y][x];
      if (!tile || removed.has(tile.id)) continue;
      result[row][column] = { ...tile, x: column, y: row };
      row--;
    }
    if (row < height - 1) column++;
  }
  return result;
}

export function groupPoints(size) {
  return RULES.pointsPerStarSquared * size ** 2;
}

export function createGame({ levels = LEVELS, unlocked = 0 } = {}) {
  const board = createBoard(levels[0].rows);
  return {
    levels, unlocked, level: 0, mode: 'court', phase: 'title', result: null,
    board, score: 0, moves: 0, biggest: 0, remaining: board.flat().filter(Boolean).length,
    settle: 0, tick: 0, elapsed: 0, events: [],
  };
}

function loadStage(game, phase) {
  game.board = createBoard(game.levels[game.level].rows);
  game.remaining = game.board.flat().filter(Boolean).length;
  Object.assign(game, {
    phase, result: null, score: 0, moves: 0, biggest: 0, tick: 0, elapsed: 0,
    settle: phase === 'playing' && !availableGroups(game.board).length ? RULES.settleSeconds : 0,
    events: phase === 'playing' ? [{ type: 'start' }] : [],
  });
  return true;
}

export function advance(game, dt) {
  if (game.phase !== 'playing') return;
  game.tick++;
  game.elapsed += dt;
  if (game.settle <= 0) return;
  game.settle = Math.max(0, game.settle - dt);
  if (game.settle || availableGroups(game.board).length) return;
  const won = game.score >= game.levels[game.level].target;
  game.phase = won ? 'victory' : 'gameover';
  game.result = won ? 'win' : 'loss';
  if (won && game.mode === 'court') {
    game.unlocked = Math.max(game.unlocked, Math.min(game.level + 1, game.levels.length - 1));
  }
  game.events.push({ type: game.result });
}

function pop(game, x, y) {
  if (game.phase !== 'playing' || game.settle || !Number.isInteger(x) || !Number.isInteger(y)) return false;
  const group = findGroup(game.board, x, y);
  if (!group.length) return false;
  if (group.length < RULES.minimumGroup) {
    game.events.push({ type: 'single', tile: group[0] });
    return false;
  }
  game.remaining -= group.length;
  const points = groupPoints(group.length);
  const bonus = game.remaining ? 0 : RULES.clearBonus;
  game.score += points + bonus;
  game.moves++;
  game.biggest = Math.max(game.biggest, group.length);
  game.board = compact(game.board, new Set(group.map(tile => tile.id)));
  game.settle = RULES.settleSeconds;
  game.events.push({ type: 'pop', group, points, bonus });
  return true;
}

export function dispatch(game, action) {
  const type = action.type;
  switch (type) {
    case 'select_level':
    case 'start': {
      if (type === 'select_level' && game.phase !== 'title') return false;
      const level = action.level ?? game.level;
      const last = game.mode === 'practice' ? game.levels.length - 1 : game.unlocked;
      if (!Number.isInteger(level) || level < 0 || level > last) return false;
      game.level = level;
      return loadStage(game, type === 'start' ? 'playing' : 'title');
    }
    case 'select_mode':
      if (game.phase !== 'title' || !['court', 'practice'].includes(action.mode)) return false;
      game.mode = action.mode;
      if (game.mode === 'court' && game.level > game.unlocked) {
        dispatch(game, { type: 'select_level', level: game.unlocked });
      }
      return true;
    case 'restart':
      return loadStage(game, 'playing');
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= game.levels.length - 1) return false;
      game.level++;
      return loadStage(game, 'playing');
    case 'title':
      return loadStage(game, 'title');
    case 'tap':
    case 'pop':
    case 'primary':
      return pop(game, action.col ?? action.x, action.row ?? action.y);
    default:
      return false;
  }
}

export function runSelfTests() {
  const check = (test, detail) => ({ pass: Boolean(test), detail });
  const board = createBoard(['RJR', 'JRR', 'RGR']);
  const sample = { rank: 'Test', target: 50, rows: ['RR'] };
  const local = createGame({ levels: [sample, sample] });
  dispatch(local, { type: 'start' });
  const before = local.tick;
  dispatch(local, { type: 'pause' });
  advance(local, 1);
  const frozen = local.tick === before;
  dispatch(local, { type: 'resume' });
  dispatch(local, { type: 'tap', x: 0, y: 0 });
  advance(local, 1);
  const victory = local.result === 'win' && local.unlocked === 1 && local.score === 270;
  const next = dispatch(local, { type: 'next_level' }) && local.level === 1 && local.score === 0;
  const loss = createGame({ levels: [{ ...sample, target: 100, rows: ['RRJ'] }] });
  dispatch(loss, { type: 'start' });
  const single = !dispatch(loss, { type: 'tap', x: 2, y: 0 }) && loss.score === 0;
  dispatch(loss, { type: 'tap', x: 0, y: 0 });
  advance(loss, 1);
  const packed = compact(createBoard(['RJG', 'RJB']), new Set([1, 3, 4]));
  return {
    clustered: check(findGroup(board, 2, 0).length === 4, 'Only orthogonal matching seals join the group.'),
    gravity: check(packed[1][0]?.id === 0 && packed[1][1]?.id === 5 && packed[0][1]?.id === 2 && !packed[1][2],
      'Stars fall in order and empty columns slide left.'),
    pauseClock: check(frozen, 'Paused time leaves the simulation tick unchanged.'),
    promotion: check(victory && next, 'A clear awards the bonus, unlocks the next stage, and allows advancement.'),
    loss: check(single && loss.result === 'loss', 'Singles stay put and a spent board below target loses.'),
    stageLayouts: check(LEVELS.length === 10 && LEVELS.every((level, i) =>
      level.rows.every(row => row.length === level.rows[0].length && /^[RJGBV.]+$/.test(row)) &&
      availableGroups(createBoard(level.rows)).length > 0 && (!i || level.target > LEVELS[i - 1].target)),
    'Ten authored stages have valid layouts, opening moves, and rising targets.'),
  };
}
