import { bootstrapGameSdk } from './sdk.js';
import { PALETTES, SETTINGS, STAGES } from './config.js';
import { createGame, getState, getStats, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const app = $('app');
const canvas = $('field');
const { game, act, update } = createGame();
const audio = createAudio();
const stageSelect = $('stage');
const title = $('title');
const hud = $('hud');
const overlay = $('overlay');
const continueButton = $('continue');
const format = new Intl.NumberFormat('en');
let pointer;
let previousTime;
let lastPhase;
let lastLevel;

function setText(id, value) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}

function sync() {
  const { phase, level, mode, time, score, blooms, tree } = game;
  const stage = STAGES[level];
  const free = mode === 'free';
  if (lastLevel !== level) {
    stageSelect.value = String(level);
    $('previous').disabled = level === 0;
    $('following').disabled = level === STAGES.length - 1;
    app.style.setProperty('--accent', PALETTES[stage.palette].tip);
    lastLevel = level;
  }
  if (lastPhase !== phase) {
    app.dataset.phase = phase;
    title.hidden = phase !== 'ready';
    hud.hidden = phase === 'ready';
    overlay.hidden = phase === 'ready' || phase === 'playing';
    hud.inert = !overlay.hidden;
    if (phase !== 'playing') clearPointer();

    if (!overlay.hidden) {
      const complete = phase === 'win' && level === STAGES.length - 1;
      setText('overlay-label', phase === 'paused' ? 'GARDEN AT REST' : stage.name.toUpperCase());
      setText('overlay-heading', {
        paused: 'Paused',
        win: complete ? 'Garden complete' : 'Full bloom',
        loss: 'Time ran out',
      }[phase]);
      setText('overlay-copy', {
        paused: 'Your branches will be here when you return.',
        win: format.format(score) + ' points · ' + blooms + (blooms === 1 ? ' bloom grown' : ' blooms grown'),
        loss: 'Keep tapping or swiping to reach the next bloom.',
      }[phase]);
      setText('continue', { paused: 'Resume', win: complete ? 'Stage select' : 'Next stage', loss: 'Try again' }[phase]);
      $('restart').hidden = phase === 'loss';
      $('garden').hidden = complete;
      continueButton.focus({ preventScroll: true });
    } else if (lastPhase) {
      (phase === 'ready' ? $('play') : app).focus({ preventScroll: true });
    }
    lastPhase = phase;
  }
  if (phase === 'ready') {
    setText('mode', free ? 'Free play' : 'Challenge');
    $('mode').setAttribute('aria-pressed', String(free));
    return;
  }

  setText('hud-stage', `STAGE ${String(level + 1).padStart(2, '0')} · ${stage.name.toUpperCase()}`);
  setText('score', format.format(score));
  const goal = free ? 'Free play · ' + blooms + ' grown' : `BLOOMS ${blooms} / ${stage.blooms}`;
  setText('hint', score === 0 ? 'Tap or swipe to grow' : goal);
  setText('remaining', free ? `${tree.charge} / ${stage.beats} growth` : `${Math.ceil(time)}s left`);
  const progress = phase === 'win' ? 1 : free ? tree.charge / stage.beats : (blooms + tree.charge / stage.beats) / stage.blooms;
  $('fill').style.transform = `scaleX(${progress})`;
}

function clearPointer() {
  if (!pointer) return;
  const { id } = pointer;
  pointer = undefined;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function sendAction(action) {
  const options = typeof action === 'string' ? {} : action ?? {};
  let type = typeof action === 'string' ? action : options.type ?? options.action;
  if (type === 'tap' || type === 'swipe') type = 'grow';
  const accepted = act(type, options);
  if (accepted && type === 'grow') audio.play(accepted, STAGES[game.level]);
  if (accepted) {
    if (type === 'start' || type === 'restart') clearPointer();
    sync();
  }
  return Boolean(accepted);
}

window.__omGame = {
  getState: () => getState(game),
  getStats: () => getStats(game),
  sendAction,
  runSelfTests,
};

const renderer = createRenderer(canvas);
STAGES.forEach((stage, index) => {
  const label = `${String(index + 1).padStart(2, '0')}  ·  ${stage.name}`;
  stageSelect.add(new Option(label, String(index)));
});
const selectStage = level => sendAction({ type: 'stage', level });
stageSelect.addEventListener('change', () => selectStage(Number(stageSelect.value)));
$('previous').addEventListener('click', () => selectStage(game.level - 1));
$('following').addEventListener('click', () => selectStage(game.level + 1));
$('mode').addEventListener('click', () => sendAction('mode'));
$('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
$('pause').addEventListener('click', () => sendAction('pause'));
$('restart').addEventListener('click', () => sendAction('restart'));
$('garden').addEventListener('click', () => sendAction('title'));
$('sound').addEventListener('click', () => {
  const enabled = audio.toggle();
  setText('sound', enabled ? 'Sound on' : 'Sound off');
  $('sound').setAttribute('aria-pressed', String(enabled));
});
continueButton.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (game.level < STAGES.length - 1) sendAction('next_level');
  else sendAction('title');
});

function growAt(event, intensity) {
  const rect = canvas.getBoundingClientRect();
  return sendAction({
    type: 'grow', x: 2 * (event.clientX - rect.left) / rect.width - 1,
    z: 2 * (event.clientY - rect.top) / rect.height - 1, intensity,
  });
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer || (game.phase !== 'ready' && game.phase !== 'playing')) return;
  audio.unlock();
  if (game.phase === 'ready') sendAction('start');
  growAt(event, 1);
  if (game.phase !== 'playing') return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, travel: 0 };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const gesture = pointer;
  gesture.travel += Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y);
  gesture.x = event.clientX;
  gesture.y = event.clientY;
  if (gesture.travel >= SETTINGS.swipeStep && growAt(event, 2)) gesture.travel = 0;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => { if (pointer?.id === event.pointerId) pointer = undefined; });
}

window.addEventListener('keydown', event => {
  if (event.repeat && event.code !== 'Space') return;
  if (event.code === 'Escape' && sendAction(game.phase === 'paused' ? 'resume' : 'pause')) {
    event.preventDefault();
  } else if (event.code === 'Space' && !event.target.closest?.('button, select') && game.phase === 'playing') {
    event.preventDefault();
    audio.unlock();
    sendAction('grow');
  }
});

function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - (previousTime ?? now)) / 1000));
  previousTime = now;
  if (dt > 0) update(dt);
  renderer.draw(game);
  if (game.phase !== 'ready') sync();
  requestAnimationFrame(frame);
}
window.addEventListener('resize', renderer.resize);
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('n2itqfitdhkxnjx0qw8trf-sv');
