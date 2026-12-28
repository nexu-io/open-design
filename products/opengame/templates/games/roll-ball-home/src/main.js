import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PHYSICS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { TrackAudio } from './audio.js';
import { GameRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('track');
const soundButton = byId('sound');
const stageSelect = byId('stage-select');
const modal = byId('modal-layer');
const phaseMain = byId('phase-main');
const gesture = byId('gesture');
const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const motionCodes = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
const held = new Set();
const STORAGE_SLOT = 'roll-ball-home-save-v2';

function readSave() {
  try {
    const record = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    if (record && typeof record === 'object') return record;
  } catch {
    // Storage can be unavailable in embedded or private browsing.
  }
  return {};
}

const save = readSave();
const audio = new TrackAudio(save.sound !== false);
const stepSize = 1 / 120;
let view;
let drag = null;
let bridgeInput = [0, 0];
let accumulator = 0;
let lastFrame;
let visiblePhase = '';

function store() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(save));
  } catch {
    // Gameplay remains available without persistent storage.
  }
}

function releaseInput() {
  const id = drag?.id;
  drag = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  gesture.classList.remove('active');
  held.clear();
  bridgeInput = [0, 0];
}

function load(index, phase) {
  if (!game.load(index, phase)) return false;
  accumulator = 0;
  releaseInput();
  view?.setLevel(game);
  showPhase();
  if (phase === 'playing') {
    audio.unlock();
    audio.play('start');
  }
  return true;
}

function pause() {
  if (game.phase !== 'playing') return false;
  releaseInput();
  game.phase = 'paused';
  audio.roll(0);
  showPhase();
  return true;
}

function resume() {
  if (game.phase !== 'paused') return false;
  game.phase = 'playing';
  accumulator = 0;
  audio.unlock();
  showPhase();
  return true;
}

