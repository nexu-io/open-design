import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FOOD, GRID, MODES, RENOVATIONS, STAGES, VIEW } from './config.js';
import { BistroGame, runSelfTests } from './game.js';
import { KitchenAudio } from './audio.js';
import { BistroRenderer } from './renderer.js';

const $ = id => document.getElementById(id);
const canvas = $('kitchen');
const storageKey = 'bistro-match-pop.v2';
let saved = {};
try {
  saved = JSON.parse(sdkStorage.getItem(storageKey)) || {};
} catch {
  // The game also runs in embeds with storage disabled.
}

const game = new BistroGame(Array.isArray(saved.best) ? saved.best : []);
const audio = new KitchenAudio();
audio.setMuted(saved.muted === true);
const renderer = new BistroRenderer(canvas, event => audio.cue('pop', event));
const title = $('title-screen');
const stage = $('stage');
const mute = $('mute');
const pause = $('pause');
const result = $('result');
const resultAction = $('result-action');
const restart = $('restart');
const menu = $('menu');
const stars = $('result-stars');
const status = $('status');
let lastOverlay = '';
let pressed = null;
let previousTime = 0;

function save() {
  try {
    sdkStorage.setItem(storageKey, JSON.stringify({ best: game.best, muted: audio.muted }));
  } catch {
    // Storage failures do not interrupt play.
  }
}

function updateMute() {
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  mute.setAttribute('aria-label', label);
  mute.setAttribute('aria-pressed', String(audio.muted));
  mute.title = label;
}

function updateTitle() {
  STAGES.forEach((item, i) => {
    const count = game.best[i];
    stage.options[i].textContent = `${String(i + 1).padStart(2, '0')}  ${item.name}${count ? ` · ${count}/3` : ''}`;
  });
  stage.value = game.level;
  for (const [i, button] of [...$('modes').children].entries()) {
    button.setAttribute('aria-pressed', String(game.mode === i));
  }
  const upcoming = RENOVATIONS.find(item => item.stars > game.totalStars);
  $('renovation').textContent = upcoming
    ? `${game.totalStars} / ${upcoming.stars} stars  ·  Next: ${upcoming.name}`
    : `${game.totalStars} stars  ·  ${game.renovation.name}`;
}

function announceBoard() {
  const orders = game.orders.map(order => order.left ? `${order.left} ${FOOD[order.food].name}` : `${FOOD[order.food].name} served`);
  status.value = `${game.stage.name}. ${game.moves} moves left. ${orders.join('. ')}. ${game.score} points.`;
}

function refresh() {
  const phase = game.phase;
  title.hidden = phase !== 'title';
  pause.hidden = phase !== 'playing';
  const overlay = phase === 'paused' || (!renderer.busy && (phase === 'victory' || phase === 'gameover')) ? phase : '';
  if (overlay === lastOverlay) return;
  lastOverlay = overlay;
  result.hidden = !overlay;
  mute.inert = Boolean(overlay);
  if (!overlay) return;
  const won = overlay === 'victory';
  const paused = overlay === 'paused';
  const final = game.level === STAGES.length - 1;
  $('result-kicker').textContent = `STAGE ${String(game.level + 1).padStart(2, '0')}  ·  ${game.stage.name.toUpperCase()}`;
  $('result-title').textContent = paused ? 'Taking a break' : won ? (final ? 'Grand reopening!' : 'Orders served!') : 'Kitchen closed';
  const remaining = game.stats().ordersRemaining;
  $('result-copy').textContent = paused ? 'Your orders will be here when you get back.' : won
    ? `${game.stars} ${game.stars === 1 ? 'star' : 'stars'} earned. ${game.totalStars} total toward your bistro renovations.`
    : `${remaining} ${remaining === 1 ? 'item still needed' : 'items still needed'}. Try another service to finish the orders.`;
  $('result-score').textContent = `${game.score.toLocaleString('en-US')} points`;
  $('result-score').hidden = paused;
  stars.hidden = !won;
  [...stars.children].forEach((star, i) => star.classList.toggle('earned', i < game.stars));
  resultAction.textContent = paused ? 'Resume' : won ? (final ? 'Stage select' : 'Next stage') : 'Try again';
  resultAction.dataset.action = paused ? 'resume' : won ? (final ? 'title' : 'next_level') : 'restart';
  restart.hidden = !paused && !won;
  menu.hidden = won && final;
  resultAction.focus({ preventScroll: true });
  if (!paused) audio.cue(overlay);
}

function open(level, mode, phase = 'playing') {
  if (!game.open(level, mode, phase)) return false;
  renderer.reset();
  pressed = null;
  refresh();
  if (phase === 'title') {
    updateTitle();
    $('play').focus({ preventScroll: true });
  } else {
    audio.cue('start');
    announceBoard();
    canvas.focus({ preventScroll: true });
  }
  return true;
}

