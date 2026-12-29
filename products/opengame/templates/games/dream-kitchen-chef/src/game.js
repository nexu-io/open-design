import { RECIPES, RULES, STAGES, THEMES, UPGRADES } from './config.js';

export function normalizeProgress(raw) {
  const bounded = (value, max) => Number.isFinite(value) ? Math.max(0, Math.min(max, Math.floor(value))) : 0;
  return {
    unlocked: bounded(raw?.unlocked, STAGES.length - 1),
    bank: bounded(raw?.bank, Number.MAX_SAFE_INTEGER),
    upgrades: Object.fromEntries(Object.entries(UPGRADES).map(([id, item]) =>
      [id, bounded(raw?.upgrades?.[id], item.costs.length)])),
    best: STAGES.map((_, index) => bounded(raw?.best?.[index], Number.MAX_SAFE_INTEGER)),
  };
}

export function createGame(saved, emit = () => {}, save = () => {}) {
  const progress = normalizeProgress(saved);
  let state;
  let selected = progress.unlocked;

  function reset(phase = 'title') {
    state = {
      phase, level: selected, stage: STAGES[selected], theme: THEMES[STAGES[selected].theme],
      tick: 0, elapsed: 0, arrival: 0, issued: 0, served: 0, missed: 0,
      score: 0, tips: 0, combo: 0, bestCombo: 0, lastService: -Infinity,
      grill: [null, null], pass: Array(2 + progress.upgrades.pass).fill(null),
      guests: Array(RULES.guestSeats).fill(null), reward: 0, warning: '',
    };
  }

  function addGuest(seat) {
    const { stage, issued, theme } = state;
    const order = stage.orders[issued].map(index => theme.menu[index]);
    const patience = stage.patience + (order.length - 1) * 2.5;
    state.guests[seat] = { id: issued, order, patience, remaining: patience, entered: state.elapsed };
    state.issued++;
    state.arrival = stage.gap;
    emit('arrival', { index: seat });
  }

  function finish() {
    if (state.missed >= state.stage.misses) {
      state.phase = 'gameover';
      emit('loss');
    } else if (state.issued === state.stage.orders.length && state.guests.every(guest => !guest)) {
      state.phase = 'victory';
      state.reward = state.score;
      progress.bank += state.reward;
      progress.best[selected] = Math.max(progress.best[selected], state.score);
      progress.unlocked = Math.min(STAGES.length - 1, Math.max(progress.unlocked, selected + 1));
      save(progress);
      emit('win');
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.maxFrame);
    state.tick++;
    state.elapsed += dt;
    state.arrival -= dt;
    if (state.combo && state.elapsed - state.lastService > RULES.comboWindow) state.combo = 0;

    const emptySeat = state.guests.indexOf(null);
    if (emptySeat >= 0 && state.arrival <= 0 && state.issued < state.stage.orders.length) addGuest(emptySeat);
    state.guests.forEach((guest, index) => {
      if (!guest) return;
      guest.remaining -= dt;
      if (guest.remaining > 0) return;
      state.guests[index] = null;
      state.missed++;
      state.combo = 0;
      emit('miss', { index });
    });

    state.grill.forEach((dish, index) => {
      if (!dish || dish.status === 'burnt') return;
      dish.age += dt;
      if (dish.status === 'cooking' && dish.age >= dish.duration) {
        dish.status = 'ready';
        emit('ready', { index });
      }
      if (dish.age >= dish.duration + dish.hold) {
        dish.status = 'burnt';
        state.combo = 0;
        emit('burn', { index });
      }
    });
    finish();
  }

  function reject(message, area, index) {
    state.warning = message;
    emit('reject', { message, area, index });
    return false;
  }

  function cook(value) {
    const recipe = typeof value === 'number' ? state.theme.menu[value] : value;
    if (!state.theme.menu.includes(recipe)) return false;
    const slot = state.grill.indexOf(null);
    if (slot < 0) return reject('Both burners are busy', 'grill', 0);
    const duration = RECIPES[recipe].time * [1, 0.82, 0.68][progress.upgrades.grill];
    const hold = RULES.baseBurnTime + progress.upgrades.warmer * 2;
    state.grill[slot] = { recipe, duration, hold, age: 0, status: 'cooking' };
    emit('cook', { index: slot });
    return true;
  }

  function plate(index) {
    const dish = state.grill[index];
    if (!dish) return false;
    if (dish.status === 'burnt') {
      state.grill[index] = null;
      emit('clear', { area: 'grill', index });
      return true;
    }
    if (dish.status !== 'ready') return reject('Still cooking', 'grill', index);
    const slot = state.pass.indexOf(null);
    if (slot < 0) return reject('Plating rack is full', 'pass', 0);
    state.pass[slot] = dish.recipe;
    state.grill[index] = null;
    emit('plate', { index: slot });
    return true;
  }

  function serve(index) {
    const guest = state.guests[index];
    if (!guest) return false;
    const plateIndex = state.pass.findIndex(recipe => recipe && guest.order.includes(recipe));
    if (plateIndex < 0) return reject('Plate a matching dish first', 'guests', index);
    const recipe = state.pass[plateIndex];
    state.pass[plateIndex] = null;
    guest.order.splice(guest.order.indexOf(recipe), 1);
    state.score += RECIPES[recipe].pay;
    if (guest.order.length) {
      emit('partial', { index, amount: RECIPES[recipe].pay });
      return true;
    }
    const quick = guest.remaining / guest.patience >= RULES.fastService;
    state.combo = quick ? state.combo + 1 : 0;
    state.bestCombo = Math.max(state.combo, state.bestCombo);
    state.lastService = state.elapsed;
    const tip = quick ? Math.min(RULES.maxComboTip, 4 * state.combo) : 0;
    state.score += tip;
    state.tips += tip;
    state.served++;
    state.guests[index] = null;
    emit('serve', { index, amount: RECIPES[recipe].pay, tip, combo: state.combo });
    finish();
    return true;
  }

  function upgrade(id) {
    if (!Object.hasOwn(UPGRADES, id) || !['title', 'victory', 'gameover'].includes(state.phase)) return false;
    const rank = progress.upgrades[id];
    const cost = UPGRADES[id].costs[rank];
    if (cost === undefined || progress.bank < cost) return false;
    progress.bank -= cost;
    progress.upgrades[id]++;
    save(progress);
    if (state.phase === 'title') reset();
    emit('upgrade');
    return true;
  }

  function action(input) {
    const { type, index, recipe, level, id } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'select': {
        if (state.phase !== 'title' || !Number.isInteger(level) || level < 0 || level > progress.unlocked) return false;
        selected = level;
        reset();
        return true;
      }
      case 'start':
      case 'restart':
        if (type === 'start' && state.phase !== 'title') return false;
        reset('playing');
        addGuest(1);
        return true;
      case 'title': reset(); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'victory' || selected >= STAGES.length - 1) return false;
        selected++;
        reset('playing');
        addGuest(1);
        return true;
      case 'upgrade': return upgrade(id);
      default:
        if (state.phase !== 'playing') return false;
    }
    if (type === 'cook') return cook(recipe ?? index);
    if (!Number.isInteger(index) || index < 0) return false;
    if (type === 'plate') return plate(index);
    if (type === 'serve') return serve(index);
    if (type === 'discard' && state.pass[index]) {
      state.pass[index] = null;
      state.combo = 0;
      emit('clear', { area: 'pass', index });
      return true;
    }
    return false;
  }

  reset();
  return { get state() { return state; }, progress, step, action };
}

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try { tests[name] = { pass: Boolean(test()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: String(error) }; }
  };
  const advance = (game, seconds) => {
    for (let frame = 0; frame < Math.ceil(seconds / RULES.maxFrame); frame++) game.step(RULES.maxFrame);
  };
  const cookPlate = (game, recipe) => {
    game.action({ type: 'cook', recipe });
    advance(game, RECIPES[recipe].time + 0.05);
    return game.action({ type: 'plate', index: 0 });
  };

  check('phase_and_ticks', 'Only active simulation frames advance the tick counter.', () => {
    const game = createGame();
    game.step(1);
    const ready = game.state.tick === 0;
    game.action('start'); game.step(0.016);
    game.action('pause'); game.step(1);
    const paused = game.state.tick === 1;
    game.action('resume'); game.step(0.016);
    return ready && paused && game.state.tick === 2;
  });
  check('cook_plate_serve', 'A cooked, plated steak completes its matching ticket and earns a tip.', () => {
    const game = createGame();
    game.action('start');
    return cookPlate(game, 'steak') && game.action({ type: 'serve', index: 1 }) &&
      game.state.served === 1 && game.state.combo === 1 && game.state.tips === 4;
  });
  check('multi_dish_matching', 'Each tap serves one matching plate and earns a tip on ticket completion.', () => {
    const game = createGame({ unlocked: 5 });
    game.action('start');
    cookPlate(game, 'rice'); cookPlate(game, 'skewer');
    const first = game.action({ type: 'serve', index: 1 });
    const remaining = game.state.guests[1]?.order.length;
    return first && remaining === 1 && game.action({ type: 'serve', index: 1 }) && game.state.served === 1;
  });
  check('burn_and_recover', 'Late food burns, and clearing the burner lets cooking resume.', () => {
    const game = createGame();
    game.action('start'); game.action({ type: 'cook', index: 0 });
    advance(game, 11);
    return game.state.grill[0].status === 'burnt' && game.action({ type: 'plate', index: 0 }) &&
      game.action({ type: 'cook', index: 1 });
  });
  check('patience_loss', 'Leaving three tickets unattended closes the first shift.', () => {
    const game = createGame();
    game.action('start'); advance(game, 60);
    return game.state.phase === 'gameover' && game.state.missed >= 3;
  });
  check('win_and_unlock', 'Winning banks earnings, unlocks the next stage and allows direct progression.', () => {
    let saves = 0;
    const game = createGame(undefined, undefined, () => saves++);
    const locked = !game.action({ type: 'select', level: 1 });
    game.action('start');
    for (const order of STAGES[0].orders) {
      const recipe = THEMES[0].menu[order[0]];
      while (!game.state.guests.some(Boolean)) game.step(RULES.maxFrame);
      cookPlate(game, recipe);
      game.action({ type: 'serve', index: game.state.guests.findIndex(Boolean) });
    }
    return locked && game.state.phase === 'victory' && game.progress.bank === game.state.score &&
      saves === 1 && game.action('next_level') && game.state.level === 1;
  });
  check('upgrade_effects', 'Purchased burners speed up cooking, and the upgraded rack holds more plates.', () => {
    const game = createGame({ bank: 300 });
    const boughtGrill = game.action({ type: 'upgrade', id: 'grill' });
    const boughtPass = game.action({ type: 'upgrade', id: 'pass' });
    game.action('start'); game.action({ type: 'cook', index: 0 });
    return boughtGrill && boughtPass && game.progress.bank === 100 && game.state.pass.length === 3 &&
      game.state.grill[0].duration < RECIPES.steak.time;
  });
  return tests;
}
