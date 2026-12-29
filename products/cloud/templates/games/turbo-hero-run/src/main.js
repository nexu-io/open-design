import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Sprint, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TrailAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('track');
const audio = new TrailAudio();
const renderer = new Renderer(canvas);
const game = new Sprint((event) => {
  renderer.event(event);
  audio.event(event.type);
});

const shell = byId('shell');
const stageChoice = byId('stage-choice');
const title = byId('title-screen');
const result = byId('result');
const resultMain = byId('result-main');
const guide = byId('guide');
const hud = byId('hud');
const start = byId('start');
const pause = byId('pause');
const retry = byId('retry');
const sound = byId('sound');
const progress = byId('progress');
const boostStatus = byId('turbo');
const score = byId('score');
const distance = byId('distance');
const health = Array.from({ length: RULES.maxHealth }, () => document.createElement('i'));
const stageNumber = (index) => String(index + 1).padStart(2, '0');
byId('hearts').append(...health);
for (const [index, level] of LEVELS.entries()) {
  stageChoice.add(new Option(`${stageNumber(index)} · ${level.name}`, String(index + 1)));
}

let accumulator = 0;
let previousTime;
let pointer;

function syncHUD() {
  const nextScore = String(game.score).padStart(6, '0');
  const remaining = `${Math.ceil(game.track.length - game.z)} m`;
  const turbo = game.boost > 0 ? 'TURBO ACTIVE' : game.charges ? 'TURBO READY' : 'GRAB A BOOST';
  if (score.textContent !== nextScore) score.textContent = nextScore;
  if (distance.textContent !== remaining) distance.textContent = remaining;
  if (boostStatus.textContent !== turbo) boostStatus.textContent = turbo;
  if (progress.value !== game.z / game.track.length) progress.value = game.z / game.track.length;
  health.forEach((bar, index) => bar.classList.toggle('full', index < game.health));
  byId('hearts').setAttribute('aria-label', `Integrity ${game.health} of ${RULES.maxHealth}`);
}

function syncPhase(focus = false) {
  const previous = shell.dataset.phase;
  const { phase, track, level } = game;
  shell.dataset.phase = phase;
  stageChoice.value = String(level + 1);
  title.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  pause.hidden = phase !== 'playing';
  sound.hidden = phase !== 'ready' && phase !== 'playing';
  result.hidden = phase === 'ready' || phase === 'playing';
  byId('run-name').textContent = `${stageNumber(level)} · ${track.name}`;
  if (phase !== 'ready') syncHUD();
  if (result.hidden) {
    if (focus && previous !== phase && phase === 'ready') start.focus();
    return;
  }

  const paused = phase === 'paused';
  const won = phase === 'win';
  const finalStage = level === LEVELS.length - 1;
  byId('result-stage').textContent = `Stage ${stageNumber(level)} · ${track.name}`;
  byId('result-title').textContent = paused ? 'Paused' : won ? (finalStage ? 'Crown Run Clear!' : 'Stage Clear!') : 'Wipeout';
  byId('result-text').textContent = paused ? `${Math.ceil(track.length - game.z)} m to the finish` :
    `${game.score.toLocaleString()} points · Best combo ×${game.bestCombo}`;
  retry.hidden = phase === 'loss' || (won && finalStage);
  resultMain.textContent = paused ? 'Resume' : won && !finalStage ? 'Next Stage' : 'Retry';
  if (focus && previous !== phase) resultMain.focus();
}

function sendAction(input, focus = false) {
  const before = game.phase;
  const accepted = game.action(input);
  if (accepted && (before !== game.phase || game.z === 0)) {
    if (before !== game.phase) accumulator = 0;
    if (game.phase === 'ready') renderer.reset();
    syncPhase(focus);
  }
  return accepted;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: (input) => sendAction(input),
  runSelfTests,
};

function interact(input) {
  audio.unlock();
  return sendAction(input, true);
}

start.addEventListener('click', () => interact('start'));
stageChoice.addEventListener('change', () => sendAction({ type: 'select_level', level: stageChoice.value }));
pause.addEventListener('click', () => interact('pause'));
retry.addEventListener('click', () => interact('restart'));
byId('stages').addEventListener('click', () => interact('menu'));
resultMain.addEventListener('click', () => {
  const action = game.phase === 'paused' ? 'resume' :
    game.phase === 'win' && game.level < LEVELS.length - 1 ? 'next_level' : 'restart';
  interact(action);
});
sound.addEventListener('click', () => {
  const muted = !audio.muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  sound.setAttribute('aria-pressed', String(muted));
});

const keys = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  Space: 'jump', ShiftLeft: 'slide', ShiftRight: 'slide', ArrowLeft: 'slide',
  ArrowRight: 'boost', KeyD: 'boost',
};

window.addEventListener('keydown', (event) => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat) interact(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const buttonFocused = event.target instanceof HTMLButtonElement;
  if (game.phase === 'ready' && (event.code === 'Enter' || event.code === 'Space') && !buttonFocused) {
    event.preventDefault();
    if (!event.repeat) interact('start');
    return;
  }
  const action = keys[event.code];
  if (!action || game.phase !== 'playing' || (event.code === 'Space' && buttonFocused)) return;
  event.preventDefault();
  if (!event.repeat) interact(action);
});

function handleGesture(event, final) {
  if (!pointer || pointer.id !== event.pointerId || pointer.used) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  const travel = Math.max(Math.abs(dx), Math.abs(dy));
  if (travel >= 24) {
    pointer.used = true;
    interact(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'jump' : 'slide') : (dy > 0 ? 'down' : 'up'));
  } else if (final && travel <= 9 && performance.now() - pointer.time < 450) {
    interact('boost');
  }
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), used: false };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  event.preventDefault();
});
canvas.addEventListener('pointermove', (event) => handleGesture(event, false));
canvas.addEventListener('pointerup', (event) => {
  handleGesture(event, true);
  if (pointer?.id === event.pointerId) pointer = undefined;
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (pointer?.id === event.pointerId) pointer = undefined;
});

function suspendRun() {
  pointer = undefined;
  previousTime = undefined;
  if (game.phase === 'playing') sendAction('pause');
}
window.addEventListener('blur', suspendRun);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendRun();
});
window.addEventListener('resize', () => renderer.resize());

function frame(time) {
  const dt = Math.min(RULES.maxDelta, Math.max(0, (time - (previousTime ?? time)) / 1000));
  previousTime = time;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.fixedStep && game.phase === 'playing') {
      game.step(RULES.fixedStep);
      accumulator -= RULES.fixedStep;
    }
    if (game.phase !== 'playing') syncPhase(true);
    else {
      syncHUD();
      audio.update(game);
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

syncPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('turbo-hero-run');
