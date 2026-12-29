import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD, COLORS, LEVELS, STORAGE_SLOT } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PopAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const game = new Game();
let saved = {};
try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {}; } catch {}
const progress = {
  muted: saved.muted === true,
  best: Array.isArray(saved.best) ? saved.best : [],
};
const save = () => {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); } catch {}
};
const audio = new PopAudio(progress.muted);
const canvas = byId('scene');
const machine = byId('machine');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const previous = byId('previous');
const following = byId('following');
const resultAction = byId('result-action');
const titleScreen = byId('title-screen');
const resultScrim = byId('result-scrim');
const hud = byId('hud');
const score = byId('score');
const shots = byId('shots');
const nextChip = byId('next-chip');
const nextName = byId('next-name');
const hint = byId('play-hint');
const notches = byId('notches');

let view;
let pointer = null;
let keyboardAim = false;
let resultDelay = 0;
let lastHud = '';
let resultCommand = 'restart';
const number = (n) => String(n).padStart(2, '0');
const stageLabel = () => 'Stage ' + number(game.level + 1);
const terminal = () => game.phase === 'win' || game.phase === 'loss';

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: BOARD.launchY } },
    phase: game.phase,
    result: terminal() ? game.phase : null,
  }),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function load(level, phase = 'playing') {
  game.load(level, phase);
  view?.reset();
  keyboardAim = false;
  pointer = null;
  resultDelay = 0;
  lastHud = '';
  updateHUD();
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request !== 'object') return false;
  const { type } = request;
  switch (type) {
    case 'start':
      if (game.phase !== 'ready') return false;
      load(game.level);
      return true;
    case 'restart':
      load(game.level);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      keyboardAim = false;
      pointer = null;
      updateHUD();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      updateHUD();
      return true;
    case 'next_level':
      if (game.phase !== 'win' || game.level >= LEVELS.length - 1) return false;
      load(game.level + 1);
      return true;
    case 'select_level':
      if (game.phase !== 'ready' || !Number.isInteger(request.level) || request.level < 1 || request.level > LEVELS.length) return false;
      load(request.level - 1, 'ready');
      return true;
    case 'title':
      load(game.level, 'ready');
      return true;
    case 'aim':
      keyboardAim = game.aim(request.angle);
      return keyboardAim;
    case 'shoot':
    case 'fire': {
      const fired = game.fire(request.angle);
      if (fired) keyboardAim = false;
      return fired;
    }
    default:
      return false;
  }
}

function updateHUD() {
  const end = terminal();
  const showResult = game.phase === 'paused' || (end && resultDelay <= 0);
  const signature = [game.phase, game.level, game.score, game.shotsLeft, game.misses, game.current, game.next, showResult].join('|');
  if (signature === lastHud) return;
  lastHud = signature;
  const ready = game.phase === 'ready';
  const panelWasHidden = resultScrim.hidden;
  const previousPhase = machine.dataset.phase;
  machine.dataset.phase = game.phase;
  titleScreen.hidden = !ready;
  hud.hidden = ready;
  pause.hidden = game.phase !== 'playing';
  resultScrim.hidden = !showResult;

  if (ready) {
    byId('stage-number').textContent = stageLabel() + ' / ' + LEVELS.length;
    byId('stage-name').textContent = game.stage.name;
    previous.disabled = game.level === 0;
    following.disabled = game.level === LEVELS.length - 1;
  }
  byId('hud-stage').textContent = stageLabel() + ' / ' + LEVELS.length;
  score.textContent = game.score.toLocaleString();
  shots.textContent = game.shotsLeft;
  const lamps = Array.from({ length: game.stage.missLimit }, (_, index) => {
    const lamp = document.createElement('i');
    lamp.className = index < game.misses ? 'spent' : '';
    return lamp;
  });
  notches.replaceChildren(...lamps);
  notches.title = (game.stage.missLimit - game.misses) + ' misses until the ceiling lowers';
  notches.setAttribute('aria-label', notches.title);
  const next = COLORS[game.next];
  nextChip.style.backgroundColor = next ? '#' + next.tint.toString(16).padStart(6, '0') : '';
  nextName.textContent = next?.name ?? '';
  hint.textContent = game.misses === game.stage.missLimit - 1
    ? 'Ceiling drops on next miss' : 'Drag to aim · Release to fire';

  if (game.phase === 'playing' && previousPhase !== 'playing') canvas.focus({ preventScroll: true });
  if (!showResult) return;
  const won = game.phase === 'win';
  const last = game.level === LEVELS.length - 1;
  const paused = game.phase === 'paused';
  byId('result-stage').textContent = stageLabel() + ' · ' + game.stage.name;
  byId('result-title').textContent = paused ? 'Paused' : won ? (last ? 'Crown claimed!' : 'Stage cleared!') : 'Run over';
  const best = progress.best[game.level] ?? 0;
  byId('result-score').textContent = paused
    ? 'Arrow keys to aim · Space to fire'
    : 'Score ' + game.score.toLocaleString() + ' · Best ' + best.toLocaleString();
  resultCommand = paused ? 'resume' : won ? (last ? 'title' : 'next_level') : 'restart';
  resultAction.textContent = paused ? 'Resume' : won ? (last ? 'Stage select' : 'Next stage') : 'Try again';
  byId('home').hidden = won && last;
  if (panelWasHidden) resultAction.focus({ preventScroll: true });
}

