import { bootstrapGameSdk } from './sdk.js';
import { DEPARTMENTS, FLOOR, LEVELS, RULES } from './config.js';
import { Supermarket, selfTests } from './game.js';
import { MarketRenderer } from './renderer.js';
import { MarketAudio } from './audio.js';

const $ = (selector) => document.querySelector(selector);
const game = new Supermarket();
const audio = new MarketAudio();
const root = $('.game');
const canvas = $('#market');
const title = $('#title');
const shift = $('#shift');
const sheet = $('#end');
const stages = $('#stages');
const dragCrate = $('#drag-crate');
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const money = (value) => '$' + value.toLocaleString('en-US');

let renderer;
let visiblePhase;
let drag;
let clock = 0;
let previous = null;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, timeLeft: game.time,
      cash: game.wallet, till: game.till, served: game.served, lost: game.lost,
      queued: game.queue.length, staff: game.staff, departments: game.openCount, bestCombo: game.bestCombo
    };
  },
  sendAction: send,
  runSelfTests: selfTests
};

const ui = Object.fromEntries(['shift-name', 'wallet', 'sales', 'aisles', 'clock', 'rush', 'stock', 'ring', 'collect', 'hire', 'hint', 'progress', 'end-kicker', 'end-title', 'end-summary', 'end-primary'].map((id) => [id, $('#' + id)]));
stages.replaceChildren(...LEVELS.map(({ name }, id) => new Option(String(id + 1).padStart(2, '0') + ' · ' + name, id)));

function makeMarker(label, type, id) {
  const marker = document.createElement('button');
  marker.className = 'marker' + (type === 'checkout' ? ' marker--register' : '');
  marker.dataset.action = type;
  if (id !== undefined) marker.dataset.department = id;
  const name = document.createElement('b');
  name.textContent = label;
  marker.append(name, document.createElement('small'));
  $('#markers').append(marker);
  return marker;
}

const markers = DEPARTMENTS.map(({ name }, id) => makeMarker(name, 'shelf', id));
const registerMarker = makeMarker('Checkout', 'checkout');

function positionMarkers() {
  if (!renderer) return;
  DEPARTMENTS.forEach(({ x, z }, id) => {
    const spot = renderer.project(x, 0.12, z + 0.78);
    markers[id].style.left = spot.x + 'px';
    markers[id].style.top = spot.y + 'px';
  });
  const spot = renderer.project(FLOOR.checkout.x, 0.03, FLOOR.checkout.z + 0.59);
  registerMarker.style.left = spot.x + 'px';
  registerMarker.style.top = spot.y + 'px';
}

function send(input) {
  const oldPhase = game.phase;
  const oldLevel = game.level;
  const type = typeof input === 'string' ? input : input?.type;
  if (type === 'mute') {
    const muted = audio.mute();
    const button = $('[data-action="mute"]');
    button.textContent = muted ? 'Sound off' : 'Sound on';
    button.setAttribute('aria-pressed', String(muted));
    return true;
  }
  const changed = game.action(input);
  if (changed && (oldLevel !== game.level || ['start', 'restart', 'title'].includes(type))) {
    renderer?.clearEffects();
    cancelDrag();
  }
  drainEvents();
  updateUI();
  return changed;
}

