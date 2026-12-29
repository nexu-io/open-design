import { bootstrapGameSdk } from './sdk.js';
import { BOARD, LEVELS, RULES } from './config.js';
import { Game, clamp, createCamera, selfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const shell = $('shell');
const canvas = $('scene');
const game = new Game();
const camera = createCamera();
const audio = createAudio();
const renderer = createRenderer(canvas);
const pockets = new Map();
const aim = { x: BOARD.width / 2, y: BOARD.height / 2, visible: false };
const storedText = new WeakMap();
let gesture = null;
let retryAction = 'restart';
let matchKey;
let lastFind = '';
let limitAlerted = false;

function write(node, value) {
  if (storedText.get(node) === value) return;
  node.textContent = value;
  storedText.set(node, value);
}

const pad = value => String(value).padStart(2, '0');
const selector = $('case-select');
LEVELS.forEach((level, index) => selector.add(new Option(`${pad(index + 1)}  /  ${level.name}`, index + 1)));
const titlePanel = $('title-panel');
const gamePanel = $('game-panel');
const modeButtons = Array.from(document.querySelectorAll('[data-mode]'));
const evidence = $('evidence');
const statusMessage = $('last-find');
const hintButton = $('hint');
const pauseButton = $('pause');
const zoomOut = $('zoom-out');
const zoomReset = $('zoom-reset');
const zoomIn = $('zoom-in');
const soundButton = $('sound');
const intermission = $('intermission');
const continueButton = $('continue');
const clockCell = $('clock-cell');
const clockFill = $('clock-fill');
const stageControls = [pauseButton, zoomIn, zoomOut, zoomReset, soundButton];

function refreshEvidence() {
  const key = game.index;
  if (matchKey !== key) {
    evidence.replaceChildren(...game.level.clues.map(() => document.createElement('li')));
    matchKey = key;
  }
  Array.from(evidence.children).forEach((chip, i) => {
    const marked = game.found.has(i);
    chip.toggleAttribute('data-found', marked);
    chip.setAttribute('aria-label', marked ? game.level.clues[i].label : `Clue ${i + 1} undiscovered`);
    chip.title = marked ? game.level.clues[i].label : `Clue ${i + 1}`;
    write(chip, marked ? '✓' : pad(i + 1));
  });
}

function sync() {
  const { phase, mode, level, index } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const relaxed = mode === 'relaxed';
  shell.dataset.phase = phase;
  titlePanel.hidden = !title;
  gamePanel.hidden = title;
  intermission.hidden = title || playing;
  canvas.tabIndex = playing ? 0 : -1;
  selector.value = index + 1;
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  write($('scene-setting'), level.setting);
  if (title) return;

  write($('case-number'), `Case ${pad(index + 1)} / ${LEVELS.length}`);
  write($('case-name'), level.name);
  write($('found'), `${game.found.size}/${level.clues.length}`);
  write($('score'), game.score.toLocaleString('en-US'));
  write($('clock-label'), relaxed ? 'MODE' : 'TIME');
  syncClock();
  refreshEvidence();
  write(statusMessage, lastFind || `${level.clues.length} oddities at large`);
  write($('hint-count'), String(game.hints));
  hintButton.disabled = !playing || game.hints === 0 || Boolean(game.hint);
  for (const button of stageControls) button.disabled = !playing;
  zoomButtons();

  if (intermission.hidden) return;
  const final = index === LEVELS.length - 1;
  const cleared = phase === 'victory';
  const paused = phase === 'paused';
  const total = game.score.toLocaleString('en-US');
  retryAction = paused ? 'resume' : cleared ? (final ? 'title' : 'next_level') : 'restart';
  write($('result-tag'), paused ? `Case ${pad(index + 1)}` : cleared ? (final ? 'Final case' : 'Case closed') : 'Out of time');
  write($('outcome'), paused ? 'On a break' : cleared ? (final ? 'Desk cleared!' : 'Mystery solved!') : 'Case still open');
  write($('result-copy'), paused ? 'Your clues and time are saved for this round.' : cleared ?
    `${total} points · ${level.clues.length} clues found` : `${game.found.size} of ${level.clues.length} clues found`);
  write(continueButton, paused ? 'Resume' : cleared ? (final ? 'Case files' : 'Next case') : 'Try again');
  $('return').hidden = retryAction === 'title';
}

function syncClock() {
  const relaxed = game.mode === 'relaxed';
  const seconds = Math.ceil(game.remaining);
  write($('clock'), relaxed ? 'Chill' : `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`);
  clockCell.toggleAttribute('data-urgent', !relaxed && seconds <= 10);
  $('clock-track').style.visibility = relaxed ? 'hidden' : 'visible';
  clockFill.style.transform = `scaleX(${game.remaining / game.level.seconds})`;
}

function zoomButtons() {
  const playing = game.phase === 'playing';
  zoomOut.disabled = !playing || camera.zoom <= 1;
  zoomReset.disabled = !playing || camera.zoom <= 1;
  zoomIn.disabled = !playing || camera.zoom >= BOARD.maxZoom;
  write(zoomReset, `${Number(camera.zoom.toFixed(1))}×`);
}

function changeView(type, x = BOARD.width / 2, y = BOARD.height / 2, value = 1) {
  if (game.phase !== 'playing') return false;
  if (type === 'zoom') camera.zoomAt(value, x, y);
  if (type === 'pan') camera.move(x, y);
  if (type === 'reset_zoom') camera.reset();
  zoomButtons();
  return true;
}

function clearGesture() {
  pockets.clear();
  gesture = null;
  delete shell.dataset.dragging;
}

function focusFor(phase) {
  const target = phase === 'title' ? $('play') : phase === 'playing' ? canvas : continueButton;
  target.focus({ preventScroll: true });
}

function sendAction(action) {
  const args = typeof action === 'string' ? { type: action } : action ?? {};
  const previous = game.phase;
  const { type } = args;
  if (type === 'zoom') {
    const { x = BOARD.width / 2, y = BOARD.height / 2, factor = 1 } = args;
    return [x, y, factor].every(Number.isFinite) && factor > 0 && changeView(type, x, y, factor);
  }
  if (type === 'pan') {
    return [args.dx, args.dy].every(Number.isFinite) && changeView(type, args.dx, args.dy);
  }
  if (type === 'reset_zoom') return changeView(type);
  const result = game.action(args);
  if (!result) return false;
  if (['start', 'restart', 'next_level', 'title', 'select'].includes(type)) {
    camera.reset();
    aim.visible = false;
    lastFind = '';
    limitAlerted = false;
  }
  if (['start', 'restart', 'next_level'].includes(type)) audio.play('start');
  if (result.type === 'hint') {
    const { x, y } = result.clue;
    camera.move(BOARD.width / 2 - (x * camera.zoom + camera.x), BOARD.height / 2 - (y * camera.zoom + camera.y));
    lastFind = 'Look inside the highlighted ring';
    audio.play('hint');
  }
  if (result.type === 'found') {
    lastFind = result.combo > 1 ? `${result.clue} · ×${result.combo} combo` : result.clue;
    audio.play('found', result.combo);
  }
  if (result.type === 'miss') {
    lastFind = game.mode === 'timed' ? `Keep looking · −${RULES.missSeconds}s` : 'Keep looking';
    audio.play('miss');
  }
  if (previous !== game.phase) {
    if (game.phase !== 'playing') clearGesture();
    if (game.phase === 'victory') audio.play('win');
    if (game.phase === 'gameover') audio.play('loss');
  }
  sync();
  if (previous !== game.phase || type === 'restart') focusFor(game.phase);
  return true;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests: selfTests,
};

function userAction(action) {
  audio.unlock();
  return sendAction(action);
}

$('play').addEventListener('click', () => userAction('start'));
selector.addEventListener('change', () => sendAction({ type: 'select', level: Number(selector.value) }));
for (const button of modeButtons) {
  button.addEventListener('click', () => sendAction({ type: 'select', level: game.index + 1, mode: button.dataset.mode }));
}
continueButton.addEventListener('click', () => userAction(retryAction));
$('return').addEventListener('click', () => sendAction('title'));
hintButton.addEventListener('click', () => userAction('hint'));
pauseButton.addEventListener('click', () => userAction('pause'));
zoomIn.addEventListener('click', () => sendAction({ type: 'zoom', factor: 1.32 }));
zoomOut.addEventListener('click', () => sendAction({ type: 'zoom', factor: 1 / 1.32 }));
zoomReset.addEventListener('click', () => sendAction('reset_zoom'));
soundButton.addEventListener('click', () => {
  const muted = audio.toggle();
  soundButton.setAttribute('aria-pressed', String(muted));
  soundButton.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  write(soundButton.firstElementChild, muted ? 'Muted' : 'Sound');
});

function point(event) {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) * BOARD.width / box.width, y: (event.clientY - box.top) * BOARD.height / box.height };
}

