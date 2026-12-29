import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { GRID, LEVELS, MAX_STEP } from './config.js';
import { fits, Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { Audio } from './audio.js';

const STORAGE_SLOT = 'tetris-blast-boom:v2';
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const byId = id => document.getElementById(id);
const canvas = byId('playfield');
const title = byId('title-screen');
const stageSelect = byId('stage-select');
const hud = byId('hud');
const meter = byId('goal-meter');
const pauseButton = byId('pause');
const soundButton = byId('sound');
const overlay = byId('overlay');
const overlayPrimary = byId('overlay-primary');
const overlayRetry = byId('overlay-retry');
const trayLabel = byId('tray-label');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new Audio();

let drag = null;
let press = null;
let overlayDelay = 0;
let bestScore = 0;
let completed = 0;
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
  bestScore = Math.max(0, Number(saved?.bestScore) || 0);
  completed = (Number(saved?.completed) || 0) & ((1 << LEVELS.length) - 1);
  audio.mute(saved?.muted === true);
} catch {
  // Storage can be unavailable in an embedded preview.
}

function persist() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ bestScore, completed, muted: audio.muted }));
  } catch {
    // The current stage is still playable.
  }
}

function stageNumber(index) {
  return String(index + 1).padStart(2, '0');
}

function updateStageProgress() {
  const cleared = LEVELS.filter((_, index) => completed & (1 << index)).length;
  byId('stage-progress').textContent = cleared ? `${cleared} / ${LEVELS.length} stages cleared` : `${LEVELS.length} stages`;
}

function syncHud() {
  title.hidden = game.phase !== 'title';
  hud.hidden = trayLabel.hidden = game.phase === 'title';
  pauseButton.hidden = game.phase !== 'playing';
  byId('stage-number').textContent = `Stage ${stageNumber(game.stage)} / ${LEVELS.length}`;
  byId('stage-name').textContent = game.level.name;
  byId('score').textContent = game.score.toLocaleString('en-US');
  byId('line-count').textContent = `${Math.min(game.lines, game.goal)} / ${game.goal}`;
  if (meter.children.length !== game.goal) {
    meter.replaceChildren(...Array.from({ length: game.goal }, () => document.createElement('i')));
  }
  Array.from(meter.children).forEach((pip, index) => pip.classList.toggle('filled', index < game.lines));
  meter.setAttribute('aria-valuemax', game.goal);
  meter.setAttribute('aria-valuenow', Math.min(game.lines, game.goal));
  soundButton.setAttribute('aria-pressed', audio.muted);
  soundButton.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  soundButton.querySelector('span').textContent = audio.muted ? 'Sound off' : 'Sound on';
}

function syncOverlay(focus = false) {
  const phase = game.phase;
  overlay.hidden = phase === 'title' || phase === 'playing' || overlayDelay > 0;
  canvas.inert = !overlay.hidden;
  soundButton.inert = !overlay.hidden;
  if (overlay.hidden) return;

  const finalStage = game.stage === LEVELS.length - 1;
  byId('overlay-kicker').textContent = `Stage ${stageNumber(game.stage)} · ${game.level.name}`;
  byId('overlay-title').textContent = { paused: 'Paused', victory: finalStage ? 'Grand blast!' : 'Stage cleared!', gameover: 'No room left' }[phase];
  byId('overlay-detail').textContent = phase === 'paused' ? 'Your board is right where you left it.' :
    `${game.score.toLocaleString('en-US')} points · ${game.lines} ${game.lines === 1 ? 'line' : 'lines'} cleared`;
  overlayPrimary.textContent = phase === 'paused' ? 'Resume' :
    phase === 'gameover' ? 'Try again' : finalStage ? 'Stage select' : 'Next stage';
  overlayRetry.hidden = phase === 'gameover';
  byId('overlay-menu').hidden = phase === 'victory' && finalStage;
  if (focus) overlayPrimary.focus({ preventScroll: true });
}

