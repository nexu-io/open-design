import { RULES, STAGES } from './config.js';

export function createGame(onEvent = () => {}) {
  const state = {};

  function reset(phase, level) {
    Object.assign(state, {
      phase, level, tick: 0, score: 0, wins: 0, shields: RULES.shields,
      streak: 0, bestStreak: 0, attempt: 0, elapsed: 0, time: 0,
      beat: 'intro', duration: RULES.intro, feint: false,
      outcome: '', reaction: 0, points: 0, x: 310, z: 0,
    });
  }

  function start(level = state.level) {
    reset('playing', level);
    onEvent('start');
  }

  function setBeat(beat, duration) {
    state.beat = beat;
    state.elapsed = 0;
    state.duration = duration;
  }

  function resolve(outcome) {
    state.outcome = outcome;
    state.reaction = outcome === 'hit' ? Math.round(state.elapsed * 1000) : 0;
    state.points = 0;
    if (outcome === 'hit') {
      state.wins++;
      state.streak++;
      state.bestStreak = Math.max(state.bestStreak, state.streak);
      const speedBonus = Math.round(100 * (1 - state.elapsed / state.duration));
      state.points = 100 + speedBonus + (state.streak - 1) * 35;
      state.score += state.points;
    } else {
      state.shields--;
      state.streak = 0;
    }
    setBeat('resolve', RULES.recovery);
    onEvent(outcome);
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time += dt;
    state.elapsed += dt;
    if (state.elapsed < state.duration) return;

    const stage = STAGES[state.level];
    if (state.beat === 'intro') {
      const pattern = state.attempt % stage.waits.length;
      state.feint = stage.feints.includes(pattern);
      setBeat('hold', stage.waits[pattern]);
    } else if (state.beat === 'hold') {
      setBeat('draw', stage.window);
      onEvent('draw');
    } else if (state.beat === 'draw') {
      resolve('late');
    } else if (state.wins >= stage.rounds || state.shields <= 0) {
      state.phase = state.shields > 0 ? 'win' : 'loss';
      onEvent(state.phase);
    } else {
      state.attempt++;
      setBeat('intro', RULES.intro);
    }
  }

  function select(level) {
    if (!Number.isInteger(level) || level < 0 || level >= STAGES.length) return false;
    if (state.phase === 'playing' || state.phase === 'paused') return false;
    reset('ready', level);
    return true;
  }

  function act(type) {
    switch (type) {
      case 'start':
        if (state.phase !== 'ready') return false;
        start();
        return true;
      case 'restart':
        start();
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'win' || state.level === STAGES.length - 1) return false;
        start(state.level + 1);
        return true;
      case 'menu':
        reset('ready', state.level);
        onEvent('menu');
        return true;
      case 'fire':
        if (state.phase !== 'playing') return false;
        if (state.beat === 'draw') {
          resolve('hit');
          return true;
        }
        if (state.beat === 'hold' || state.beat === 'intro') {
          resolve('early');
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  reset('ready', 0);
  return { state, select, act, update };
}

export function runSelfTests() {
  const results = {};
  function test(name, detail, check) {
    try {
      results[name] = { pass: Boolean(check(createGame())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  function advance(game, beat) {
    for (let frame = 0; frame < 240 && game.state.beat !== beat; frame++) game.update(1 / 60);
  }

  test('start', 'Stage selection and launch preserve the selected stage.', game =>
    game.select(2) && game.act('start') && game.state.phase === 'playing' && game.state.level === 2);
  test('timing', 'A pulse during Draw scores and builds a streak.', game => {
    game.act('start');
    advance(game, 'draw');
    game.update(0.16);
    return game.act('fire') && game.state.wins === 1 && game.state.streak === 1 &&
      game.state.score > 100 && game.state.reaction === 160;
  });
  test('early', 'An early pulse costs exactly one shield.', game => {
    game.act('start');
    return game.act('fire') && !game.act('fire') &&
      game.state.shields === RULES.shields - 1 && game.state.outcome === 'early';
  });
  test('timeout', 'Missed signals deplete shields and end the duel.', game => {
    game.act('start');
    for (let frame = 0; frame < 1000 && game.state.phase === 'playing'; frame++) game.update(0.05);
    return game.state.phase === 'loss' && game.state.shields === 0 && game.state.score === 0;
  });
  test('pause', 'Frame ticks and the cue clock remain frozen while paused.', game => {
    game.act('start');
    game.update(0.016);
    game.act('pause');
    game.update(0.05);
    return game.state.tick === 1 && game.state.elapsed === 0.016 && game.act('resume');
  });
  test('progression', 'Winning advances to the next stage with fresh duel stats.', game => {
    game.act('start');
    for (let round = 0; round < STAGES[0].rounds; round++) {
      advance(game, 'draw');
      game.act('fire');
    }
    game.update(RULES.recovery);
    return game.state.phase === 'win' && game.act('next_level') &&
      game.state.level === 1 && game.state.score === 0 && game.state.tick === 0;
  });
  test('feint', 'A feint never opens the scoring window.', game => {
    game.select(2);
    game.act('start');
    advance(game, 'hold');
    game.update(0.84);
    return game.state.feint && game.state.beat === 'hold' && game.act('fire') && game.state.wins === 0;
  });
  return results;
}