function drainEvents() {
  for (const event of game.events.splice(0)) {
    renderer?.effect(event);
    if (!event.automated) audio.play(event.type, event.combo);
  }
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function setTool(button, sub, disabled = false) {
  setText(button.lastElementChild, sub);
  if (button.disabled !== disabled) button.disabled = disabled;
}

function updateUI() {
  if (visiblePhase !== game.phase) {
    const oldPhase = visiblePhase;
    visiblePhase = game.phase;
    root.dataset.phase = game.phase;
    title.hidden = game.phase !== 'title';
    shift.hidden = game.phase === 'title';
    const modal = !['title', 'playing'].includes(game.phase);
    shift.inert = modal;
    sheet.hidden = !modal;
    if (modal) {
      const last = game.level === LEVELS.length - 1;
      const win = game.phase === 'victory';
      const paused = game.phase === 'paused';
      ui['end-kicker'].textContent = paused ? game.shift.name.toUpperCase() : win ? 'SHIFT COMPLETE' : 'SHIFT OVER';
      ui['end-title'].textContent = paused ? 'On a break' : win ? last ? 'Market magnate!' : 'Target hit!' : 'Shop closed';
      ui['end-summary'].textContent = paused
        ? 'The store will pick up where you left off.'
        : money(game.score) + ' banked · ' + game.served + ' served · ' + game.openCount + ' aisles open';
      const button = ui['end-primary'];
      button.textContent = paused ? 'Resume' : win ? last ? 'Shift menu' : 'Next shift' : 'Try again';
      button.dataset.action = paused ? 'resume' : win ? last ? 'title' : 'next_level' : 'restart';
      sheet.querySelector('.end-links [data-action="restart"]').hidden = !paused && !win;
      sheet.querySelector('.end-links [data-action="title"]').hidden = win && last;
      button.focus({ preventScroll: true });
    } else if (oldPhase && game.phase === 'title') {
      $('#play').focus({ preventScroll: true });
    } else if (oldPhase && game.phase === 'playing') {
      canvas.focus({ preventScroll: true });
    }
  }
  if (game.phase === 'title') {
    stages.value = game.level;
    return;
  }
  const remaining = Math.ceil(game.time);
  setText(ui['shift-name'], String(game.level + 1).padStart(2, '0') + ' / ' + game.shift.name);
  setText(ui.clock, Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0'));
  ui.clock.classList.toggle('urgent', remaining <= 10);
  ui.rush.hidden = !game.rushing;
  setText(ui.wallet, money(game.wallet));
  setText(ui.sales, money(game.score) + ' / ' + money(game.shift.goal));
  setText(ui.aisles, game.openCount + ' / ' + game.shift.expand);
  const percent = Math.min(100, Math.floor(100 * game.score / game.shift.goal));
  const progress = percent + '%';
  if (ui.progress.firstElementChild.style.width !== progress) {
    ui.progress.firstElementChild.style.width = progress;
    ui.progress.setAttribute('aria-valuenow', String(percent));
  }

  const selected = game.shelves[game.selected];
  const name = DEPARTMENTS[game.selected].name;
  const count = game.queue.length;
  setTool(ui.stock, selected.open ? name : 'Drag to shelf');
  setTool(ui.ring, count ? count + ' waiting' : 'No queue', !count || game.scan > 0);
  setTool(ui.collect, money(game.till), !game.till);
  const price = RULES.staffCosts[game.staff];
  setTool(ui.hire, price === undefined ? 'Fully staffed' : (game.staff ? 'Cashier ' : 'Stock ') + money(price), price === undefined || price > game.wallet);
  let hint = 'Tap a shelf or drag a crate';
  if (game.score >= game.shift.goal && game.openCount < game.shift.expand) hint = 'Open another aisle to finish';
  else if (game.till && game.score + game.till >= game.shift.goal) hint = 'Collect to bank your sales';
  else if (count > 2) hint = 'The checkout line is growing';
  setText(ui.hint, hint);
  game.shelves.forEach(({ open, stock }, id) => {
    const marker = markers[id];
    marker.dataset.status = !open ? 'locked' : stock <= 2 ? 'low' : 'stocked';
    marker.dataset.stock = open && !stock ? 'empty' : '';
    setText(marker.lastElementChild, open ? stock + ' / ' + RULES.capacity : 'Open ' + money(DEPARTMENTS[id].cost));
  });
  setText(registerMarker.lastElementChild, count ? count + ' waiting' : 'No queue');
}

function buttonAction(button) {
  const department = button.dataset.department;
  const type = button.dataset.action === 'restock' && !game.shelves[game.selected].open ? 'shelf' : button.dataset.action;
  send({ type, department: department === undefined ? undefined : Number(department) });
}

function cancelDrag() {
  if (drag?.node.hasPointerCapture(drag.pointer)) drag.node.releasePointerCapture(drag.pointer);
  drag = undefined;
  dragCrate.hidden = true;
  markers.forEach((marker) => { delete marker.dataset.drop; });
}

function shelfAt(event) {
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.marker');
  if (target?.dataset.department !== undefined) return { type: 'shelf', department: Number(target.dataset.department) };
  return renderer?.hit(event.clientX, event.clientY);
}

root.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  const onShelf = event.target.closest('.marker[data-department]');
  const isCrate = Boolean(event.target.closest('#stock'));
  if (!onShelf && !isCrate && event.target !== canvas) return;
  const node = onShelf ?? (isCrate ? ui.stock : canvas);
  audio.unlock();
  drag = { node, isCrate, pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, visited: new Set() };
  if (node === canvas) node.setPointerCapture(event.pointerId);
});

