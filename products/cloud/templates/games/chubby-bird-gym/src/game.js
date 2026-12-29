import { BOARD, GEAR, GUESTS, LEVELS } from './config.js';

export function createGame(level = 0, mode = 'relaxed') {
  const game = { level, mode, phase: 'ready', tick: 0, events: [] };
  reset(game, 'ready');
  return game;
}

function reset(game, phase) {
  const stage = LEVELS[game.level];
  const board = Array.from({ length: BOARD.columns * BOARD.rows }, (_, index) => stage.seed[index] ?? null);
  const orders = stage.orders.map(([rank, reward], guest) => ({ rank, reward, guest, served: false }));
  Object.assign(game, {
    phase, board, orders, goal: orders.reduce((sum, order) => sum + order.reward, 0),
    score: 0, stars: 0, served: 0, merges: 0, selected: null, left: stage.time,
    combo: 0, comboLeft: 0, elapsed: 0, events: [],
  });
}

export function advance(game, dt) {
  if (game.phase !== 'playing') return;
  game.tick++;
  game.elapsed += dt;
  game.comboLeft = Math.max(0, game.comboLeft - dt);
  if (game.mode === 'timed') {
    game.left = Math.max(0, game.left - dt);
    if (game.left === 0) {
      game.phase = 'loss';
      game.selected = null;
      emit(game, 'loss');
    }
  }
}

export function getOrders(game) {
  return game.orders.flatMap((order, index) => order.served ? [] : [{ ...order, index }]).slice(0, 3);
}

export function canServe(game, order) {
  return !!order && !order.served && game.board.includes(order.rank);
}

function emit(game, type, data = {}) {
  game.events.push({ type, ...data });
}

function validCell(game, index) {
  return Number.isInteger(index) && index >= 0 && index < game.board.length;
}

function moveGear(game, from, to) {
  if (!validCell(game, from) || !validCell(game, to) || from === to || game.board[from] === null) return false;
  const rank = game.board[from];
  if (game.board[to] === null) {
    game.board[to] = rank;
    game.board[from] = null;
    game.selected = null;
    emit(game, 'move', { index: to });
    return true;
  }
  if (game.board[to] !== rank || rank === GEAR.length - 1) {
    game.selected = to;
    emit(game, 'hint', { message: game.board[to] === rank ? 'Treadmills are the top upgrade.' : 'Match two pieces of the same gear.' });
    return false;
  }
  game.board[to]++;
  game.board[from] = null;
  game.selected = null;
  game.merges++;
  game.combo = game.comboLeft > 0 ? game.combo + 1 : 1;
  game.comboLeft = 2.4;
  game.score += (rank + 1) * 10 * Math.min(game.combo, 5);
  emit(game, 'merge', { index: to, rank: rank + 1, combo: game.combo });
  return true;
}

