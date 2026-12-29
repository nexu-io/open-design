import { availableAt, INGREDIENTS, LEVELS, MAX_MISSES, MAX_QUEUE, RECIPES, STATIONS } from './config.js';

const startStation = STATIONS[6];

export function createGame(previousUnlock = 0, onEvent = () => {}) {
  const state = { phase: 'ready', level: 0, unlocked: previousUnlock, tick: 0 };

  function reset(level) {
    const stage = LEVELS[level];
    Object.assign(state, {
      level, time: stage.seconds, score: 0, served: 0, combo: 0, bestCombo: 0, misses: 0,
      cup: { base: null, toppings: [] }, orders: [], selected: null, spawned: 0,
      queue: [], hop: null, x: startStation.x, z: startStation.y, nextArrival: 0,
      available: availableAt(level), lastMessage: '',
    });
  }

  function spawn() {
    const stage = LEVELS[state.level];
    const id = ++state.spawned;
    const recipe = RECIPES[stage.orders[(id - 1) % stage.orders.length]];
    state.orders.push({ id, recipe, left: stage.patience });
    state.selected ??= id;
    state.nextArrival = stage.interval;
  }

  function start(level = state.level) {
    if (!Number.isInteger(level) || level < 0 || level > state.unlocked || !LEVELS[level]) return false;
    reset(level);
    state.phase = 'playing';
    spawn();
    onEvent('start');
    return true;
  }

  function message(label, type, part) {
    state.lastMessage = label;
    onEvent(type, { label, part, x: state.x, y: state.z - 95 });
  }

  function finish(phase) {
    state.phase = phase;
    state.queue.length = 0;
    if (phase === 'win') state.unlocked = Math.max(state.unlocked, Math.min(state.level + 1, LEVELS.length - 1));
    onEvent(phase);
  }

  function strike(label) {
    state.misses += 1;
    state.combo = 0;
    message(label, 'miss');
    if (state.misses >= MAX_MISSES) finish('loss');
  }

  function removeOrder(order) {
    state.orders.splice(state.orders.indexOf(order), 1);
    if (state.selected === order.id) state.selected = state.orders[0]?.id ?? null;
    if (!state.orders.length) spawn();
  }

  function serve(orderId) {
    const order = state.orders.find(item => item.id === orderId);
    if (!order) {
      message('Pick an active ticket', 'notice');
      return;
    }
    const { base, toppings } = state.cup;
    const [wantedBase, ...wantedToppings] = order.recipe.parts;
    if (base !== wantedBase || wantedToppings.length !== toppings.length ||
      !wantedToppings.every(part => toppings.includes(part))) {
      strike('Cup mismatch');
      state.cup = { base: null, toppings: [] };
      return;
    }
    state.served += 1;
    state.combo += 1;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const tip = 100 + Math.round(order.left * 3) + 20 * (state.combo - 1);
    state.score += tip;
    state.cup = { base: null, toppings: [] };
    message('+' + tip + (state.combo > 1 ? '  /  ' + state.combo + '× streak' : ''), 'serve');
    if (state.served >= LEVELS[state.level].orders.length) {
      state.orders.length = 0;
      state.selected = null;
      finish('win');
    } else {
      removeOrder(order);
    }
  }

  function useStation({ id, orderId }) {
    if (id === 'serve') {
      serve(orderId);
    } else if (id === 'rinse') {
      state.cup = { base: null, toppings: [] };
      message('Fresh cup', 'rinse');
    } else {
      const item = INGREDIENTS[id];
      if (item.kind === 'base') state.cup.base = id;
      else if (!state.cup.toppings.includes(id)) state.cup.toppings.push(id);
      message(item.label, item.kind, id);
    }
  }

  function beginHop() {
    const action = state.queue.shift();
    if (!action) return;
    const distance = Math.hypot(action.station.x - state.x, action.station.y - state.z);
    state.hop = { ...action, fromX: state.x, fromZ: state.z, elapsed: 0, duration: 0.15 + distance / 3100 };
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    state.time = Math.max(0, state.time - dt);
    if (!state.time) {
      state.lastMessage = 'Closing time';
      finish('loss');
      return;
    }
    const stage = LEVELS[state.level];
    for (const order of [...state.orders]) {
      order.left -= dt;
      if (order.left > 0) continue;
      removeOrder(order);
      strike('A customer left');
      if (state.phase !== 'playing') return;
    }
    state.nextArrival -= dt;
    if (state.orders.length < stage.slots && state.nextArrival <= 0) spawn();
    beginOrAdvanceHop(dt);
  }

  function beginOrAdvanceHop(dt) {
    if (!state.hop) beginHop();
    const hop = state.hop;
    if (!hop) return;
    hop.elapsed += dt;
    const progress = Math.min(1, hop.elapsed / hop.duration);
    state.x = hop.fromX + (hop.station.x - hop.fromX) * progress;
    state.z = hop.fromZ + (hop.station.y - hop.fromZ) * progress - 86 * Math.sin(progress * Math.PI);
    if (progress < 1) return;
    state.z = hop.station.y;
    state.hop = null;
    useStation(hop);
  }

  function selectOrder(id) {
    if (state.phase !== 'playing' || !state.orders.some(order => order.id === id)) return false;
    state.selected = id;
    return true;
  }

  function station(id) {
    if (state.phase !== 'playing' || state.queue.length >= MAX_QUEUE) return false;
    const target = STATIONS.find(item => item.id === id);
    if (!target || (INGREDIENTS[id] && !state.available.has(id))) return false;
    state.queue.push({ station: target, id, orderId: state.selected });
    return true;
  }

  function action(name, value) {
    switch (name) {
      case 'start': return state.phase === 'ready' && start(value);
      case 'restart': return start();
      case 'next_level': return state.phase === 'win' && state.level < LEVELS.length - 1 && start(state.level + 1);
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'menu':
        reset(state.level);
        state.phase = 'ready';
        return true;
      case 'select_level':
        if (state.phase !== 'ready' || !Number.isInteger(value) || value < 0 || value > state.unlocked || !LEVELS[value]) return false;
        reset(value);
        return true;
      case 'select_order': return selectOrder(value);
      case 'ingredient':
      case 'station': return station(value);
      default: return station(name);
    }
  }

  reset(0);
  return { state, action, step };
}

