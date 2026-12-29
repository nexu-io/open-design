import { bootstrapGameSdk } from './sdk.js';
import { DairyAudio } from './audio.js';
import { LEVELS, TUNING, VIEW } from './config.js';
import { Puzzle, runSelfTests } from './game.js';
import { Renderer, cellAt } from './renderer.js';

const game = new Puzzle();
const element = id => document.getElementById(id);
const canvas = element('scene');
const root = element('game');
const title = element('title');
const stage = element('stage');
const hud = element('hud');
const overlay = element('overlay');
const advance = element('continue');
const instruction = element('instruction');
let previousPhase;
let pointer = null;
let keyboardCell = null;
let renderer;
let audio;

function getState() {
  const { cursor, level, phase } = game;
  return {
    selfId: 'player-1',
    players: {
      'player-1': {
        connected: true,
        x: cursor === null ? 0 : cursor % level.size,
        z: cursor === null ? 0 : Math.floor(cursor / level.size),
      },
    },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

// Gameplay actions accept a row-major cell, or a zero-based row and col.
function cellFrom(action) {
  if (Number.isInteger(action.cell)) return action.cell;
  if (Number.isInteger(action.row) && Number.isInteger(action.col) &&
      action.row >= 0 && action.row < game.level.size && action.col >= 0 && action.col < game.level.size) {
    return action.row * game.level.size + action.col;
  }
  return -1;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const type = data.type ?? data.action;
  let accepted;
  switch (type) {
    case 'start':
      accepted = game.start(data.level === undefined ? game.index : data.level - 1);
      break;
    case 'restart': accepted = game.start(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.next(); break;
    case 'title': accepted = game.title(); break;
    case 'select_level': accepted = game.phase === 'ready' && game.load(data.level - 1); break;
    case 'begin': accepted = game.begin(cellFrom(data)); break;
    case 'draw': accepted = game.extend(cellFrom(data)); break;
    case 'tap': accepted = game.tap(cellFrom(data)); break;
    case 'undo': accepted = game.undo(); break;
    case 'hint': accepted = game.reveal(); break;
    default: return false;
  }
  if (!accepted) return false;
  if (['start', 'restart', 'title', 'next_level'].includes(type)) {
    pointer = null;
    keyboardCell = null;
    renderer.reset();
  }
  if (type === 'pause') pointer = null;
  if (['start', 'next_level', 'hint'].includes(type)) audio.play({ type });
  flushEvents();
  refresh();
  return true;
}

window.__omGame = { getState, getStats: () => game.stats(), sendAction, runSelfTests };

renderer = new Renderer(canvas);
audio = new DairyAudio();

function pad(number) {
  return String(number).padStart(2, '0');
}

LEVELS.forEach((level, index) => {
  stage.add(new Option(`${pad(index + 1)} · ${level.name}`, index + 1));
});

function bind(id, callback) {
  element(id).addEventListener('click', () => {
    audio.unlock();
    callback();
  });
}

bind('prev', () => sendAction({ type: 'select_level', level: game.index }));
bind('next', () => sendAction({ type: 'select_level', level: game.index + 2 }));
bind('play', () => sendAction('start'));
bind('undo', () => sendAction('undo'));
bind('hint', () => sendAction('hint'));
bind('pause', () => sendAction('pause'));
bind('continue', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('title');
});
bind('retry', () => sendAction('restart'));
bind('menu', () => sendAction('title'));
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));

function flushEvents() {
  for (const event of game.events) {
    renderer.receive(event, game.level.size);
    audio.play(event);
  }
  game.events.length = 0;
}

function updateInstruction() {
  const message = game.hint ? 'Follow the dotted route, then fill the remaining tiles.'
    : game.connected === game.routes.length && game.filled < game.level.size ** 2
      ? 'Every kitten has milk. Reroute to fill the empty tiles.'
      : game.active !== null ? 'Keep drawing, or trace back to undo a turn.'
        : 'Match each carton to its kitten. Fill every tile.';
  if (instruction.textContent !== message) instruction.textContent = message;
}

