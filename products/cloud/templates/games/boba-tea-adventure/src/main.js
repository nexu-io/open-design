import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { HEIGHT, INGREDIENTS, LEVELS, MAX_DT, MAX_MISSES, RECIPES, STATIONS, WIDTH } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, stationAt } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'boba-tea-adventure.progress.v2';
const byId = id => document.getElementById(id);
const cabinet = document.querySelector('.cabinet');
const canvas = document.querySelector('canvas');
const title = byId('title-screen');
const hud = byId('hud');
const consolePanel = byId('console');
const tickets = byId('tickets');
const modal = byId('modal');
const play = byId('play');
const levelPicker = byId('level');
const pause = byId('pause');
const sound = byId('sound');
const continueButton = byId('continue');
const menu = byId('menu');
const renderer = createRenderer(canvas);
const audio = createAudio();

function loadProgress() {
  try {
    const value = Number(sdkStorage.getItem(STORAGE_SLOT));
    return Number.isInteger(value) ? Math.max(0, Math.min(value, LEVELS.length - 1)) : 0;
  } catch {
    return 0;
  }
}

const game = createGame(loadProgress(), (type, data) => {
  renderer.event(type, data);
  audio.play(type, data);
  if (data?.label) byId('announcement').textContent = data.label;
  if (type === 'win') {
    try {
      sdkStorage.setItem(STORAGE_SLOT, String(game.state.unlocked));
    } catch {
      // Keep session progress if storage is unavailable.
    }
    syncLevels();
  }
});
const { state } = game;
let hover;
let lastPhase;
let lastLevel;
let ticketIds = '';
let muted = false;
let continueAction = 'resume';

function dispatch(action, value) {
  const accepted = game.action(action, value);
  if (accepted) renderInterface();
  return accepted;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.x, z: state.z } },
      phase: state.phase,
      result: state.phase === 'win' || state.phase === 'loss' ? state.phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.level + 1, tick: state.tick, served: state.served,
      combo: state.combo, bestCombo: state.bestCombo, timeLeft: state.time, misses: state.misses,
      target: LEVELS[state.level].orders.length, unlocked: state.unlocked + 1,
    };
  },
  sendAction(action) {
    if (typeof action === 'string') return dispatch(action);
    if (!action || typeof action !== 'object') return false;
    return dispatch(action.type ?? action.action, action.value ?? action.ingredient ?? action.station ?? action.orderId ?? action.level);
  },
  runSelfTests,
};

const stationButtons = STATIONS.map(({ id }, index) => {
  const button = document.createElement('button');
  const label = INGREDIENTS[id]?.short ?? (id === 'serve' ? 'Serve' : 'Rinse');
  button.textContent = label;
  button.dataset.action = id;
  button.setAttribute('aria-keyshortcuts', String(index + 1));
  button.addEventListener('click', () => interact(id));
  byId('station-buttons').append(button);
  return button;
});

const strikeIcons = Array.from({ length: MAX_MISSES }, () => {
  const mark = document.createElement('i');
  mark.className = 'strike';
  byId('strikes').append(mark);
  return mark;
});

function syncLevels() {
  levelPicker.replaceChildren(...LEVELS.map((level, index) => {
    const locked = index > state.unlocked;
    const option = new Option(String(index + 1).padStart(2, '0') + '  ' + level.name + (locked ? ' · Locked' : ''), index);
    option.disabled = locked;
    return option;
  }));
  levelPicker.value = state.level;
}

function makeTicket(order) {
  const ticket = document.createElement('button');
  ticket.className = 'ticket';
  ticket.dataset.id = order.id;
  ticket.addEventListener('click', () => interact('select_order', order.id));

  const meta = document.createElement('span');
  meta.className = 'ticket-meta';
  meta.textContent = 'ORDER / ' + String(order.id).padStart(2, '0');
  const name = document.createElement('strong');
  name.className = 'ticket-name';
  name.textContent = order.recipe.name;
  const parts = document.createElement('span');
  parts.className = 'ticket-parts';
  for (const id of order.recipe.parts) {
    const part = document.createElement('span');
    part.className = 'ticket-part';
    const swatch = document.createElement('i');
    swatch.className = 'swatch';
    swatch.style.setProperty('--part', INGREDIENTS[id].color);
    part.append(swatch, INGREDIENTS[id].label);
    parts.append(part);
  }
  const meter = document.createElement('span');
  meter.className = 'patience';
  meter.setAttribute('aria-hidden', 'true');
  meter.append(document.createElement('i'));
  ticket.append(meta, name, parts, meter);
  return ticket;
}

function showReceipt() {
  const paused = state.phase === 'paused';
  const won = state.phase === 'win';
  const final = state.level === LEVELS.length - 1;
  const next = LEVELS[state.level + 1];
  const details = state.score.toLocaleString() + ' points · ' + state.bestCombo + ' best streak';
  byId('modal-label').textContent = paused ? 'ON A BREAK' : won ? 'SHIFT COMPLETE' : 'SHIFT ENDED';
  byId('modal-title').textContent = paused ? 'Tea break' : won ? (final ? 'Tea house legend' : 'Beautifully served') : 'Shop closed';
  if (paused) {
    byId('modal-detail').textContent = 'Your tickets are waiting when you’re ready.';
  } else if (won && next) {
    const recipe = RECIPES[next.orders[0]].name;
    byId('modal-detail').textContent = details + ' · Up next: ' + recipe;
  } else {
    byId('modal-detail').textContent = won ? details : state.lastMessage + ' · ' + details;
  }
  continueAction = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
  continueButton.textContent = paused ? 'Resume shift' : won && !final ? 'Next shop' : won ? 'Replay finale' : 'Retry shift';
}

