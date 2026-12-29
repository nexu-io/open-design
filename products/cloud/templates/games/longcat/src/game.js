import { DIRECTIONS, RULES, STAGES } from './config.js';

export function createGame(initialStage = 0) {
  const state = {};
  let events = [];
  let history = [];
  let visited = new Set();
  const id = (x, z) => z * state.width + x;
  const tile = (x, z) => state.stage.rows[z]?.[x];
  const canEnter = (x, z) => !!tile(x, z) && tile(x, z) !== '#' && !visited.has(id(x, z));

  function load(index, phase = 'ready') {
    const stage = STAGES[index];
    if (!stage) return false;
    const width = stage.rows[0].length;
    const cells = stage.rows.join('');
    const start = cells.indexOf('C');
    const head = { x: start % width, z: Math.floor(start / width) };
    Object.assign(state, {
      index, stage, width, height: stage.rows.length, phase, head, from: head,
      path: [head], collected: new Set(), total: [...cells].filter(cell => cell === '*').length,
      score: 0, moves: 0, tick: 0, seconds: 0, facing: 'right', slide: null, reason: '',
    });
    history = [];
    visited = new Set([start]);
    events = [];
    return true;
  }

  function move(direction) {
    if (state.phase !== 'playing' || state.slide || !Object.hasOwn(DIRECTIONS, direction)) return false;
    const [dx, dz] = DIRECTIONS[direction];
    if (!canEnter(state.head.x + dx, state.head.z + dz)) {
      events.push({ type: 'bump', point: state.head });
      return false;
    }
    history.push({
      length: state.path.length, score: state.score, moves: state.moves,
      collected: new Set(state.collected), facing: state.facing,
    });
    state.moves++;
    state.facing = direction;
    state.slide = { dx, dz, time: 0, combo: 0 };
    events.push({ type: 'slide', point: state.head });
    return true;
  }

  function undo() {
    if (state.slide || !['playing', 'loss'].includes(state.phase) || !history.length) return false;
    const previous = history.pop();
    for (const point of state.path.splice(previous.length)) visited.delete(id(point.x, point.z));
    const head = state.path.at(-1);
    const { score, moves, collected, facing } = previous;
    Object.assign(state, { phase: 'playing', head, from: head, score, moves, collected, facing, reason: '' });
    events.push({ type: 'undo', point: head });
    return true;
  }

  function finish(result, reason) {
    state.phase = result;
    state.reason = reason;
    if (result === 'win') state.score += RULES.finishBonus;
    events.push({ type: result, point: state.head });
  }

  function update(dt) {
    if (state.phase !== 'playing') return;
    state.tick++;
    state.seconds += dt;
    const slide = state.slide;
    if (!slide) return;
    slide.time += dt;
    while (slide.time >= RULES.stepSeconds && state.slide) {
      slide.time -= RULES.stepSeconds;
      const point = { x: state.head.x + slide.dx, z: state.head.z + slide.dz };
      const cell = tile(point.x, point.z);
      const cellId = id(point.x, point.z);
      state.from = state.head;
      state.head = point;
      state.path.push(point);
      visited.add(cellId);
      if (cell === '*') {
        const value = RULES.sunScore + RULES.comboBonus * slide.combo++;
        state.collected.add(cellId);
        state.score += value;
        events.push({ type: 'sun', point, value, combo: slide.combo });
      }
      if (cell === 'O' || !canEnter(point.x + slide.dx, point.z + slide.dz)) {
        state.slide = null;
        if (cell === 'O') {
          if (state.collected.size === state.total) finish('win', '');
          else finish('loss', 'Collect every sun drop before entering the den.');
        } else if (!Object.values(DIRECTIONS).some(([dx, dz]) => canEnter(point.x + dx, point.z + dz))) {
          finish('loss', 'Your tail has blocked every turn.');
        } else {
          events.push({ type: 'stop', point });
        }
      }
    }
  }

  load(initialStage);
  return {
    state, load, move, update, undo,
    canUndo: () => history.length > 0 && !state.slide,
    takeEvents() {
      const pending = events;
      events = [];
      return pending;
    },
  };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  function settle(game, direction) {
    if (!game.move(direction)) return false;
    for (let step = 0; step < game.state.width + game.state.height && game.state.slide; step++) {
      game.update(RULES.stepSeconds);
    }
    return !game.state.slide;
  }

  check('freshStage', 'A fresh stage starts ready with a single tail tile and zero score.', () => {
    const { state } = createGame();
    return state.phase === 'ready' && state.path.length === 1 && state.total === 2 && state.score === 0;
  });
  check('slideAndCollision', 'A slide stops at stone and cannot reverse through the tail.', () => {
    const game = createGame();
    game.load(0, 'playing');
    return settle(game, 'right') && game.state.head.x === 4 && !game.move('left') && !game.move('right');
  });
  check('collectAndScore', 'Collecting twice on a slide increases the second award.', () => {
    const index = 5;
    const game = createGame(index);
    game.load(index, 'playing');
    for (const direction of STAGES[index].route) settle(game, direction);
    return game.takeEvents().some(event => event.type === 'sun' && event.combo === 2 && event.value === RULES.sunScore + RULES.comboBonus);
  });
  check('trappedAndUndo', 'A wrong turn causes a loss and undo restores the previous trail.', () => {
    const game = createGame();
    game.load(0, 'playing');
    settle(game, 'right');
    settle(game, 'down');
    settle(game, 'left');
    settle(game, 'up');
    settle(game, 'right');
    return game.state.phase === 'loss' && game.undo() && game.undo() && game.state.phase === 'playing'
      && game.state.head.x === 1 && game.state.head.z === 2 && game.state.collected.size === 2;
  });
  check('liveTick', 'Only a playing simulation update increments the tick.', () => {
    const game = createGame();
    game.update(0.02);
    if (game.state.tick !== 0) return false;
    game.load(0, 'playing');
    game.update(0.02);
    game.state.phase = 'paused';
    game.update(0.02);
    return game.state.tick === 1 && game.state.seconds === 0.02;
  });
  check('allStagesSolvable', 'All ten authored routes collect every sun drop and finish in their den.', () =>
    STAGES.every((stage, index) => {
      const game = createGame(index);
      game.load(index, 'playing');
      return stage.route.every(direction => settle(game, direction)) && game.state.phase === 'win'
        && game.state.collected.size === game.state.total;
    }));
  return checks;
}