export function runSelfTests() {
  function check(test, detail) {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  }
  function simulate(game, seconds) {
    for (let elapsed = 0; elapsed < seconds; elapsed += 0.025) game.step(0.025);
  }
  function fulfill(game, order = game.state.orders[0]) {
    game.action('select_order', order.id);
    for (const part of order.recipe.parts) game.action(part);
    game.action('serve');
    simulate(game, 2);
  }
  return {
    lifecycle: check(() => {
      const game = createGame();
      return game.state.phase === 'ready' && game.action('start') && game.action('pause') &&
        game.state.phase === 'paused' && game.action('resume') && game.action('menu') && game.state.phase === 'ready';
    }, 'Title, start, pause, resume and return to the menu.'),
    ticks: check(() => {
      const game = createGame();
      game.step(1);
      game.action('start');
      game.step(0);
      game.step(0.02);
      game.action('pause');
      game.step(1);
      return game.state.tick === 1;
    }, 'Only a live simulation step advances the tick.'),
    movement: check(() => {
      const game = createGame();
      game.action('start');
      const x = game.state.x;
      game.action('milk');
      game.step(0.1);
      const airborne = game.state.x < x && game.state.z < startStation.y;
      simulate(game, 0.5);
      return airborne && game.state.x === STATIONS[0].x && game.state.cup.base === 'milk';
    }, 'The barista hops to the station and pours on landing.'),
    progression: check(() => {
      const game = createGame();
      game.action('start');
      for (let i = 0; i < LEVELS[0].orders.length; i += 1) fulfill(game);
      return game.state.phase === 'win' && game.state.score >= 400 && game.state.unlocked === 1 &&
        game.action('next_level') && game.state.level === 1 && game.state.served === 0;
    }, 'Matched drinks build a streak and unlock the next shop.'),
    wrongCup: check(() => {
      const game = createGame();
      game.action('start');
      game.action('milk');
      game.action('serve');
      simulate(game, 2);
      return game.state.misses === 1 && game.state.cup.base === null && game.state.served === 0;
    }, 'A mismatched cup costs one strike and clears the cup.'),
    expiration: check(() => {
      const game = createGame(9);
      game.action('start', 9);
      simulate(game, 30);
      return game.state.phase === 'loss' && game.state.misses === 3 && game.action('restart') &&
        game.state.misses === 0 && game.state.time === LEVELS[9].seconds;
    }, 'Three impatient customers end the round and retry resets the shift.'),
    stages: check(() => LEVELS.every((stage, level) => {
      const game = createGame(level);
      game.action('start', level);
      for (let i = 0; i < stage.orders.length; i += 1) fulfill(game);
      return game.state.phase === 'win';
    }), 'All ten authored stages can be cleared with their unlocked ingredients.'),
  };
}