function indexFrom(value) {
  if (Number.isInteger(value)) return value;
  if (!value || typeof value !== 'object') return -1;
  if (Number.isInteger(value.index)) return value.index;
  if (Number.isInteger(value.row) && Number.isInteger(value.col)
      && value.row >= 0 && value.row < GRID.size && value.col >= 0 && value.col < GRID.size) {
    return value.row * GRID.size + value.col;
  }
  return indexAt(value.x, value.y);
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  audio.wake();
  switch (input.type) {
    case 'start':
      return game.phase === 'title' && open(input.level === undefined ? game.level : input.level - 1, input.mode ?? game.mode);
    case 'restart':
      return open(game.level, game.mode);
    case 'title':
      return open(game.level, game.mode, 'title');
    case 'next_level':
      return game.phase === 'victory' && game.level + 1 < STAGES.length && open(game.level + 1, game.mode);
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pressed = null;
      refresh();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      refresh();
      canvas.focus({ preventScroll: true });
      return true;
    case 'mute':
      audio.setMuted(!audio.muted);
      if (!audio.muted) {
        audio.wake();
        audio.cue('button');
      }
      save();
      updateMute();
      return true;
    case 'tap':
    case 'pop':
    case 'swap': {
      if (renderer.busy || game.phase !== 'playing') return false;
      const index = indexFrom(input.from ?? input);
      const move = input.type === 'swap' ? game.swap(index, indexFrom(input.to)) : game.tap(index);
      if (move) renderer.play(move.events);
      if (!move?.valid) {
        if (!move && index >= 0 && index < game.board.length) renderer.invalid(index);
        audio.cue('miss');
        return false;
      }
      if (game.phase === 'victory') save();
      announceBoard();
      refresh();
      return true;
    }
    default:
      return false;
  }
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = Object.freeze({
  getState: () => __omStateObj(game.phase),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
});

for (let i = 0; i < STAGES.length; i++) stage.add(new Option('', i));
MODES.forEach((mode, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = mode.name;
  button.title = mode.description;
  button.addEventListener('click', () => {
    game.open(game.level, i, 'title');
    updateTitle();
    audio.wake();
    audio.cue('button');
  });
  $('modes').append(button);
});
stage.addEventListener('change', () => {
  game.open(Number(stage.value), game.mode, 'title');
  updateTitle();
  audio.wake();
  audio.cue('button');
});
$('play').addEventListener('click', () => sendAction('start'));
mute.addEventListener('click', () => sendAction('mute'));
pause.addEventListener('click', () => sendAction('pause'));
resultAction.addEventListener('click', () => sendAction(resultAction.dataset.action));
restart.addEventListener('click', () => sendAction('restart'));
menu.addEventListener('click', () => sendAction('title'));

function indexAt(x, y) {
  const col = Math.floor((x - GRID.x) / GRID.cell);
  const row = Math.floor((y - GRID.y) / GRID.cell);
  return row >= 0 && row < GRID.size && col >= 0 && col < GRID.size ? row * GRID.size + col : -1;
}

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * VIEW.width / bounds.width,
    y: (event.clientY - bounds.top) * VIEW.height / bounds.height,
  };
}

function offset(index, dx, dy) {
  const row = Math.floor(index / GRID.size) + dy;
  const col = index % GRID.size + dx;
  return row >= 0 && row < GRID.size && col >= 0 && col < GRID.size ? row * GRID.size + col : -1;
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing' || renderer.busy) return;
  const { x, y } = point(event);
  const index = indexAt(x, y);
  if (index < 0) return;
  audio.wake();
  canvas.setPointerCapture(event.pointerId);
  pressed = { id: event.pointerId, x, y, index };
  renderer.selected = index;
  renderer.keyCell = -1;
});

canvas.addEventListener('pointerup', event => {
  if (!pressed || pressed.id !== event.pointerId) return;
  const from = pressed;
  pressed = null;
  renderer.selected = -1;
  const pos = point(event);
  const x = pos.x - from.x, y = pos.y - from.y;
  if (Math.max(Math.abs(x), Math.abs(y)) >= GRID.cell * .30) {
    const across = Math.abs(x) >= Math.abs(y);
    const to = offset(from.index, across ? Math.sign(x) : 0, across ? 0 : Math.sign(y));
    sendAction({ type: 'swap', from: from.index, to });
  } else {
    sendAction({ type: 'tap', index: from.index });
  }
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, () => {
    pressed = null;
    renderer.selected = -1;
  });
}

const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const step = arrows[event.key];
  const select = event.key === 'Enter' || event.key === ' ';
  if (!step && !select) return;
  event.preventDefault();
  if (renderer.busy) return;
  if (renderer.keyCell < 0) renderer.keyCell = Math.floor(game.board.length / 2);
  if (select) {
    sendAction({ type: 'tap', index: renderer.keyCell });
    return;
  }
  const next = offset(renderer.keyCell, ...step);
  if (next < 0) return;
  if (event.shiftKey) sendAction({ type: 'swap', from: renderer.keyCell, to: next });
  renderer.keyCell = next;
  const tile = game.board[next];
  status.value = `Row ${Math.floor(next / GRID.size) + 1}, column ${next % GRID.size + 1}. ${tile.boost || FOOD[tile.food].name}.`;
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !result.hidden) {
    const buttons = [resultAction, restart, menu].filter(button => !button.hidden);
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
});

function frame(now) {
  const dt = Math.min(.034, Math.max(0, (now - (previousTime || now)) / 1000));
  previousTime = now;
  renderer.update(dt, game.phase === 'paused');
  renderer.draw(game);
  refresh();
  requestAnimationFrame(frame);
}

updateMute();
updateTitle();
refresh();
renderer.draw(game);
requestAnimationFrame(frame);
bootstrapGameSdk('bistro-match-pop');
