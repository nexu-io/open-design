'use strict';

import { bootstrapGameSdk } from './sdk.js';
const game = new BubbleGame();
const byId = id => document.getElementById(id);
const stageSelect = byId('stage');

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: input => {
    const action = input === 'start' ? { type: 'start', level: Number(stageSelect.value) } : input;
    return dispatch(action);
  },
  runSelfTests: bubbleSelfTests,
};

const canvas = byId('arena');
const renderer = new BubbleRenderer(canvas);
const audio = new BubbleAudio();
const title = byId('title-screen');
const hud = byId('hud');
const overlay = byId('overlay');
const score = byId('score');
const progress = byId('progress');
const progressLabel = byId('progress-label');
const continueButton = byId('continue');
const sound = byId('sound');
const swap = byId('swap');
let activePointer = null;
let uiPhase;
let uiStage;

STAGES.forEach((stage, i) => {
  stageSelect.add(new Option(String(i + 1).padStart(2, '0') + ' · ' + stage.name, i + 1));
});

function syncSound() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
}

function writeText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function syncHud() {
  const phaseChanged = uiPhase !== game.phase;
  if (phaseChanged || uiStage !== game.stage) {
    uiPhase = game.phase;
    uiStage = game.stage;
    const stageLabel = 'Stage ' + (game.stage + 1) + ' · ' + game.level.name;
    const finished = game.phase === 'win' || game.phase === 'loss';
    title.hidden = game.phase !== 'ready';
    hud.hidden = game.phase === 'ready';
    hud.inert = game.phase !== 'playing';
    overlay.hidden = game.phase !== 'paused' && !finished;
    writeText(byId('stage-label'), stageLabel);
    if (!overlay.hidden) {
      writeText(byId('overlay-stage'), stageLabel);
      writeText(byId('overlay-title'), {
        paused: 'Taking a dip?',
        win: game.stage === STAGES.length - 1 ? 'Bath complete!' : 'Stage cleared!',
        loss: 'Bubbles got away!',
      }[game.phase]);
      writeText(byId('overlay-detail'), finished
        ? game.popped + ' bubbles popped · ' + game.score.toLocaleString('en-US') + ' points'
        : 'Your bubbles will be here when you get back.');
      writeText(continueButton, game.phase === 'paused' ? 'Resume'
        : game.phase === 'win' && game.stage < STAGES.length - 1 ? 'Next stage' : 'Play again');
    }
    if (phaseChanged) {
      activePointer = null;
      if (!overlay.hidden) continueButton.focus({ preventScroll: true });
      else if (game.phase === 'playing') canvas.focus({ preventScroll: true });
    }
  }
  if (!hud.hidden) {
    writeText(score, game.score.toLocaleString('en-US'));
    writeText(progressLabel, game.popped + ' / ' + game.level.goal);
    if (progress.max !== game.level.goal) progress.max = game.level.goal;
    if (progress.value !== Math.min(game.popped, game.level.goal)) progress.value = game.popped;
    swap.disabled = !game.next || game.loaded === game.next;
  }
}

function dispatch(input) {
  const type = typeof input === 'string' ? input : input?.type;
  if (!game.action(input)) return false;
  if (['start', 'restart', 'title', 'next_level'].includes(type)) {
    renderer.clearEffects();
    stageSelect.value = String(game.stage + 1);
  }
  syncHud();
  return true;
}

function pointerPosition(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * FIELD.width / bounds.width,
    y: (event.clientY - bounds.top) * FIELD.height / bounds.height,
  };
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || activePointer !== null || event.button !== 0) return;
  audio.unlock();
  activePointer = event.pointerId;
  canvas.setPointerCapture(event.pointerId);
  const { x, y } = pointerPosition(event);
  game.aimAt(x, y);
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || (event.pointerId !== activePointer && event.pointerType !== 'mouse')) return;
  const { x, y } = pointerPosition(event);
  game.aimAt(x, y);
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== activePointer) return;
  activePointer = null;
  dispatch({ type: 'shoot', ...pointerPosition(event) });
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === activePointer) activePointer = null;
  });
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    dispatch(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.target.closest?.('button, select')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    game.aim = clamp(game.aim + (event.key === 'ArrowLeft' ? -.055 : .055), -FIELD.maxAim, FIELD.maxAim);
  } else if (event.code === 'Space' || event.key.toLowerCase() === 'x') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    dispatch(event.code === 'Space' ? 'shoot' : 'swap');
  }
});

byId('play').addEventListener('click', () => {
  audio.unlock();
  dispatch({ type: 'start', level: Number(stageSelect.value) });
});
byId('pause').addEventListener('click', () => dispatch('pause'));
swap.addEventListener('click', () => {
  audio.unlock();
  dispatch('swap');
  if (game.phase === 'playing') canvas.focus({ preventScroll: true });
});
sound.addEventListener('click', () => { audio.toggle(); syncSound(); });
continueButton.addEventListener('click', () => {
  audio.unlock();
  dispatch(game.phase === 'paused' ? 'resume'
    : game.phase === 'win' && game.stage < STAGES.length - 1 ? 'next_level' : 'restart');
});
byId('exit').addEventListener('click', () => {
  dispatch('title');
  byId('play').focus({ preventScroll: true });
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

function resizeCanvas() {
  const bounds = canvas.getBoundingClientRect();
  const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
  canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
}
new ResizeObserver(resizeCanvas).observe(canvas);
resizeCanvas();
syncSound();
syncHud();

let previousFrame;
function frame(now) {
  const dt = previousFrame === undefined ? 0 : clamp((now - previousFrame) / 1000, 0, FIELD.maxFrame);
  previousFrame = now;
  game.step(dt);
  for (const event of game.events) {
    renderer.effect(event);
    audio.play(event);
  }
  game.events.length = 0;
  renderer.draw(game, dt);
  syncHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('bubble-bath-pop');
