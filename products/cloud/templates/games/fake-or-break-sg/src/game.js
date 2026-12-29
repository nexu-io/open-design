'use strict';

function createGame(config = CONFIG) {
  let state;

  function load(phase, level) {
    const index = Math.max(0, Math.min(config.levels.length - 1, Math.trunc(level) || 0));
    const stage = config.levels[index];
    state = {
      phase, level: index, score: 0, combo: 0, bestCombo: 0, correct: 0,
      lives: stage.lives, caseIndex: 0, time: stage.seconds, tick: 0, feedback: null,
      feedbackTime: 0, attemptTime: 0
    };
  }
  load('title', 0);

  function stage() { return config.levels[state.level]; }
  function current() { return stage().cases[state.caseIndex]; }

  function judge(genuine, timedOut = false) {
    if (state.phase !== 'playing' || state.feedback) return false;
    const record = current();
    const correct = !timedOut && genuine === record.genuine;
    let points = 0;
    if (correct) {
      state.combo += 1;
      state.bestCombo = Math.max(state.combo, state.bestCombo);
      state.correct += 1;
      points = config.points + (state.combo - 1) * config.comboBonus
        + Math.round(config.timeBonus * state.time / stage().seconds);
      state.score += points;
    } else {
      state.combo = 0;
      state.lives -= 1;
    }
    const trait = record.trait === '-' ? '' : config.traits[record.trait][0];
    const reason = record.genuine ? 'All checks match' : 'Mismatch · ' + trait.toLowerCase();
    state.feedback = { correct, genuine: record.genuine, timedOut, points, reason };
    state.feedbackTime = config.feedbackTime;
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    const elapsed = Math.min(config.maxDelta, dt);
    state.tick += 1;
    if (state.feedback) {
      state.feedbackTime -= elapsed;
      if (state.feedbackTime > 0) return;
      if (!state.lives) state.phase = 'gameover';
      else if (state.caseIndex + 1 === stage().cases.length) state.phase = 'victory';
      else {
        state.caseIndex += 1;
        state.feedback = null;
        state.time = stage().seconds;
        state.attemptTime = 0;
      }
      return;
    }
    state.attemptTime += elapsed;
    state.time = Math.max(0, state.time - elapsed);
    if (state.time <= 0) judge(null, true);
  }

  function send(action, level = state.level) {
    switch (action) {
      case 'title': load('title', level); return true;
      case 'start':
        if (state.phase !== 'title') return false;
        load('playing', level); return true;
      case 'restart': load('playing', level); return true;
      case 'select_stage':
        if (state.phase !== 'title') return false;
        load('title', level); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused'; return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing'; return true;
      case 'next_level':
        if (state.phase !== 'victory' || state.level + 1 >= config.levels.length) return false;
        load('playing', state.level + 1); return true;
      case 'left':
      case 'fake': return judge(false);
      case 'right':
      case 'genuine':
      case 'real': return judge(true);
      default: return false;
    }
  }

  const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
  function getState() {
    const phase = phases[state.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase,
      result: phase === 'win' || phase === 'loss' ? phase : null };
  }
  function getStats() {
    const { score, combo, bestCombo, correct, lives, tick, caseIndex, level, time } = state;
    return { score, combo, bestCombo, correct, lives, tick, level: level + 1, case: caseIndex + 1, time };
  }

  return { send, step, stage, current, getState, getStats, get view() { return state; } };
}

function runGameSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test(createGame())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  function advance(game, seconds) {
    for (let elapsed = 0; elapsed < seconds; elapsed += .05) game.step(.05);
  }
  check('readyContract', 'Starts ready with a connected player and zero ticks.', game =>
    game.getState().phase === 'ready' && game.getState().players['player-1'].connected && game.getStats().tick === 0);
  check('stageManifest', 'Ten authored stages contain genuine cases and fakes with one visible difference.', game =>
    CONFIG.levels.length === 10 && CONFIG.levels.every((stage, index) =>
      (!index || stage.seconds < CONFIG.levels[index - 1].seconds) &&
      stage.cases.some(record => record.genuine) && stage.cases.some(record => !record.genuine) &&
      stage.cases.every(({ jewel, genuine }) => stage.watched.filter(field => jewel[field] !== stage.reference[field]).length === Number(!genuine))));
  check('scoreAndLock', 'A correct sort adds score once and advances to the next case.', game => {
    game.send('start');
    const scored = game.send('right') && !game.send('right') && game.getStats().score > 0;
    advance(game, 1);
    return scored && game.getStats().case === 2 && game.getStats().combo === 1;
  });
  check('clockAndPause', 'Only live simulation ticks, and pause freezes the clock.', game => {
    game.send('start');
    game.step(.05);
    game.send('pause');
    const before = game.getStats();
    advance(game, 1);
    const frozen = game.getStats().tick === before.tick && game.getStats().time === before.time;
    game.send('resume');
    game.step(.05);
    return frozen && before.tick === 1 && game.getStats().tick === 2;
  });
  check('timeoutAndLoss', 'Missed timers consume lives and expose a loss result.', game => {
    game.send('start', 9);
    advance(game, 12);
    return game.getState().result === 'loss' && game.getStats().lives === 0;
  });
  check('winAndNext', 'Clearing a stage yields a win and unlocks the next stage action.', game => {
    game.send('start');
    for (const record of game.stage().cases) {
      game.send(record.genuine ? 'genuine' : 'fake');
      advance(game, 1);
    }
    return game.getState().result === 'win' && game.send('next_level') && game.getStats().level === 2;
  });
  check('restart', 'Restart clears the run while preserving the selected stage.', game => {
    game.send('start', 4);
    game.step(.05);
    game.send('restart');
    const stats = game.getStats();
    return stats.level === 5 && stats.tick === 0 && stats.score === 0 && game.getState().phase === 'playing';
  });
  return checks;
}
