import { LEVELS, RULES } from './config.js';

export function createGame(random = Math.random) {
  const fresh = (stage = 0) => ({
    phase: 'title', stage, index: 0, time: LEVELS[stage].seconds, score: 0,
    streak: 0, bestStreak: 0, correct: 0, tick: 0, reveal: null,
  });
  let state = fresh();
  let stageStartScore = 0;
  const events = [];
  const level = () => LEVELS[state.stage];
  let deck = [];
  const question = () => deck[state.index];

  function start(stage, score = 0) {
    stageStartScore = score;
    state = { ...fresh(stage), phase: 'playing', score, tick: state.tick };
    deck = level().questions.map(item => {
      const order = item.choices.map((_, index) => index);
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      return { ...item, choices: order.map(index => item.choices[index]), answer: order.indexOf(item.answer) };
    });
    events.length = 0;
    events.push({ type: 'start', stage });
    return true;
  }

  function answer(choice) {
    if (state.reveal) return false;
    const correct = choice === question().answer;
    const type = correct ? 'correct' : choice === null ? 'timeout' : 'wrong';
    state.streak = correct ? state.streak + 1 : 0;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    const points = correct
      ? RULES.basePoints + Math.ceil(state.time / level().seconds * RULES.speedBonus)
        + Math.min(state.streak - 1, RULES.streakCap) * RULES.streakBonus
      : 0;
    state.correct += Number(correct);
    state.score += points;
    state.reveal = { choice, type, points, remaining: RULES.revealTime };
    events.push({ type, choice, points, streak: state.streak });
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    if (state.reveal) {
      state.reveal.remaining -= dt;
      if (state.reveal.remaining > 0) return;
      if (state.index === level().questions.length - 1) {
        state.phase = state.correct >= level().required ? 'victory' : 'gameover';
        events.push({ type: state.phase });
        return;
      }
      state.index += 1;
      state.time = level().seconds;
      state.reveal = null;
      events.push({ type: 'question' });
      return;
    }
    const oldTime = state.time;
    state.time = Math.max(0, state.time - dt);
    if (state.time === 0) answer(null);
    else if (state.time <= 3 && Math.ceil(state.time) !== Math.ceil(oldTime)) {
      events.push({ type: 'warning', second: Math.ceil(state.time) });
    }
  }

  function act(action) {
    const type = typeof action === 'string' ? action.toLowerCase() : action?.type;
    switch (type) {
      case 'start': return state.phase === 'title' && start(state.stage);
      case 'restart': return start(state.stage, stageStartScore);
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        return state.phase === 'victory' && state.stage + 1 < LEVELS.length
          && start(state.stage + 1, state.score);
      case 'menu':
        state = { ...fresh(state.stage), tick: state.tick };
        stageStartScore = 0;
        events.length = 0;
        return true;
      case 'select_stage':
        if (state.phase !== 'title' || !Number.isInteger(action.stage) || !LEVELS[action.stage]) return false;
        state = { ...fresh(action.stage), tick: state.tick };
        return true;
      case 'answer':
        return state.phase === 'playing' && Number.isInteger(action.choice)
          && action.choice >= 0 && action.choice < question().choices.length && answer(action.choice);
      default: return false;
    }
  }

  return {
    get state() { return state; }, level, question, act, step,
    drainEvents: () => events.splice(0),
  };
}