function pinch() {
  const [a, b] = pockets.values();
  return {
    span: Math.hypot(a.x - b.x, a.y - b.y),
    x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || pockets.size >= 2) return;
  audio.unlock();
  aim.visible = false;
  canvas.setPointerCapture(event.pointerId);
  const p = point(event);
  pockets.set(event.pointerId, p);
  if (pockets.size === 1) gesture = { start: p, moved: false };
  else gesture = { ...gesture, moved: true, pinch: pinch() };
});

canvas.addEventListener('pointermove', event => {
  const old = pockets.get(event.pointerId);
  if (!old || !gesture) return;
  const p = point(event);
  pockets.set(event.pointerId, p);
  if (pockets.size === 2) {
    const next = pinch();
    const previous = gesture.pinch;
    changeView('zoom', previous.x, previous.y, next.span / Math.max(1, previous.span));
    changeView('pan', next.x - previous.x, next.y - previous.y);
    gesture.pinch = next;
  } else if (gesture.moved || Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > BOARD.tapSlop) {
    const from = gesture.moved ? old : gesture.start;
    gesture.moved = true;
    changeView('pan', p.x - from.x, p.y - from.y);
  }
  if (gesture.moved) shell.dataset.dragging = '';
});

function release(event) {
  if (!pockets.has(event.pointerId)) return;
  const p = point(event);
  const tap = event.type === 'pointerup' && gesture && !gesture.moved && pockets.size === 1 &&
    Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) <= BOARD.tapSlop;
  pockets.delete(event.pointerId);
  if (pockets.size === 0) clearGesture();
  if (tap) sendAction({ type: 'tap', ...camera.world(p.x, p.y) });
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, release);

