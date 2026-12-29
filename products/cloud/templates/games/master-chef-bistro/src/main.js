import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { INGREDIENTS, LEVELS, MODES, RECIPES, SIZE, SLOTS, STATIONS } from './config.js';
import { createGame, PHASE, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = selector => document.querySelector(selector);
const stage = $('#stage');
const canvas = $('#scene');
const menu = $('#menu');
const kitchen = $('#kitchen');
const overlay = $('#overlay');
const picker = $('#level');
const modePicker = $('#mode');
const hint = $('#hint');
const { game, step, sendAction: applyAction } = createGame();
const STORAGE_SLOT = 'master-chef-bistro.scores.v2';
let scores = {};
let renderer;
let audio;
let time = 0;
let lastFrame;
let feedback;

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) ?? '{}');
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    scores = Object.fromEntries(Object.entries(saved).filter(([, score]) => Number.isFinite(score) && score > 0));
  }
} catch {
  // The game stays playable when the host disables storage.
}

const recordId = (level, mode) => `${mode}:${level}`;

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, served: game.served, missed: game.missed,
    combo: game.combo, bestCombo: game.bestCombo, elapsed: game.time, arrivals: game.arrived,
    goal: LEVELS[game.level].goal, best: scores[recordId(game.level + 1, game.mode)] || 0,
  };
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  const before = game.phase;
  const accepted = applyAction(request);
  if (!renderer) return accepted;
  if (game.phase !== before || (accepted && request.type === 'restart')) changeScreen();
  flushEvents();
  updateKitchen();
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = PHASE[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats,
  sendAction,
  runSelfTests,
};

renderer = createRenderer(canvas);
audio = createAudio();