root.addEventListener('pointermove', (event) => {
  if (event.pointerId !== drag?.pointer) return;
  if (!drag.moved && Math.hypot(drag.x - event.clientX, drag.y - event.clientY) < 8) return;
  drag.moved = true;
  if (!drag.node.hasPointerCapture(event.pointerId)) drag.node.setPointerCapture(event.pointerId);
  const action = shelfAt(event);
  const id = action?.department;
  if (drag.isCrate) {
    const rect = root.getBoundingClientRect();
    dragCrate.hidden = false;
    dragCrate.style.translate = (event.clientX - rect.left - 21) + 'px ' + (event.clientY - rect.top - 31) + 'px';
    markers.forEach((marker, index) => { marker.dataset.drop = String(index === id); });
  } else if (id !== undefined && !drag.visited.has(id)) {
    drag.visited.add(id);
    send(action);
  }
});

let suppressClickUntil = 0;
root.addEventListener('pointerup', (event) => {
  if (event.pointerId !== drag?.pointer) return;
  const action = shelfAt(event);
  if (drag.moved) {
    suppressClickUntil = performance.now() + 250;
    if (drag.isCrate && action?.type === 'shelf') send(action);
  } else if (drag.node === canvas && action) {
    send(action);
  }
  cancelDrag();
});
root.addEventListener('pointercancel', cancelDrag);
root.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled || (event.detail && performance.now() < suppressClickUntil)) return;
  audio.unlock();
  buttonAction(button);
});
stages.addEventListener('change', () => send({ type: 'select_level', level: Number(stages.value) }));
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.target.closest('select, button')) return;
  const type = { Escape: game.phase === 'paused' ? 'resume' : 'pause', ' ': 'ring', r: 'restock', c: 'collect', h: 'hire' }[event.key];
  const department = Number(event.key) - 1;
  if (type || /^[1-4]$/.test(event.key)) {
    event.preventDefault();
    audio.unlock();
    send(type ?? { type: 'shelf', department });
  }
});
canvas.tabIndex = -1;

try {
  renderer = new MarketRenderer(canvas, $('#effects'));
  new ResizeObserver(() => {
    renderer.resize();
    positionMarkers();
    renderer.render(game, clock, 0);
  }).observe(canvas);
} catch (error) {
  console.warn('Unable to initialize the 3D market', error);
  const notice = document.createElement('p');
  notice.className = 'micro render-notice';
  notice.textContent = '3D view unavailable. Use the shelf and checkout buttons to play.';
  root.append(notice);
  markers.forEach((marker, id) => {
    marker.style.left = (id % 2 ? 68 : 32) + '%';
    marker.style.top = (id < 2 ? 36 : 50) + '%';
  });
  registerMarker.style.left = '67%';
  registerMarker.style.top = '64%';
}

function frame(now) {
  const dt = previous === null ? 0 : Math.min(0.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  const active = game.phase === 'playing';
  if (active) {
    game.step(dt);
    drainEvents();
    updateUI();
  }
  if (game.phase !== 'paused') clock += dt;
  const animation = game.phase === 'paused' || reducedMotion ? 0 : clock;
  if (renderer) {
    if (reducedMotion) renderer.shake = 0;
    if (active || game.phase === 'title' || renderer.particles.length || renderer.shake) renderer.render(game, animation, dt);
  }
  requestAnimationFrame(frame);
}

positionMarkers();
updateUI();
requestAnimationFrame(frame);
bootstrapGameSdk('supermarket-tycoon');
