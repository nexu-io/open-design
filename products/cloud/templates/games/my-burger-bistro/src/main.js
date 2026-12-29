import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, UPGRADES } from './config.js';
import { Bistro, clamp, runSelfTests } from './game.js';
import { BistroRenderer } from './renderer.js';
import { DinerAudio } from './audio.js';

const get = id => document.getElementById(id);
const cabinet = get('cabinet');
const canvas = get('scene');
const stage = get('stage');
const labels = {
  grill: get('label-grill'), serve: get('label-serve'),
  cash: get('label-cash'), upgrade: get('label-upgrade'), order: get('order-ticket'),
};
const modal = get('modal-layer');
const dialog = modal.querySelector('.result');
const stick = get('stick');
const nub = stick.firstElementChild;
const audio = new DinerAudio();
const game = new Bistro();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const stationActions = {
  flip: () => game.flip(),
  pickup: () => game.pickup(),
  serve: () => game.serve(),
  collect: () => game.collect(),
  upgrade: () => game.upgrade(),
};
const bindings = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
};
const keys = new Set();
let pointer = null;
let remote = null;
let renderer;
let lastPhase = game.phase;
let lastTime = null;
let focusOnResume = false;

const digits = value => String(value).padStart(2, '0');
function write(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function clearInput() {
  if (pointer && cabinet.hasPointerCapture(pointer.id)) cabinet.releasePointerCapture(pointer.id);
  pointer = null;
  stick.hidden = true;
  keys.clear();
  remote = null;
}

function showStage(index) {
  game.select(index);
  stage.value = String(game.levelIndex);
  write(get('stage-number'), 'SHIFT ' + digits(game.levelIndex + 1) + ' / ' + digits(LEVELS.length));
  write(get('stage-name'), game.level.name);
  get('stage-prev').disabled = game.levelIndex === 0;
  get('stage-next').disabled = game.levelIndex === LEVELS.length - 1;
  Array.from(get('stage-dots').children).forEach((dot, slot) => dot.classList.toggle('current', slot === game.levelIndex));
}

function setPhase() {
  const { phase } = game;
  const title = phase === 'title';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const ended = won || phase === 'gameover';
  const blocked = paused || ended;

  cabinet.dataset.phase = phase;
  get('title').hidden = title === false;
  get('launch').hidden = !title;
  get('hud').hidden = title;
  get('labels').hidden = title;
  get('shift-console').hidden = title;
  get('shift-console').inert = blocked;
  modal.hidden = !blocked;
  if (blocked) {
    const finalShift = game.levelIndex === LEVELS.length - 1;
    write(get('result-stage'), 'SHIFT ' + digits(game.levelIndex + 1) + '  /  ' + game.level.name.toUpperCase());
    write(get('result-title'), paused ? 'On a break' : won ? (finalShift ? 'Bistro complete!' : 'Shift cleared!') : 'Shift over');
    write(get('result-copy'), paused ? 'Your shift is on hold.' : won ? (finalShift ? 'You served the full house.' : 'The till is counted. Nice work, chef.') : game.reason);
    write(get('result-stats'), paused ? '' : game.served + ' orders  ·  $' + game.collected + ' taken  ·  ' + game.score + ' pts');
    write(get('result-primary'), paused ? 'RESUME' : won ? (finalShift ? 'SHIFT MENU' : 'NEXT SHIFT') : 'TRY AGAIN');
    get('result-restart').hidden = ended && !won;
    get('result-menu').hidden = won && finalShift;
    dialog.focus({ preventScroll: true });
    if (ended) audio.play(phase);
  } else if (title && lastPhase !== 'title') {
    get('play').focus({ preventScroll: true });
  } else if (focusOnResume) {
    get('pause').focus({ preventScroll: true });
    focusOnResume = false;
  }
  lastPhase = phase;
}

function refreshHud() {
  const { level, served, wallet, carry, stock, till, elapsed, upgraded, collected, customers } = game;
  const seconds = Math.max(0, Math.ceil(level.seconds - elapsed));
  write(get('orders'), served + ' / ' + level.orders);
  write(get('wallet'), '$' + wallet);
  write(get('clock'), Math.floor(seconds / 60) + ':' + digits(seconds % 60));
  get('clock').classList.toggle('urgent', seconds <= 12);
  write(get('shift-name'), game.level.name.toUpperCase());
  write(get('carry-count'), carry + ' / ' + RULES.carry);
  get('shift-fill').style.width = Math.min(100, served / level.orders * 100) + '%';
  const next = UPGRADES[upgraded];
  const needsExpansion = upgraded < level.upgrades;
  const goal = served < level.orders ? 'Serve ' + level.orders + ' orders' : needsExpansion ? next.title : 'Collect from the till';
  write(get('goal'), goal);
  let hint = 'Drag anywhere to move';
  if (needsExpansion && wallet >= next.cost) hint = next.title;
  else if (till && (carry === 0 || served >= level.orders)) hint = 'Collect the cash';
  else if (carry) hint = customers.length ? 'Bring burgers to Serve' : 'Wait for the next order';
  else if (elapsed > 1 || collected) hint = 'Pick up burgers at the Grill';
  write(get('shift-hint'), hint);
  write(labels.grill.querySelector('b'), stock ? '· ' + stock : '');
  write(labels.cash.querySelector('b'), till ? '· $' + till : '');
  write(labels.upgrade.firstChild, next ? next.short + ' ' : 'Fully upgraded ');
  write(labels.upgrade.querySelector('b'), next ? '· $' + next.cost : '');
  const customer = customers[0];
  if (customer) {
    const patience = customer.patience / level.patience;
    write(labels.order.querySelector('b'), '×' + customer.left);
    labels.order.querySelector('.patience i').style.width = Math.max(0, patience * 100) + '%';
    labels.order.classList.toggle('urgent', patience < .28);
  }
}

function applyAction(action) {
  const name = typeof action === 'string' ? action : action?.type || action?.action;
  switch (name) {
    case 'start':
    case 'restart':
      clearInput();
      renderer?.clearEffects();
      if (Number.isInteger(action?.level)) showStage(action.level - 1);
      game.start();
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      focusOnResume = modal.contains(document.activeElement);
      game.phase = 'playing';
      lastTime = null;
      break;
    case 'next_level':
      if (game.levelIndex >= LEVELS.length - 1) return false;
      showStage(game.levelIndex + 1);
      return applyAction('start');
    case 'menu':
      clearInput();
      renderer?.clearEffects();
      showStage(game.levelIndex);
      break;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(action?.level)) return false;
      showStage(action.level - 1);
      break;
    case 'move': {
      if (game.phase !== 'playing') return false;
      const { x = 0, z = 0 } = typeof action === 'object' ? action : {};
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      const length = Math.max(1, Math.hypot(x, z));
      remote = { x: x / length, z: z / length };
      return true;
    }
    case 'stop':
      remote = null;
      return true;
    default:
      if (game.phase !== 'playing' || !Object.hasOwn(stationActions, name)) return false;
      return stationActions[name]();
  }
  setPhase();
  refreshHud();
  return true;
}