function cancelInput() {
  const interrupted = press;
  drag = press = null;
  if (interrupted && canvas.hasPointerCapture(interrupted.id)) canvas.releasePointerCapture(interrupted.id);
}

function reset(index, phase) {
  if (!game.reset(index, phase)) return false;
  cancelInput();
  overlayDelay = 0;
  renderer.clearEffects();
  stageSelect.value = String(game.stage);
  byId('announcement').textContent = '';
  syncHud();
  syncOverlay();
  if (phase === 'playing') {
    audio.play('start');
    canvas.focus({ preventScroll: true });
  } else {
    byId('play').focus({ preventScroll: true });
  }
  return true;
}

function place(slot, col, row) {
  const event = game.place(slot, col, row);
  if (!event) return false;
  cancelInput();
  renderer.react(event);
  audio.play('place', event);
  if (game.score > bestScore) {
    bestScore = game.score;
    persist();
  }
  if (game.phase === 'victory' || game.phase === 'gameover') {
    overlayDelay = renderer.reduceMotion ? 0 : game.phase === 'victory' ? 0.78 : 0.35;
    if (game.phase === 'victory') {
      completed |= 1 << game.stage;
      persist();
      updateStageProgress();
    }
    audio.play(game.phase);
  }
  byId('announcement').textContent = event.lineCount ?
    `${event.lineCount} cleared. ${game.lines} of ${game.goal} lines. ${game.score} points.` : `Block placed. ${game.score} points.`;
  syncHud();
  syncOverlay(true);
  return true;
}

function choosePiece(slot) {
  const piece = game.tray[slot];
  if (game.phase !== 'playing' || !Number.isInteger(slot) || !piece) return false;
  for (let row = 0; row <= GRID - piece.height; row++) {
    for (let col = 0; col <= GRID - piece.width; col++) {
      if (!fits(game.board, piece, col, row)) continue;
      drag = { slot, col, row };
      return true;
    }
  }
  drag = { slot, col: 0, row: 0 };
  return true;
}

function sendAction(action, payload = {}) {
  const { type, level, slot, col, row } = typeof action === 'string' ? { ...payload, type: action } : action ?? {};
  switch (type) {
    case 'start': return reset(level === undefined ? game.stage : level - 1, 'playing');
    case 'restart': return reset(game.stage, 'playing');
    case 'next_level': return reset(game.stage + 1, 'playing');
    case 'select_stage': return game.phase === 'title' && reset(level - 1, 'title');
    case 'menu': return reset(game.stage, 'title');
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelInput();
      game.phase = 'paused';
      syncHud();
      syncOverlay(true);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncHud();
      syncOverlay();
      canvas.focus({ preventScroll: true });
      return true;
    case 'place': return place(slot, col, row);
    case 'select_piece': return choosePiece(slot);
    case 'cancel':
      cancelInput();
      return true;
    default: return false;
  }
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: PHASES[game.phase],
    result: game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null,
  }),
  getStats: () => ({
    score: game.score, level: game.stage + 1, tick: game.tick, lines: game.lines,
    target: game.goal, moves: game.moves, chain: game.chain, bestChain: game.bestChain,
    bestScore, elapsed: game.elapsed,
  }),
  sendAction,
  runSelfTests,
};

function pointerTarget(event, lifted, slot) {
  const point = renderer.pointer(event);
  const y = point.y - (lifted ? 48 : 0);
  const piece = game.tray[slot];
  drag = { slot, ...renderer.anchor(piece, point.x, y), x: point.x, y, pointer: lifted || press?.tray };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || press || event.button !== 0) return;
  const origin = renderer.pointer(event);
  const slot = renderer.slotAt(origin.x, origin.y);
  const tray = slot !== -1;
  if (tray ? !game.tray[slot] : !drag) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  press = { id: event.pointerId, slot: tray ? slot : drag.slot, tray, origin, moved: false };
  canvas.setPointerCapture(event.pointerId);
  if (tray) {
    drag = null;
  } else {
    pointerTarget(event, false, press.slot);
  }
});

