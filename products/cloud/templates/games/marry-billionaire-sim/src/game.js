import { RULES, STAGES } from './config.js';

const bridgePhase = {
  title: 'ready', playing: 'playing', paused: 'paused', chapterClear: 'paused',
  victory: 'win', gameover: 'loss',
};

export function createGame() {
  const state = {
    phase: 'title', level: 0, beat: 0, tick: 0, elapsed: 0, score: 0,
    checkpoint: 0, combo: 0, bestCombo: 0, composure: RULES.composure,
    cleared: 0, attempts: 0, look: null, rejected: [], pending: null, feedback: null,
  };
  const events = [];
  const stage = () => STAGES[state.level];
  const scene = () => stage().beats[state.beat];
  const emit = (type, extra = {}) => events.push({ type, ...extra });

  function startLevel(level) {
    Object.assign(state, {
      phase: 'playing', level, beat: 0, composure: RULES.composure,
      look: null, rejected: [], pending: null, feedback: null,
    });
    emit('entrance');
  }

  function start(level = state.level) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    Object.assign(state, { tick: 0, elapsed: 0, score: 0, checkpoint: 0, combo: 0, bestCombo: 0, cleared: 0, attempts: 0 });
    startLevel(level);
    return true;
  }

  function choose(index) {
    if (state.phase !== 'playing' || state.pending || !Number.isInteger(index)) return false;
    const current = scene();
    if (!current.choices[index] || state.rejected.includes(index)) return false;

    state.attempts += 1;
    if (index === current.answer) {
      state.combo += 1;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
      const points = RULES.baseScore + Math.min(state.combo - 1, RULES.maxComboBonus) * RULES.comboBonus;
      state.score += points;
      state.look = current.choices[index].look ?? state.look;
      state.feedback = { tone: 'right', text: current.win, index };
      state.pending = { outcome: 'advance', remaining: RULES.delay };
      emit('right', { points, combo: state.combo, kind: current.kind });
    } else {
      state.combo = 0;
      state.composure -= 1;
      state.rejected.push(index);
      state.feedback = { tone: 'wrong', text: current.miss, index };
      if (state.composure === 0) state.pending = { outcome: 'gameover', remaining: RULES.delay };
      emit('wrong');
    }
    return true;
  }

  function step(seconds) {
    if (state.phase !== 'playing' || !Number.isFinite(seconds) || seconds <= 0) return;
    const dt = Math.min(seconds, RULES.maxStep);
    state.tick += 1;
    state.elapsed += dt;
    if (!state.pending) return;
    state.pending.remaining -= dt;
    if (state.pending.remaining > 0) return;

    const { outcome } = state.pending;
    state.pending = null;
    if (outcome === 'gameover') {
      state.phase = outcome;
      emit('loss');
      return;
    }
    if (state.beat + 1 < stage().beats.length) {
      state.beat += 1;
      state.feedback = null;
      state.rejected = [];
      emit('beat');
      return;
    }
    state.score += RULES.sceneBonus + state.composure * RULES.comboBonus;
    state.cleared += 1;
    state.phase = state.level === STAGES.length - 1 ? 'victory' : 'chapterClear';
    emit(state.phase === 'victory' ? 'victory' : 'clear');
  }

  function sendAction(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'start': return state.phase === 'title' && start(action.level);
      case 'restart':
        if (state.phase === 'title') return start();
        if (state.phase === 'chapterClear' || state.phase === 'victory') return start(state.level);
        Object.assign(state, { score: state.checkpoint, combo: 0 });
        startLevel(state.level);
        return true;
      case 'select_stage':
        if (state.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level]) return false;
        state.level = action.level;
        return true;
      case 'next_level':
        if (state.phase !== 'chapterClear') return false;
        state.checkpoint = state.score;
        startLevel(state.level + 1);
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'menu':
        state.phase = 'title';
        state.pending = null;
        state.look = null;
        state.feedback = null;
        return true;
      case 'choose':
      case 'tap': return choose(action.index);
      default:
        return typeof action?.type === 'string' && /^choice_[123]$/.test(action.type)
          ? choose(Number(action.type.slice(-1)) - 1)
          : false;
    }
  }

  function getState() {
    const phase = bridgePhase[state.phase];
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    const { score, level, beat, tick, combo, bestCombo, composure, cleared, attempts, elapsed } = state;
    return { score, level: level + 1, beat: beat + 1, tick, combo, bestCombo, composure, cleared, attempts, elapsed };
  }

  return { state, stage, scene, sendAction, step, getState, getStats, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const settle = game => {
    for (let frame = 0; frame < 20; frame += 1) game.step(0.05);
  };
  const solve = game => {
    game.sendAction({ type: 'choose', index: game.scene().answer });
    settle(game);
  };
  const start = level => {
    const game = createGame();
    game.sendAction({ type: 'start', level });
    return game;
  };
  const tests = {
    readyContract: ['Title exposes the connected player and a zero tick.', () => {
      const game = createGame();
      game.step(0.05);
      const snapshot = game.getState();
      return snapshot.phase === 'ready' && snapshot.players[snapshot.selfId].connected && game.getStats().tick === 0;
    }],
    authoredStages: ['Ten playable chapters have distinct locations and valid answers.', () =>
      new Set(STAGES.map(stage => stage.place)).size === 10 && STAGES.every(stage => stage.beats.length >= 2 &&
        stage.beats.every(beat => beat.choices.length === 3 && Boolean(beat.choices[beat.answer])))],
    liveClock: ['Stats reads and pause leave the live tick unchanged.', () => {
      const game = start(0);
      game.step(1);
      game.sendAction('pause');
      game.getStats();
      game.step(0.05);
      const frozen = game.getStats().tick === 1 && game.getStats().elapsed === RULES.maxStep;
      game.sendAction('resume');
      game.step(0.05);
      return frozen && game.getStats().tick === 2;
    }],
    scoringAndLocks: ['A wrong choice spends one diamond and a correct choice scores once.', () => {
      const game = start(0);
      game.sendAction('choice_1');
      const repeat = game.sendAction('choice_1');
      game.sendAction('choice_2');
      const locked = game.sendAction('choice_2');
      settle(game);
      const { score, composure, combo, beat } = game.getStats();
      return !repeat && !locked && composure === 2 && score === RULES.baseScore && combo === 1 && beat === 2;
    }],
    chapterProgression: ['A clean run across the entire story reaches the proposal.', () => {
      const game = start(0);
      for (const stage of STAGES) {
        for (const beat of stage.beats) solve(game);
        if (game.state.phase === 'chapterClear' && !game.sendAction('next_level')) return false;
      }
      return game.getState().result === 'win' && game.getStats().cleared === STAGES.length;
    }],
    retryAfterLoss: ['Three mistakes cause a loss and restarting restores the chapter checkpoint.', () => {
      const game = start(0);
      game.sendAction('choice_1');
      game.sendAction('choice_3');
      solve(game);
      game.sendAction('choice_1');
      settle(game);
      const lost = game.getState().result === 'loss';
      game.sendAction('restart');
      const { score, composure, level, beat } = game.getStats();
      return lost && game.getState().phase === 'playing' && score === 0 && composure === RULES.composure && level === 1 && beat === 1;
    }],
    chapterSelect: ['The last chapter can start directly or return to its menu.', () => {
      const game = start(STAGES.length - 1);
      const selected = game.getStats().level === STAGES.length;
      return selected && !game.sendAction('next_level') && game.sendAction('menu') && game.getState().phase === 'ready';
    }],
  };
  return Object.fromEntries(Object.entries(tests).map(([name, [detail, check]]) => {
    try { return [name, { pass: Boolean(check()), detail }]; }
    catch (error) { return [name, { pass: false, detail: `${detail} ${error.message}` }]; }
  }));
}
