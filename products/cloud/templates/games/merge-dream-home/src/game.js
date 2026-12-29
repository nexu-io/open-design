import { COMBO_WINDOW, FAMILIES, FAMILY_IDS, GRID, LEVELS } from './config.js';

const SIZE = GRID.columns * GRID.rows;
const validCell = index => Number.isInteger(index) && index >= 0 && index < SIZE;
const same = (a, b) => a && b && a.family === b.family && a.tier === b.tier;
const canFuse = (a, b) => same(a, b) && a.tier < FAMILIES[a.family].items.length;

export function createGame() {
  let state;
  const events = [];

  function load(level, phase = 'playing') {
    const stage = LEVELS[level];
    const board = Array(SIZE).fill(null);
    for (const [cell, family, tier] of stage.starter) board[cell] = { family, tier };
    state = {
      phase, level, board, stock: [...stage.stock], order: 0, score: 0, merges: 0, moves: 0,
      combo: 0, lastMerge: -Infinity, elapsed: 0, tick: state?.tick ?? 0, focus: null,
    };
    events.length = 0;
    return true;
  }

  function currentOrder() {
    return LEVELS[state.level].orders[state.order];
  }

  function available() {
    const order = currentOrder();
    if (!order) return [];
    const [, family, tier] = order;
    return state.board.flatMap((item, cell) => same(item, { family, tier }) ? [cell] : []);
  }

  function checkLoss() {
    if (available().length >= currentOrder()[3]) return;
    if (state.board.includes(null) && state.stock.some(Boolean)) return;
    const pair = state.board.some((item, i) => state.board.some((other, j) => j > i && canFuse(item, other)));
    if (!pair) state.phase = 'loss';
  }

  function drop(from, to) {
    if (!validCell(from) || !validCell(to) || from === to || !state.board[from]) return false;
    const item = state.board[from];
    const target = state.board[to];
    state.focus = to;
    if (canFuse(item, target)) {
      const tier = item.tier + 1;
      state.board[to] = { family: item.family, tier };
      state.board[from] = null;
      state.combo = state.elapsed - state.lastMerge <= COMBO_WINDOW ? state.combo + 1 : 1;
      state.lastMerge = state.elapsed;
      const points = tier * 15 + (Math.min(state.combo, 6) - 1) * 10;
      state.score += points;
      state.merges += 1;
      events.push({ type: 'merge', cell: to, family: item.family, tier, points, combo: state.combo });
    } else {
      state.board[to] = item;
      state.board[from] = target;
      events.push({ type: 'move', cell: to });
    }
    state.moves += 1;
    checkLoss();
    return true;
  }

  function supply(family) {
    const index = FAMILY_IDS.indexOf(family);
    const cell = state.board.indexOf(null);
    if (index < 0 || !state.stock[index] || cell < 0) return false;
    state.stock[index] -= 1;
    state.board[cell] = { family, tier: 1 };
    state.focus = cell;
    events.push({ type: 'supply', cell, family });
    checkLoss();
    return true;
  }

  function deliver() {
    const order = currentOrder();
    const matches = available();
    const [, family, tier, count] = order;
    if (matches.length < count) return false;
    const cells = matches.slice(0, count);
    for (const cell of cells) state.board[cell] = null;
    state.order += 1;
    const points = tier * count * 75;
    state.score += points;
    events.push({ type: 'order', cells, family, points });
    if (!currentOrder()) state.phase = 'win';
    else checkLoss();
    return true;
  }

  function action(input) {
    const data = typeof input === 'string' ? { type: input } : input ?? {};
    const type = data.type ?? data.action;
    const level = Number.isInteger(data.level) ? data.level - 1 : state.level;
    if (type === 'start' || type === 'select_level') {
      if (!LEVELS[level] || (type === 'select_level' && state.phase !== 'ready')) return false;
      return load(level, type === 'start' ? 'playing' : 'ready');
    }
    if (type === 'restart') return load(state.level);
    if (type === 'title') return load(state.level, 'ready');
    if (type === 'next_level') return state.phase === 'win' && !!LEVELS[state.level + 1] && load(state.level + 1);
    if (type === 'pause' && state.phase === 'playing') {
      state.phase = 'paused';
      return true;
    }
    if (type === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
      return true;
    }
    if (state.phase !== 'playing') return false;
    if (type === 'drop' || type === 'merge') return drop(data.from, data.to);
    if (type === 'supply') return supply(data.family);
    if (type === 'deliver') return deliver();
    return false;
  }

  load(0, 'ready');
  return {
    get state() { return state; },
    action, currentOrder, available,
    drain: () => events.splice(0),
    step(dt) {
      if (state.phase !== 'playing') return;
      state.elapsed += dt;
      state.tick += 1;
    },
  };
}

export function runSelfTests() {
  const checks = [
    ['Opening state', game => game.state.phase === 'ready' && game.action('start') && game.state.board.filter(Boolean).length === 6],
    ['Matching tiles upgrade', game => game.action('start') && game.action({ type: 'drop', from: 5, to: 6 }) &&
      game.state.board[5] === null && game.state.board[6].tier === 2 && game.state.score > 0],
    ['Moving and drawing supplies', game => {
      game.action('start');
      return game.action({ type: 'drop', from: 5, to: 0 }) && game.action({ type: 'supply', family: 'tools' }) &&
        game.state.board[0].family === 'tools' && game.state.board[1].tier === 1 && game.state.stock[0] === 2;
    }],
    ['Pause holds simulation', game => {
      game.action('start');
      game.step(0.02);
      game.action('pause');
      game.step(1);
      const stopped = game.state.tick === 1 && !game.action({ type: 'supply', family: 'tools' });
      game.action('resume');
      game.step(0.02);
      return stopped && game.state.tick === 2;
    }],
    ['All stages can be completed', game => LEVELS.every((stage, i) => {
      game.action({ type: 'start', level: i + 1 });
      for (const [, family, tier, count] of stage.orders) {
        while (game.available().length < count) {
          const board = game.state.board;
          const from = board.findIndex((item, index) => item?.family === family && item.tier < tier &&
            board.some((other, j) => j > index && same(item, other)));
          if (from < 0) {
            if (!game.action({ type: 'supply', family })) return false;
          } else {
            const to = board.findIndex((item, index) => index > from && same(item, board[from]));
            if (!game.action({ type: 'drop', from, to })) return false;
          }
        }
        if (!game.action('deliver')) return false;
      }
      return game.state.phase === 'win' && (i === LEVELS.length - 1 || game.action('next_level'));
    })],
    ['Loss and restart', game => {
      game.action('start');
      game.state.board.fill({ family: 'tools', tier: 5 });
      game.state.board[0] = { family: 'decor', tier: 5 };
      game.action({ type: 'drop', from: 0, to: 1 });
      return game.state.phase === 'loss' && game.action('restart') && game.state.phase === 'playing';
    }],
  ];
  return Object.fromEntries(checks.map(([name, test]) => {
    const pass = Boolean(test(createGame()));
    return [name, { pass, detail: pass ? 'Passed in an isolated game.' : 'Unexpected simulation state.' }];
  }));
}
