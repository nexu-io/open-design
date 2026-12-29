import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { COLS, ROWS, MAX_DT, STAGES, STORAGE_SLOT, formatValue } from './config.js';
import { NumberLink, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { LinkAudio } from './audio.js';

const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]));
const canvas = elements.board;
const game = new NumberLink();
const view = new Renderer(canvas);
let preferences = {};
try {
  preferences = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
} catch {
  // Storage may be unavailable in embedded previews.
}
const records = Array.isArray(preferences.records) ? preferences.records : [];
const audio = new LinkAudio(preferences.muted === true);
let pointer = null;
let previousPoint = null;
let keyboardCell = 0;

function savePreferences() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ muted: audio.muted, records }));
  } catch {
    // The current session remains playable without storage.
  }
}

function text(id, value) {
  const element = elements[id];
  value = String(value);
  if (element.textContent !== value) element.textContent = value;
}

function syncAudioButton() {
  elements.sound.setAttribute('aria-pressed', String(audio.muted));
  elements.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

for (const [index, stage] of STAGES.entries()) {
  const label = stage.goal ? `${String(index + 1).padStart(2, '0')} · ${stage.name}` : stage.name;
  elements.stage.add(new Option(label, index));
}

function updateStagePicker() {
  elements.stage.value = String(game.level);
  const { goal, moves } = game.stage;
  const description = goal ? `Make ${formatValue(goal)} in ${moves} moves` : 'No move limit';
  const best = records[game.level] || 0;
  text('stage-detail', best ? `${description} · Best ${formatValue(best)}` : description);
}

function updateHud() {
  const { score, stage, level, turns, bestTile, path, longest } = game;
  text('stage-name', stage.name);
  text('stage-number', stage.goal ? `Stage ${String(level + 1).padStart(2, '0')}` : 'Endless');
  text('score', formatValue(score));
  text('target-label', stage.goal ? 'Target' : 'Largest');
  text('target', formatValue(stage.goal || bestTile));
  text('moves-label', stage.goal ? 'Moves' : 'Longest');
  text('moves', stage.goal ? stage.moves - turns : longest);
  elements.progress.hidden = !stage.goal;
  elements.progress.value = stage.goal ? Math.min(1, bestTile / stage.goal) : 0;
  const preview = game.preview();
  text('chain', preview ? `${path.length} linked · Merge to ${formatValue(preview)}` : path.length ? 'Find a matching neighbor' : 'Make a chain');
}

function renderPhase(moveFocus = true) {
  const phase = game.phase;
  const active = phase === 'playing';
  elements.hud.hidden = phase === 'ready';
  elements.guide.hidden = !active;
  elements.pause.hidden = !active;
  elements.overlay.hidden = active;
  canvas.tabIndex = active ? 0 : -1;
  if (active) {
    updateHud();
    if (moveFocus) canvas.focus({ preventScroll: true });
    return;
  }

  const ready = phase === 'ready';
  elements.emblem.hidden = !ready;
  elements.kicker.hidden = ready;
  elements['stage-picker'].hidden = !ready;
  elements.secondary.hidden = ready;
  elements.secondary.textContent = 'Stage select';

  if (ready) {
    const number = document.createElement('span');
    number.textContent = '2248';
    elements.heading.replaceChildren('Number Link ', number);
    text('message', 'Match neighbors, build chains, and grow bigger numbers.');
    text('primary', 'Play');
    updateStagePicker();
  } else {
    const win = phase === 'win';
    const paused = phase === 'paused';
    text('kicker', game.stage.name);
    text('heading', paused ? 'Taking a break?' : win ? 'Stage cleared' : game.turns >= game.stage.moves ? 'Out of moves' : 'No links left');
    text('message', paused ? 'Your board is ready when you are.' :
      win ? `You made ${formatValue(game.bestTile)} and scored ${formatValue(game.score)}.` :
        `Score ${formatValue(game.score)} · Largest bubble ${formatValue(game.bestTile)}`);
    text('primary', paused ? 'Resume' : win ? (STAGES[game.level + 1].goal ? 'Next stage' : 'Play Endless') : 'Try again');
  }
  if (moveFocus) elements.primary.focus({ preventScroll: true });
}

function stopPointer() {
  const captured = pointer;
  pointer = previousPoint = view.trail = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
}

function clearInput() {
  stopPointer();
  game.cancel();
  view.cursor = null;
}

function reload(level, phase = 'playing') {
  clearInput();
  game.load(level, phase);
  view.reset();
  keyboardCell = 0;
  renderPhase();
  return true;
}

function accepted(event) {
  if (!event) {
    updateHud();
    return false;
  }
  view.merge(event);
  audio.merge(event.value, event.path.length);
  if (game.score > (records[game.level] || 0)) {
    records[game.level] = game.score;
    savePreferences();
  }
  updateHud();
  return true;
}

function visit(index) {
  const before = game.path.length;
  const success = before ? game.extend(index) : game.begin(index);
  if (success) {
    audio.link(game.path.length, game.path.length < before);
    updateHud();
  }
  return success;
}

function sendAction(action) {
  const { type, level, index, path } = typeof action === 'string' ? { type: action } : action || {};
  const selected = level === undefined ? game.level : level - 1;
  const validLevel = Number.isInteger(selected) && selected >= 0 && selected < STAGES.length;
  switch (type) {
    case 'start':
      return validLevel && ['ready', 'win', 'loss'].includes(game.phase) && reload(selected);
    case 'restart':
      return validLevel && reload(selected);
    case 'pause':
      if (!game.pause()) return false;
      clearInput();
      renderPhase();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      renderPhase();
      return true;
    case 'next_level':
      if (!game.next()) return false;
      clearInput();
      view.reset();
      keyboardCell = 0;
      renderPhase();
      return true;
    case 'link':
      return accepted(game.link(path));
    case 'drag_start':
      return !game.path.length && visit(index);
    case 'drag_move':
      return Boolean(game.path.length) && visit(index);
    case 'drag_end':
      stopPointer();
      return accepted(game.commit());
    case 'drag_cancel':
      clearInput();
      updateHud();
      return true;
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const { phase } = game;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, tick, bestTile, turns, longest, stage } = game;
    return { score, level: level + 1, tick, bestTile, turns, longest, movesLeft: stage.goal ? stage.moves - turns : -1 };
  },
  sendAction,
  runSelfTests,
};