export function dispatch(game, rawAction) {
  const action = typeof rawAction === 'string' ? { type: rawAction } : rawAction;
  if (!action || typeof action !== 'object') return false;
  switch (action.type) {
    case 'start':
      if (game.phase !== 'ready') return false;
      reset(game, 'playing');
      emit(game, 'start');
      return true;
    case 'restart':
      reset(game, 'playing');
      emit(game, 'start');
      return true;
    case 'title':
      reset(game, 'ready');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'next_level':
      if (game.phase !== 'win' || game.level === LEVELS.length - 1) return false;
      game.level++;
      reset(game, 'playing');
      emit(game, 'start');
      return true;
    case 'select_level':
      if (game.phase !== 'ready' || !Number.isInteger(action.level) || !LEVELS[action.level - 1]) return false;
      game.level = action.level - 1;
      reset(game, 'ready');
      return true;
    case 'select_mode':
      if (game.phase !== 'ready' || !['relaxed', 'timed'].includes(action.mode)) return false;
      game.mode = action.mode;
      return true;
  }
  if (game.phase !== 'playing') return false;

  switch (action.type) {
    case 'merge':
      return moveGear(game, action.from, action.to);
    case 'select_cell': {
      const { index } = action;
      if (!validCell(game, index)) return false;
      if (game.selected !== null && game.selected !== index) return moveGear(game, game.selected, index);
      game.selected = game.selected === index || game.board[index] === null ? null : index;
      return true;
    }
    case 'supply': {
      const slots = game.board.flatMap((rank, index) => rank === null ? [index] : []).slice(0, 2);
      if (slots.length < 2) {
        emit(game, 'hint', { message: 'Make two spaces to unpack new gear.' });
        return false;
      }
      for (const index of slots) game.board[index] = LEVELS[game.level].supply;
      emit(game, 'supply', { slots });
      return true;
    }
    case 'recycle':
      if (game.selected === null) return false;
      game.board[game.selected] = null;
      game.selected = null;
      return true;
    case 'serve': {
      const orders = getOrders(game);
      const order = action.index === undefined
        ? orders.find(candidate => canServe(game, candidate))
        : orders.find(candidate => candidate.index === action.index);
      if (!order) return false;
      const index = game.board.indexOf(order.rank);
      if (index === -1) {
        emit(game, 'hint', { message: `Make ${GEAR[order.rank].name.toLowerCase()} for ${GUESTS[order.guest].name}.` });
        return false;
      }
      game.board[index] = null;
      if (game.selected === index) game.selected = null;
      game.orders[order.index].served = true;
      game.served++;
      game.stars += order.reward;
      game.score += order.reward * 100;
      emit(game, 'serve', { index, reward: order.reward, guest: order.guest });
      return true;
    }
    case 'renovate':
      if (game.stars < game.goal) {
        emit(game, 'hint', { message: 'Serve every guest to fund the renovation.' });
        return false;
      }
      game.stars -= game.goal;
      game.score += game.goal * 50;
      game.phase = 'win';
      game.selected = null;
      emit(game, 'renovate');
      return true;
    default:
      return false;
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try {
      checks[name] = { pass: verify() === true, detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  const started = (mode = 'relaxed', level = 0) => {
    const game = createGame(level, mode);
    dispatch(game, 'start');
    return game;
  };

  check('Matching gear and streaks', 'A merge upgrades precisely one rank and rapid merges build a streak.', () => {
    const game = started();
    return dispatch(game, { type: 'merge', from: 0, to: 1 })
      && dispatch(game, { type: 'merge', from: 7, to: 8 })
      && game.board[0] === null && game.board[1] === 1 && game.combo === 2 && game.score === 30;
  });
  check('Invalid moves and room capacity', 'Different gear stays put and a full board refuses supplies.', () => {
    const game = started();
    const board = game.board.slice();
    const refused = !dispatch(game, { type: 'merge', from: 0, to: 4 });
    const intact = board.every((rank, index) => game.board[index] === rank);
    game.board.fill(0);
    return refused && intact && !dispatch(game, 'supply') && game.board.every(rank => rank === 0);
  });
  check('Supplies and orders', 'Supplies add exactly two pieces and serving consumes one matching piece once.', () => {
    const game = started();
    const empty = game.board.filter(rank => rank === null).length;
    return dispatch(game, 'supply') && game.board.filter(rank => rank === null).length === empty - 2
      && dispatch(game, { type: 'serve', index: 0 }) && !dispatch(game, { type: 'serve', index: 0 })
      && game.stars === 1 && game.board.filter(rank => rank === null).length === empty - 1;
  });
  check('Pause and live clock', 'Only active simulation advances tick and the timed clock.', () => {
    const game = started('timed');
    advance(game, 0.02);
    dispatch(game, 'pause');
    const left = game.left;
    advance(game, 0.03);
    return game.tick === 1 && game.left === left && dispatch(game, 'resume') && game.phase === 'playing';
  });
  check('Shift timeout and restart', 'A finished shift records a loss and restart rebuilds the board.', () => {
    const game = started('timed');
    game.left = 0.01;
    advance(game, 0.02);
    return game.phase === 'loss' && dispatch(game, 'restart') && game.phase === 'playing'
      && game.left === LEVELS[0].time && game.score === 0;
  });
  check('Every renovation and stage transition', 'All ten stages can be completed with their own starting gear and supplies.', () => {
    for (let level = 0; level < LEVELS.length; level++) {
      const game = started('relaxed', level);
      if (dispatch(game, 'renovate')) return false;
      for (const order of game.orders) {
        for (let attempts = 0; !canServe(game, order) && attempts < 80; attempts++) {
          let merged = false;
          for (let rank = order.rank - 1; rank >= LEVELS[level].supply; rank--) {
            const from = game.board.indexOf(rank);
            const to = game.board.lastIndexOf(rank);
            if (from !== to) {
              merged = dispatch(game, { type: 'merge', from, to });
              break;
            }
          }
          if (!merged && !dispatch(game, 'supply')) return false;
        }
        if (!dispatch(game, { type: 'serve', index: order.guest })) return false;
      }
      if (!dispatch(game, 'renovate') || game.phase !== 'win' || game.stars !== 0) return false;
      if (level < LEVELS.length - 1 && (!dispatch(game, 'next_level') || game.level !== level + 1)) return false;
    }
    return true;
  });
  return checks;
}
