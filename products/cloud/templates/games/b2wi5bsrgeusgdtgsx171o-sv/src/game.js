import { FUSES, HIT_GRACE, INTRO_TIME, LEVELS, RELAYS } from './config.js';

export function createGame() {
  const state = {
    phase: 'title', stage: 0, best: 0, tick: 0, score: 0, step: 0,
    combo: 0, fuses: FUSES, timer: INTRO_TIME, cooldown: INTRO_TIME, lastRelay: -1,
  };
  const events = [];
  const level = () => LEVELS[state.stage];
  const target = () => level().route[state.step] ?? -1;

  function select(stage) {
    if (state.phase !== 'title' || !Number.isInteger(stage) || !LEVELS[stage]) return false;
    state.stage = stage;
    return true;
  }

  function start(stage = state.stage) {
    if (!Number.isInteger(stage) || !LEVELS[stage]) return false;
    Object.assign(state, {
      phase: 'playing', stage, score: 0, step: 0, combo: 0, fuses: FUSES,
      timer: LEVELS[stage].time, cooldown: INTRO_TIME, lastRelay: -1,
    });
    events.length = 0;
    events.push({ type: 'start' });
    return true;
  }

  function miss(reason, relay = target()) {
    state.fuses -= 1;
    state.combo = 0;
    state.timer = level().time;
    state.cooldown = HIT_GRACE;
    events.push({ type: 'miss', relay, reason });
    if (state.fuses === 0) {
      state.phase = 'gameover';
      events.push({ type: 'loss' });
    }
  }

  function tap(relay) {
    if (state.phase !== 'playing' || state.cooldown > 0 || !Number.isInteger(relay) || !RELAYS[relay]) return false;
    if (relay !== target()) {
      miss('WRONG RELAY', relay);
      return true;
    }
    const quick = state.timer >= level().time * 0.62;
    state.combo += 1;
    const points = 100 + Math.min(state.combo - 1, 10) * 20 + (quick ? 40 : 0);
    state.score += points;
    state.best = Math.max(state.best, state.score);
    state.step += 1;
    state.lastRelay = relay;
    state.timer = level().time;
    state.cooldown = HIT_GRACE;
    events.push({ type: 'hit', relay, points, combo: state.combo, quick });
    if (target() === -1) {
      state.phase = 'victory';
      events.push({ type: 'win' });
    }
    return true;
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    const delay = Math.min(state.cooldown, dt);
    state.cooldown = Math.max(0, state.cooldown - dt);
    state.timer = Math.max(0, state.timer - (dt - delay));
    if (state.timer <= 0) miss('DISCHARGED');
  }

  function action(input) {
    const type = typeof input === 'string' ? input : input?.type;
    switch (type) {
      case 'start':
        return state.phase === 'title' && start(input?.level === undefined ? state.stage : input.level - 1);
      case 'restart':
        return start();
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        return state.phase === 'victory' && start(state.stage + 1);
      case 'title':
        state.phase = 'title';
        state.lastRelay = -1;
        events.length = 0;
        return true;
      case 'select':
        return select(input.stage);
      case 'tap':
      case 'hit':
        return tap(input.relay ?? target());
      default:
        return false;
    }
  }

  return { state, level, target, update, action, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const fresh = () => {
    const game = createGame();
    game.action('start');
    game.update(INTRO_TIME);
    return game;
  };
  const check = (detail, verify) => {
    try { return { pass: Boolean(verify()), detail }; }
    catch (error) { return { pass: false, detail: error.message }; }
  };
  return {
    circuits: check('Ten valid circuits with increasingly short timers.', () =>
      LEVELS.length === 10 && LEVELS.every(({ route, time }, i) =>
        route.length >= 8 && route.every(relay => RELAYS[relay]) && (!i || time < LEVELS[i - 1].time))),
    start: check('The title is idle and the chosen circuit starts with full fuses.', () => {
      const game = createGame();
      game.update(1);
      return game.state.tick === 0 && game.action({ type: 'select', stage: 4 }) &&
        game.action('start') && game.state.stage === 4 && game.state.fuses === FUSES && game.state.step === 0;
    }),
    score: check('Two correct hits advance the route and award a combo bonus.', () => {
      const game = fresh();
      game.action('tap');
      game.update(HIT_GRACE);
      game.action('tap');
      return game.state.score === 300 && game.state.combo === 2 && game.state.step === 2;
    }),
    timeout: check('An expired relay consumes a fuse and reopens the same relay.', () => {
      const game = fresh();
      game.update(game.level().time);
      return game.state.fuses === FUSES - 1 && game.state.step === 0 && game.drain().at(-1).reason === 'DISCHARGED';
    }),
    pause: check('Paused time and ticks are frozen until play resumes.', () => {
      const game = fresh();
      const { tick, timer } = game.state;
      game.action('pause');
      game.update(0.5);
      return game.state.tick === tick && game.state.timer === timer && !game.action('tap') &&
        game.action('resume') && game.state.phase === 'playing';
    }),
    loss: check('Wrong relays burn fuses, and restart clears the run.', () => {
      const game = fresh();
      for (let i = 0; i < FUSES; i += 1) {
        game.action({ type: 'tap', relay: (game.target() + 1) % RELAYS.length });
        game.update(HIT_GRACE);
      }
      return game.state.phase === 'gameover' && game.action('restart') &&
        game.state.fuses === FUSES && game.state.score === 0;
    }),
    win: check('Closing the route wins and opens the next circuit.', () => {
      const game = fresh();
      for (const relay of game.level().route) {
        game.action({ type: 'tap', relay });
        game.update(HIT_GRACE);
      }
      return game.state.phase === 'victory' && game.action('next_level') &&
        game.state.stage === 1 && game.state.phase === 'playing';
    }),
  };
}
