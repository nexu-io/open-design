import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { EXIT_POSITION, LEVELS, MAX_FRAME, STORAGE_SLOT } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const canvas = byId('lot');
const stage = byId('stage');
const selector = byId('level-select');
const audio = createAudio();
const game = createGame();
let drag = null;
let view;
let nextPopup = 0;
let bests = {};
let muted = false;
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  bests = saved?.bests ?? {};
  muted = saved?.muted === true;
} catch {
  // Private previews can block local storage.
}
if (muted) audio.setMuted(true);

const screens = { ready: 'title-screen', playing: 'game-controls', paused: 'pause-screen', win: 'win-screen' };
const pad = value => String(value).padStart(2, '0');
const label = index => index === 0 ? 'Red car' :
  `${game.vehicles[index].body.replace(/^./, letter => letter.toUpperCase())} ${index}`;

LEVELS.forEach((level, index) => selector.add(new Option(`${pad(index + 1)} · ${level.name}`, index)));

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ bests, muted: audio.muted })); }
  catch { /* Play remains available without storage. */ }
}

function refresh() {
  const { phase, level, exiting, canUndo } = game;
  const { moves, par, score } = game.getStats();
  const open = exiting || phase === 'win' || game.range(0).canExit;
  for (const [state, id] of Object.entries(screens)) byId(id).hidden = phase !== state;
  byId('hud').hidden = phase === 'ready';
  byId('route').hidden = phase === 'ready';
  byId('route').classList.toggle('open', open);
  byId('route-label').textContent = open ? 'Exit open' : 'Exit blocked';
  byId('stage-stat').textContent = pad(level + 1);
  byId('move-stat').textContent = pad(moves);
  byId('par-stat').textContent = pad(par);
  byId('stage-name').textContent = LEVELS[level].name;
  byId('best').textContent = bests[level] ? `Best: ${bests[level]}` : '';
  byId('instruction').textContent = exiting ? 'Heading out…' : open ? 'Slide the red car through the exit.' :
    game.selected >= 0 ? `${label(game.selected)} selected. Slide it along its lane.` : 'Drag vehicles along their lanes.';
  byId('undo').disabled = !canUndo;
  byId('win-title').textContent = level === LEVELS.length - 1 ? 'Garage cleared!' : moves === par ? 'Perfect exit!' : 'Exit clear!';
  byId('win-summary').textContent = `${moves} ${moves === 1 ? 'move' : 'moves'} · Par ${par} · ${score.toLocaleString()} points`;
  byId('next').textContent = level === LEVELS.length - 1 ? 'Play again' : 'Next stage';
  const mute = document.querySelector('[data-action="mute"]');
  mute.textContent = audio.muted ? 'Sound off' : 'Sound on';
  mute.setAttribute('aria-pressed', String(audio.muted));
  canvas.tabIndex = phase === 'playing' && !exiting ? 0 : -1;
  canvas.classList.toggle('is-playing', phase === 'playing' && !exiting);
}

function popup(index, message) {
  if (!view) return;
  const point = view.screenPoint(index);
  const node = document.createElement('span');
  node.className = 'popup';
  node.textContent = message;
  node.style.left = `${Math.max(52, Math.min(window.innerWidth - 52, point.x))}px`;
  node.style.top = `${point.y}px`;
  node.style.zIndex = String(++nextPopup);
  node.addEventListener('animationend', () => node.remove(), { once: true });
  byId('effects').append(node);
}

function cancelDrag() {
  if (!drag) return;
  const { pointerId } = drag;
  drag = null;
  canvas.classList.remove('is-dragging');
  if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}

function load(level, phase = 'playing', focus = false) {
  cancelDrag();
  game.load(level, phase);
  selector.value = String(game.level);
  byId('effects').replaceChildren();
  view?.load(game);
  refresh();
  if (focus) {
    if (phase === 'playing') canvas.focus({ preventScroll: true });
    else selector.focus({ preventScroll: true });
  }
}

function performMove(index, destination) {
  const move = game.move(index, destination);
  if (!move) return false;
  game.select(index);
  audio.play(move.escaped ? 'exit' : 'slide', Math.abs(move.to - move.from));
  if (move.cleared || move.escaped) view?.burst(index, true);
  if (move.cleared) {
    audio.play('clear');
    popup(index, 'LANE CLEAR');
  } else if (!move.escaped) {
    view?.burst(index);
  }
  refresh();
  return true;
}

