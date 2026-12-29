import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DIRECTIONS, RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'longcat.v2';
const byId = id => document.getElementById(id);
const shell = byId('game');
const canvas = byId('scene');
const anchor = byId('board-anchor');
const initialProgress = () => ({ cleared: [], muted: false });
function readProgress() {
  try {
    const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return {
      cleared: Array.isArray(data?.cleared) ? data.cleared.filter(index => Number.isInteger(index) && STAGES[index]) : [],
      muted: data?.muted === true,
    };
  } catch {
    return initialProgress();
  }
}

const progress = readProgress();
const game = createGame();
const demo = createGame();
const renderer = createRenderer(canvas, anchor);
const audio = createAudio(progress.muted);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let previewMove = 0;
let previewWait = 0;
let lastTime;
let visualTime = 0;
let pointer = null;
let queuedDirection = null;

window.__omGame = {
  getState() {
    const { head, phase } = game.state;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: head.x, z: head.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, index, tick, moves, seconds, collected, total } = game.state;
    return { score, level: index + 1, tick, moves, seconds, sunDrops: collected.size, totalSunDrops: total };
  },
  sendAction,
  runSelfTests,
};

function saveProgress() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress));
  } catch {
    // Progress remains available in memory when storage is disabled.
  }
}

const stageButtons = STAGES.map(({ name }, index) => {
  const button = document.createElement('button');
  const number = String(index + 1).padStart(2, '0');
  button.type = 'button';
  button.className = 'stage';
  button.textContent = number;
  button.title = name;
  button.dataset.action = 'select_level';
  button.dataset.index = index;
  byId('stages').append(button);
  return button;
});

function updateSound() {
  const sound = byId('sound');
  sound.setAttribute('aria-pressed', String(progress.muted));
  sound.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
  sound.lastElementChild.textContent = progress.muted ? 'Sound off' : 'Sound on';
}

function setButton(id, text, action) {
  const button = byId(id);
  button.textContent = text;
  button.dataset.action = action;
}

function syncHud() {
  const { stage, index, phase, score, total, collected, reason } = game.state;
  const number = String(index + 1).padStart(2, '0');
  shell.dataset.phase = phase;
  byId('title-panel').hidden = phase !== 'ready';
  byId('play-panel').hidden = phase !== 'playing';
  byId('result-panel').hidden = !['paused', 'win', 'loss'].includes(phase);
  byId('home').hidden = phase === 'ready';
  byId('stage-name').textContent = stage.name;
  byId('selection-label').textContent = phase === 'ready' ? 'Choose a stage' : 'Stage ' + number;
  byId('board-kicker').textContent = phase === 'ready' ? 'Meadow trail' : stage.name;
  byId('board-count').textContent = number + ' / ' + STAGES.length;
  byId('play-kicker').lastElementChild.textContent = 'Stage ' + number;
  byId('play-title').textContent = stage.name;
  byId('sun-count').textContent = collected.size + ' / ' + total;
  byId('score').textContent = score;
  byId('undo').disabled = !game.canUndo();
  byId('play-hint').textContent = collected.size === total
    ? 'Every sun drop is collected. Head for the den!'
    : 'Swipe or tap a tile to slide. Your tail blocks the way back.';
  stageButtons.forEach((button, buttonIndex) => {
    const cleared = progress.cleared.includes(buttonIndex);
    button.dataset.cleared = cleared;
    button.setAttribute('aria-current', String(buttonIndex === index));
    button.setAttribute('aria-label', `Stage ${buttonIndex + 1}, ${STAGES[buttonIndex].name}${cleared ? ', cleared' : ''}`);
  });

  if (phase === 'paused') {
    byId('result-kicker').textContent = 'Stage ' + number;
    byId('result-title').textContent = 'Taking a breather';
    byId('result-copy').textContent = 'Resume your trail whenever you’re ready.';
    setButton('result-primary', 'Resume', 'resume');
    setButton('result-secondary', 'Restart', 'restart');
  } else if (phase === 'win') {
    const last = index === STAGES.length - 1;
    byId('result-kicker').textContent = 'Stage ' + number + ' cleared';
    byId('result-title').textContent = last ? 'Home at last!' : 'Safe and sound!';
    byId('result-copy').textContent = `${score} points · ${total} sun drops collected`;
    setButton('result-primary', last ? 'Stage menu' : 'Next stage', last ? 'title' : 'next_level');
    setButton('result-secondary', 'Replay', 'restart');
  } else if (phase === 'loss') {
    byId('result-kicker').textContent = 'Stage ' + number;
    byId('result-title').textContent = 'Tangled up!';
    byId('result-copy').textContent = reason;
    setButton('result-primary', 'Try again', 'restart');
    setButton('result-secondary', 'Undo move', 'undo');
  }
}

function resetDemo() {
  demo.load(game.state.index, 'playing');
  demo.move(demo.state.stage.route[0]);
  while (demo.state.slide) demo.update(RULES.stepSeconds);
  demo.takeEvents();
  previewMove = 1;
  previewWait = 2.15;
}

function updateDemo(dt) {
  if (reducedMotion.matches) return;
  demo.update(dt);
  demo.takeEvents();
  if (demo.state.slide) return;
  previewWait -= dt;
  if (previewWait > 0) return;
  if (previewMove === demo.state.stage.route.length) {
    resetDemo();
  } else {
    demo.move(demo.state.stage.route[previewMove++]);
    previewWait = previewMove === demo.state.stage.route.length ? 1.8 : 0.66;
  }
}

