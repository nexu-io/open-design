import { LEVELS, RECIPES, UPGRADES, MAX_UPGRADE, MODES } from './config.js';

const STARTING_CASH = 18;
const MAX_MISSES = 3;
const SEATS = 3;

export function createGame(saved = {}) {
  const bounded = (value, max) => Number.isInteger(value) ? Math.min(max, Math.max(0, value)) : 0;
  const profile = {
    unlocked: bounded(saved?.unlocked, LEVELS.length - 1),
    best: bounded(saved?.best, Number.MAX_SAFE_INTEGER),
    coins: bounded(saved?.coins, Number.MAX_SAFE_INTEGER),
    upgrades: UPGRADES.map((_, i) => bounded(saved?.upgrades?.[i], MAX_UPGRADE)),
  };
  let level = profile.unlocked;
  let mode = 'cozy';
  let phase = 'ready';
  let shift;
  let events = [];

  function resetShift() {
    shift = {
      time: LEVELS[level].limit, arrivals: 0, nextGuest: 0, served: 0,
      missed: 0, combo: 0, score: 0, coins: profile.coins + STARTING_CASH, earned: 0,
      upgrades: [...profile.upgrades], seats: Array(SEATS).fill(null),
      stations: RECIPES.map(() => ({ status: 'idle', left: 0, duration: 0 })),
    };
    events = [];
  }

  function spawn() {
    const stage = LEVELS[level];
    const seat = shift.seats.indexOf(null);
    if (seat < 0 || shift.arrivals === stage.tickets.length) return;
    const serial = shift.arrivals++;
    const patience = stage.patience * MODES[mode].patience + shift.upgrades[1] * 3;
    shift.seats[seat] = { serial, recipe: stage.tickets[serial], patience, left: patience };
    shift.nextGuest = stage.interval * MODES[mode].pace;
    events.push({ type: 'guest', seat });
  }

  function start() {
    resetShift();
    phase = 'playing';
    spawn();
    events.push({ type: 'start' });
    return true;
  }

  function finish(won) {
    phase = won ? 'win' : 'loss';
    if (won) {
      profile.coins = Math.max(0, shift.coins - STARTING_CASH);
      profile.best = Math.max(profile.best, shift.score);
      profile.upgrades = [...shift.upgrades];
      profile.unlocked = Math.max(profile.unlocked, Math.min(level + 1, LEVELS.length - 1));
    }
    events.push({ type: phase });
  }

  function serve(seat) {
    const guest = shift.seats[seat];
    if (!guest) return false;
    const station = shift.stations[guest.recipe];
    if (station.status !== 'ready') {
      events.push({ type: 'hint', seat, recipe: guest.recipe, cooking: station.status === 'cooking' });
      return false;
    }
    station.status = 'idle';
    shift.seats[seat] = null;
    shift.served++;
    shift.combo++;
    const tip = (guest.left / guest.patience >= .55 ? 3 : 0) + MODES[mode].tip;
    const coins = RECIPES[guest.recipe].price + tip;
    const points = coins * 10 + Math.min(shift.combo - 1, 5) * 25;
    shift.coins += coins;
    shift.earned += coins;
    shift.score += points;
    events.push({ type: 'serve', seat, recipe: guest.recipe, coins, points, combo: shift.combo });
    if (shift.served >= LEVELS[level].goal) finish(true);
    return true;
  }

  function cook(recipe) {
    const station = shift.stations[recipe];
    if (!station || recipe >= LEVELS[level].menuSize || station.status !== 'idle') return false;
    station.status = 'cooking';
    station.duration = RECIPES[recipe].time * .8 ** shift.upgrades[0];
    station.left = station.duration;
    events.push({ type: 'cook', recipe });
    return true;
  }

  function buy(upgrade) {
    const tier = shift.upgrades[upgrade];
    if (tier === undefined || tier >= MAX_UPGRADE) return false;
    const cost = UPGRADES[upgrade].cost * (tier + 1);
    if (shift.coins < cost) {
      events.push({ type: 'broke', cost, upgrade });
      return false;
    }
    shift.coins -= cost;
    shift.upgrades[upgrade]++;
    if (upgrade === 1) {
      for (const guest of shift.seats) {
        if (guest) {
          guest.patience += 3;
          guest.left += 3;
        }
      }
    }
    events.push({ type: 'upgrade', upgrade });
    return true;
  }

  function update(dt) {
    if (phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    shift.time = Math.max(0, shift.time - dt);
    shift.nextGuest -= dt;
    shift.stations.forEach((station, recipe) => {
      if (station.status === 'idle') return;
      station.left -= dt;
      if (station.left > 0) return;
      if (station.status === 'cooking') {
        station.status = 'ready';
        station.duration = RECIPES[recipe].hold;
        station.left = station.duration;
        events.push({ type: 'ready', recipe });
      } else {
        station.status = 'idle';
        events.push({ type: 'stale', recipe });
      }
    });
    shift.seats.forEach((guest, seat) => {
      if (!guest) return;
      guest.left -= dt;
      if (guest.left > 0) return;
      shift.seats[seat] = null;
      shift.missed++;
      shift.combo = 0;
      events.push({ type: 'miss', seat });
    });
    if (shift.time === 0 || shift.missed >= MAX_MISSES) finish(false);
    else if (shift.nextGuest <= 0) spawn();
  }

  function act(type, index) {
    if (type === 'menu') {
      phase = 'ready';
      resetShift();
      return true;
    }
    if (phase === 'ready' && type === 'select_level' && Number.isInteger(index) && index >= 0 && index <= profile.unlocked) {
      level = index;
      resetShift();
      return true;
    }
    if (phase === 'ready' && type === 'select_mode' && Object.hasOwn(MODES, index)) {
      mode = index;
      return true;
    }
    if (type === 'restart' || (type === 'start' && phase === 'ready')) return start();
    if (type === 'next_level' && phase === 'win' && level < LEVELS.length - 1) {
      level++;
      return start();
    }
    if (type === 'pause' && phase === 'playing') {
      phase = 'paused';
      return true;
    }
    if (type === 'resume' && phase === 'paused') {
      phase = 'playing';
      return true;
    }
    if (phase !== 'playing' || !Number.isInteger(index)) return false;
    if (type === 'cook') return cook(index);
    if (type === 'serve') return serve(index);
    if (type === 'upgrade') return buy(index);
    return false;
  }

  resetShift();
  return {
    act, update,
    get phase() { return phase; },
    get level() { return level; },
    get mode() { return mode; },
    get shift() { return shift; },
    get profile() { return { ...profile, upgrades: [...profile.upgrades] }; },
    drain() {
      const pending = events;
      events = [];
      return pending;
    },
  };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }

  const advance = (game, seconds) => {
    for (let steps = Math.round(seconds * 20); steps > 0; steps--) game.update(.05);
  };

  check('handcraftedStages', 'Every shift has an open recipe roster, two spare tickets and time to serve.', () =>
    LEVELS.length === 10 && LEVELS.every(stage => stage.tickets.length === stage.goal + 2 &&
      stage.tickets.every(recipe => recipe >= 0 && recipe < stage.menuSize) &&
      stage.tickets[0] < stage.menuSize && stage.interval * (stage.goal - 1) + 5 < stage.limit));

  check('cookAndServe', 'Ready food clears the matching ticket and pays coins and points once.', () => {
    const game = createGame();
    game.act('start');
    const premature = game.act('serve', 0);
    const started = game.act('cook', 0);
    advance(game, 2.7);
    return !premature && started && game.act('serve', 0) && !game.act('serve', 0) &&
      game.shift.served === 1 && game.shift.coins > STARTING_CASH && game.shift.score > 0;
  });

  check('pauseAndRestart', 'Pause freezes clocks and food, resume continues, restart clears the shift.', () => {
    const game = createGame();
    game.act('start');
    game.act('cook', 0);
    game.act('pause');
    advance(game, 5);
    const frozen = game.phase === 'paused' && game.shift.time === LEVELS[0].limit &&
      game.shift.stations[0].left === RECIPES[0].time && !game.act('serve', 0);
    game.act('resume');
    advance(game, .5);
    const running = game.shift.time < LEVELS[0].limit;
    game.act('restart');
    return frozen && running && game.shift.time === LEVELS[0].limit && game.shift.stations[0].status === 'idle';
  });

  check('upgradeEffects', 'Buying a tier spends coins and changes the corresponding station or guest.', () => {
    const game = createGame({ coins: 60 });
    game.act('start');
    const patience = game.shift.seats[0].left;
    return game.act('upgrade', 0) && game.act('upgrade', 1) && game.act('cook', 0) &&
      game.shift.coins === 16 && game.shift.stations[0].duration < RECIPES[0].time &&
      game.shift.seats[0].left === patience + 3;
  });

  check('spoiledFood', 'A dish left too long cools and frees its station for another batch.', () => {
    const game = createGame();
    game.act('start');
    game.act('cook', 0);
    advance(game, 15);
    return game.shift.stations[0].status === 'idle' && game.drain().some(event => event.type === 'stale');
  });

  check('shiftLoss', 'Three missed guests end the shift and leave the next stage locked.', () => {
    const game = createGame();
    game.act('start');
    advance(game, 40);
    return game.phase === 'loss' && game.shift.missed === 3 && !game.act('next_level') && game.profile.unlocked === 0;
  });

  check('shiftWin', 'Serving the quota wins, banks coins, and opens the next recipe and shift.', () => {
    const game = createGame();
    game.act('start');
    for (let step = 0; step < 960 && game.phase === 'playing'; step++) {
      if (game.shift.seats[0]) {
        game.act('cook', 0);
        if (game.shift.stations[0].status === 'ready') game.act('serve', 0);
      }
      game.update(.05);
    }
    return game.phase === 'win' && game.profile.coins > 0 && game.profile.unlocked === 1 &&
      game.act('next_level') && game.level === 1 && game.act('cook', 1);
  });

  return checks;
}
