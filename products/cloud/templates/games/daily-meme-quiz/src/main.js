import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const audio = createAudio();
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'daily-meme-quiz.v2';
const numberFormat = new Intl.NumberFormat('en');
const format = value => numberFormat.format(value);
const pad = value => String(value).padStart(2, '0');

function readSave() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    const best = Number.isSafeInteger(saved?.best) && saved.best > 0 ? saved.best : 0;
    return { best, mute: saved?.mute === true };
  } catch {
    return { best: 0, mute: false };
  }
}

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(settings));
  } catch {
    // The entire game remains available when storage is disabled.
  }
}

const settings = readSave();

function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  const trial = () => createGame(() => .5);
  const finish = (sim, right) => {
    for (const item of sim.level().questions) {
      const correct = sim.question().answer;
      sim.act({ type: 'answer', choice: right ? correct : (correct + 1) % item.choices.length });
      sim.step(RULES.revealTime + .01);
    }
  };

  check('stage_catalog', 'Ten stages with valid choices, clear thresholds and tightening clocks.', () =>
    LEVELS.length === 10 && LEVELS.every((level, i) =>
      (!i || level.seconds < LEVELS[i - 1].seconds)
      && level.required > 0 && level.required <= level.questions.length
      && level.questions.every(item => item.choices.length === 4
        && new Set(item.choices).size === 4 && Boolean(item.choices[item.answer]) && item.note)));
  check('stage_selection', 'The last stage starts directly with the matching clock.', () => {
    const sim = trial();
    return sim.act({ type: 'select_stage', stage: LEVELS.length - 1 }) && sim.act('start')
      && sim.state.phase === 'playing' && sim.state.time === LEVELS.at(-1).seconds;
  });
  check('answer_lock', 'A correct answer scores once and the next answer waits for the reveal.', () => {
    const sim = trial();
    sim.act('start');
    const choice = sim.question().answer;
    return sim.act({ type: 'answer', choice }) && !sim.act({ type: 'answer', choice })
      && sim.state.score > RULES.basePoints && sim.state.streak === 1;
  });
  check('timeout', 'An expired clock records a miss and advances after feedback.', () => {
    const sim = trial();
    sim.act('start');
    sim.step(sim.state.time);
    const timedOut = sim.state.reveal.type === 'timeout' && sim.state.score === 0;
    sim.step(RULES.revealTime + .01);
    return timedOut && sim.state.index === 1 && sim.state.time === sim.level().seconds;
  });
  check('pause_and_tick', 'Only playing simulation steps advance the clock and tick.', () => {
    const sim = trial();
    sim.step(1);
    sim.act('start');
    sim.act('pause');
    sim.step(1);
    const frozen = sim.state.time === sim.level().seconds && sim.state.tick === 0;
    if (!frozen || !sim.act('resume')) return false;
    sim.step(1);
    return sim.state.tick === 1 && sim.state.time === sim.level().seconds - 1;
  });
  check('win_and_next', 'A cleared stage advances with its score carried forward.', () => {
    const sim = trial();
    sim.act('start');
    finish(sim, true);
    const score = sim.state.score;
    return sim.state.phase === 'victory' && score > 0 && sim.act('next_level')
      && sim.state.stage === 1 && sim.state.score === score && sim.state.streak === 0;
  });
  check('loss_and_retry', 'A failed stage can be retried with a fresh timer and streak.', () => {
    const sim = trial();
    sim.act('start');
    finish(sim, false);
    return sim.state.phase === 'gameover' && !sim.act('next_level') && sim.act('restart')
      && sim.state.phase === 'playing' && sim.state.index === 0 && sim.state.correct === 0
      && sim.state.time === sim.level().seconds;
  });
  return checks;
}

function normalizeAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const numbered = typeof type === 'string' && /^answer_([1-4])$/i.exec(type);
  return numbered ? { type: 'answer', choice: Number(numbered[1]) - 1 } : action;
}