canvas.addEventListener('wheel', event => {
  if (game.phase !== 'playing') return;
  event.preventDefault();
  aim.visible = false;
  const p = point(event);
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 200 : 1;
  changeView('zoom', p.x, p.y, Math.exp(clamp(-event.deltaY * units * .0023, -.7, .7)));
}, { passive: false });

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[event.key]) {
    const [dx, dy] = arrows[event.key];
    const step = event.shiftKey ? 4 : 14;
    aim.visible = true;
    aim.x = clamp(aim.x + dx * step, 1, BOARD.width - 1);
    aim.y = clamp(aim.y + dy * step, 1, BOARD.height - 1);
  } else if (event.key === 'Enter' || event.key === ' ') {
    aim.visible = true;
    userAction({ type: 'tap', ...camera.world(aim.x, aim.y) });
  } else if (event.key === '+' || event.key === '=') changeView('zoom', aim.x, aim.y, 1.32);
  else if (event.key === '-') changeView('zoom', aim.x, aim.y, 1 / 1.32);
  else return;
  event.preventDefault();
});
canvas.addEventListener('blur', () => { aim.visible = false; });
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

sync();
let lastTime;
let hintVisible = false;
function frame(now) {
  const dt = lastTime === undefined ? 0 : clamp((now - lastTime) / 1000, 0, RULES.maxDt);
  lastTime = now;
  const previous = game.phase;
  game.update(dt);
  if (game.phase !== previous) {
    clearGesture();
    audio.play('loss');
    sync();
    focusFor(game.phase);
  } else if (game.phase === 'playing') {
    syncClock();
    if (hintVisible !== Boolean(game.hint)) hintButton.disabled = !game.hints || Boolean(game.hint);
    if (game.mode === 'timed' && game.remaining <= 10 && !limitAlerted) {
      limitAlerted = true;
      audio.play('alarm');
    }
  }
  hintVisible = Boolean(game.hint);
  renderer.draw(game, camera, dt, aim);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('meme-spot-diff');
