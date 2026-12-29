import { ATTRIBUTES, CHILDHOOD, EVENTS, RULES, STAGES, TALENTS } from './config.js';

export function createGame(random = Math.random) {
  let state;

  function reset(level = 0, phase = 'title') {
    state = {
      phase, step: 'talents', level, tick: 0, age: STAGES[level].start,
      year: 0, score: 0, combo: 0, points: RULES.points, rerolls: RULES.rerolls,
      offers: [], chosen: [], allocation: ATTRIBUTES.map(() => 0), stats: ATTRIBUTES.map(() => 0),
      history: [], deck: [],
    };
  }

  function sample(values, count) {
    const pool = values.slice();
    return Array.from({ length: count }, () => pool.splice(Math.floor(random() * pool.length), 1)[0]);
  }

  function draw() {
    if (state.offers.length && !state.rerolls) return false;
    const pool = TALENTS.map((_, index) => index).filter(index => !state.offers.includes(index));
    if (state.offers.length) state.rerolls--;
    state.offers = sample(pool, RULES.offers);
    state.chosen = [];
    return true;
  }

  function choose(index) {
    if (!state.offers.includes(index)) return false;
    if (state.chosen.includes(index)) state.chosen = state.chosen.filter(item => item !== index);
    else if (state.chosen.length < RULES.picks) state.chosen.push(index);
    else return false;
    return true;
  }

  function allocate(index, amount) {
    if (!Number.isInteger(index) || index < 0 || index >= ATTRIBUTES.length || ![1, -1].includes(amount)) return false;
    const value = state.allocation[index] + amount;
    if (value < 0 || value > RULES.statCap || state.points < amount) return false;
    state.allocation[index] = value;
    state.points -= amount;
    return true;
  }

  function beginLife() {
    if (state.points) return false;
    state.stats = state.allocation.slice();
    for (const index of state.chosen) {
      const [, , attribute, bonus] = TALENTS[index];
      state.stats[attribute] += bonus;
    }
    state.step = 'life';
    return true;
  }

  function recordYear() {
    const stage = STAGES[state.level];
    const age = ++state.age;
    const year = ++state.year;
    let event;
    if (year === Math.ceil(stage.years / 2)) {
      const good = state.stats[stage.focus] >= stage.gate;
      event = { title: 'A turning point', story: stage.event, stat: stage.focus, good, special: true, points: good ? 16 : 5 };
    } else if (age <= CHILDHOOD.length) {
      const [title, story] = CHILDHOOD[age - 1];
      event = { title, story, good: true, points: 5 };
    } else {
      if (!state.deck.length) state.deck = sample(EVENTS, EVENTS.length);
      const { stat, title, good: success, bad } = state.deck.pop();
      const good = state.stats[stat] + Math.floor(random() * 4) >= 5 + Math.floor(state.level / 3);
      event = { title, story: good ? success : bad, stat, good, points: good ? 7 : 4 };
    }
    state.combo = event.good ? state.combo + 1 : 0;
    event.points += Math.min(3, Math.floor(state.combo / 3));
    state.score += event.points;
    // Regular growth makes focused builds stronger while surprises can train weak stats.
    if (event.stat !== undefined && (event.good || year % 3 === 0)) {
      state.stats[event.stat]++;
      event.growth = event.stat;
    }
    state.history.unshift({ age, ...event });
    if (year === stage.years) state.phase = state.score >= stage.target ? 'victory' : 'gameover';
    return true;
  }

  function dispatch(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action) return false;
    const { type, index, amount } = action;
    const { phase, step, level } = state;
    switch (type) {
      case 'title': reset(level); return true;
      case 'select_level':
        if (phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
        reset(index); return true;
      case 'start':
        if (phase !== 'title') return false;
        reset(level, 'playing'); return true;
      case 'restart': reset(level, 'playing'); return true;
      case 'next_level':
        if (phase !== 'victory' || level + 1 >= STAGES.length) return false;
        reset(level + 1, 'playing'); return true;
      case 'pause':
        if (phase !== 'playing') return false;
        state.phase = 'paused'; return true;
      case 'resume':
        if (phase !== 'paused') return false;
        state.phase = 'playing'; return true;
    }
    if (phase !== 'playing') return false;
    switch (type) {
      case 'draw': return step === 'talents' && draw();
      case 'choose_talent': return step === 'talents' && choose(index);
      case 'lock_talents':
        if (step !== 'talents' || state.chosen.length !== RULES.picks) return false;
        state.step = 'attributes'; return true;
      case 'allocate': return step === 'attributes' && allocate(index, amount);
      case 'auto_allocate':
        if (step !== 'attributes' || !state.points) return false;
        for (const offset of [0, 1, 2, 3]) {
          const attribute = (STAGES[level].focus + offset) % ATTRIBUTES.length;
          const added = Math.min(state.points, (offset === 0 ? RULES.statCap : 2) - state.allocation[attribute]);
          if (added > 0) {
            state.allocation[attribute] += added;
            state.points -= added;
          }
        }
        for (let attribute = 0; attribute < ATTRIBUTES.length && state.points; attribute++) {
          while (allocate(attribute, 1)) { /* Spend remaining points after manual assignments. */ }
        }
        return true;
      case 'begin_life': return step === 'attributes' && beginLife();
      case 'advance': return step === 'life' && recordYear();
      default: return false;
    }
  }

  reset();
  return {
    get state() { return state; },
    dispatch,
    update() { if (state.phase === 'playing') state.tick++; },
    getState() {
      const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[state.phase] ?? state.phase;
      return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
        phase, result: phase === 'win' || phase === 'loss' ? phase : null };
    },
    getStats() {
      const { score, level, tick, age, year, combo, points, history, stats } = state;
      const [charm, intelligence, physique, wealth] = stats;
      return { score, level: level + 1, tick, age, year, combo, points, events: history.length,
        charm, intelligence, physique, wealth };
    },
  };
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const fresh = () => createGame(() => 0);
  const prepare = (game, level = 0, strong = true) => {
    game.dispatch({ type: 'select_level', index: level });
    game.dispatch('start');
    game.dispatch('draw');
    for (const index of game.state.offers.slice(0, RULES.picks)) game.dispatch({ type: 'choose_talent', index });
    game.dispatch('lock_talents');
    if (!strong) game.dispatch({ type: 'allocate', index: 2, amount: 1 });
    if (strong) game.dispatch('auto_allocate');
    else {
      for (const [index, value] of [[2, 4], [3, 7]]) {
        for (let point = 0; point < value; point++) game.dispatch({ type: 'allocate', index, amount: 1 });
      }
    }
    return game.dispatch('begin_life');
  };
  check('bridge_state', 'Ready maps to a connected player and a null result.', () => {
    const state = fresh().getState();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
  });
  check('unique_talents', 'Draws come without replacement and rerolls have a limit.', () => {
    const game = fresh();
    game.dispatch('start');
    game.dispatch('draw');
    const first = game.state.offers.slice();
    const freshOffers = game.dispatch('draw') && game.state.offers.every(index => !first.includes(index));
    return freshOffers && new Set(first).size === RULES.offers && game.dispatch('draw') && !game.dispatch('draw');
  });
  check('point_budget', 'Allocation is bounded and talent bonuses carry into the run.', () => {
    const game = fresh();
    return prepare(game) && game.state.points === 0 && game.state.stats[0] === RULES.statCap + 3 &&
      game.state.allocation.reduce((sum, value) => sum + value, 0) === RULES.points;
  });
  check('live_tick', 'Only the running simulation advances time.', () => {
    const game = fresh();
    game.dispatch('start');
    game.update();
    const same = game.getStats().tick === 1 && game.getStats().tick === 1;
    game.dispatch('pause');
    game.update();
    const paused = game.getState().phase === 'paused' && game.getStats().tick === 1;
    game.dispatch('resume');
    game.update();
    return same && paused && game.getStats().tick === 2;
  });
  check('victory_progression', 'A focused run finishes every year and can advance to the next stage.', () => {
    const game = fresh();
    prepare(game);
    for (let year = 0; year < STAGES[0].years; year++) game.dispatch('advance');
    return game.getState().result === 'win' && game.state.history.length === STAGES[0].years &&
      game.dispatch('next_level') && game.getStats().level === 2 && game.getStats().tick === 0;
  });
  check('loss_and_restart', 'A missed target closes the run and restart clears it.', () => {
    const game = fresh();
    prepare(game, STAGES.length - 1, false);
    for (let year = 0; year < STAGES.at(-1).years; year++) game.dispatch('advance');
    return game.getState().result === 'loss' && !game.dispatch('advance') && game.dispatch('restart') &&
      game.state.history.length === 0 && game.state.step === 'talents';
  });
  return results;
}