function openStage(index, phase) {
  if (!Number.isInteger(index) || !game.load(index, phase)) return false;
  if (phase === 'ready') resetDemo();
  queuedDirection = null;
  renderer.clear();
  syncHud();
  if (phase === 'playing') byId('announcement').textContent = 'Stage ' + (index + 1) + ', ' + game.state.stage.name;
  return true;
}

function sendAction(action, payload) {
  const request = typeof action === 'string' ? { type: action, direction: payload } : action;
  const type = request?.type ?? request?.action;
  const { phase, index } = game.state;
  if (type === 'start' || type === 'restart') return openStage(index, 'playing');
  if (type === 'title') return openStage(index, 'ready');
  if (type === 'next_level') return openStage(Math.min(index + 1, STAGES.length - 1), 'playing');
  if (type === 'select_level') return openStage(request.index ?? Number(request.level) - 1, phase === 'ready' ? 'ready' : 'playing');
  if (type === 'pause' && phase === 'playing') {
    game.state.phase = 'paused';
    queuedDirection = null;
  } else if (type === 'resume' && phase === 'paused') {
    game.state.phase = 'playing';
  } else if (type === 'undo' && game.undo()) {
    queuedDirection = null;
    renderer.clear();
  } else {
    const direction = type === 'move' || type === 'swipe' ? request.direction : type;
    if (!Object.hasOwn(DIRECTIONS, direction) || phase !== 'playing') return false;
    if (game.state.slide) {
      queuedDirection = direction;
      return true;
    }
    const accepted = game.move(direction);
    if (accepted) byId('undo').disabled = true;
    return accepted;
  }
  syncHud();
  return true;
}

shell.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.id === 'sound') {
    progress.muted = !progress.muted;
    audio.setMuted(progress.muted);
    updateSound();
    saveProgress();
    return;
  }
  if (!button.dataset.action) return;
  audio.wake();
  const previous = game.state.phase;
  sendAction({ type: button.dataset.action, index: Number(button.dataset.index) });
  if (event.detail === 0 && previous !== game.state.phase) {
    const target = game.state.phase === 'playing' ? byId('play-title')
      : game.state.phase === 'ready' ? byId('title-panel').querySelector('button') : byId('result-primary');
    if (target === byId('play-title')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
});

function directionOf(dx, dy) {
  return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
}

canvas.addEventListener('pointerdown', event => {
  if (game.state.phase !== 'playing' || pointer || (event.pointerType === 'mouse' && event.button !== 0)) return;
  audio.wake();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  let dx = event.clientX - pointer.x;
  let dy = event.clientY - pointer.y;
  pointer = null;
  if (Math.hypot(dx, dy) < RULES.swipePixels) {
    const { x, y } = renderer.headPosition(game.state);
    const rect = canvas.getBoundingClientRect();
    dx = event.clientX - rect.left - x;
    dy = event.clientY - rect.top - y;
    if (Math.hypot(dx, dy) < 10) return;
    const area = anchor.getBoundingClientRect();
    if (event.clientX < area.left || event.clientX > area.right || event.clientY < area.top || event.clientY > area.bottom) return;
  }
  sendAction(directionOf(dx, dy));
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => { if (pointer?.id === event.pointerId) pointer = null; });
}

const shortcuts = {
  ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left',
  w: 'up', d: 'right', s: 'down', a: 'left', z: 'undo', r: 'restart',
};
window.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const { phase } = game.state;
  let action = Object.hasOwn(shortcuts, event.key) ? shortcuts[event.key] : null;
  if (event.key === 'Escape' || event.key === 'p') action = phase === 'paused' ? 'resume' : 'pause';
  if (event.key === 'Enter' && phase === 'ready' && !event.target.closest?.('button')) action = 'start';
  if (!action || (phase === 'ready' && action !== 'start') || event.repeat) return;
  event.preventDefault();
  audio.wake();
  sendAction(action);
});

document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  if (document.hidden) {
    pointer = null;
    sendAction('pause');
  }
});

function frame(milliseconds) {
  const dt = Math.min(Math.max(0, (milliseconds - (lastTime ?? milliseconds)) / 1000), RULES.maxFrameSeconds);
  lastTime = milliseconds;
  visualTime += dt;
  const state = game.state;
  const previousPhase = state.phase;
  if (previousPhase === 'ready') {
    updateDemo(dt);
  } else if (previousPhase === 'playing') {
    game.update(dt);
  }

  let updateHud = previousPhase !== state.phase;
  for (const event of game.takeEvents()) {
    renderer.pulse(event);
    audio.play(event.type, event.combo);
    if (['sun', 'stop', 'undo'].includes(event.type)) updateHud = true;
    if (event.type === 'win' && !progress.cleared.includes(state.index)) {
      progress.cleared.push(state.index);
      saveProgress();
    }
    if (event.type === 'win' || event.type === 'loss') {
      byId('announcement').textContent = event.type === 'win' ? 'Stage cleared!' : state.reason;
    }
  }
  if (!state.slide && queuedDirection) {
    const direction = queuedDirection;
    queuedDirection = null;
    sendAction(direction);
  }
  if (updateHud) syncHud();
  renderer.draw(state.phase === 'ready' ? demo.state : state, visualTime, dt);
  requestAnimationFrame(frame);
}

updateSound();
resetDemo();
syncHud();
renderer.resize();
new ResizeObserver(renderer.resize).observe(anchor);
requestAnimationFrame(frame);
bootstrapGameSdk('longcat');
