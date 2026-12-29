import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD, FIELD, GEAR, GUESTS, LEVELS, STORAGE_SLOT } from './config.js';
import { advance, canServe, createGame, dispatch, getOrders, runSelfTests } from './game.js';
import { cellAt, createRenderer, drawOrderIcon } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('playfield');
const titleScreen = byId('title-screen');
const gymScreen = byId('gym-screen');
const dialog = byId('dialog');
const stageSelect = byId('stage');
const orderList = byId('order-list');
const soundButtons = document.querySelectorAll('.sound');
const modeButtons = document.querySelectorAll('[data-mode]');
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');

function loadProgress() {
  try {
    const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    const cleared = Array.isArray(stored?.cleared) ? stored.cleared.filter(level => Number.isInteger(level) && LEVELS[level - 1]) : [];
    return { cleared: [...new Set(cleared)], best: Number.isFinite(stored?.best) ? stored.best : 0, muted: stored?.muted === true };
  } catch {
    return { cleared: [], best: 0, muted: false };
  }
}

const progress = loadProgress();
const firstUnfinished = LEVELS.findIndex((_, index) => !progress.cleared.includes(index + 1));
const game = createGame(Math.max(0, firstUnfinished));
const renderer = createRenderer(canvas, motionQuery.matches);
const audio = createAudio();
let phaseOnScreen;
let modeOnScreen;
let orderButtons = new Map();
let gesture = null;
let keyboardCell = -1;
let hintUntil = 0;
let hintMessage = '';
let lastFrame;

function saveProgress() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress));
  } catch {
    // The current run remains playable if persistence is unavailable.
  }
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function setSound() {
  for (const button of soundButtons) {
    button.setAttribute('aria-pressed', String(!progress.muted));
    setText(button, progress.muted ? 'Sound off' : 'Sound on');
  }
}