window.__omGame = {
  getState() {
    const phase = PHASE[game.state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const state = game.state;
    return {
      score: state.score, level: state.stage + 1, question: state.index + 1,
      correct: state.correct, streak: state.streak, bestStreak: state.bestStreak,
      time: state.time, tick: state.tick, best: settings.best,
    };
  },
  sendAction: action => dispatch(normalizeAction(action)),
  runSelfTests,
};

const byId = id => document.getElementById(id);
const element = Object.fromEntries([
  'canvas', 'effects', 'title-screen', 'play-screen', 'stage-select', 'stage-number', 'stage-name',
  'previous', 'next', 'play', 'round-index', 'round-name', 'score', 'clock-fill', 'seconds',
  'question-index', 'question', 'answers', 'feedback-title', 'feedback-note', 'sound',
  'sound-label', 'best', 'pause', 'overlay', 'overlay-kicker', 'overlay-title', 'overlay-note',
  'result-score', 'continue', 'retry', 'menu',
].map(id => [id, byId(id)]));
const layer = document.querySelector('.motion-layer');
const renderer = createRenderer(element.canvas, element.effects, document.querySelector('.cabinet'),
  document.querySelector('.hero-art'), layer);
const stageSelect = element['stage-select'];
const prompt = element.question;
const answers = element.answers;
const clock = document.querySelector('.clock');
const feedback = document.querySelector('.feedback');
const title = element['title-screen'];
const playScreen = element['play-screen'];
const overlay = element.overlay;

const answerButtons = Array.from({ length: 4 }, (_, i) => {
  const button = document.createElement('button');
  button.className = 'answer';
  button.type = 'button';
  button.setAttribute('aria-keyshortcuts', 'ABCD'[i] + ' ' + (i + 1));
  const letter = document.createElement('span');
  letter.className = 'letter';
  letter.textContent = 'ABCD'[i];
  letter.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  button.append(letter, label);
  button.addEventListener('click', () => userAction({ type: 'answer', choice: i }));
  answers.append(button);
  return { button, label };
});
LEVELS.forEach((level, i) => stageSelect.add(new Option(pad(i + 1) + '  ' + level.name + ' · ' + level.topic, i)));

function syncSound() {
  audio.setEnabled(!settings.mute);
  element.sound.setAttribute('aria-pressed', String(!settings.mute));
  element['sound-label'].textContent = settings.mute ? 'Sound off' : 'Sound on';
}

function syncTitle() {
  const stage = game.state.stage;
  element['stage-number'].textContent = 'STAGE ' + pad(stage + 1) + ' / ' + pad(LEVELS.length);
  element['stage-name'].textContent = game.level().name;
  stageSelect.value = String(stage);
  element.previous.disabled = stage === 0;
  element.next.disabled = stage === LEVELS.length - 1;
}

function syncBest() {
  element.best.textContent = 'BEST ' + format(settings.best);
}

let shownQuestion;
let shownReveal;
let shownSecond;

function syncRound() {
  const state = game.state;
  const level = game.level();
  const item = game.question();
  const reveal = state.reveal;
  if (shownQuestion !== item) {
    shownQuestion = item;
    element['round-index'].textContent = 'STAGE ' + pad(state.stage + 1);
    element['round-name'].textContent = level.name;
    element['question-index'].textContent = 'QUESTION ' + pad(state.index + 1) + ' / ' + pad(level.questions.length);
    prompt.textContent = item.prompt;
    answerButtons.forEach(({ label }, i) => { label.textContent = item.choices[i]; });
    if (answers.contains(document.activeElement)) prompt.focus({ preventScroll: true });
  }

  if (shownReveal !== reveal) {
    shownReveal = reveal;
    answerButtons.forEach(({ button }, i) => {
      button.setAttribute('aria-disabled', String(Boolean(reveal)));
      button.classList.toggle('hit', Boolean(reveal) && i === item.answer);
      button.classList.toggle('miss', Boolean(reveal) && i === reveal.choice && i !== item.answer);
    });
    feedback.classList.toggle('miss', Boolean(reveal) && reveal.type !== 'correct');
    element['feedback-title'].textContent = reveal
      ? { correct: 'Correct!', timeout: 'Time’s up!', wrong: 'Missed it!' }[reveal.type]
      : 'Goal · ' + level.required + ' of ' + level.questions.length + ' correct';
    element['feedback-note'].textContent = reveal ? item.note : '';
  }

  element.score.textContent = format(state.score);
  element['clock-fill'].style.transform = 'scaleX(' + state.time / level.seconds + ')';
  const second = Math.ceil(state.time);
  if (second !== shownSecond) {
    shownSecond = second;
    element.seconds.textContent = second + 's';
    element.seconds.setAttribute('aria-label', second + ' seconds remaining');
    clock.classList.toggle('urgent', second <= 3);
  }
}

let shownPhase;
function syncScreen() {
  const { phase, stage, correct, score } = game.state;
  if (shownPhase === phase) return;
  const previous = shownPhase;
  shownPhase = phase;
  const onTitle = phase === 'title';
  const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  title.hidden = !onTitle;
  playScreen.hidden = onTitle;
  element.pause.hidden = phase !== 'playing';
  overlay.hidden = !modal;
  layer.inert = modal;

  if (onTitle) {
    syncTitle();
    renderer.resize();
    if (previous) element.play.focus({ preventScroll: true });
  } else if (modal) {
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const finale = won && stage === LEVELS.length - 1;
    const total = game.level().questions.length;
    element['overlay-kicker'].textContent = 'STAGE ' + pad(stage + 1) + ' · ' + game.level().name.toUpperCase();
    element['overlay-title'].textContent = paused ? 'Paused' : finale ? 'Quiz legend!' : won ? 'Stage clear!' : 'So close!';
    element['overlay-note'].textContent = paused ? 'Your timer is on hold.'
      : correct + ' of ' + total + ' correct. ' + (won ? 'Nicely played.' : 'Get ' + game.level().required + ' right to clear this stage.');
    element['result-score'].textContent = paused ? '' : format(score) + ' points';
    element['result-score'].hidden = paused;
    element.continue.textContent = paused ? 'Resume' : finale ? 'Choose a stage' : won ? 'Next stage' : 'Try again';
    element.retry.hidden = phase === 'gameover';
    element.menu.hidden = finale;
    element.continue.focus({ preventScroll: true });
  } else if (previous) {
    prompt.focus({ preventScroll: true });
  }
}

function processEvents() {
  for (const event of game.drainEvents()) {
    if (event.type === 'start') renderer.clear();
    const anchor = event.choice === null || event.choice === undefined ? null : answerButtons[event.choice].button.getBoundingClientRect();
    renderer.burst(event, anchor);
    audio.play(event.type, event.streak ?? event.second);
  }
  if (game.state.score > settings.best) {
    settings.best = game.state.score;
    save();
    syncBest();
  }
}

function dispatch(action) {
  if (!game.act(action)) return false;
  if (game.state.phase === 'title') {
    renderer.clear();
    syncTitle();
  } else {
    syncRound();
  }
  syncScreen();
  processEvents();
  return true;
}

function userAction(action) {
  audio.wake();
  const changed = dispatch(action);
  if (changed && (action.type === 'select_stage' || ['menu', 'pause', 'resume'].includes(action))) audio.play('select');
}

element.previous.addEventListener('click', () => userAction({ type: 'select_stage', stage: game.state.stage - 1 }));
element.next.addEventListener('click', () => userAction({ type: 'select_stage', stage: game.state.stage + 1 }));
stageSelect.addEventListener('change', () => userAction({ type: 'select_stage', stage: Number(stageSelect.value) }));
element.play.addEventListener('click', () => userAction('start'));
element.pause.addEventListener('click', () => userAction('pause'));
element.retry.addEventListener('click', () => userAction('restart'));
element.menu.addEventListener('click', () => userAction('menu'));
element.continue.addEventListener('click', () => {
  const { phase, stage } = game.state;
  if (phase === 'paused') userAction('resume');
  if (phase === 'gameover') userAction('restart');
  if (phase === 'victory') userAction(stage + 1 < LEVELS.length ? 'next_level' : 'menu');
});
element.sound.addEventListener('click', () => {
  settings.mute = !settings.mute;
  syncSound();
  save();
  audio.wake();
  audio.play('select');
});

addEventListener('keydown', event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target === stageSelect) return;
  const phase = game.state.phase;
  const choice = 'abcd'.indexOf(event.key.toLowerCase());
  if (phase === 'playing' && (choice >= 0 || /^[1-4]$/.test(event.key))) {
    event.preventDefault();
    userAction({ type: 'answer', choice: choice >= 0 ? choice : Number(event.key) - 1 });
  }
  if (event.key === 'Escape' && ['playing', 'paused'].includes(phase)) {
    event.preventDefault();
    userAction(phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [element.continue, element.retry, element.menu].filter(button => !button.hidden);
    const endpoint = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === endpoint) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

let lastFrame = performance.now();
let elapsed = 0;
function frame(now) {
  const dt = Math.min(RULES.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  elapsed += dt;
  if (game.state.phase === 'playing' && !document.hidden) {
    game.step(dt);
    syncRound();
    syncScreen();
    processEvents();
  }
  renderer.draw(dt, elapsed, game.state.phase);
  requestAnimationFrame(frame);
}

syncSound();
syncBest();
syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('daily-meme-quiz');