function refresh() {
  const { phase, index } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const final = index === LEVELS.length - 1;
  root.dataset.phase = phase;
  stage.value = index + 1;
  element('prev').disabled = index === 0;
  element('next').disabled = final;
  title.hidden = !ready;
  hud.hidden = ready;
  hud.inert = !playing;
  canvas.inert = !playing;
  overlay.hidden = ready || playing;
  element('stage-number').textContent = `STAGE ${pad(index + 1)} / ${LEVELS.length}`;
  element('stage-name').textContent = game.level.name;
  element('deliveries').textContent = `${game.connected} / ${game.routes.length}`;
  element('score').textContent = game.score;
  element('progress-fill').style.width = `${game.connected * 100 / game.routes.length}%`;
  element('undo').disabled = !game.history.length;
  element('footnote').hidden = !ready;
  updateInstruction();
  if (!overlay.hidden) {
    element('overlay-label').textContent = paused ? `STAGE ${pad(index + 1)}` : final ? 'ALL STAGES COMPLETE' : 'DELIVERY COMPLETE';
    element('overlay-title').textContent = paused ? 'Taking a break?' : final ? 'Home sweet home' : 'Happy kittens!';
    element('overlay-detail').textContent = paused ? 'Your routes are right where you left them.'
      : `All ${game.routes.length} deliveries made · ${game.score} points`;
    advance.textContent = paused ? 'Resume' : final ? 'Back to stages' : 'Next stage';
    element('menu').hidden = !paused && final;
  }
  if (phase !== previousPhase) {
    if ((paused || phase === 'win') && previousPhase) advance.focus({ preventScroll: true });
    if (playing) canvas.focus({ preventScroll: true });
    if (ready && previousPhase) element('play').focus({ preventScroll: true });
    previousPhase = phase;
  }
}

function localPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const point = localPoint(event);
  const cell = cellAt(point.x, point.y, game.level.size);
  if (cell < 0) return;
  event.preventDefault();
  audio.unlock();
  keyboardCell = null;
  if (!game.tap(cell)) return;
  pointer = { id: event.pointerId, ...point, cell };
  canvas.setPointerCapture(event.pointerId);
  flushEvents();
  refresh();
});

function tracePointer(event) {
  if (!pointer || pointer.id !== event.pointerId || game.phase !== 'playing') return;
  const point = localPoint(event);
  const dx = point.x - pointer.x;
  const dy = point.y - pointer.y;
  const count = Math.min(150, Math.ceil(Math.hypot(dx, dy) / 3));
  const size = game.level.size;
  let changed = false;
  for (let i = 1; i <= count && game.active !== null; i++) {
    const x = pointer.x + dx * i / count;
    const y = pointer.y + dy * i / count;
    const cell = cellAt(x, y, size);
    const previous = pointer.cell;
    if (cell === previous) continue;
    if (cell >= 0) {
      if (previous >= 0 && cell % size !== previous % size &&
          Math.floor(cell / size) !== Math.floor(previous / size)) {
        const horizontal = Math.floor(previous / size) * size + cell % size;
        const vertical = Math.floor(cell / size) * size + previous % size;
        const horizontalFirst = Math.abs(dx) >= Math.abs(dy);
        if (!game.extend(horizontalFirst ? horizontal : vertical)) {
          changed = game.extend(horizontalFirst ? vertical : horizontal) || changed;
        } else {
          changed = true;
        }
      }
      changed = game.extend(cell) || changed;
    }
    pointer.cell = cell;
  }
  pointer.x = point.x;
  pointer.y = point.y;
  if (changed) {
    flushEvents();
    refresh();
  }
}

canvas.addEventListener('pointermove', tracePointer);
canvas.addEventListener('pointerup', event => {
  tracePointer(event);
  if (pointer?.id === event.pointerId) pointer = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer || event.altKey || event.ctrlKey || event.metaKey) return;
  const size = game.level.size;
  const current = keyboardCell ?? game.cursor ?? 0;
  const row = Math.floor(current / size);
  const col = current % size;
  switch (event.key) {
    case 'ArrowLeft': keyboardCell = row * size + Math.max(0, col - 1); break;
    case 'ArrowRight': keyboardCell = row * size + Math.min(size - 1, col + 1); break;
    case 'ArrowUp': keyboardCell = Math.max(0, row - 1) * size + col; break;
    case 'ArrowDown': keyboardCell = Math.min(size - 1, row + 1) * size + col; break;
    case ' ':
    case 'Enter':
      keyboardCell = current;
      audio.unlock();
      sendAction({ type: 'tap', cell: current });
      break;
    default: return;
  }
  event.preventDefault();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(() => renderer.resize()).observe(root);
renderer.resize();
refresh();

let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(TUNING.maxDelta, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const hadHint = Boolean(game.hint);
  game.update(dt);
  if (hadHint && !game.hint) updateInstruction();
  renderer.draw(game, dt, game.phase === 'playing' ? keyboardCell : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('milk-for-cat');
