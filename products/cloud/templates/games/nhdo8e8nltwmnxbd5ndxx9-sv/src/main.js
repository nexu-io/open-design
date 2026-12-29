import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PRODUCTS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const canvas = $('field');
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const labels = { victory: 'QUOTA MET', gameover: 'SHIFT ENDED', paused: 'SHIFT ON HOLD' };
const icons = {
  on: '<path d="M3.1 7H6l4-3v12l-4-3H3.1z M13 7.3c1.6 1.4 1.6 4 0 5.4 M15.4 5c2.8 2.6 2.8 7.4 0 10"/>',
  off: '<path d="M3.1 7H6l4-3v12l-4-3H3.1z M13 8l4 4m0-4-4 4"/>',
};
let message = '';
let messageTime = 0;
let muted = false;
let previousPhase;
let hudStamp = '';
let queueStamp = '';
let drag;

const game = createGame(effect => {
  audio.play(effect);
  renderer.event(effect);
  if (effect.type === 'start') {
    messageTime = 0;
  } else if (effect.type === 'wrong') {
    showHint(`Send ${PRODUCTS[effect.expected].label} next. Streak reset.`);
  } else if (effect.type === 'cooldown') {
    showHint(`${PRODUCTS[effect.plant].label} is reloading. Watch its meter.`);
  } else if (effect.type === 'expiry') {
    showHint('Order missed. The shift lost 2 seconds.');
  } else if (effect.type === 'upgrade') {
    showHint('All three plants now reload faster.');
  } else if (effect.type === 'sale') {
    messageTime = 0;
  }
});

window.__omGame = {
  getState() {
    const phase = phases[game.state.phase];
    const [x, z] = renderer.location(game.state.player);
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    const { score, level, tick, cash, combo, bestCombo, shipments, upgrades, remaining } = game.state;
    return { score, level: level + 1, tick, cash, combo, bestCombo, shipments, upgrades, remaining };
  },
  sendAction: perform,
  runSelfTests,
};

function showHint(text) {
  message = text;
  messageTime = 2.3;
}

function perform(action) {
  const accepted = game.act(action);
  refresh();
  return accepted;
}