function syncSound() {
  sound.setAttribute('aria-pressed', String(progress.muted));
  sound.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
}

function select(offset) {
  audio.unlock();
  if (sendAction({ type: 'select_level', level: game.level + 1 + offset })) audio.play('select');
}

previous.addEventListener('click', () => select(-1));
following.addEventListener('click', () => select(1));
play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
pause.addEventListener('click', () => sendAction('pause'));
resultAction.addEventListener('click', () => {
  audio.unlock();
  sendAction(resultCommand);
});
byId('home').addEventListener('click', () => {
  sendAction('title');
  play.focus({ preventScroll: true });
});
sound.addEventListener('click', () => {
  audio.muted = progress.muted = !progress.muted;
  audio.unlock();
  audio.play('select');
  syncSound();
  save();
});

canvas.addEventListener('pointerdown', (event) => {
  if (!view || !event.isPrimary || event.button !== 0 || game.phase !== 'playing' || game.shot) return;
  audio.unlock();
  pointer = event.pointerId;
  keyboardAim = false;
  canvas.setPointerCapture(pointer);
  game.aim(view.aimAt(event.clientX, event.clientY));
});
canvas.addEventListener('pointermove', (event) => {
  if (pointer === event.pointerId) game.aim(view.aimAt(event.clientX, event.clientY));
});
canvas.addEventListener('pointerup', (event) => {
  if (pointer !== event.pointerId) return;
  pointer = null;
  sendAction({ type: 'fire', angle: view.aimAt(event.clientX, event.clientY) });
});
function cancelPointer(event) {
  if (pointer === event.pointerId) pointer = null;
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    if (game.phase === 'ready' && !event.repeat) select(direction);
    else if (game.phase === 'playing') sendAction({ type: 'aim', angle: game.angle + direction * 0.055 });
  } else if (!event.repeat && (event.key === ' ' || event.key === 'Enter')) {
    event.preventDefault();
    audio.unlock();
    if (game.phase === 'ready') sendAction('start');
    else sendAction('fire');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let previousFrame;
function frame(now) {
  const dt = Math.max(0, Math.min(1 / 30, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  const wasPlaying = game.phase === 'playing';
  game.update(dt);
  for (const event of game.events) {
    view.effect(event);
    audio.play(event.type, event);
  }
  game.events.length = 0;
  if (wasPlaying && terminal()) {
    resultDelay = game.phase === 'win' ? 0.76 : 0.43;
    if (game.score > (progress.best[game.level] ?? 0)) {
      progress.best[game.level] = game.score;
      save();
    }
    audio.play(game.phase);
  }
  resultDelay -= dt;
  updateHUD();
  view.draw(game, game.phase === 'paused' ? 0 : dt, game.phase === 'playing' && (pointer !== null || keyboardAim));
  requestAnimationFrame(frame);
}

syncSound();
updateHUD();
try {
  view = new Renderer(canvas, byId('floats'));
  requestAnimationFrame(frame);
} catch (error) {
  console.error(error);
  byId('error').hidden = false;
  titleScreen.hidden = true;
  sound.hidden = true;
}
bootstrapGameSdk('crazy-ball-bubble3d');