canvas.addEventListener('pointermove', event => {
  if (press?.id !== event.pointerId) return;
  const point = renderer.pointer(event);
  press.moved ||= Math.hypot(point.x - press.origin.x, point.y - press.origin.y) >= 6;
  if (!press.tray || press.moved) pointerTarget(event, press.tray && event.pointerType === 'touch', press.slot);
});

canvas.addEventListener('pointerup', event => {
  if (press?.id !== event.pointerId) return;
  const { slot, tray, moved } = press;
  if (tray && !moved) {
    cancelInput();
    choosePiece(slot);
    return;
  }
  pointerTarget(event, tray && event.pointerType === 'touch', slot);
  const { col, row } = drag;
  cancelInput();
  if (!place(slot, col, row)) {
    if (!tray) choosePiece(slot);
    audio.play('invalid');
  }
});

for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (press?.id === event.pointerId) cancelInput();
  });
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const key = event.key;
  if (['1', '2', '3'].includes(key)) {
    event.preventDefault();
    audio.unlock();
    choosePiece(Number(key) - 1);
  } else if (drag && ARROWS[key]) {
    event.preventDefault();
    const piece = game.tray[drag.slot];
    const [x, y] = ARROWS[key];
    drag.col = Math.max(0, Math.min(GRID - piece.width, drag.col + x));
    drag.row = Math.max(0, Math.min(GRID - piece.height, drag.row + y));
  } else if (drag && (key === 'Enter' || key === ' ')) {
    event.preventDefault();
    if (!place(drag.slot, drag.col, drag.row)) audio.play('invalid');
  }
});

document.addEventListener('keydown', event => {
  if (!overlay.hidden && event.key === 'Tab') {
    const buttons = Array.from(overlay.querySelectorAll('button:not([hidden])'));
    const forward = !event.shiftKey;
    if (document.activeElement === buttons[forward ? buttons.length - 1 : 0]) {
      event.preventDefault();
      buttons[forward ? 0 : buttons.length - 1].focus();
    }
  }
  if (event.key !== 'Escape') return;
  if (game.phase === 'playing') sendAction(drag ? 'cancel' : 'pause');
  else if (game.phase === 'paused') sendAction('resume');
});

stageSelect.addEventListener('change', () => {
  game.reset(Number(stageSelect.value), 'title');
  syncHud();
});
byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
pauseButton.addEventListener('click', () => sendAction('pause'));
soundButton.addEventListener('click', () => {
  audio.mute(!audio.muted);
  audio.unlock();
  if (!audio.muted) audio.play('start');
  persist();
  syncHud();
});
overlayPrimary.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  if (game.phase === 'gameover') sendAction('restart');
  if (game.phase === 'victory') sendAction(game.stage === LEVELS.length - 1 ? 'menu' : 'next_level');
});
overlayRetry.addEventListener('click', () => sendAction('restart'));
byId('overlay-menu').addEventListener('click', () => sendAction('menu'));

new ResizeObserver(() => {
  cancelInput();
  renderer.resize();
}).observe(canvas);

LEVELS.forEach((level, index) => {
  stageSelect.add(new Option(`${stageNumber(index)} · ${level.name}`, String(index)));
});
updateStageProgress();
syncHud();
let previous = null;
let time = 0;
function frame(now) {
  const dt = previous === null ? 0 : Math.min(MAX_STEP, Math.max(0, (now - previous) / 1000));
  previous = now;
  time += dt;
  game.update(dt);
  if (game.phase !== 'paused') renderer.update(dt);
  if (overlayDelay > 0) {
    overlayDelay = Math.max(0, overlayDelay - dt);
    if (!overlayDelay) syncOverlay(true);
  }
  renderer.draw(game, drag, time);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('tetris-blast-boom');
