import { MODES, RULES, STAGES, parsePassage } from './config.js';

export const EDITIONS = STAGES.map(stage => {
  const letters = parsePassage(stage.passage);
  return { ...stage, letters, typos: letters.filter(letter => letter.correction).length };
});

export function createGame() {
  const state = { phase: 'ready', level: 0, mode: 'timed', tick: 0 };
  reset('ready', 0);

  function reset(phase, entryScore) {
    Object.assign(state, {
      phase, entryScore, score: entryScore, result: null, lossReason: null,
      fixed: new Set(), combo: 0, bestCombo: 0, mistakes: 0,
      remaining: EDITIONS[state.level].seconds, elapsed: 0,
    });
    return { type: 'reset' };
  }

  function finish(result, lossReason = null) {
    state.phase = state.result = result;
    state.lossReason = lossReason;
  }

  function mark(index) {
    const edition = EDITIONS[state.level];
    const letter = Number.isInteger(index) && edition.letters[index];
    if (state.phase !== 'playing' || !letter || state.fixed.has(index) || !/\p{L}/u.test(letter.printed)) return null;
    if (!letter.correction) {
      state.combo = 0;
      state.mistakes++;
      if (MODES[state.mode].timed && state.mistakes >= RULES.maxMistakes) finish('loss', 'mistakes');
      return { type: 'miss', index, letter };
    }

    state.fixed.add(index);
    state.combo++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const points = RULES.hitScore + (state.combo - 1) * RULES.comboBonus;
    state.score += points;
    if (state.fixed.size === edition.typos) {
      if (state.mistakes === 0) state.score += RULES.perfectBonus;
      if (MODES[state.mode].timed) state.score += Math.floor(state.remaining) * RULES.secondBonus;
      finish('win');
    }
    return { type: 'hit', index, letter, points, combo: state.combo };
  }

  function act(action) {
    const command = typeof action === 'string' ? { type: action } : action;
    const level = command?.level;
    const mode = command?.mode;
    switch (command?.type) {
      case 'select_level':
        if (state.phase !== 'ready' || !Number.isInteger(level) || !EDITIONS[level]) return null;
        state.level = level;
        return reset('ready', 0);
      case 'select_mode':
        if (state.phase !== 'ready' || !Object.hasOwn(MODES, mode)) return null;
        state.mode = mode;
        return reset('ready', 0);
      case 'start':
        if (state.phase !== 'ready') return null;
        if (Number.isInteger(level) && EDITIONS[level]) state.level = level;
        if (Object.hasOwn(MODES, mode)) state.mode = mode;
        return reset('playing', 0);
      case 'restart':
        return reset('playing', state.entryScore);
      case 'title':
        if (state.phase === 'ready') return null;
        return reset('ready', 0);
      case 'pause':
        if (state.phase !== 'playing') return null;
        state.phase = 'paused';
        return { type: 'pause' };
      case 'resume':
        if (state.phase !== 'paused') return null;
        state.phase = 'playing';
        return { type: 'resume' };
      case 'next_level':
        if (state.phase !== 'win' || !EDITIONS[state.level + 1]) return null;
        state.level++;
        return reset('playing', state.score);
      case 'tap':
        return mark(command.index);
      default:
        return null;
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return null;
    const seconds = Math.min(dt, RULES.maxFrame);
    state.tick++;
    state.elapsed += seconds;
    if (!MODES[state.mode].timed) return null;
    state.remaining = Math.max(0, state.remaining - seconds);
    if (state.remaining > 0) return null;
    finish('loss', 'time');
    return { type: 'timeout' };
  }

  function getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: state.phase,
      result: state.result,
    };
  }

  function getStats() {
    return {
      score: state.score, level: state.level + 1, tick: state.tick,
      fixed: state.fixed.size, total: EDITIONS[state.level].typos, mistakes: state.mistakes,
      combo: state.combo, bestCombo: state.bestCombo, remaining: Math.ceil(state.remaining),
      elapsed: Math.floor(state.elapsed),
    };
  }

  return { state, act, step, getState, getStats };
}

export function runSelfTests() {
  const checks = [
    ['Hand-edited manuscripts', () => EDITIONS.length >= 8 && EDITIONS.length <= 12 && EDITIONS.every(stage =>
      stage.letters.map(letter => letter.printed).join('') === stage.passage.replace(/\[(.)>.\]/gu, '$1') &&
      stage.typos > 0 && stage.letters.every(letter => letter.correction !== letter.printed))],
    ['Phase and result contract', game => game.getState().players['player-1'].connected &&
      game.getState().phase === 'ready' && !!game.act('start') && !!game.act('pause') &&
      game.getState().phase === 'paused' && !!game.act('resume') && game.getState().phase === 'playing'],
    ['Live frame clock', game => {
      game.step(1);
      game.act('start');
      game.step(1);
      game.getStats();
      game.act('pause');
      game.step(1);
      return game.getStats().tick === 1 && game.state.elapsed === RULES.maxFrame;
    }],
    ['Correct, clear and advance', game => {
      game.act('start');
      const indices = EDITIONS[0].letters.flatMap((letter, index) => letter.correction ? [index] : []);
      const hits = indices.map(index => game.act({ type: 'tap', index }));
      const score = game.state.score;
      return hits.every(hit => hit?.type === 'hit') && game.getState().result === 'win' && score > 0 &&
        !game.act({ type: 'tap', index: indices[0] }) && !!game.act('next_level') &&
        game.getStats().level === 2 && game.state.score === score &&
        !!game.act('restart') && game.state.score === score;
    }],
    ['Strike limit and restart', game => {
      game.act('start');
      for (let i = 0; i < RULES.maxMistakes; i++) game.act({ type: 'tap', index: i });
      return game.getState().result === 'loss' && !!game.act('restart') &&
        game.getState().result === null && game.state.mistakes === 0;
    }],
    ['Timed and relaxed rules', game => {
      game.act('start');
      game.state.remaining = RULES.maxFrame;
      game.step(RULES.maxFrame);
      const expired = game.getState().result === 'loss' && game.state.lossReason === 'time';
      game.act('title');
      game.act({ type: 'start', level: EDITIONS.length - 1, mode: 'relaxed' });
      game.state.remaining = 0;
      game.step(RULES.maxFrame);
      for (let i = 0; i < RULES.maxMistakes; i++) game.act({ type: 'tap', index: i });
      return expired && game.getStats().level === EDITIONS.length && game.getState().phase === 'playing';
    }],
  ];
  // A fresh game per check keeps the live round, selection and clock untouched.
  return Object.fromEntries(checks.map(([name, check]) => {
    try {
      const pass = Boolean(check(createGame()));
      return [name, { pass, detail: pass ? 'Passed' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