function setText(id, value) {
  const element = byId(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function renderInterface() {
  const { phase, level, time, score, served, misses, orders, selected, cup } = state;
  const stage = LEVELS[level];
  if (lastLevel !== level || lastPhase !== phase) {
    const ready = phase === 'ready';
    const playing = phase === 'playing';
    const previousPhase = lastPhase;
    cabinet.dataset.phase = phase;
    title.hidden = ready === false;
    hud.hidden = ready;
    hud.inert = !playing;
    consolePanel.hidden = ready;
    consolePanel.inert = !playing;
    modal.hidden = ready || playing;
    byId('stage-number').textContent = 'SHOP ' + String(level + 1).padStart(2, '0');
    byId('stage-name').textContent = stage.name;
    levelPicker.value = level;
    byId('stage-note').textContent = 'Recipe spotlight · ' + RECIPES[stage.orders[0]].name;
    if (!modal.hidden) {
      showReceipt();
      continueButton.focus({ preventScroll: true });
    } else if (ready && previousPhase) {
      play.focus({ preventScroll: true });
    } else if (playing && previousPhase && previousPhase !== 'playing') {
      const target = matchMedia('(max-aspect-ratio: 4/5)').matches ? pause : canvas;
      target.focus({ preventScroll: true });
    }
    lastLevel = level;
    lastPhase = phase;
  }
  if (phase !== 'playing') return;
  const timeRounded = Math.ceil(time);
  setText('time', Math.floor(timeRounded / 60) + ':' + String(timeRounded % 60).padStart(2, '0'));
  byId('time').classList.toggle('urgent', time < 12);
  setText('served', served + ' / ' + stage.orders.length);
  setText('score', score.toLocaleString());
  byId('strikes').setAttribute('aria-label', misses + ' / ' + MAX_MISSES + ' strikes');
  strikeIcons.forEach((icon, i) => icon.classList.toggle('used', i < misses));

  const identity = level + ':' + orders.map(order => order.id).join(',');
  if (identity !== ticketIds) {
    const current = new Map([...tickets.children].map(node => [Number(node.dataset.id), node]));
    const nodes = orders.map(order => current.get(order.id) ?? makeTicket(order));
    for (const node of current.values()) {
      if (!nodes.includes(node)) node.remove();
    }
    for (const node of nodes) {
      if (node.parentElement !== tickets) tickets.append(node);
    }
    ticketIds = identity;
  }
  orders.forEach((order, index) => {
    const ticket = tickets.children[index];
    ticket.setAttribute('aria-pressed', String(order.id === selected));
    ticket.classList.toggle('urgent', order.left < 6);
    ticket.lastElementChild.firstElementChild.style.transform = 'scaleX(' + Math.max(0, order.left / stage.patience) + ')';
  });
  const ingredients = [cup.base, ...cup.toppings].filter(Boolean).map(id => INGREDIENTS[id].label);
  setText('cup-status', ingredients.length ? 'Your cup · ' + ingredients.join(' + ') : 'Your cup · Empty');
  stationButtons.forEach((button, index) => {
    const id = STATIONS[index].id;
    button.disabled = !!INGREDIENTS[id] && !state.available.has(id);
    button.classList.toggle('queued', state.hop?.id === id || state.queue.some(item => item.id === id));
  });
}

function interact(action, value) {
  audio.unlock();
  return dispatch(action, value);
}

function pointerStation(event) {
  const rect = canvas.getBoundingClientRect();
  return stationAt((event.clientX - rect.left) / rect.width * WIDTH, (event.clientY - rect.top) / rect.height * HEIGHT);
}

canvas.tabIndex = -1;
canvas.addEventListener('pointermove', event => {
  const station = pointerStation(event);
  hover = state.phase === 'playing' && (!INGREDIENTS[station] || state.available.has(station)) ? station : undefined;
  canvas.style.cursor = hover ? 'pointer' : '';
});
canvas.addEventListener('pointerleave', () => { hover = undefined; });
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  const station = pointerStation(event);
  if (station) interact(station);
});
play.addEventListener('click', () => interact('start'));
levelPicker.addEventListener('change', () => interact('select_level', Number(levelPicker.value)));
pause.addEventListener('click', () => interact('pause'));
continueButton.addEventListener('click', () => interact(continueAction));
menu.addEventListener('click', () => interact('menu'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  sound.setAttribute('aria-pressed', String(muted));
  sound.title = muted ? 'Unmute sound' : 'Mute sound';
  sound.setAttribute('aria-label', sound.title);
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Tab' && !modal.hidden) {
    event.preventDefault();
    (document.activeElement === continueButton ? menu : continueButton).focus();
    return;
  }
  if (event.key === 'Escape' && ['playing', 'paused'].includes(state.phase)) {
    event.preventDefault();
    interact(state.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (event.target instanceof HTMLSelectElement) return;
  const index = Number(event.key) - 1;
  if (state.phase === 'playing' && STATIONS[index]) {
    event.preventDefault();
    interact(STATIONS[index].id);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') dispatch('pause');
});

function sizeCanvas() {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
}

syncLevels();
renderInterface();
sizeCanvas();
new ResizeObserver(sizeCanvas).observe(canvas);
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(MAX_DT, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  renderInterface();
  renderer.draw(state, LEVELS[state.level].palette, dt, hover);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('boba-tea-adventure');
