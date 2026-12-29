import { ECONOMY, FRAME, ITEMS, LEVELS, STATIONS } from './config.js';

export function createGame() {
  let state;

  function reset(level, phase = 'title') {
    const chapter = LEVELS[level];
    state = {
      phase, level, tick: 0, elapsed: 0, remaining: chapter.seconds,
      wallet: chapter.coins, score: 0, deliveries: 0, combo: 0, lastGain: -Infinity,
      x: phase === 'title' ? 0 : 192, z: phase === 'title' ? 0 : 383,
      targetX: 192, targetZ: 383, hint: chapter.story, events: [],
      inventory: Object.fromEntries(Object.keys(ITEMS).map(item => [item, 0])),
      stations: Object.fromEntries(Object.entries(STATIONS).map(([id, station]) => [
        id, { rank: station.cost ? 0 : 1, remaining: 0, duration: 0, batch: 1, ready: !station.cost },
      ])),
    };
  }

  function notify(kind, message, position, color) {
    state.events.push({ kind, message, x: position?.x ?? 195, y: position?.y ?? 540, color });
  }

  function earn(amount, propagateCombo = true) {
    if (propagateCombo) {
      state.combo = state.elapsed - state.lastGain <= ECONOMY.comboWindow
        ? Math.min(ECONOMY.comboLimit, state.combo + 1) : 1;
      state.lastGain = state.elapsed;
      amount += (state.combo - 1) * ECONOMY.comboPay;
    }
    state.score += amount;
    state.wallet += amount;
    return amount;
  }

  function finish() {
    const chapter = LEVELS[state.level];
    if (state.deliveries >= chapter.deliveries && state.score >= chapter.goal) {
      state.phase = 'victory';
      notify('win', '', { x: 195, y: 340 });
    }
  }

  function useStation(id, operation) {
    if (!Object.hasOwn(STATIONS, id)) return false;
    const spec = STATIONS[id];
    const plot = state.stations[id];
    const chapter = LEVELS[state.level];
    state.targetX = spec.x < FRAME.width / 2 ? spec.x + 67 : spec.x - 67;
    state.targetZ = spec.y + 37;

    if (!plot.rank) {
      if (!chapter.buildings.includes(id)) {
        state.hint = spec.name + ' opens in a later chapter.';
        return false;
      }
      if (operation === 'upgrade' || state.wallet < spec.cost) {
        state.hint = 'Earn ' + spec.cost + ' coins to open the ' + spec.name.toLowerCase() + '.';
        return false;
      }
      state.wallet -= spec.cost;
      plot.rank = 1;
      state.hint = spec.name + ' is open. Tap to begin a batch.';
      notify('build', 'Now open!', spec, '#fff0af');
      return true;
    }

    if (operation === 'upgrade') {
      if (plot.rank >= ECONOMY.maxRank || state.wallet < spec.upgrade) return false;
      state.wallet -= spec.upgrade;
      plot.rank += 1;
      if (plot.remaining > 0) {
        plot.duration *= ECONOMY.speedPerRank;
        plot.remaining *= ECONOMY.speedPerRank;
      }
      state.hint = spec.name + ' upgraded. New batches finish faster.';
      notify('build', 'Upgraded!', spec, '#fff0af');
      return true;
    }

    if (plot.ready) {
      const count = spec.input ? plot.batch : plot.rank;
      state.inventory[spec.output] += count;
      plot.ready = false;
      const payment = earn(spec.payout * count);
      const combo = state.combo > 1 ? '  ×' + state.combo : '';
      notify(spec.input ? 'craft' : 'harvest', '+' + payment + ' coins' + combo, spec, ITEMS[spec.output].color);
      if (!spec.input) begin(plot, spec);
      state.hint = count + ' ' + (count === 1 ? ITEMS[spec.output].name : ITEMS[spec.output].plural).toLowerCase() +
        ' added to the pantry.' + (spec.input ? ' Tap again to make another batch.' : '');
      finish();
      return true;
    }

    if (plot.remaining > 0) {
      state.hint = spec.name + ' is working. Check back in a moment.';
      return false;
    }
    if (spec.input && state.inventory[spec.input] < plot.rank) {
      state.hint = spec.name + ' needs ' + plot.rank + ' ' +
        (plot.rank === 1 ? ITEMS[spec.input].name : ITEMS[spec.input].plural).toLowerCase() + ' per batch.';
      return false;
    }
    if (spec.input) state.inventory[spec.input] -= plot.rank;
    begin(plot, spec);
    state.hint = spec.input ? spec.name + ' is making a fresh batch.' : spec.name + ' is growing.';
    notify('plant', '', spec);
    return true;
  }

  function begin(plot, spec) {
    plot.batch = plot.rank;
    plot.duration = spec.time * ECONOMY.speedPerRank ** (plot.rank - 1);
    plot.remaining = plot.duration;
  }

  function currentOrder() {
    const orders = LEVELS[state.level].orders;
    return orders[state.deliveries % orders.length];
  }

  function canDeliver() {
    return Object.entries(currentOrder().needs).every(([item, amount]) => state.inventory[item] >= amount);
  }

  function deliver() {
    state.targetX = 191;
    state.targetZ = 548;
    if (!canDeliver()) {
      state.hint = 'Check the order below and gather the missing goods.';
      return false;
    }
    const order = currentOrder();
    for (const [item, amount] of Object.entries(order.needs)) state.inventory[item] -= amount;
    state.deliveries += 1;
    const payment = earn(order.reward, false);
    state.hint = 'Basket delivered! Your next neighbor is ready.';
    notify('order', '+' + payment + ' coins', { x: 195, y: 550 }, '#ffe296');
    finish();
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, FRAME.maxStep, state.remaining);
    state.tick += 1;
    state.elapsed += dt;
    state.remaining = Math.max(0, state.remaining - dt);
    const dx = state.targetX - state.x;
    const dz = state.targetZ - state.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 0) {
      const fraction = Math.min(1, ECONOMY.walkSpeed * dt / distance);
      state.x += dx * fraction;
      state.z += dz * fraction;
    }
    for (const plot of Object.values(state.stations)) {
      if (plot.remaining <= 0) continue;
      plot.remaining = Math.max(0, plot.remaining - dt);
      if (plot.remaining <= 0) plot.ready = true;
    }
    if (state.remaining === 0) {
      state.phase = 'gameover';
      notify('loss', '');
    }
  }

  function sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type;
    const requested = typeof action === 'object' ? action?.level : undefined;
    const level = Number.isInteger(requested) && requested >= 1 && requested <= LEVELS.length
      ? requested - 1 : state.level;
    switch (type) {
      case 'start': reset(level, 'playing'); return true;
      case 'restart': reset(state.level, 'playing'); return true;
      case 'select_level': if (state.phase !== 'title') return false; reset(level); return true;
      case 'menu': reset(state.level); return true;
      case 'pause': if (state.phase !== 'playing') return false; state.phase = 'paused'; return true;
      case 'resume': if (state.phase !== 'paused') return false; state.phase = 'playing'; return true;
      case 'next_level':
        if (state.phase !== 'victory' || state.level === LEVELS.length - 1) return false;
        reset(state.level + 1, 'playing'); return true;
      case 'tap_station': return state.phase === 'playing' && useStation(action.station, 'tap');
      case 'upgrade': return state.phase === 'playing' && useStation(action.station, 'upgrade');
      case 'deliver': return state.phase === 'playing' && deliver();
      default: return state.phase === 'playing' && useStation(type, 'tap');
    }
  }

  function getState() {
    const phase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.x, z: state.z } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    return {
      score: state.score, level: state.level + 1, tick: state.tick, coins: state.wallet,
      orders: state.deliveries, timeRemaining: state.remaining, combo: state.combo, ...state.inventory,
    };
  }

  reset(0);
  return { get board() { return state; }, sendAction, step, getState, getStats, currentOrder, canDeliver };
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test(createGame())), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  check('bridgeState', 'Ready and active phases expose the connected solo player.', game => {
    if (game.getState().phase !== 'ready') return false;
    game.sendAction('start');
    return game.getState().phase === 'playing' && game.getState().players['player-1'].connected;
  });
  check('simulationClock', 'Reads and pauses leave the tick untouched. Active steps advance it.', game => {
    game.sendAction('start');
    const start = game.getStats().tick;
    if (game.getStats().tick !== start) return false;
    game.step(.02);
    game.sendAction('pause');
    game.step(.02);
    game.sendAction('resume');
    return game.getState().phase === 'playing' && game.getStats().tick === start + 1;
  });
  check('harvestCycle', 'Harvest fills the pantry, pays a quick-tap combo and regrows.', game => {
    game.sendAction('start');
    game.sendAction('garden');
    game.sendAction('orchard');
    for (let i = 0; i < 65; i += 1) game.step(.05);
    return game.getStats().crop === 1 && game.getStats().score === 14 &&
      game.board.stations.garden.ready && game.getState().players['player-1'].x === STATIONS.orchard.x - 67;
  });
  check('workshop', 'A building can open, consume produce, make a batch and be upgraded.', game => {
    game.sendAction({ type: 'start', level: 3 });
    game.sendAction('garden');
    game.sendAction('orchard');
    if (!game.sendAction('bakery') || !game.sendAction('bakery')) return false;
    for (let i = 0; i < 100; i += 1) game.step(.05);
    game.sendAction('bakery');
    game.sendAction('garden');
    game.sendAction('orchard');
    for (let i = 0; i < 90; i += 1) game.step(.05);
    game.sendAction('garden');
    game.sendAction('orchard');
    return game.sendAction({ type: 'upgrade', station: 'bakery' }) &&
      game.board.stations.bakery.rank === 2 && game.getStats().pie === 1;
  });
  check('deliveryAndWin', 'Orders consume goods, pay rewards and advance a completed chapter.', game => {
    game.sendAction('start');
    if (game.sendAction('deliver')) return false;
    game.sendAction('garden');
    game.sendAction('orchard');
    for (let i = 0; i < 90; i += 1) game.step(.05);
    game.sendAction('garden');
    game.sendAction('orchard');
    if (!game.sendAction('deliver') || !game.sendAction('deliver')) return false;
    return game.getState().result === 'win' && game.getStats().crop === 0 &&
      game.sendAction('next_level') && game.getStats().level === 2;
  });
  check('timeOutAndRestart', 'The clock can expire and restart restores a fresh field and timer.', game => {
    game.sendAction('start');
    game.sendAction('garden');
    for (let i = 0; i < 1210; i += 1) game.step(.05);
    if (game.getState().result !== 'loss') return false;
    game.sendAction('restart');
    return game.getStats().tick === 0 && game.getStats().score === 0 && game.board.stations.garden.ready;
  });
  return results;
}
