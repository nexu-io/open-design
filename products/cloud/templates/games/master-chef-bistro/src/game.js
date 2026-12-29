import { INGREDIENTS, LEVELS, MODES, RECIPES, STATIONS } from './config.js';

export const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const emptyStation = () => ({ status: 'idle', code: null, elapsed: 0 });

export function createGame() {
  const game = { phase: 'title', level: 0, mode: 'service', tick: 0, events: [] };
  const level = () => LEVELS[game.level];
  const mode = () => MODES[game.mode];

  function notify(kind, info = {}) {
    game.events.push({ kind, ...info });
  }

  function arrive() {
    const seat = game.guests.findIndex((guest, index) => !guest && index < level().seats);
    if (seat < 0 || game.arrived === level().orders.length) return false;
    const limit = level().patience * mode().patience;
    game.guests[seat] = { code: level().orders[game.arrived], left: limit, limit, portrait: game.arrived % 6 };
    game.arrived += 1;
    notify('arrive', { seat });
    return true;
  }

  function reset() {
    Object.assign(game, {
      time: 0, score: 0, served: 0, missed: 0, combo: 0, bestCombo: 0,
      maxMissed: 3 + mode().lives, burnWindow: level().burn * mode().burn,
      arrived: 0, untilArrival: level().gap, guests: [null, null, null],
      stations: { skillet: emptyStation(), oven: emptyStation() },
      prep: [], plate: null, events: [],
    });
  }

  function begin() {
    reset();
    game.phase = 'playing';
    for (let i = 0; i < level().open; i += 1) arrive();
    notify('start');
  }

  function finish() {
    const possible = level().orders.length - game.missed;
    if (game.served >= level().goal) game.phase = 'victory';
    else if (game.missed >= game.maxMissed || possible < level().goal) game.phase = 'gameover';
    else return;
    notify(game.phase === 'victory' ? 'win' : 'loss');
  }

  function step(dt) {
    if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    game.tick += 1;
    game.time += dt;
    for (const [station, slot] of Object.entries(game.stations)) {
      if (slot.status !== 'cooking' && slot.status !== 'ready') continue;
      slot.elapsed += dt;
      if (slot.status === 'cooking' && slot.elapsed >= RECIPES[slot.code].seconds) {
        slot.elapsed -= RECIPES[slot.code].seconds;
        slot.status = 'ready';
        notify('ready', { station });
      }
      if (slot.status === 'ready' && slot.elapsed >= game.burnWindow) {
        slot.status = 'burnt';
        game.combo = 0;
        notify('burn', { station });
      }
    }
    game.guests.forEach((guest, seat) => {
      if (!guest) return;
      guest.left -= dt;
      if (guest.left <= 0) {
        game.guests[seat] = null;
        game.missed += 1;
        game.combo = 0;
        notify('miss', { seat });
      }
    });
    finish();
    if (game.phase !== 'playing') return;
    game.untilArrival = Math.max(0, game.untilArrival - dt);
    if (game.untilArrival === 0 && arrive()) game.untilArrival = level().gap;
  }

  function useStation(station) {
    const slot = game.stations[station];
    if (slot.status === 'burnt') {
      game.stations[station] = emptyStation();
      notify('clear');
      return true;
    }
    if (slot.status === 'ready') {
      if (game.plate) return reject('Serve or clear the plated dish first.');
      game.plate = slot.code;
      game.stations[station] = emptyStation();
      notify('plate', { station });
      return true;
    }
    if (slot.status === 'cooking') return reject('Give that dish a little more time.');
    if (!game.prep.length) return reject('Tap ingredients from an order first.');
    const code = Object.keys(RECIPES).find(id => {
      const { items } = RECIPES[id];
      return items.length === game.prep.length && items.every(item => game.prep.includes(item));
    });
    if (!code) return reject('Match the ingredients shown on the order.');
    const recipe = RECIPES[code];
    if (recipe.station !== station) return reject(`Use the ${STATIONS[recipe.station].toLowerCase()} for ${recipe.name}.`);
    Object.assign(slot, { status: 'cooking', code, elapsed: 0 });
    game.prep = [];
    notify('cook', { station });
    return true;
  }

  function deliver(seat) {
    const guest = game.guests[seat];
    if (!guest) return false;
    if (!game.plate) return reject('Tap a ready station to plate the dish first.');
    if (guest.code !== game.plate) return reject('That guest ordered a different dish.');
    game.combo += 1;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    const points = 100 + Math.round(guest.left / guest.limit * 50) + Math.min(5, game.combo - 1) * 15;
    game.score += points;
    game.served += 1;
    game.plate = null;
    game.guests[seat] = null;
    notify('serve', { seat, points, combo: game.combo });
    finish();
    return true;
  }

  function reject(message) {
    notify('error', { message });
    return false;
  }

  function sendAction(action) {
    const { type, ingredient, station, seat, level: stage, mode: style } =
      typeof action === 'string' ? { type: action } : action || {};
    if (type === 'start' && game.phase === 'title') {
      if (Number.isInteger(stage) && stage >= 1 && stage <= LEVELS.length) game.level = stage - 1;
      if (Object.hasOwn(MODES, style)) game.mode = style;
      begin();
    } else if (type === 'restart') begin();
    else if (type === 'menu') {
      game.phase = 'title';
      reset();
    } else if (type === 'pause' && game.phase === 'playing') game.phase = 'paused';
    else if (type === 'resume' && game.phase === 'paused') game.phase = 'playing';
    else if (type === 'next_level' && game.phase === 'victory' && game.level + 1 < LEVELS.length) {
      game.level += 1;
      begin();
    } else if (game.phase !== 'playing') return false;
    else if (type === 'ingredient' && Object.hasOwn(INGREDIENTS, ingredient)) {
      const index = game.prep.indexOf(ingredient);
      if (index < 0) game.prep.push(ingredient);
      else game.prep.splice(index, 1);
      notify('prep', { ingredient });
    } else if (type === 'station' && Object.hasOwn(STATIONS, station)) return useStation(station);
    else if (type === 'serve' && Number.isInteger(seat)) return deliver(seat);
    else if (type === 'clear' && (game.prep.length || game.plate)) {
      if (game.prep.length) game.prep = [];
      else game.plate = null;
      notify('clear');
    } else return false;
    return true;
  }

  reset();
  return { game, step, sendAction };
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      const session = createGame();
      results[name] = { pass: Boolean(test(session)), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  const prep = (session, code = 'a') => {
    for (const ingredient of RECIPES[code].items) session.sendAction({ type: 'ingredient', ingredient });
  };
  const station = (session, id = 'skillet') => session.sendAction({ type: 'station', station: id });
  const serve = (session, seat = 0) => session.sendAction({ type: 'serve', seat });
  check('shiftLifecycle', 'Start, pause, resume and restart preserve the simulation tick.', s => {
    const { game, sendAction, step } = s;
    if (game.phase !== 'title') return false;
    sendAction('start'); step(0.1); sendAction('pause'); step(1);
    if (game.tick !== 1 || game.time !== 0.1 || game.phase !== 'paused') return false;
    sendAction('resume'); step(0.1); sendAction('restart');
    return game.phase === 'playing' && game.tick === 2 && game.time === 0 && game.guests[0]?.code === 'a';
  });
  check('recipeValidation', 'The wrong station preserves prep and the correct station consumes it.', s => {
    s.sendAction('start'); prep(s);
    return !station(s, 'oven') && s.game.prep.length === 2 && station(s) &&
      s.game.prep.length === 0 && s.game.stations.skillet.status === 'cooking';
  });
  check('plateAndServe', 'A cooked dish can be plated and earns points when delivered.', s => {
    s.sendAction('start'); prep(s); station(s); s.step(2);
    return station(s) && serve(s) && s.game.served === 1 && s.game.score > 100 && s.game.plate === null;
  });
  check('wrongOrder', 'Mismatched delivery leaves the plate and order intact.', s => {
    s.sendAction({ type: 'start', level: 2 }); prep(s, 'b'); station(s, 'oven'); s.step(3);
    return station(s, 'oven') && !serve(s) && s.game.plate === 'b' && s.game.guests[0]?.code === 'a';
  });
  check('burnAndRecover', 'An unattended dish burns and the station can be cleared.', s => {
    s.sendAction('start'); prep(s); station(s); s.step(RECIPES.a.seconds + s.game.burnWindow + 1);
    return s.game.stations.skillet.status === 'burnt' && station(s) && s.game.stations.skillet.status === 'idle';
  });
  check('winAndAdvance', 'Serving the quota wins the shift and unlocks the next action.', s => {
    s.sendAction('start');
    for (const code of 'aab') {
      prep(s, code); station(s, RECIPES[code].station); s.step(3);
      station(s, RECIPES[code].station);
      if (!serve(s)) return false;
      s.step(3);
    }
    return s.game.phase === 'victory' && s.sendAction('next_level') && s.game.level === 1 && s.game.served === 0;
  });
  check('patienceAndLoss', 'Expired orders can make the quota unreachable and end the shift.', s => {
    s.sendAction('start'); s.step(33); s.step(33);
    return s.game.phase === 'gameover' && s.game.missed === 2 && s.game.combo === 0;
  });
  return results;
}