// Install the bridge before initializing any graphics or audio resources.
window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
    phase: phaseNames[game.phase],
    result: game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null,
  }),
  getStats: () => ({
    tick: game.tick, score: game.score, level: game.levelIndex + 1,
    time: Math.max(0, game.level.seconds - game.elapsed), served: game.served,
    goal: game.level.orders, missed: game.missed, carry: game.carry, stock: game.stock,
    wallet: game.wallet, till: game.till, collected: game.collected, upgrades: game.upgraded, combo: game.combo,
  }),
  sendAction: applyAction,
  runSelfTests,
};

LEVELS.forEach((level, index) => {
  stage.add(new Option(digits(index + 1) + ' · ' + level.name, index));
  get('stage-dots').append(document.createElement('span'));
});
showStage(0);
stage.addEventListener('change', () => showStage(Number(stage.value)));
get('stage-prev').addEventListener('click', () => showStage(game.levelIndex - 1));
get('stage-next').addEventListener('click', () => showStage(game.levelIndex + 1));
get('play').addEventListener('click', () => applyAction('start'));
get('pause').addEventListener('click', () => applyAction('pause'));
get('result-restart').addEventListener('click', () => applyAction('restart'));
get('result-menu').addEventListener('click', () => applyAction('menu'));
get('result-primary').addEventListener('click', () => {
  if (game.phase === 'paused') applyAction('resume');
  else if (game.phase === 'gameover') applyAction('restart');
  else applyAction(game.levelIndex < LEVELS.length - 1 ? 'next_level' : 'menu');
});
get('sound').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const on = await audio.toggle();
  button.disabled = false;
  button.setAttribute('aria-pressed', String(on));
  write(button, on ? 'Sound on' : 'Sound off');
});

