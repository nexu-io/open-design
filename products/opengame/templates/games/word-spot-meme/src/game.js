import { LEVELS, RULES } from './config.js';

export function createGame(random = Math.random) {
  const state = {
    phase: 'title', level: 0, tick: 0, score: 0, streak: 0, time: 0,
    answer: -1, pressed: -1, cooldown: 0, reveal: 0, earned: 0,
  };
  let entryScore = 0;

  function open(level) {
    const info = LEVELS[level];
    const size = info.rows * info.cols;
    let answer = Math.floor(random() * size);
    if (level === state.level && answer === state.answer) answer = (answer + 1) % size;
    Object.assign(state, {
      level, answer, time: info.time, phase: 'playing', pressed: -1,
      cooldown: 0, reveal: 0, earned: 0,
    });
    entryScore = state.score;
    return true;
  }

  function start(level = state.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    Object.assign(state, { score: 0, streak: 0 });
    return open(level);
  }

  function restart() {
    if (state.phase === 'title') return start();
    state.score = entryScore;
    state.streak = 0;
    return open(state.level);
  }

  function advance() {
    if (state.phase !== 'victory' || state.level + 1 >= LEVELS.length) return false;
    return open(state.level + 1);
  }

  function select(index) {
    const { rows, cols } = LEVELS[state.level];
    if (state.phase !== 'playing' || state.cooldown > 0 || state.reveal > 0
      || !Number.isInteger(index) || index < 0 || index >= rows * cols) return null;
    state.pressed = index;
    if (index === state.answer) {
      state.streak += 1;
      state.earned = RULES.basePoints + Math.ceil(state.time * RULES.pointsPerSecond)
        + (state.streak - 1) * RULES.streakBonus;
      state.score += state.earned;
      state.reveal = RULES.revealDelay;
      return 'hit';
    }
    state.streak = 0;
    state.time = Math.max(0, state.time - RULES.wrongPenalty);
    state.cooldown = RULES.retryDelay;
    if (state.time === 0) state.phase = 'gameover';
    return 'miss';
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    if (state.reveal > 0) {
      state.reveal = Math.max(0, state.reveal - dt);
      if (state.reveal === 0) state.phase = 'victory';
      return;
    }
    state.cooldown = Math.max(0, state.cooldown - dt);
    state.time = Math.max(0, state.time - dt);
    if (state.time === 0) {
      state.streak = 0;
      state.phase = 'gameover';
    }
  }

  function pause() {
    if (state.phase !== 'playing') return false;
    state.phase = 'paused';
    return true;
  }

  function resume() {
    if (state.phase !== 'paused') return false;
    state.phase = 'playing';
    return true;
  }

  function title() {
    state.phase = 'title';
  }

  return { state, start, restart, advance, select, update, pause, resume, title };
}

export function runSelfTests() {
  const model = createGame(() => 0.42);
  const { state } = model;
  const checks = {};
  const check = (name, pass, detail) => { checks[name] = { pass: Boolean(pass), detail }; };

  check('stage_catalogue', LEVELS.length >= 8 && LEVELS.length <= 12 && LEVELS.every(
    ({ common, odd, rows, cols, time }, index) => common !== odd && rows * cols > 1
      && time > 0 && (!index || time <= LEVELS[index - 1].time),
  ), 'Handcrafted boards have distinct glyphs and descending time limits.');

  model.start();
  model.update(0.05);
  check('live_clock', state.tick === 1 && state.time < LEVELS[0].time,
    'A live simulation step moves the clock and tick.');

  model.pause();
  const pausedTime = state.time;
  model.update(0.05);
  check('pause_resume', state.tick === 1 && state.time === pausedTime
    && model.select(state.answer) === null && model.resume(), 'Pause freezes the clock and rejects tile input.');

  const beforeMiss = state.time;
  const miss = model.select((state.answer + 1) % 16);
  check('wrong_tile', miss === 'miss' && state.time === beforeMiss - RULES.wrongPenalty
    && state.score === 0 && model.select(state.answer) === null, 'A wrong tile costs time and briefly locks input.');

  model.update(RULES.retryDelay);
  const hit = model.select(state.answer);
  const repeated = model.select(state.answer);
  model.update(RULES.revealDelay);
  check('score_and_win', hit === 'hit' && repeated === null && state.score === state.earned
    && state.score > RULES.basePoints && state.phase === 'victory', 'The unique correct tile scores once and clears the stage.');

  const banked = state.score;
  const advanced = model.advance();
  model.update(LEVELS[1].time);
  check('progression_and_timeout', advanced && state.level === 1 && state.score === banked
    && state.phase === 'gameover' && state.time === 0 && state.streak === 0,
  'Progression carries the score and running out of time loses the stage.');

  const oldAnswer = state.answer;
  model.restart();
  check('clean_retry', state.phase === 'playing' && state.time === LEVELS[1].time
    && state.score === banked && state.answer !== oldAnswer, 'Retry restores the stage clock, rolls back its score and moves the odd glyph.');

  return checks;
}
