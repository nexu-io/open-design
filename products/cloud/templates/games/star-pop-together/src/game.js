import { RULES, STAGES } from './config.js';

const NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function clusterAt(grid, row, col) {
  const color = grid[row]?.[col]?.color;
  if (!color) return [];
  const group = [{ row, col }];
  const seen = new Set([row * grid[0].length + col]);
  for (const cell of group) {
    for (const [dr, dc] of NEIGHBORS) {
      const r = cell.row + dr;
      const c = cell.col + dc;
      const index = r * grid[0].length + c;
      if (grid[r]?.[c]?.color !== color || seen.has(index)) continue;
      seen.add(index);
      group.push({ row: r, col: c });
    }
  }
  return group;
}

function compact(grid) {
  const height = grid.length;
  const width = grid[0].length;
  const compacted = Array.from({ length: height }, () => Array(width).fill(null));
  let toCol = 0;
  for (let col = 0; col < width; col++) {
    let toRow = height - 1;
    for (let row = height - 1; row >= 0; row--) {
      if (grid[row][col]) compacted[toRow--][toCol] = grid[row][col];
    }
    if (toRow < height - 1) toCol++;
  }
  return compacted;
}

function hasMove(grid) {
  return grid.some((line, row) => line.some((star, col) => star && (
    star.color === line[col + 1]?.color || star.color === grid[row + 1]?.[col]?.color
  )));
}

export function createGame(stages = STAGES) {
  let state;
  function load(level, phase) {
    const stage = stages[level];
    const grid = stage.rows.map((line, row) => Array.from(line, (color, col) => (
      color === '.' ? null : { color, id: row * line.length + col }
    )));
    state = {
      phase, level, grid: compact(grid), score: 0, moves: 0, largest: 0,
      target: stage.target, remaining: grid.flat().filter(Boolean).length,
      bonus: 0, tick: 0,
    };
    return { type: 'load' };
  }

  function pop(row, col) {
    if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
    const group = clusterAt(state.grid, row, col);
    if (group.length === 0) return null;
    if (group.length === 1) return { type: 'miss', row, col };
    const color = state.grid[row][col].color;
    const points = RULES.points * group.length ** 2;
    for (const cell of group) state.grid[cell.row][cell.col] = null;
    state.grid = compact(state.grid);
    state.score += points;
    state.moves++;
    state.largest = Math.max(state.largest, group.length);
    state.remaining -= group.length;
    if (!hasMove(state.grid)) {
      if (!state.remaining) {
        state.bonus = RULES.perfectBonus;
        state.score += state.bonus;
      }
      state.phase = state.score >= state.target ? 'win' : 'loss';
    }
    return { type: 'pop', group, color, points, row, col };
  }

  load(0, 'ready');
  return {
    get state() { return state; },
    advance(dt) {
      if (state.phase === 'playing' && dt > 0) state.tick++;
    },
    action(action) {
      const input = typeof action === 'string' ? { type: action } : action;
      switch (input?.type) {
        case 'select_level':
          if (state.phase === 'ready' && Number.isInteger(input.level) && stages[input.level]) {
            return load(input.level, 'ready');
          }
          break;
        case 'start':
          if (state.phase === 'ready') return load(state.level, 'playing');
          break;
        case 'restart':
          return load(state.level, 'playing');
        case 'menu':
          return load(state.level, 'ready');
        case 'pause':
          if (state.phase === 'playing') {
            state.phase = 'paused';
            return { type: 'phase' };
          }
          break;
        case 'resume':
          if (state.phase === 'paused') {
            state.phase = 'playing';
            return { type: 'phase' };
          }
          break;
        case 'next_level':
          if (state.phase === 'win' && state.level + 1 < stages.length) {
            return load(state.level + 1, 'playing');
          }
          break;
        case 'tap':
        case 'pop':
          if (state.phase === 'playing') return pop(input.row, input.col);
          break;
      }
      return null;
    },
  };
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  const fixture = (rows, target = 20) => createGame([{ name: 'Fixture', rows, target }]);
  const tap = (game, row, col) => game.action({ type: 'tap', row, col });

  check('orthogonalGroups', 'Diagonal stars stay separate and singles leave the board untouched.', () => {
    const game = fixture(['RB', 'BR']);
    game.action('start');
    return tap(game, 0, 0)?.type === 'miss' && game.state.remaining === 4 && game.state.score === 0;
  });
  check('gravityAndColumnShift', 'Stars fall and empty columns slide left while retaining their identities.', () => {
    const game = fixture(['BRY', 'RRY', 'RRY']);
    game.action('start');
    const blue = game.state.grid[0][0];
    const yellow = game.state.grid[0][2];
    tap(game, 1, 0);
    return game.state.grid[2][0] === blue && game.state.score === 125 &&
      game.state.grid[0][1] === yellow && game.state.grid[2][2] === null;
  });
  check('perfectClear', 'A full clear adds the bonus and closes the stage as a win.', () => {
    const game = fixture(['RR', 'RR']);
    game.action('start');
    tap(game, 0, 0);
    return game.state.phase === 'win' && game.state.remaining === 0 &&
      game.state.score === 16 * RULES.points + RULES.perfectBonus;
  });
  check('targetMiss', 'A stuck board below its target closes as a loss.', () => {
    const game = fixture(['RRY'], 100);
    game.action('start');
    tap(game, 0, 0);
    return game.state.phase === 'loss' && game.state.remaining === 1 && game.state.bonus === 0;
  });
  check('liveTick', 'Only advancing a playing game changes its tick, and restarting resets it.', () => {
    const game = fixture(['RR']);
    game.advance(1);
    if (game.state.tick !== 0) return false;
    game.action('start');
    game.advance(1);
    game.action('pause');
    game.advance(1);
    if (game.state.tick !== 1 || tap(game, 0, 0) !== null) return false;
    game.action('resume');
    game.advance(1);
    if (game.state.tick !== 2) return false;
    game.action('restart');
    return game.state.tick === 0 && game.state.phase === 'playing';
  });
  check('stageProgression', 'A win unlocks the next stage action, and stage selection starts the chosen board.', () => {
    const game = createGame([{ name: 'One', rows: ['RR'], target: 20 }, { name: 'Two', rows: ['BBB'], target: 45 }]);
    game.action('start');
    tap(game, 0, 0);
    game.action('next_level');
    if (game.state.level !== 1 || game.state.remaining !== 3) return false;
    game.action('menu');
    game.action({ type: 'select_level', level: 0 });
    return game.state.phase === 'ready' && game.state.level === 0;
  });
  return results;
}
