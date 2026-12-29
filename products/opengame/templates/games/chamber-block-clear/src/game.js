import { DIRECTIONS, STAGES, TUNING } from './config.js';

export function buildBoard(stage) {
  const groups = new Map();
  const pillars = [];
  stage.grid.forEach((row, z) => Array.from(row).forEach((id, x) => {
    if (id === '.') return;
    if (id === '#') {
      pillars.push({ x, z });
      return;
    }
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ x, z });
  }));
  const blocks = [...groups].map(([id, cells]) => {
    const x = Math.min(...cells.map(cell => cell.x));
    const z = Math.min(...cells.map(cell => cell.z));
    const shape = cells.map(cell => ({ x: cell.x - x, z: cell.z - z }));
    return { id, x, z, shape, width: Math.max(...shape.map(cell => cell.x)) + 1, depth: Math.max(...shape.map(cell => cell.z)) + 1 };
  });
  const gates = stage.gates.map(([id, side, start, span = 1]) => ({ id, side, start, span }));
  return { cols: stage.grid[0].length, rows: stage.grid.length, blocks, pillars, gates };
}

function matchesGate(board, block, x, z, gate) {
  if (!gate) return false;
  const { side, start, span } = gate;
  const vertical = side === 'up' || side === 'down';
  const along = vertical ? x : z;
  const length = vertical ? block.width : block.depth;
  if (along < start || along + length > start + span) return false;
  if (side === 'up') return z === 0;
  if (side === 'down') return z + block.depth === board.rows;
  if (side === 'left') return x === 0;
  return x + block.width === board.cols;
}

export function slideLimit(board, block, direction, requested = Math.max(board.cols, board.rows)) {
  const vector = DIRECTIONS[direction];
  if (!vector || !Number.isFinite(requested) || requested < 1) return { steps: 0, gate: null };
  const target = board.gates.find(gate => gate.id === block.id);
  const occupied = new Set(board.pillars.map(cell => cell.z * board.cols + cell.x));
  for (const other of board.blocks) {
    if (other === block) continue;
    for (const cell of other.shape) occupied.add((other.z + cell.z) * board.cols + other.x + cell.x);
  }

  // A piece starting on its threshold can be pushed outward to leave.
  if (target?.side === direction && matchesGate(board, block, block.x, block.z, target)) {
    return { steps: 1, gate: target };
  }

  let steps = 0;
  for (let distance = 1; distance <= requested; distance++) {
    const x = block.x + vector.x * distance;
    const z = block.z + vector.z * distance;
    if (x < 0 || z < 0 || x + block.width > board.cols || z + block.depth > board.rows) break;
    if (block.shape.some(cell => occupied.has((z + cell.z) * board.cols + x + cell.x))) break;
    steps = distance;
    if (matchesGate(board, block, x, z, target)) return { steps, gate: target };
  }
  return { steps, gate: null };
}

export function tileCount(board) {
  return board.blocks.reduce((total, block) => total + block.shape.length, 0);
}

export function createGame(stages = STAGES) {
  const state = { phase: 'title', tick: 0, elapsed: 0 };
  function load(index, phase) {
    const stage = stages[index];
    if (!stage) return false;
    const board = buildBoard(stage);
    Object.assign(state, {
      index, board, phase, moves: stage.moves, budget: stage.moves, total: tileCount(board),
      tiles: tileCount(board), score: 0, combo: 0, bestCombo: 0, x: 0, z: 0,
    });
    return true;
  }

  function move(id, direction, distance = 1) {
    if (state.phase !== 'playing') return null;
    const block = state.board.blocks.find(item => item.id === id);
    if (!block) return null;
    const { steps, gate } = slideLimit(state.board, block, direction, distance);
    if (!steps) return null;

    block.x += DIRECTIONS[direction].x * steps;
    block.z += DIRECTIONS[direction].z * steps;
    state.x = block.x;
    state.z = block.z;
    state.moves--;
    let points = 0;
    if (gate) {
      state.board.blocks = state.board.blocks.filter(item => item !== block);
      state.tiles -= block.shape.length;
      state.combo++;
      state.bestCombo = Math.max(state.combo, state.bestCombo);
      points = block.shape.length * TUNING.pointsPerTile + (state.combo - 1) * TUNING.comboPoints;
      state.score += points;
    } else {
      state.combo = 0;
    }

    if (state.tiles === 0) {
      state.score += state.moves * TUNING.bonusPerMove;
      state.phase = 'victory';
    } else if (state.moves === 0) {
      state.phase = 'gameover';
    }
    return { block, gate, points, combo: state.combo };
  }

  load(0, 'title');
  return {
    state, load, move,
    update(dt) {
      if (state.phase !== 'playing') return;
      state.tick++;
      state.elapsed += dt;
    },
  };
}

export function runSelfTests() {
  const checks = {};
  const test = (name, detail, verify) => {
    try { checks[name] = { pass: Boolean(verify()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };

  test('authoredStages', 'Every chamber clears within its move budget using its authored route.', () =>
    STAGES.every((stage, i) => {
      const game = createGame();
      game.load(i, 'playing');
      const byInitial = { u: 'up', d: 'down', l: 'left', r: 'right' };
      const accepted = stage.solution.split(' ').every(([id, direction, ...distance]) =>
        game.move(id, byInitial[direction], Number(distance.join(''))));
      return accepted && game.state.phase === 'victory' && game.state.tiles === 0;
    }));

  test('blockedMotion', 'An occupied cell stops a drag and an invalid attempt spends no move.', () => {
    const game = createGame();
    game.load(1, 'playing');
    return game.move('B', 'up', 3) === null && game.state.moves === STAGES[1].moves
      && game.move('A', 'up', 3) === null;
  });

  test('wholeShape', 'An L-shaped jewel stops when its trailing cell meets a fixed pillar.', () => {
    const game = createGame([{ grid: ['.....', '.AA..', '.A#..', '.....'], gates: [], moves: 4 }]);
    game.load(0, 'playing');
    return game.move('A', 'right', 4) === null && game.state.tiles === 3;
  });

  test('gateMatching', 'Only a jewel of the correct color and full width or depth fits a gate.', () => {
    const game = createGame([{ grid: ['....', '.A..', '.A.B', '....'], gates: [['A', 'left', 2], ['B', 'left', 0]], moves: 5 }]);
    game.load(0, 'playing');
    const move = game.move('A', 'left', 1);
    return move && !move.gate && game.state.tiles === 3;
  });

  test('dragBudget', 'A long slide spends one move and consecutive clears earn a combo.', () => {
    const game = createGame();
    game.load(0, 'playing');
    const a = game.move('A', 'left', 4);
    const b = game.move('B', 'right', 4);
    return a?.gate && b?.combo === 2 && game.state.moves === 3 && game.state.phase === 'victory';
  });

  test('lossAndRestart', 'The last unproductive move loses, and a fresh board restores the budget.', () => {
    const stage = { ...STAGES[0], moves: 1 };
    const game = createGame([stage]);
    game.load(0, 'playing');
    game.move('A', 'up');
    if (game.state.phase !== 'gameover' || game.move('B', 'right') !== null) return false;
    game.load(0, 'playing');
    return game.state.moves === 1 && game.state.tiles === 3 && game.state.score === 0;
  });

  test('simulationClock', 'Only active simulation updates advance the tick counter.', () => {
    const game = createGame();
    game.update(0.02);
    game.load(0, 'playing');
    game.update(0.02);
    game.state.phase = 'paused';
    game.update(0.02);
    return game.state.tick === 1 && game.state.elapsed === 0.02;
  });
  return checks;
}