function put(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

for (const [index, level] of LEVELS.entries()) picker.add(new Option(`${index + 1}. ${level.name}`, index + 1));
for (const [id, mode] of Object.entries(MODES)) modePicker.add(new Option(mode.label, id));

function updateRecord() {
  const level = LEVELS[picker.selectedIndex];
  const score = scores[recordId(picker.value, modePicker.value)] || 0;
  put($('#menu-record'), score ? `Best score ${score.toLocaleString()} · Serve ${level.goal} dishes` : `Serve ${level.goal} dishes to clear this shift`);
}
picker.addEventListener('change', updateRecord);
modePicker.addEventListener('change', updateRecord);

function target(slot, action, value, name) {
  const button = document.createElement('button');
  button.className = 'hit-area';
  button.type = 'button';
  button.dataset.action = action;
  button.dataset.value = value;
  button.setAttribute('aria-label', name);
  button.title = name;
  const { width, height } = SIZE;
  button.style.left = `${slot.x / width * 100}%`;
  button.style.top = `${slot.y / height * 100}%`;
  button.style.width = `${slot.w / width * 100}%`;
  button.style.height = `${slot.h / height * 100}%`;
  $('#targets').append(button);
  return button;
}

const guestTargets = SLOTS.guests.map((slot, seat) => target(slot, 'serve', seat, `Guest ${seat + 1}`));
const stationTargets = Object.keys(STATIONS).map((id, i) => target(SLOTS.stations[i], 'station', id, STATIONS[id]));
const ingredientTargets = Object.keys(INGREDIENTS).map((id, i) => target(SLOTS.pantry[i], 'ingredient', id, INGREDIENTS[id].label));
const clearTarget = target(SLOTS.clear, 'clear', '', 'Clear prep or plate');
for (const button of ingredientTargets) button.setAttribute('aria-pressed', 'false');

const hudStage = $('#hud-stage');
const hudScore = $('#hud-score');
const hudOrders = $('#hud-orders');
const hudMisses = $('#hud-misses');
let lastKitchen = '';

function updateKitchen() {
  if (game.phase === 'title') return;
  const level = LEVELS[game.level];
  const signature = [
    game.level, game.score, game.served, game.missed,
    ...game.guests.map(guest => guest?.code ?? ''), ...Object.values(game.stations).map(slot => slot.status),
    game.plate, game.prep.join(','),
  ].join('|');
  if (signature !== lastKitchen) {
    lastKitchen = signature;
    put(hudStage, level.name);
    put(hudScore, game.score.toLocaleString());
    put(hudOrders, `${game.served}/${level.goal}`);
    put(hudMisses, String(game.missed));
    for (const [index, button] of guestTargets.entries()) {
      const guest = game.guests[index];
      button.disabled = !guest;
      if (!guest) continue;
      const recipe = RECIPES[guest.code];
      const items = recipe.items.map(id => INGREDIENTS[id].label).join(', ');
      button.setAttribute('aria-label',
        `Guest ${index + 1}: ${recipe.name}, ${items}, ${STATIONS[recipe.station]}${game.plate === guest.code ? ', ready to serve' : ''}`);
    }
    for (const button of stationTargets) {
      const id = button.dataset.value;
      button.setAttribute('aria-label', `${STATIONS[id]}, ${game.stations[id].status}`);
    }
    for (const button of ingredientTargets) button.setAttribute('aria-pressed', String(game.prep.includes(button.dataset.value)));
    clearTarget.hidden = !game.prep.length && !game.plate;
  }

  let instruction = 'Match an order’s ingredients, then tap its station.';
  if (game.plate) instruction = 'Tap the guest who ordered the plated dish.';
  else if (Object.values(game.stations).some(slot => slot.status === 'ready')) instruction = 'Dish ready. Tap the glowing station to plate it.';
  else if (game.guests.every(guest => !guest)) instruction = 'Next guest on the way.';
  else if (Object.values(game.stations).some(slot => slot.status === 'burnt')) instruction = 'Tap the burnt station to clean it.';
  else if (Object.values(game.stations).some(slot => slot.status === 'cooking')) instruction = 'Cooking. You can prep the next order now.';
  const message = feedback && feedback.until > time ? feedback.message : null;
  put(hint, message ?? instruction);
  hint.dataset.error = String(Boolean(message));
}

function changeScreen() {
  const phase = PHASE[game.phase];
  menu.hidden = phase !== 'ready';
  kitchen.hidden = phase === 'ready';
  overlay.hidden = phase === 'ready' || phase === 'playing';
  kitchen.inert = !overlay.hidden;
  if (phase === 'ready') {
    picker.value = game.level + 1;
    modePicker.value = game.mode;
    updateRecord();
    $('#play').focus({ preventScroll: true });
    return;
  }
  if (phase === 'playing') {
    $('#stage').tabIndex = -1;
    stage.focus({ preventScroll: true });
    return;
  }
  const level = LEVELS[game.level];
  const last = game.level === LEVELS.length - 1;
  const action = $('#overlay-action');
  const paused = phase === 'paused';
  const won = phase === 'win';
  const title = paused ? 'Service paused' : won ? (last ? 'Master of the Bistro' : 'Shift complete') : 'Kitchen closed';
  put($('#overlay-label'), `Shift ${game.level + 1} · ${level.name}`);
  put($('#overlay-title'), title);
  put($('#overlay-detail'), paused ? 'Your orders and stations will be here when you return.'
    : `${game.served} of ${level.goal} dishes served · ${game.score.toLocaleString()} points · Best streak ${game.bestCombo}`);
  action.dataset.action = paused ? 'resume' : won ? (last ? 'menu' : 'next_level') : 'restart';
  put(action, paused ? 'Resume' : won ? (last ? 'Back to menu' : 'Next stage') : 'Retry shift');
  $('.summary .quiet').hidden = won && last;
  action.focus({ preventScroll: true });
}

function flushEvents() {
  for (const event of game.events) {
    renderer.effects(event);
    audio.play(event);
    if (event.kind === 'start' || event.kind === 'serve') feedback = null;
    if (event.kind === 'error') feedback = { message: event.message, until: time + 2.4 };
    if (event.kind === 'win') {
      const id = recordId(game.level + 1, game.mode);
      scores[id] = Math.max(scores[id] || 0, game.score);
      try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(scores)); } catch { /* Session scores remain available. */ }
    }
  }
  game.events.length = 0;
}

stage.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  audio.unlock();
  const { action: type, value } = button.dataset;
  if (button.id === 'sound') {
    const muted = audio.toggle();
    button.setAttribute('aria-pressed', String(muted));
    button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    return;
  }
  if (type === 'start') sendAction({ type, level: Number(picker.value), mode: modePicker.value });
  else if (type === 'ingredient') sendAction({ type, ingredient: value });
  else if (type === 'station') sendAction({ type, station: value });
  else if (type === 'serve') sendAction({ type, seat: Number(value) });
  else if (type) sendAction(type);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button')].filter(button => !button.hidden);
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function resize() {
  const resolution = Math.min(devicePixelRatio || 1, 2);
  const { width, height } = stage.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(width * resolution));
  canvas.height = Math.max(1, Math.round(height * resolution));
  renderer.draw(game, time, 0);
}
new ResizeObserver(resize).observe(stage);
resize();
updateRecord();

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  time += dt;
  const before = game.phase;
  step(dt);
  flushEvents();
  if (before !== game.phase) changeScreen();
  updateKitchen();
  renderer.draw(game, time, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('master-chef-bistro');
