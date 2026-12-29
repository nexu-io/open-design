import { LEVELS, PRODUCTS, RULES } from './config.js';

export function createGame(onEvent = () => {}) {
  let state;

  function reset(level = 0, phase = 'title') {
    const spec = LEVELS[level];
    state = {
      phase, level, score: 0, cash: 0, combo: 0, bestCombo: 0, shipments: 0,
      upgrades: 0, cursor: 0, remaining: spec.seconds, deadline: spec.window,
      tick: 0, player: null, plants: PRODUCTS.map(() => ({ cooldown: 0, capacity: 0 })),
    };
  }

  const stage = () => LEVELS[state.level];
  const order = (offset = 0) => stage().orders[(state.cursor + offset) % stage().orders.length];
  const cost = () => Math.round(RULES.upgradeCost * RULES.upgradeScale ** state.upgrades);

  function dispatch(index) {
    const plant = state.plants[index];
    if (!plant) return false;
    state.player = index;
    if (index !== order()) {
      state.combo = 0;
      onEvent({ type: 'wrong', plant: index, expected: order() });
      return false;
    }
    if (plant.cooldown > 0) {
      onEvent({ type: 'cooldown', plant: index });
      return false;
    }

    plant.capacity = PRODUCTS[index].time * stage().speed * RULES.boost ** state.upgrades;
    plant.cooldown = plant.capacity;
    state.combo += 1;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const value = RULES.sale + RULES.comboBonus * Math.min(state.combo - 1, RULES.comboLimit);
    state.score += value;
    state.cash += value;
    state.shipments += 1;
    state.cursor += 1;
    state.deadline = stage().window;
    onEvent({ type: 'sale', plant: index, value, combo: state.combo });
    if (state.score >= stage().goal) finish('victory');
    return true;
  }

  function finish(phase) {
    state.phase = phase;
    onEvent({ type: phase });
  }

  function upgrade() {
    const price = cost();
    if (state.upgrades >= RULES.upgradeLimit || state.cash < price) return false;
    state.cash -= price;
    state.upgrades += 1;
    for (const plant of state.plants) {
      plant.cooldown *= RULES.boost;
      plant.capacity *= RULES.boost;
    }
    onEvent({ type: 'upgrade' });
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    state.remaining = Math.max(0, state.remaining - dt);
    if (state.remaining === 0) {
      finish('gameover');
      return;
    }
    state.deadline -= dt;
    for (const plant of state.plants) plant.cooldown = Math.max(0, plant.cooldown - dt);
    if (state.deadline <= 0) {
      state.combo = 0;
      state.cursor += 1;
      state.deadline = stage().window;
      state.remaining = Math.max(0, state.remaining - RULES.expiryPenalty);
      onEvent({ type: 'expiry' });
      if (state.remaining === 0) finish('gameover');
    }
  }

  function act(action) {
    const { type, level, plant } = typeof action === 'string' ? { type: action } : action ?? {};
    if (type === 'title') {
      reset(state.level);
    } else if (type === 'select_level' && state.phase === 'title' && LEVELS[level] && Number.isInteger(level)) {
      reset(level);
    } else if (type === 'start' || type === 'restart') {
      reset(Number.isInteger(level) && LEVELS[level] ? level : state.level, 'playing');
      onEvent({ type: 'start' });
    } else if (type === 'next_level' && state.phase === 'victory' && state.level < LEVELS.length - 1) {
      reset(state.level + 1, 'playing');
      onEvent({ type: 'start' });
    } else if (type === 'pause' && state.phase === 'playing') {
      state.phase = 'paused';
    } else if (type === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
    } else if (type === 'dispatch' && state.phase === 'playing' && Number.isInteger(plant)) {
      return dispatch(plant);
    } else if (type === 'upgrade' && state.phase === 'playing') {
      return upgrade();
    } else {
      return false;
    }
    return true;
  }

  reset();
  return { act, step, stage, order, cost, get state() { return state; } };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test(createGame())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('initialState', 'A fresh game is ready with 10 selectable sectors.', game =>
    game.state.phase === 'title' && game.state.tick === 0 && LEVELS.length === 10 && game.act({ type: 'select_level', level: 9 }) && game.state.level === 9);
  check('dispatch', 'Only the requested, ready plant earns a sale and advances the order.', game => {
    game.act('start');
    const plant = game.order();
    const missed = game.act({ type: 'dispatch', plant: (plant + 1) % PRODUCTS.length });
    const sold = game.act({ type: 'dispatch', plant });
    return !missed && sold && game.state.score === RULES.sale && game.order() !== plant && game.state.plants[plant].cooldown > 0;
  });
  check('pauseClock', 'Simulation ticks and deadlines advance only while playing.', game => {
    game.act('start');
    game.step(.05);
    game.act('pause');
    const remaining = game.state.remaining;
    game.step(.05);
    const frozen = game.state.tick === 1 && game.state.remaining === remaining;
    game.act('resume');
    game.step(.05);
    return frozen && game.state.tick === 2 && game.state.remaining < remaining;
  });
  check('reinvestment', 'A plant upgrade spends cash, preserves sales, and speeds production.', game => {
    game.act('start');
    for (let i = 0; i < 3; i++) game.act({ type: 'dispatch', plant: game.order() });
    const { cash, score, plants } = game.state;
    const price = game.cost();
    const cooldown = plants[0].cooldown;
    return game.act('upgrade') && game.state.cash === cash - price && game.state.score === score && plants[0].cooldown < cooldown;
  });
  check('expiry', 'A missed contract advances the order and costs shift time.', game => {
    game.act('start');
    game.step(game.stage().window + .01);
    return game.state.cursor === 1 && game.state.combo === 0 && game.state.remaining < game.stage().seconds - game.stage().window;
  });
  check('lossAndRestart', 'Shift expiry causes a loss and restart clears the run.', game => {
    game.act('start');
    game.step(game.stage().seconds);
    return game.state.phase === 'gameover' && game.act('restart') && game.state.phase === 'playing' && game.state.tick === 0;
  });
  check('campaign', 'All ten sectors are winnable with order routing and plant upgrades.', game => {
    game.act('start');
    for (let level = 0; level < LEVELS.length; level++) {
      for (let frame = 0; frame < 1200 && game.state.phase === 'playing'; frame++) {
        const plant = game.order();
        if (!game.state.plants[plant].cooldown) game.act({ type: 'dispatch', plant });
        game.act('upgrade');
        game.step(.05);
      }
      if (game.state.phase !== 'victory' || level !== game.state.level) return false;
      if (level < LEVELS.length - 1 && !game.act('next_level')) return false;
    }
    return !game.act('next_level');
  });
  return checks;
}