function refreshStages() {
  stageSelect.replaceChildren(...LEVELS.map((level, index) =>
    new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}${progress.cleared.includes(index + 1) ? ' (renovated)' : ''}`, index + 1)));
  stageSelect.value = game.level + 1;
  setText(byId('progress-note'), `${progress.cleared.length} of ${LEVELS.length} rooms renovated`);
}

function refreshOrders() {
  const orders = getOrders(game);
  for (const [index, button] of orderButtons) {
    if (orders.some(order => order.index === index)) continue;
    if (document.activeElement === button) canvas.focus({ preventScroll: true });
    button.remove();
    orderButtons.delete(index);
  }
  for (const order of orders) {
    let button = orderButtons.get(order.index);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'order-card';
      const art = document.createElement('canvas');
      art.width = 180;
      art.height = 112;
      art.className = 'order-art';
      art.setAttribute('aria-hidden', 'true');
      drawOrderIcon(art, order);
      const label = document.createElement('span');
      label.className = 'order-label';
      label.textContent = GEAR[order.rank].name;
      const status = document.createElement('span');
      status.className = 'order-status';
      button.append(art, label, status);
      button.addEventListener('click', () => act({ type: 'serve', index: order.index }));
      orderList.append(button);
      orderButtons.set(order.index, button);
    }
    const ready = canServe(game, order);
    button.classList.toggle('is-ready', ready);
    setText(button.lastElementChild, ready ? `Serve · +${order.reward}` : `${GUESTS[order.guest].name} · +${order.reward}`);
    const action = ready ? 'Serve' : 'Order for';
    button.setAttribute('aria-label', `${action} ${GUESTS[order.guest].name}: ${GEAR[order.rank].name}, ${order.reward} ${order.reward === 1 ? 'star' : 'stars'}`);
  }
  const empty = orderList.querySelector('.orders-complete');
  if (!orders.length && !empty) {
    const message = document.createElement('p');
    message.className = 'orders-complete';
    message.textContent = 'Every guest is happy!';
    orderList.append(message);
  }
  if (orders.length) empty?.remove();
}

function openDialog() {
  const won = game.phase === 'win';
  const paused = game.phase === 'paused';
  const lastStage = game.level === LEVELS.length - 1;
  setText(byId('dialog-label'), paused ? 'TAKE A BREATHER' : won ? 'RENOVATION COMPLETE' : 'TIMED SHIFT');
  setText(byId('dialog-title'), paused ? 'On a break' : won ? LEVELS[game.level].upgrade : 'Shift over');
  setText(byId('dialog-message'), paused ? 'Your guests will be right here.' : won
    ? `${game.served} happy guests · ${game.score.toLocaleString()} points`
    : `${game.served} of ${game.orders.length} guests served. Ready for another shift?`);
  setText(byId('dialog-primary'), paused ? 'Resume' : won ? (lastStage ? 'Choose a stage' : 'Next stage') : 'Try again');
  byId('dialog-restart').hidden = !paused;
  byId('dialog-primary').focus({ preventScroll: true });
}

function updateClock() {
  if (game.phase === 'ready') return;
  const seconds = Math.ceil(game.left);
  const clock = byId('shift-clock');
  setText(clock, game.mode === 'relaxed' ? 'Relaxed' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  clock.classList.toggle('urgent', game.mode === 'timed' && seconds <= 20);
}

function updateHint(now = performance.now()) {
  if (game.phase !== 'playing') return;
  const selected = game.selected;
  setText(byId('hint'), now < hintUntil ? hintMessage : game.stars === game.goal
    ? 'Spend your stars to renovate the room.'
    : selected !== null ? `${GEAR[game.board[selected]].name} selected. Pick a match.`
      : 'Drag matching gear together or tap both pieces.');
}

function refresh() {
  const ready = game.phase === 'ready';
  const playing = game.phase === 'playing';
  const modal = !ready && !playing;
  titleScreen.hidden = !ready;
  gymScreen.hidden = ready;
  gymScreen.inert = !playing;
  canvas.tabIndex = playing ? 0 : -1;
  canvas.inert = !playing;
  dialog.hidden = !modal;

  if (game.mode !== modeOnScreen) {
    modeOnScreen = game.mode;
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
  }
  if (ready) stageSelect.value = game.level + 1;

  if (game.phase !== phaseOnScreen) {
    const previous = phaseOnScreen;
    phaseOnScreen = game.phase;
    if (modal) openDialog();
    else if (previous && ready) byId('play').focus({ preventScroll: true });
    else if (previous && playing) canvas.focus({ preventScroll: true });
  }
  if (ready) return;

  const level = LEVELS[game.level];
  setText(byId('stage-number'), `STAGE ${String(game.level + 1).padStart(2, '0')}`);
  setText(byId('stage-name'), level.name);
  setText(byId('room-name'), level.upgrade);
  setText(byId('stars'), `${game.stars}/${game.goal}`);
  setText(byId('served'), `${game.served}/${game.orders.length} served`);
  byId('renovate').setAttribute('aria-disabled', String(game.stars !== game.goal));
  byId('recycle').hidden = game.selected === null;
  refreshOrders();
  updateClock();
  updateHint();
}

function flushEvents() {
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event.type, event);
    if (event.type === 'hint') {
      hintUntil = performance.now() + 2350;
      hintMessage = event.message;
    }
    if (event.type === 'renovate') {
      if (!progress.cleared.includes(game.level + 1)) progress.cleared.push(game.level + 1);
      progress.best = Math.max(progress.best, game.score);
      saveProgress();
      refreshStages();
    }
  }
}

function act(action) {
  const phase = game.phase;
  const type = typeof action === 'string' ? action : action?.type;
  const result = dispatch(game, action);
  if (result) hintUntil = 0;
  if (result && (phase !== game.phase || type === 'restart')) {
    gesture = null;
    keyboardCell = -1;
  }
  if (result && (phase === 'ready' || ['restart', 'next_level', 'title'].includes(type))) {
    renderer.effect({ type: 'title' });
    orderList.replaceChildren();
    orderButtons = new Map();
  }
  flushEvents();
  refresh();
  return result;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, stars: game.stars,
    ordersServed: game.served, ordersTotal: game.orders.length, merges: game.merges,
    secondsLeft: game.mode === 'timed' ? game.left : 0, elapsed: game.elapsed,
    roomsRenovated: progress.cleared.length, bestScore: progress.best,
  }),
  sendAction: act,
  runSelfTests,
};

function point(event) {
  const frame = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - frame.left) / frame.width * FIELD.width,
    y: (event.clientY - frame.top) / frame.height * FIELD.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || gesture || event.button !== 0) return;
  const start = point(event);
  const from = cellAt(start.x, start.y);
  if (from < 0) return;
  keyboardCell = -1;
  canvas.focus({ preventScroll: true });
  gesture = { id: event.pointerId, from, start, dragging: false, ...start, target: from };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (!gesture || event.pointerId !== gesture.id) return;
  const position = point(event);
  Object.assign(gesture, position, { target: cellAt(position.x, position.y) });
  if (game.board[gesture.from] !== null && Math.hypot(position.x - gesture.start.x, position.y - gesture.start.y) > 6) {
    gesture.dragging = true;
  }
});

canvas.addEventListener('pointerup', event => {
  if (!gesture || event.pointerId !== gesture.id) return;
  const { from, dragging } = gesture;
  gesture = null;
  const position = point(event);
  const to = cellAt(position.x, position.y);
  if (dragging) {
    if (to >= 0 && to !== from) act({ type: 'merge', from, to });
  } else if (to === from) {
    act({ type: 'select_cell', index: from });
  }
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

canvas.addEventListener('blur', () => { keyboardCell = -1; });
canvas.addEventListener('focus', () => {
  if (canvas.matches(':focus-visible') && keyboardCell < 0) keyboardCell = game.selected ?? 0;
});
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const cell = Math.max(0, keyboardCell);
  const col = cell % BOARD.columns;
  const row = Math.floor(cell / BOARD.columns);
  switch (event.key) {
    case 'ArrowLeft': keyboardCell = row * BOARD.columns + Math.max(0, col - 1); break;
    case 'ArrowRight': keyboardCell = row * BOARD.columns + Math.min(BOARD.columns - 1, col + 1); break;
    case 'ArrowUp': keyboardCell = Math.max(0, row - 1) * BOARD.columns + col; break;
    case 'ArrowDown': keyboardCell = Math.min(BOARD.rows - 1, row + 1) * BOARD.columns + col; break;
    case 'Enter':
    case ' ':
      keyboardCell = cell;
      act({ type: 'select_cell', index: cell });
      break;
    case 'Delete': act('recycle'); break;
    default: return;
  }
  event.preventDefault();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['paused', 'playing'].includes(game.phase)) {
    act(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (event.key !== 'Tab' || dialog.hidden) return;
  const controls = [...dialog.querySelectorAll('button:not([hidden])')];
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

byId('play').addEventListener('click', () => act('start'));
byId('pause').addEventListener('click', () => act('pause'));
byId('supply').addEventListener('click', () => act('supply'));
byId('renovate').addEventListener('click', () => act('renovate'));
byId('recycle').addEventListener('click', () => act('recycle'));
byId('dialog-restart').addEventListener('click', () => act('restart'));
byId('stages').addEventListener('click', () => act('title'));
byId('dialog-primary').addEventListener('click', () => {
  if (game.phase === 'paused') act('resume');
  else if (game.phase === 'loss') act('restart');
  else act(game.level === LEVELS.length - 1 ? 'title' : 'next_level');
});
stageSelect.addEventListener('change', () => act({ type: 'select_level', level: Number(stageSelect.value) }));
for (const button of modeButtons) {
  button.addEventListener('click', () => act({ type: 'select_mode', mode: button.dataset.mode }));
}
for (const button of soundButtons) {
  button.addEventListener('click', () => {
    progress.muted = !progress.muted;
    audio.mute(progress.muted);
    audio.unlock();
    saveProgress();
    setSound();
  });
}
document.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
document.addEventListener('keydown', () => audio.unlock());
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden && game.phase === 'playing') act('pause');
});

function sizeCanvas() {
  const frame = canvas.getBoundingClientRect();
  const resolution = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(frame.width * resolution));
  canvas.height = Math.max(1, Math.round(frame.height * resolution));
}
new ResizeObserver(sizeCanvas).observe(canvas);

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase === 'playing' && dt > 0) {
    advance(game, dt);
    if (game.phase !== 'playing') {
      gesture = null;
      flushEvents();
      refresh();
    } else {
      updateClock();
      updateHint(now);
    }
  }
  renderer.draw(dt, game, gesture?.dragging ? gesture : null, keyboardCell);
  requestAnimationFrame(frame);
}

audio.mute(progress.muted);
setSound();
refreshStages();
refresh();
sizeCanvas();
renderer.draw(0, game, null, -1);
requestAnimationFrame(frame);
bootstrapGameSdk('chubby-bird-gym');