function moveStick(event) {
  const dx = event.clientX - pointer.startX;
  const dy = event.clientY - pointer.startY;
  const distance = Math.hypot(dx, dy);
  const magnitude = clamp((distance - 5) / 31, 0, 1);
  const scale = distance ? magnitude / distance : 0;
  pointer.x = dx * scale;
  pointer.z = dy * scale;
  nub.style.transform = 'translate(calc(-50% + ' + pointer.x * 27 + 'px), calc(-50% + ' + pointer.z * 27 + 'px))';
}

cabinet.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0 || event.target.closest('button, select')) return;
  event.preventDefault();
  cabinet.setPointerCapture(event.pointerId);
  const bounds = cabinet.getBoundingClientRect();
  pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: 0, z: 0 };
  stick.style.left = event.clientX - bounds.left + 'px';
  stick.style.top = event.clientY - bounds.top + 'px';
  stick.hidden = false;
  moveStick(event);
});
cabinet.addEventListener('pointermove', event => {
  if (pointer?.id === event.pointerId) moveStick(event);
});
function releaseStick(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = null;
  stick.hidden = true;
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) cabinet.addEventListener(event, releaseStick);

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') applyAction('pause');
    else if (game.phase === 'paused') applyAction('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    const first = buttons[0];
    const last = buttons.at(-1);
    if ((event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) ||
        (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
  if (game.phase === 'playing' && Object.hasOwn(bindings, event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (event.code === 'KeyF' && !event.repeat) applyAction('flip');
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) applyAction('pause');
  lastTime = null;
});

function movement() {
  if (pointer) return pointer;
  if (keys.size) {
    let x = 0, z = 0;
    for (const key of keys) { x += bindings[key][0]; z += bindings[key][1]; }
    const length = Math.max(1, Math.hypot(x, z));
    return { x: x / length, z: z / length };
  }
  return remote || { x: 0, z: 0 };
}

function frame(now) {
  const dt = lastTime === null ? 0 : clamp((now - lastTime) / 1000, 0, .05);
  lastTime = now;
  if (dt > 0 && game.phase === 'playing') {
    game.update(dt, movement());
    for (const event of game.events.splice(0)) {
      renderer?.event(event);
      audio.play(event.type);
    }
    if (game.phase !== lastPhase) {
      clearInput();
      setPhase();
    }
    refreshHud();
  }
  renderer?.draw(game, dt);
  requestAnimationFrame(frame);
}

try {
  renderer = new BistroRenderer(canvas, get('effects'), labels);
  requestAnimationFrame(frame);
} catch (error) {
  console.error('My Burger Bistro could not initialize 3D rendering.', error);
  get('play').disabled = true;
  write(get('howto'), 'A browser with WebGL 2 is needed to play.');
}
bootstrapGameSdk('my-burger-bistro');