function localPoint(event, bounds) {
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function trace(event, bounds) {
  const next = localPoint(event, bounds);
  const { x, y } = previousPoint;
  const dx = next.x - x;
  const dy = next.y - y;
  const parts = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (view.cell * 0.19)));
  for (let i = 1; i <= parts; i++) {
    const index = view.hit(x + dx * i / parts, y + dy * i / parts);
    if (index >= 0 && index !== game.path.at(-1)) visit(index);
  }
  previousPoint = view.trail = next;
}

canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  view.cursor = null;
  if (game.path.length) sendAction('drag_cancel');
  const point = localPoint(event, canvas.getBoundingClientRect());
  if (!sendAction({ type: 'drag_start', index: view.hit(point.x, point.y) })) return;
  pointer = event.pointerId;
  previousPoint = view.trail = point;
  canvas.setPointerCapture(pointer);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const bounds = canvas.getBoundingClientRect();
  const samples = event.getCoalescedEvents?.();
  for (const sample of samples?.length ? samples : [event]) trace(sample, bounds);
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  trace(event, canvas.getBoundingClientRect());
  sendAction('drag_end');
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId === pointer) sendAction('drag_cancel');
  });
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const clamp = (n, max) => Math.max(0, Math.min(max, n));
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer !== null) return;
  const movement = ARROWS[event.key];
  if (movement) {
    const [dx, dy] = movement;
    const col = clamp(keyboardCell % COLS + dx, COLS - 1);
    const row = clamp(Math.floor(keyboardCell / COLS) + dy, ROWS - 1);
    keyboardCell = row * COLS + col;
    view.cursor = keyboardCell;
  } else if (event.key === ' ') {
    audio.unlock();
    view.cursor = keyboardCell;
    visit(keyboardCell);
  } else if (event.key === 'Enter') {
    sendAction('drag_end');
  } else {
    return;
  }
  event.preventDefault();
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (game.path.length) sendAction('drag_cancel');
  else if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});

elements.stage.addEventListener('change', () => {
  game.load(Number(elements.stage.value), 'ready');
  view.reset();
  updateStagePicker();
});

elements.primary.addEventListener('click', () => {
  audio.unlock();
  const type = { ready: 'start', paused: 'resume', win: 'next_level', loss: 'restart' }[game.phase];
  if (sendAction(type) && type !== 'resume') audio.link(1);
});
elements.secondary.addEventListener('click', () => reload(game.level, 'ready'));
elements.pause.addEventListener('click', () => sendAction('pause'));
elements.sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  audio.unlock();
  syncAudioButton();
  savePreferences();
});

new ResizeObserver(() => {
  if (pointer !== null) sendAction('drag_cancel');
  view.resize();
}).observe(canvas);
syncAudioButton();
renderPhase(false);

let lastTime = performance.now();
let visualTime = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(MAX_DT, (now - lastTime) / 1000));
  const phase = game.phase;
  lastTime = now;
  if (phase !== 'paused') visualTime += dt;
  game.step(dt);
  if (game.phase !== 'paused') view.update(dt);
  if (game.phase !== phase) {
    audio.result(game.phase === 'win');
    renderPhase();
  }
  view.draw(game, visualTime);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('number-link-2248');
