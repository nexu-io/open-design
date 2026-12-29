import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('arena');
const title = byId('title');
const hud = byId('hud');
const dialog = byId('dialog');
const select = byId('stages');
const primary = byId('result-action');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const previous = byId('previous');
const next = byId('next');
const modes = [...document.querySelectorAll('[data-mode]')];
const counters = [byId('score-one'), byId('score-two')];
const time = byId('time');
const announcer = byId('announcer');
const renderer = createRenderer(canvas);
const audio = createAudio();
const padNumber = (value) => String(value).padStart(2, '0');
const game = createGame({ onEvent(event) {
  renderer.event(event);
  audio.play(event, game.stage().game);
} });
const { state } = game;
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let lastPhase;
let lastStage;
let lastMode;
let resultAction = 'resume';

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = `${padNumber(index + 1)}  ·  ${stage.name}`;
  select.append(option);
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function updateView() {
  const stage = game.stage();
  const rule = RULES[stage.game];
  if (lastStage !== state.stageIndex || lastMode !== state.mode) {
    lastStage = state.stageIndex;
    lastMode = state.mode;
    select.value = state.stageIndex;
    previous.disabled = state.stageIndex === 0;
    next.disabled = state.stageIndex === STAGES.length - 1;
    setText(byId('stage-count'), `${padNumber(state.stageIndex + 1)} / ${STAGES.length}`);
    setText(byId('stage-rule'), rule.hint);
    setText(byId('stage-short'), rule.label);
    setText(byId('instruction'), rule.hint);
    setText(byId('rival'), state.mode === 'bot' ? 'BOT' : 'P2');
    byId('right-input').innerHTML = state.mode === 'bot' ? 'BOT RIVAL' : '<kbd>L</kbd> / TAP RIGHT';
    for (const button of modes) button.setAttribute('aria-pressed', String(state.mode === button.dataset.mode));
  }
  if (lastPhase !== state.phase) {
    const from = lastPhase;
    lastPhase = state.phase;
    const atTitle = state.phase === 'title';
    const playing = state.phase === 'playing';
    const paused = state.phase === 'paused';
    const won = state.phase === 'victory';
    const showDialog = !atTitle && !playing;
    title.hidden = !atTitle;
    hud.hidden = atTitle;
    hud.inert = showDialog;
    dialog.hidden = !showDialog;
    if (showDialog) {
      const advanced = won && state.stageIndex < STAGES.length - 1;
      const rival = state.mode === 'bot' ? 'BOT' : 'P2';
      setText(byId('result-label'), paused ? stage.name.toUpperCase() : 'ROUND COMPLETE');
      setText(byId('result-title'), paused ? 'PAUSED' : won ? 'P1 WINS' : `${rival} WINS`);
      const scores = `${state.players[0].score} – ${state.players[1].score}`;
      setText(byId('result-detail'), paused ? rule.hint : `${stage.name}  ·  ${scores}`);
      resultAction = paused ? 'resume' : advanced ? 'next_level' : 'restart';
      setText(primary, paused ? 'RESUME' : advanced ? 'NEXT STAGE' : 'PLAY AGAIN');
      primary.focus({ preventScroll: true });
    } else if (atTitle && from) play.focus({ preventScroll: true });
    else if (from && document.activeElement !== document.body) pause.focus({ preventScroll: true });
  }
  if (state.phase === 'title') return;
  counters.forEach((counter, side) => setText(counter, padNumber(state.players[side].score)));
  setText(time, state.overtime ? 'OT' : padNumber(Math.ceil(state.time)));
  const message = state.countdown > 0 ? `${Math.ceil(state.countdown)}` : state.overtime ? 'SUDDEN DEATH' : state.elapsed < .62 ? 'GO!' : '';
  setText(announcer, message);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (['start', 'restart', 'resume', 'next_level'].includes(type)) audio.unlock();
  if (['start', 'restart', 'title', 'next_level'].includes(type)) {
    if (type !== 'next_level' || (state.stageIndex < STAGES.length - 1 && !['paused', 'playing'].includes(state.phase))) renderer.clear();
  }
  const changed = game.dispatch(action);
  if (changed) updateView();
  return changed;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[state.phase];
    const { x, z } = state.players[0];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const [first, second] = state.players;
    return {
      score: first.score, rivalScore: second.score, level: state.stageIndex + 1,
      bestScore: state.record, streak: first.streak, remaining: state.time, tick: state.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function selectStage(index) { sendAction({ type: 'select_stage', index }); }
select.addEventListener('change', () => selectStage(Number(select.value)));
previous.addEventListener('click', () => selectStage(state.stageIndex - 1));
next.addEventListener('click', () => selectStage(state.stageIndex + 1));
for (const button of modes) button.addEventListener('click', () => sendAction({ type: 'set_mode', mode: button.dataset.mode }));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
primary.addEventListener('click', () => sendAction(resultAction));
byId('menu').addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  sound.setAttribute('aria-pressed', String(enabled));
  setText(sound, enabled ? 'SOUND ON' : 'SOUND OFF');
});
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  const rect = canvas.getBoundingClientRect();
  sendAction(event.clientX < rect.left + rect.width / 2 ? 'tap_left' : 'tap_right');
});
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.code === 'Tab' && !dialog.hidden) {
    event.preventDefault();
    (document.activeElement === primary ? byId('menu') : primary).focus();
    return;
  }
  if (event.code === 'Escape') {
    if (state.phase === 'playing') sendAction('pause');
    else if (state.phase === 'paused') sendAction('resume');
    return;
  }
  if (state.phase !== 'playing') return;
  const side = { KeyA: 'tap_left', ArrowLeft: 'tap_left', KeyL: 'tap_right', ArrowRight: 'tap_right' }[event.code];
  if (!side) return;
  event.preventDefault();
  audio.unlock();
  sendAction(side);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

let previousFrame;
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - (previousFrame ?? now)) * .001));
  previousFrame = now;
  if (state.phase === 'playing') {
    game.update(dt);
    updateView();
  }
  renderer.render(now * .001, state, game.stage());
  requestAnimationFrame(frame);
}
updateView();
requestAnimationFrame(frame);
bootstrapGameSdk('two-player-party');
