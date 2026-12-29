import { bootstrapGameSdk } from './sdk.js';
import { LEVELS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const roomSelect = byId('room-select');
const playHud = byId('play-hud');
const pauseScreen = byId('pause-screen');
const popups = byId('popups');
const game = createGame();
const audio = createAudio();
const pointers = new Map();
const selfId = 'player-1';
const roomNumber = level => String(level + 1).padStart(2, '0');

let view;
let dragId = null;
let muted = false;
let lastScore = -1;
let previousState;
let previousPhase;
let needsDraw = true;

function clearPointers() {
  const ids = [...pointers.keys()];
  pointers.clear();
  dragId = null;
  for (const id of ids) {
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
}

function updateHud() {
  const { phase, level, score } = game.state;
  if (previousState !== game.state || previousPhase !== phase) {
    const room = 'ROOM ' + roomNumber(level);
    byId('room-label').textContent = room;
    byId('room-chapter').textContent = room + ' / ' + LEVELS.length;
    byId('room-name').textContent = LEVELS[level].name;
    byId('title-screen').hidden = phase !== 'title';
    playHud.hidden = phase !== 'playing';
    pauseScreen.hidden = phase !== 'paused';
    roomSelect.value = String(level);
    byId('next-label').textContent = level === LEVELS.length - 1 ? 'First room' : 'Next room';
    byId('next-arrow').textContent = level === LEVELS.length - 1 ? '↻' : '→';
    if (previousState !== game.state) {
      popups.replaceChildren();
      byId('hint').textContent = 'Tap a koi or screen. Drag the room to look around.';
    }
    if (previousPhase !== phase) {
      if (phase === 'paused') byId('resume').focus({ preventScroll: true });
      if (phase === 'playing') canvas.focus({ preventScroll: true });
      if (phase === 'title' && previousPhase) roomSelect.focus({ preventScroll: true });
    }
    previousState = game.state;
    previousPhase = phase;
  }
  if (lastScore !== score) {
    byId('score').textContent = String(score);
    lastScore = score;
  }
}

function sendAction(input) {
  const oldState = game.state;
  const oldPhase = oldState.phase;
  const changed = game.action(input);
  if (changed && (oldState !== game.state || oldPhase !== game.state.phase)) {
    clearPointers();
    needsDraw = true;
  }
  if (changed) updateHud();
  return changed;
}

window.__omGame = {
  getState() {
    const { phase } = game.state;
    return {
      selfId,
      players: { [selfId]: { connected: true, x: 0, z: 0 } },
      phase: phase === 'title' ? 'ready' : phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: game.stats,
  sendAction,
  runSelfTests,
};

LEVELS.forEach((level, index) => roomSelect.add(new Option(roomNumber(index) + '  ·  ' + level.name, String(index))));
roomSelect.addEventListener('change', () => sendAction({ type: 'title', level: Number(roomSelect.value) }));
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('resume').addEventListener('click', () => { audio.unlock(); sendAction('resume'); });
byId('restart').addEventListener('click', () => sendAction('restart'));
byId('next').addEventListener('click', () => sendAction('next_level'));
byId('rooms').addEventListener('click', () => sendAction('title'));
byId('mute').addEventListener('click', event => {
  muted = !muted;
  if (!muted) audio.unlock();
  audio.setMuted(muted);
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.textContent = muted ? 'Sound off' : 'Sound on';
});

function pointerStart(event) {
  if (!view || game.state.phase !== 'playing' || event.button !== 0 || pointers.size >= 2) return;
  audio.unlock();
  const { clientX: x, clientY: y, pointerId } = event;
  pointers.set(pointerId, { x, y });
  canvas.setPointerCapture(pointerId);
  if (pointers.size > 1) {
    if (dragId) sendAction('release');
    dragId = null;
    return;
  }
  const id = view.pick(x, y);
  const actor = game.state.actors.find(item => item.id === id);
  if (actor && view.beginDrag(actor, x, y) && sendAction({ type: 'grab', id })) dragId = id;
}

function pointerMove(event) {
  const point = pointers.get(event.pointerId);
  if (!point) return;
  const { clientX: x, clientY: y } = event;
  if (pointers.size === 2) {
    const partner = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
    const before = Math.hypot(point.x - partner.x, point.y - partner.y);
    const after = Math.hypot(x - partner.x, y - partner.y);
    if (before > 3 && after > 3) sendAction({ type: 'zoom', amount: after / before });
  } else if (dragId) {
    const position = view.drag(x, y);
    if (position) sendAction({ type: 'drag', id: dragId, x: position.x, y: position.y, z: position.z });
  } else {
    sendAction({ type: 'orbit', dx: (point.x - x) * .0055, dy: (y - point.y) * .0045 });
  }
  point.x = x;
  point.y = y;
}

function pointerEnd(event) {
  if (!pointers.delete(event.pointerId)) return;
  if (dragId) sendAction('release');
  dragId = null;
}

canvas.addEventListener('pointerdown', pointerStart);
canvas.addEventListener('pointermove', pointerMove);
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => canvas.addEventListener(type, pointerEnd));
canvas.addEventListener('wheel', event => {
  if (game.state.phase !== 'playing') return;
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
  sendAction({ type: 'zoom', amount: Math.exp(-delta * .0012) });
}, { passive: false });
const arrows = { ArrowLeft: [-.095, 0], ArrowRight: [.095, 0], ArrowUp: [0, .075], ArrowDown: [0, -.075] };
canvas.addEventListener('keydown', event => {
  if (game.state.phase !== 'playing') return;
  const delta = Object.hasOwn(arrows, event.key) ? arrows[event.key] : null;
  if (delta) sendAction({ type: 'orbit', dx: delta[0], dy: delta[1] });
  else if (event.key === '+' || event.key === '=') sendAction({ type: 'zoom', amount: 1.1 });
  else if (event.key === '-') sendAction({ type: 'zoom', amount: 1 / 1.1 });
  else if (event.key === ' ' || event.key === 'Enter') {
    audio.unlock();
    const actors = game.state.actors;
    sendAction({ type: 'tap', id: actors[game.state.interactions % actors.length].id });
  } else return;
  event.preventDefault();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (game.state.phase === 'playing') sendAction('pause');
  else if (game.state.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (game.state.phase === 'playing') sendAction('pause');
  audio.update(false, LEVELS[game.state.level].rhythm);
});

function showEvent(event) {
  const point = view?.burst(event) ?? { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
  const item = document.createElement('span');
  item.className = 'popup';
  item.style.left = Math.max(50, Math.min(canvas.clientWidth - 50, point.x)) + 'px';
  item.style.top = Math.max(67, Math.min(canvas.clientHeight - 175, point.y)) + 'px';
  item.textContent = '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : '');
  item.addEventListener('animationend', () => item.remove(), { once: true });
  popups.append(item);
}

try {
  view = createRenderer(canvas);
  new ResizeObserver(() => {
    view.resize();
    needsDraw = true;
  }).observe(canvas);
} catch (error) {
  byId('scene-error').hidden = false;
  byId('play').disabled = true;
  console.error('Dreamy Backroom could not initialize WebGL.', error);
}
updateHud();

let previousTime;
function frame(now) {
  const dt = Math.max(0, Math.min((now - (previousTime ?? now)) / 1000, .05));
  previousTime = now;
  if (!document.hidden) {
    const playing = game.state.phase === 'playing';
    const rhythm = LEVELS[game.state.level].rhythm;
    game.step(dt);
    if (needsDraw || game.state.phase !== 'paused') {
      view?.draw(game.state, game.state.phase === 'paused' ? 0 : dt);
      needsDraw = false;
    }
    for (const event of game.takeEvents()) {
      showEvent(event);
      audio.touch(event, rhythm);
      byId('hint').textContent = 'Drag koi or screens to move them. Pinch or scroll to zoom.';
    }
    audio.update(playing, rhythm);
    updateHud();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mcdappolyeeeck8w4rpu-sv');
