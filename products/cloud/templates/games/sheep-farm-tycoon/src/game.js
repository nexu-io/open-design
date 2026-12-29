import { FARM, LEVELS } from './config.js';

export function createGame() {
  let state = makeState(0, 'ready');
  let event = null;

  function makeState(index, phase) {
    const level = LEVELS[index];
    return {
      index, phase, remaining: level.seconds, tick: 0, score: 0,
      sheep: Array.from({ length: level.sheep }, () => 0),
      coins: level.coins, wool: level.wool, cloth: 0, barn: level.barn, loom: level.loom,
      streak: 0, streakTime: 0,
    };
  }

  function inventory() {
    return {
      ready: state.sheep.filter(time => time <= 0).length,
      capacity: FARM.baseCapacity + (state.barn - 1) * FARM.capacityPerBarn,
      breedPrice: FARM.breedCost + (state.sheep.length - LEVELS[state.index].sheep) * 3,
      barnPrice: FARM.barnCost * state.barn,
      loomPrice: FARM.loomCost * state.loom,
      yield: Math.min(state.loom, Math.floor(state.wool / FARM.woolPerCloth)),
      sale: state.cloth * (FARM.baseSale + (state.loom - 1) * 2),
    };
  }

  function advance(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.remaining = Math.max(0, state.remaining - dt);
    state.streakTime = Math.max(0, state.streakTime - dt);
    if (!state.streakTime) state.streak = 0;
    state.sheep = state.sheep.map(time => Math.max(0, time - dt));
    if (!state.remaining) {
      state.phase = 'loss';
      event = { kind: 'loss' };
    }
  }

  function action(name, levelIndex) {
    event = null;
    if (name === 'select' && state.phase === 'ready' && Number.isInteger(levelIndex) && LEVELS[levelIndex]) {
      state = makeState(levelIndex, 'ready');
      return true;
    }
    if ((name === 'start' && state.phase === 'ready') || name === 'restart') {
      state = makeState(state.index, 'playing');
      event = { kind: 'start' };
      return true;
    }
    if (name === 'home') {
      state = makeState(state.index, 'ready');
      return true;
    }
    if (name === 'next_level' && state.phase === 'win' && LEVELS[state.index + 1]) {
      state = makeState(state.index + 1, 'playing');
      event = { kind: 'start' };
      return true;
    }
    if (name === 'pause' && state.phase === 'playing') {
      state.phase = 'paused';
      return true;
    }
    if (name === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
      return true;
    }
    if (state.phase !== 'playing') return false;

    const stock = inventory();
    switch (name) {
      case 'breed':
        if (state.sheep.length >= stock.capacity) return reject('Expand the barn for more space', 'barn');
        if (state.coins < stock.breedPrice) return reject('Sell cloth to earn more coins', 'barn');
        state.coins -= stock.breedPrice;
        state.sheep.push(FARM.firstFleece);
        event = { kind: name, at: 'flock', text: '+1 lamb' };
        break;
      case 'shear':
        if (!stock.ready) return reject('Fleece is still growing', 'flock');
        state.sheep = state.sheep.map(time => time > 0 ? time : FARM.regrowSeconds);
        state.wool += stock.ready;
        event = { kind: name, at: 'flock', text: '+' + stock.ready + ' wool' };
        break;
      case 'weave':
        if (!stock.yield) return reject('Shear sheep to collect wool', 'loom');
        state.wool -= stock.yield * FARM.woolPerCloth;
        state.cloth += stock.yield;
        event = { kind: name, at: 'loom', text: '+' + stock.yield + ' cloth' };
        break;
      case 'sell': {
        if (!stock.sale) return reject('Weave cloth for the market', 'market');
        state.streak = Math.min(FARM.maxStreak, state.streak + 1);
        state.streakTime = FARM.streakSeconds;
        const earned = stock.sale + (state.streak - 1) * FARM.saleBonus;
        state.coins += earned;
        state.score += earned;
        state.cloth = 0;
        event = { kind: name, at: 'market', text: '+' + earned + ' coins', streak: state.streak };
        if (state.score >= LEVELS[state.index].goal) state.phase = 'win';
        break;
      }
      case 'upgrade_barn':
      case 'upgrade_loom': {
        const site = name === 'upgrade_barn' ? 'barn' : 'loom';
        const price = stock[site + 'Price'];
        if (state[site] >= FARM.maxUpgrade) return reject('Fully upgraded', site);
        if (state.coins < price) return reject('Sell cloth to fund the upgrade', site);
        state.coins -= price;
        state[site]++;
        event = { kind: 'upgrade', at: site, text: 'Level ' + state[site] };
        break;
      }
      default:
        return false;
    }
    return true;
  }

  function reject(text, at) {
    event = { kind: 'hint', text, at };
    return false;
  }

  return {
    get state() { return state; },
    get stock() { return inventory(); },
    takeEvent() { const latest = event; event = null; return latest; },
    advance, action,
  };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try { checks[name] = { pass: !!verify(), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  }
  check('stage selection', 'The selected stage loads with its own flock, time and score target.', () => {
    const farm = createGame();
    return farm.action('select', 9) && farm.action('start') && farm.state.index === 9 &&
      farm.state.sheep.length === 8 && farm.state.remaining === LEVELS[9].seconds;
  });
  check('flock and fleece', 'Breeding pays the listed price, and shorn sheep regrow fleece.', () => {
    const farm = createGame();
    farm.action('start');
    const price = farm.stock.breedPrice;
    farm.action('breed');
    farm.action('shear');
    farm.advance(FARM.regrowSeconds);
    return farm.state.coins === LEVELS[0].coins - price && farm.state.wool === 3 && farm.stock.ready === 4;
  });
  check('workshop and market', 'The workshop consumes wool and the market credits both revenue and cash.', () => {
    const farm = createGame();
    farm.action('start');
    farm.action('shear');
    farm.action('weave');
    farm.action('sell');
    return farm.state.wool === 1 && farm.state.cloth === 0 && farm.state.score === FARM.baseSale &&
      farm.state.coins === LEVELS[0].coins + FARM.baseSale;
  });
  check('facility upgrades', 'The barn adds stalls and the loom increases production per tap.', () => {
    const farm = createGame();
    farm.action('select', 9);
    farm.action('start');
    const capacity = farm.stock.capacity;
    farm.action('shear');
    farm.action('weave');
    farm.action('weave');
    farm.action('sell');
    const barn = farm.action('upgrade_barn');
    const loom = farm.action('upgrade_loom');
    return barn && loom && farm.stock.capacity === capacity + FARM.capacityPerBarn && farm.state.loom === 4;
  });
  check('pause and timeout', 'Paused time stays fixed and the running clock can end the round.', () => {
    const farm = createGame();
    farm.action('start');
    farm.advance(1);
    farm.action('pause');
    farm.advance(100);
    const frozen = farm.state.tick === 1 && farm.state.remaining === LEVELS[0].seconds - 1;
    farm.action('resume');
    farm.advance(100);
    return frozen && farm.state.phase === 'loss' && farm.state.tick === 2;
  });
  check('victory and replay', 'Meeting the goal wins, advances the stage, and permits a clean restart.', () => {
    const farm = createGame();
    farm.action('start');
    for (let round = 0; round < 4; round++) {
      farm.action('shear');
      farm.action('weave');
      farm.action('sell');
      farm.advance(FARM.regrowSeconds);
    }
    const won = farm.state.phase === 'win' && farm.action('next_level') && farm.state.index === 1;
    farm.advance(1);
    farm.action('restart');
    return won && farm.state.tick === 0 && farm.state.score === 0 && farm.state.phase === 'playing';
  });
  return checks;
}