function setSound() {
  const label = muted ? 'Unmute audio' : 'Mute audio';
  $('sound').innerHTML = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${muted ? icons.off : icons.on}</svg>`;
  $('sound').setAttribute('aria-pressed', String(muted));
  $('sound').setAttribute('aria-label', label);
  $('sound').title = label;
}

for (const [index, level] of LEVELS.entries()) {
  $('sector').add(new Option(`${String(index + 1).padStart(2, '0')}  /  ${level.name}`, index));
}
const orderCards = PRODUCTS.map(() => {
  const card = document.createElement('div');
  card.append(document.createElement('i'), document.createElement('span'));
  $('orders').append(card);
  return card;
});

function refresh() {
  const state = game.state;
  const spec = game.stage();
  const { level, phase, score, cash, combo, upgrades, cursor, shipments, remaining } = state;
  if (phase !== previousPhase) {
    const modal = Boolean(labels[phase]);
    $('cabinet').dataset.phase = phase;
    $('title').hidden = phase !== 'title';
    $('hud').hidden = phase === 'title';
    $('hud').inert = modal;
    $('modal').hidden = !modal;
    $('sound').inert = modal;
    if (modal) {
      $('modal-label').textContent = labels[phase];
      $('modal-title').textContent = phase === 'victory' ? (level === LEVELS.length - 1 ? 'Terminal secured' : 'Sector secured') : phase === 'paused' ? 'Shift paused' : 'Yard offline';
      $('modal-copy').textContent = phase === 'paused'
        ? 'Your orders and clock are frozen.'
        : `$${score} in sales · ${shipments} ${shipments === 1 ? 'shipment' : 'shipments'} dispatched`;
      $('modal-primary').textContent = phase === 'paused' ? 'RESUME SHIFT' : phase === 'victory' ? (level === LEVELS.length - 1 ? 'SELECT SECTOR' : 'NEXT SECTOR') : 'RETRY SHIFT';
      $('retry').hidden = phase === 'gameover';
      $('back').hidden = phase === 'victory' && level === LEVELS.length - 1;
      $('modal-primary').focus({ preventScroll: true });
    } else if (previousPhase && labels[previousPhase]) {
      $(phase === 'title' ? 'play' : 'pause').focus({ preventScroll: true });
    }
    previousPhase = phase;
  }

  const seconds = Math.ceil(remaining);
  const hint = messageTime > 0 ? message : 'Tap or swipe across the matching plants in order.';
  const stamp = [phase, level, score, cash, combo, upgrades, seconds, hint].join('|');
  if (stamp !== hudStamp) {
    $('sector').value = level;
    $('previous').disabled = level === 0;
    $('following').disabled = level === LEVELS.length - 1;
    $('brief').textContent = `Sales target $${spec.goal} · ${spec.seconds}s shift`;
    $('sector-label').textContent = `SECTOR ${String(level + 1).padStart(2, '0')}`;
    $('sector-name').textContent = spec.name;
    $('sales').textContent = `$${score} / $${spec.goal}`;
    $('time').textContent = `0:${String(seconds).padStart(2, '0')}`;
    $('progress').style.width = `${Math.min(100, score / spec.goal * 100)}%`;
    $('combo').textContent = combo > 1 ? `${combo}× STREAK` : '';
    $('hint').textContent = hint;
    const maxed = upgrades === RULES.upgradeLimit;
    $('upgrade').textContent = maxed ? `FULLY UPGRADED · CASH $${cash}` : `BOOST OUTPUT $${game.cost()}  ·  CASH $${cash}`;
    $('upgrade').disabled = maxed || cash < game.cost() || phase !== 'playing';
    hudStamp = stamp;
  }

  const orders = `${level}|${cursor}`;
  if (orders !== queueStamp) {
    orderCards.forEach((card, index) => {
      const product = PRODUCTS[game.order(index)];
      card.lastElementChild.textContent = product.label;
      card.style.setProperty('--product', product.color);
    });
    queueStamp = orders;
  }
}

$('sector').addEventListener('change', event => perform({ type: 'select_level', level: Number(event.target.value) }));
$('previous').onclick = () => perform({ type: 'select_level', level: game.state.level - 1 });
$('following').onclick = () => perform({ type: 'select_level', level: game.state.level + 1 });

function bind(id, action) {
  $(id).onclick = () => {
    audio.unlock();
    perform(typeof action === 'function' ? action() : action);
  };
}

bind('play', 'start');
bind('pause', 'pause');
bind('upgrade', 'upgrade');
bind('retry', 'restart');
bind('back', 'title');
bind('modal-primary', () => {
  if (game.state.phase === 'paused') return 'resume';
  if (game.state.phase === 'victory') return game.state.level === LEVELS.length - 1 ? 'title' : 'next_level';
  return 'restart';
});
$('sound').onclick = () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  setSound();
};

function trace(x, y) {
  const target = renderer.hit(x, y, game.state.phase);
  if (target !== drag.last) {
    drag.last = target;
    if (target >= 0) perform({ type: 'dispatch', plant: target });
  }
}

canvas.addEventListener('pointerdown', event => {
  if (drag || event.button !== 0 || game.state.phase !== 'playing') return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, last: -1 };
  trace(drag.x, drag.y);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id || game.state.phase !== 'playing') return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  const count = Math.min(64, Math.max(1, Math.ceil(Math.hypot(dx, dy) / 10)));
  for (let i = 1; i <= count && game.state.phase === 'playing'; i++) {
    trace(drag.x + dx * i / count, drag.y + dy * i / count);
  }
  drag.x = event.clientX;
  drag.y = event.clientY;
});

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId === drag?.id) drag = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  const phase = game.state.phase;
  if (event.key === 'Escape' && (phase === 'paused' || phase === 'playing')) {
    event.preventDefault();
    perform(phase === 'playing' ? 'pause' : 'resume');
  } else if (phase === 'playing' && ['1', '2', '3'].includes(event.key)) {
    audio.unlock();
    perform({ type: 'dispatch', plant: Number(event.key) - 1 });
  }
});

let lastTime;
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  if (document.hidden && game.state.phase === 'playing') perform('pause');
});

renderer.resize();
window.addEventListener('resize', renderer.resize);
setSound();
refresh();
renderer.draw(game, 0);

function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (game.state.phase === 'playing') {
    game.step(dt);
    messageTime = Math.max(0, messageTime - dt);
    refresh();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('nhdo8e8nltwmnxbd5ndxx9-sv');
