import { bootstrapGameSdk } from './sdk.js';
import { BIKE, STAGES, STAGE_NUMBER } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
window.__omGame = {
  getState: game.snapshot,
  getStats: game.stats,
  sendAction,
  runSelfTests,
};

const byId = (id) => document.getElementById(id);
const root = byId('game');
const canvas = byId('track');
const renderer = createRenderer(canvas);
const audio = createAudio();
const stageSelect = byId('stage');
const progress = byId('progress');
const integrity = [...byId('integrity').children];
const charge = [...byId('charge').children];
const overlay = byId('overlay');
const continueButton = byId('continue');
const compact = matchMedia('(max-aspect-ratio: 1/1)');
const soundButton = byId('sound');
let primaryAction = 'resume';
let muted = false;
let pointer = null;
let previous = null;
let clock = 0;
let displayedPhase = '';
let displayedLevel = -1;

for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(STAGE_NUMBER(index) + ' · ' + stage.name, String(index + 1)));
}

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function updateHUD() {
  const { state } = game;
  const { stage, phase, level, integrity: health } = state;
  const title = phase === 'title';
  const playing = phase === 'playing';
  if (level !== displayedLevel) {
    stageSelect.value = String(level + 1);
    setText(byId('stage-zone'), stage.zone);
    setText(byId('hud-stage'), 'STAGE ' + STAGE_NUMBER(level) + ' / ' + STAGES.length);
    setText(byId('hud-name'), stage.name);
    displayedLevel = level;
  }
  if (displayedPhase !== phase) {
    root.dataset.phase = phase;
    byId('title').hidden = !title;
    byId('guide').hidden = !title;
    byId('hud').hidden = title;
    byId('pause').hidden = !playing;
    byId('race-foot').hidden = !playing;
    overlay.hidden = title || playing;
    byId('sound').inert = !overlay.hidden;

    if (!overlay.hidden) {
      setText(byId('result-stage'), 'STAGE ' + STAGE_NUMBER(level) + ' · ' + stage.name.toUpperCase());
      const final = level === STAGES.length - 1;
      const content = {
        paused: ['Paused', 'Take a breather.', 'Resume', 'resume'],
        gameover: ['Bike wrecked', state.score.toLocaleString() + ' points · Try a new line through the traps.', 'Retry stage', 'restart'],
        victory: [final ? 'Canyon conquered' : 'Stage clear', state.score.toLocaleString() +
          ' points · Best combo ×' + state.bestCombo, final ? 'Ride again' : 'Next stage', final ? 'restart' : 'next_level'],
      }[phase];
      setText(byId('result-title'), content[0]);
      setText(byId('result-detail'), content[1]);
      setText(continueButton, content[2]);
      primaryAction = content[3];
      continueButton.focus({ preventScroll: true });
    } else if (displayedPhase) {
      (title ? byId('play') : canvas).focus({ preventScroll: true });
    }
    displayedPhase = phase;
  }
  if (title) return;
  const percent = state.z / stage.length;
  progress.firstElementChild.style.transform = 'scaleX(' + percent + ')';
  const complete = String(Math.floor(percent * 100));
  if (progress.getAttribute('aria-valuenow') !== complete) progress.setAttribute('aria-valuenow', complete);
  setText(byId('score'), String(state.score).padStart(5, '0'));
  setText(byId('speed'), Math.round(state.speed * 3.6));
  if (byId('integrity').getAttribute('aria-label') !== health + ' of ' + BIKE.integrity + ' integrity') {
    byId('integrity').setAttribute('aria-label', health + ' of ' + BIKE.integrity + ' integrity');
  }
  integrity.forEach((segment, index) => segment.classList.toggle('active', index < health));
  charge.forEach((segment, index) => segment.classList.toggle('active', index < state.charge));
  const charged = state.charge >= BIKE.chargeNeeded && state.boost === 0;
  byId('boost').disabled = !charged;
  const hint = state.boost > 0 ? 'Overdrive · Traps break on impact' :
    charged ? 'Boost ready · ↓ or swipe down' :
      level === 1 && state.rowIndex < 3 ? 'Hop over spike strips · ↑ or swipe up' :
        level === 3 && state.rowIndex < 4 ? 'Signal gates open on green' : 'Collect 3 cells to boost';
  setText(byId('race-hint'), hint);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.act(action)) return false;
  if (type === 'start' || type === 'restart' || type === 'resume' || type === 'next_level') audio.unlock();
  updateHUD();
  return true;
}

byId('play').addEventListener('click', () => sendAction('start'));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
continueButton.addEventListener('click', () => sendAction(primaryAction));
for (const button of root.querySelectorAll('[data-action]')) {
  button.addEventListener('click', () => sendAction(button.dataset.action));
}
soundButton.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  soundButton.setAttribute('aria-pressed', String(muted));
  setText(soundButton, muted ? 'Sound off' : 'Sound on');
});

const driving = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'jump', ArrowDown: 'boost', ' ': 'jump' };
window.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target === stageSelect) return;
  const { phase } = game.state;
  if (event.key === 'Tab' && !overlay.hidden) {
    const stageButton = byId('stages');
    event.preventDefault();
    (document.activeElement === continueButton ? stageButton : continueButton).focus();
  } else if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (phase === 'playing' || phase === 'paused') {
      event.preventDefault();
      if (!event.repeat) sendAction(phase === 'playing' ? 'pause' : 'resume');
    }
  } else if (phase === 'playing' && Object.hasOwn(driving, event.key)) {
    if (event.key === ' ' && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    if (!event.repeat) sendAction(driving[event.key]);
  } else if (phase === 'title' && event.key === 'Enter' && event.target === document.body) {
    event.preventDefault();
    sendAction('start');
  }
});

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.state.phase !== 'playing') return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointerup', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) >= 22) {
    sendAction(Math.abs(dx) >= Math.abs(dy) ? dx > 0 ? 'right' : 'left' : dy > 0 ? 'boost' : 'jump');
  } else {
    const bounds = canvas.getBoundingClientRect();
    const position = (event.clientX - bounds.left) / bounds.width;
    sendAction({ type: 'lane', lane: position < 0.4 ? -1 : position > 0.6 ? 1 : 0 });
  }
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
updateHUD();

function frame(now) {
  const dt = previous === null ? 0 : Math.min(0.045, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (game.state.phase !== 'paused') clock += dt;
  game.step(dt);
  const events = game.drain();
  renderer.events(events, game.state);
  renderer.draw(game.state, dt, clock, compact.matches);
  audio.events(events);
  audio.update(game.state);
  updateHUD();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('moto-trap');