function sendAction(input) {
  const action = typeof input === 'string' ? input : input?.type ?? input?.action;
  switch (action) {
    case 'start':
    case 'restart':
      return load(input?.level === undefined ? game.index : Number(input.level) - 1, 'playing');
    case 'pause': return pause();
    case 'resume': return resume();
    case 'next_level': return load(game.index + 1, 'playing');
    case 'select_level': return load(Number(input.level) - 1, 'title');
    case 'menu': return load(game.index, 'title');
    case 'stop':
    case 'release':
      bridgeInput = [0, 0];
      return true;
    case 'steer':
    case 'drag':
    case 'move': {
      const x = Number(input.x ?? input.dx ?? 0);
      const z = Number(input.z ?? input.y ?? input.dy ?? 0);
      if (game.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      const scale = Math.max(1, Math.hypot(x, z));
      bridgeInput = [x / scale, z / scale];
      return true;
    }
    case 'up':
    case 'left':
    case 'down':
    case 'right':
      if (game.phase !== 'playing') return false;
      bridgeInput = motionCodes[`Arrow${action[0].toUpperCase()}${action.slice(1)}`];
      return true;
    default: return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.ball.x, z: game.ball.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({
    score: game.score,
    level: game.index + 1,
    tick: game.tick,
    gems: game.gems.size,
    lives: game.lives,
    combo: game.combo,
    time: Math.round(game.time * 1000) / 1000,
  }),
  sendAction,
  runSelfTests,
};

function showPhase() {
  const { phase, index, level } = game;
  const isTitle = phase === 'title';
  const isDialog = phase !== 'playing' && !isTitle;
  const changed = phase !== visiblePhase;
  visiblePhase = phase;
  root.dataset.phase = phase;
  byId('title-heading').hidden = isTitle === false;
  byId('launch-panel').hidden = isTitle === false;
  byId('hud').hidden = isTitle;
  byId('play-controls').hidden = isTitle;
  byId('play-controls').inert = isDialog;
  modal.hidden = !isDialog;

  const number = String(index + 1).padStart(2, '0');
  byId('stage-number').textContent = `STAGE ${number} / ${LEVELS.length}`;
  byId('stage-name').textContent = level.name;
  byId('hud-stage').textContent = `STAGE ${number} / ${LEVELS.length}`;
  byId('hud-name').textContent = level.name;
  byId('stage-tip').textContent = level.tip;
  byId('previous').disabled = index === 0;
  byId('next').disabled = index === LEVELS.length - 1;
  stageSelect.value = String(index);
  paintHud();

  if (isDialog) {
    const final = index === LEVELS.length - 1;
    const content = {
      paused: ['ON HOLD', 'Paused', 'Your ball will be here when you’re ready.', 'Resume', 'resume'],
      victory: [final ? 'FINAL STAGE CLEAR' : 'STAGE CLEAR', 'Home safe', `${game.score.toLocaleString()} points · ${game.gems.size} / 3 gems`, final ? 'Stage select' : 'Next stage', final ? 'menu' : 'next_level'],
      gameover: ['OUT OF ATTEMPTS', 'Lost in transit', 'Take another run at the skyway.', 'Try again', 'restart'],
    }[phase];
    [byId('phase-kicker').textContent, byId('phase-title').textContent, byId('phase-copy').textContent, phaseMain.textContent, phaseMain.dataset.action] = content;
    byId('phase-retry').hidden = phase === 'gameover';
    byId('phase-map').hidden = phase === 'victory' && final;
    if (changed) phaseMain.focus({ preventScroll: true });
  } else if (changed) {
    if (isTitle) byId('play').focus({ preventScroll: true });
    else if (document.activeElement !== document.body) document.activeElement.blur();
  }
}

function paintHud() {
  const score = byId('score');
  const gems = byId('gems');
  const lives = byId('lives');
  const scoreText = String(game.score);
  if (score.textContent !== scoreText) score.textContent = scoreText;
  Array.from(gems.children).forEach((element, i) => element.classList.toggle('active', i < game.gems.size));
  Array.from(lives.children).forEach((element, i) => element.classList.toggle('active', i < game.lives));
  gems.setAttribute('aria-label', `${game.gems.size} of 3 gems`);
  lives.setAttribute('aria-label', `${game.lives} attempts left`);
  const timed = game.level.switches?.find(plate => plate.duration && game.switches[plate.id] > game.time);
  byId('bridge-clock').hidden = !timed;
  if (timed) {
    const remaining = game.switches[timed.id] - game.time;
    byId('bridge-time').value = remaining / timed.duration;
    byId('bridge-seconds').textContent = `${remaining.toFixed(1)}s`;
  }
}

function paintSound() {
  soundButton.setAttribute('aria-pressed', String(audio.enabled));
  byId('sound-label').textContent = audio.enabled ? 'Sound on' : 'Sound off';
}

LEVELS.forEach((level, i) => stageSelect.add(new Option(`${String(i + 1).padStart(2, '0')} · ${level.name}`, i)));
showPhase();
paintSound();
byId('play').addEventListener('click', () => sendAction('start'));
byId('previous').addEventListener('click', () => load(game.index - 1, 'title'));
byId('next').addEventListener('click', () => load(game.index + 1, 'title'));
stageSelect.addEventListener('change', () => load(Number(stageSelect.value), 'title'));
byId('pause').addEventListener('click', pause);
phaseMain.addEventListener('click', () => sendAction(phaseMain.dataset.action));
byId('phase-retry').addEventListener('click', () => sendAction('restart'));
byId('phase-map').addEventListener('click', () => sendAction('menu'));
soundButton.addEventListener('click', () => {
  save.sound = audio.toggle();
  paintSound();
  store();
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
  audio.unlock();
  const rect = canvas.getBoundingClientRect();
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dz: 0 };
  canvas.setPointerCapture(event.pointerId);
  gesture.style.setProperty('--gesture-x', `${event.clientX - rect.left}px`);
  gesture.style.setProperty('--gesture-y', `${event.clientY - rect.top}px`);
  gesture.style.setProperty('--stick-x', '0px');
  gesture.style.setProperty('--stick-y', '0px');
  gesture.classList.add('active');
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const x = event.clientX - drag.x;
  const z = event.clientY - drag.y;
  const distance = Math.hypot(x, z);
  const scale = Math.max(46, distance);
  const strength = Math.min(1, Math.max(0, distance - 4) / 42);
  drag.dx = distance ? x / distance * strength : 0;
  drag.dz = distance ? z / distance * strength : 0;
  gesture.style.setProperty('--stick-x', `${x / scale * 19}px`);
  gesture.style.setProperty('--stick-y', `${z / scale * 19}px`);
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (drag?.id === event.pointerId) {
      drag = null;
      gesture.classList.remove('active');
    }
  });
}

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing') pause();
    else if (game.phase === 'paused') resume();
    return;
  }
  if (event.code === 'Tab' && !modal.hidden) {
    const items = [...modal.querySelectorAll('button:not([hidden])')];
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.code in motionCodes && game.phase === 'playing') {
    event.preventDefault();
    audio.unlock();
    held.add(event.code);
  }
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
  lastFrame = undefined;
});

function steering() {
  if (drag) return [drag.dx, drag.dz];
  if (!held.size) return bridgeInput;
  let x = 0;
  let z = 0;
  for (const code of held) {
    x += motionCodes[code][0];
    z += motionCodes[code][1];
  }
  return [x, z];
}

function consumeEvents() {
  for (const event of game.events.splice(0)) {
    view?.event(event);
    audio.play(event.type, event.combo);
    if (event.type === 'win') {
      save.best ??= {};
      save.best[game.index] = Math.max(save.best[game.index] ?? 0, game.score);
      store();
    }
  }
}

function frame(timestamp) {
  const dt = lastFrame === undefined ? 0 : Math.min((timestamp - lastFrame) / 1000, 0.064);
  lastFrame = timestamp;
  if (game.phase === 'playing') {
    accumulator += dt;
    const [x, z] = steering();
    while (accumulator >= stepSize && game.phase === 'playing') {
      game.step(stepSize, x, z);
      accumulator -= stepSize;
    }
    consumeEvents();
    if (game.phase !== 'playing') {
      releaseInput();
      showPhase();
    } else {
      paintHud();
    }
  }
  const speed = Math.hypot(game.ball.vx, game.ball.vz);
  audio.roll(game.phase === 'playing' && game.ball.surface ? speed : 0);
  view?.draw(game, dt);
  requestAnimationFrame(frame);
}

try {
  view = new GameRenderer(canvas, byId('popups'), byId('view-area'));
  view.setLevel(game);
} catch (error) {
  console.error(error);
  byId('error').hidden = false;
  byId('play').disabled = true;
}
requestAnimationFrame(frame);
bootstrapGameSdk('roll-ball-home');