function selectedIndex(action) {
  const id = action.vehicleId ?? action.vehicle ?? action.id ?? action.index;
  if (typeof id === 'string') return game.vehicles.findIndex(vehicle => vehicle.id === id);
  if (Number.isInteger(id)) return id;
  return game.selected >= 0 ? game.selected : 0;
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  const payload = typeof action === 'object' && action ? action : {};
  const index = selectedIndex(payload);
  switch (name) {
    case 'start':
      audio.unlock();
      load(Number.isInteger(payload.level) ? payload.level - 1 : game.level, 'playing', true);
      return true;
    case 'restart':
      audio.unlock();
      load(game.level, 'playing', true);
      return true;
    case 'stages':
      load(game.level, 'ready', true);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelDrag();
      game.pause();
      refresh();
      document.querySelector('[data-action="resume"]').focus({ preventScroll: true });
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.resume();
      refresh();
      if (!game.exiting) canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'win') return false;
      load((game.level + 1) % LEVELS.length, 'playing', true);
      return true;
    case 'mute':
      audio.setMuted(!audio.muted);
      save();
      refresh();
      return true;
    case 'undo': {
      cancelDrag();
      if (game.undo() === null) return false;
      audio.play('undo');
      refresh();
      return true;
    }
    case 'select_vehicle':
      if (game.phase !== 'playing' || game.exiting || !game.vehicles[index]) return false;
      game.select(index);
      refresh();
      return true;
    case 'move':
    case 'slide':
    case 'move_vehicle': {
      cancelDrag();
      const vehicle = game.vehicles[index];
      if (!vehicle) return false;
      const destination = payload.to ?? payload.position ?? payload[vehicle.axis] ?? game.positions[index] + payload.delta;
      return performMove(index, destination);
    }
    case 'forward':
    case 'backward':
      cancelDrag();
      return performMove(index, game.positions[index] + (name === 'forward' ? 1 : -1));
    case 'exit':
      cancelDrag();
      return game.range(0).canExit && performMove(0, EXIT_POSITION);
    default:
      return false;
  }
}

window.__omGame = { getState: game.getState, getStats: game.getStats, sendAction, runSelfTests };

try {
  view = createRenderer(canvas, stage);
  view.load(game);
  view.resize();
  new ResizeObserver(() => view.resize()).observe(stage);
  window.addEventListener('resize', view.resize);
} catch (error) {
  byId('render-error').hidden = false;
  console.error('Unable to initialize the parking lot.', error);
}

selector.addEventListener('change', () => load(Number(selector.value), 'ready'));
document.querySelectorAll('[data-action]').forEach(button => {
  button.addEventListener('click', () => sendAction(button.dataset.action));
});

canvas.addEventListener('pointerdown', event => {
  if (!view || drag || event.button !== 0 || game.phase !== 'playing' || game.exiting) return;
  const index = view.pick(event.clientX, event.clientY);
  if (index < 0) return;
  const point = view.pointOnLot(event.clientX, event.clientY);
  if (!point) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  audio.unlock();
  const axis = game.vehicles[index].axis;
  const { min, max, canExit } = game.range(index);
  drag = { pointerId: event.pointerId, index, axis, origin: point[axis], start: game.positions[index],
    preview: game.positions[index], min, max, canExit, distance: 0 };
  game.select(index);
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add('is-dragging');
  refresh();
});

function updateDrag(event) {
  const point = view.pointOnLot(event.clientX, event.clientY);
  if (!point) return;
  drag.distance = point[drag.axis] - drag.origin;
  const upper = drag.max + (drag.canExit ? 0.76 : 0);
  drag.preview = Math.max(drag.min, Math.min(upper, drag.start + drag.distance));
}

canvas.addEventListener('pointermove', event => {
  if (drag?.pointerId === event.pointerId) updateDrag(event);
});
canvas.addEventListener('pointerup', event => {
  if (drag?.pointerId !== event.pointerId) return;
  updateDrag(event);
  const { index, preview, distance } = drag;
  cancelDrag();
  if (!performMove(index, preview) && Math.abs(distance) > 0.45) audio.play('blocked');
});
canvas.addEventListener('pointercancel', event => {
  if (drag?.pointerId === event.pointerId) cancelDrag();
});
canvas.addEventListener('lostpointercapture', event => {
  if (drag?.pointerId === event.pointerId) cancelDrag();
});
window.addEventListener('blur', cancelDrag);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (document.activeElement !== canvas || game.phase !== 'playing' || game.exiting || drag) return;
  const index = game.selected >= 0 ? game.selected : 0;
  const axis = game.vehicles[index].axis;
  const key = event.key.toLowerCase();
  if (key === 'q' || key === 'e') {
    const count = game.vehicles.length;
    sendAction({ type: 'select_vehicle', index: (index + count + (key === 'e' ? 1 : -1)) % count });
  } else if (key === 'arrowleft' && axis === 'x' || key === 'arrowup' && axis === 'z') {
    sendAction('backward');
  } else if (key === 'arrowright' && axis === 'x' || key === 'arrowdown' && axis === 'z') {
    sendAction('forward');
  } else {
    return;
  }
  audio.unlock();
  event.preventDefault();
});

refresh();
let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.max(0, Math.min((now - lastTime) / 1000, MAX_FRAME));
  lastTime = now;
  if (game.step(dt)) {
    const { moves, score } = game.getStats();
    if (!bests[game.level] || moves < bests[game.level]) {
      bests[game.level] = moves;
      save();
    }
    audio.play('win');
    popup(0, `+${score.toLocaleString()} POINTS`);
    refresh();
    byId('next').focus({ preventScroll: true });
  }
  view?.draw(game, drag, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('car-klotski-3d');
