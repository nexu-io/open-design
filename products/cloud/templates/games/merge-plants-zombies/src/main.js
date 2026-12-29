import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, PLANTS, RULES, VIEW } from './config.js';
import { createGame, hitCell, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const renderer = createRenderer(canvas);
const audio = createAudio();
const title = byId('title'), hud = byId('hud'), shop = byId('shop'), dialog = byId('dialog');
const play = byId('play'), pause = byId('pause'), sound = byId('sound'), select = byId('level');
const callout = byId('callout'), hint = byId('hint'), primary = byId('dialog-primary');
const retry = byId('retry'), menu = byId('menu');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let noticeUntil = 0, drag = null, picked = -1, seed = '', keyboardCell = -1, muted = false, dialogAction = '';

function announce(message, seconds = 2.3) {
  callout.textContent = message;
  callout.hidden = false;
  noticeUntil = state.time + seconds;
}

const game = createGame((event, data) => {
  renderer.event(event, data);
  audio.event(event, data);
  if (event === 'start') announce('Prepare your defenses', 2.8);
  if (event === 'wave') announce('WAVE ' + data.wave);
  if (event === 'clear') announce('Wave cleared  ·  +' + RULES.waveBonus + ' sun', 3);
});
const { state } = game;

const put = (element, value) => {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
};

function releaseDrag() {
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  drag = null;
}

function clearSelection() {
  releaseDrag();
  picked = -1;
  seed = '';
  keyboardCell = -1;
}

function sendAction(input) {
  const before = state.phase;
  const action = typeof input === 'string' ? input : input?.type ?? input?.action;
  const ok = game.action(input);
  if (!ok) return false;
  if (state.phase !== before || ['start', 'restart', 'next_level', 'menu'].includes(action)) clearSelection();
  if (action === 'menu') renderer.event('menu');
  sync();
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: state.phase, result: state.phase === 'win' || state.phase === 'loss' ? state.phase : null,
    };
  },
  getStats() {
    const { tick, score, sun, lives, kills, merges, combo, time, wave, level, breaches } = state;
    return { tick, score, sun, lives, kills, merges, combo, time, wave: wave + 1, level: level + 1, breaches };
  },
  // Gameplay accepts { type: 'buy', plant, cell } or { type: 'move', from, to }.
  // Plant and merge are aliases. Cells are zero-indexed, row by row.
  sendAction,
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = String(index + 1).padStart(2, '0') + '  ·  ' + level.name;
  select.append(option);
}

const seedButtons = Object.entries(PLANTS).map(([type, def]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'seed';
  button.setAttribute('aria-label', def.name + ', ' + def.cost + ' sun');
  const icon = document.createElement('i');
  icon.className = 'seed-icon';
  icon.setAttribute('aria-hidden', 'true');
  const label = document.createElement('strong');
  label.textContent = def.name;
  const price = document.createElement('small');
  price.textContent = def.cost + ' sun';
  button.append(icon, label, price);
  byId('seeds').append(button);
  button.addEventListener('click', () => {
    audio.unlock();
    seed = seed === type ? '' : type;
    picked = -1;
    if (seed && document.activeElement === button) {
      keyboardCell = state.cells.findIndex(plant => !plant);
      canvas.focus({ preventScroll: true });
    }
    sync();
  });
  return { type, button, def };
});

const stageName = byId('stage-name'), waveName = byId('wave-name');
const sunValue = byId('sun-value'), scoreValue = byId('score-value'), gateValue = byId('gate-value');
let displayedPhase = '';
function sync() {
  const { phase, level, wave, time, sun, lives, score } = state;
  const ready = phase === 'ready', playing = phase === 'playing';
  const overlay = !ready && !playing;
  if (phase !== displayedPhase) {
    const previous = displayedPhase;
    displayedPhase = phase;
    title.hidden = !ready;
    hud.hidden = ready;
    shop.hidden = ready;
    shop.inert = !playing;
    canvas.inert = !playing;
    pause.hidden = !playing;
    dialog.hidden = !overlay;
    sound.inert = overlay;
    if (overlay) {
      const won = phase === 'win', paused = phase === 'paused', last = level === LEVELS.length - 1;
      put(byId('dialog-label'), paused ? 'TAKE A BREATHER' : won ? 'STAGE CLEARED' : 'GATE LOST');
      put(byId('dialog-title'), paused ? 'Game paused' : won ? (last ? 'Lawn secured!' : 'Lawn defended!') : 'They got through');
      put(byId('dialog-description'), paused ? LEVELS[level].name : score.toLocaleString('en') + ' points · ' + state.kills + ' zombies stopped');
      dialogAction = paused ? 'resume' : won ? (last ? 'menu' : 'next_level') : 'restart';
      put(primary, paused ? 'RESUME' : won ? (last ? 'STAGES' : 'NEXT STAGE') : 'TRY AGAIN');
      retry.hidden = phase === 'loss';
      menu.hidden = won && last;
      primary.focus({ preventScroll: true });
    } else if (ready && previous) play.focus({ preventScroll: true });
    else if (playing && previous) canvas.focus({ preventScroll: true });
    if (ready) select.value = level;
  }
  if (!ready) {
    put(stageName, String(level + 1).padStart(2, '0') + '  /  ' + LEVELS[level].name);
    put(waveName, 'WAVE ' + (wave + 1) + ' / ' + LEVELS[level].waves.length);
    put(sunValue, sun);
    put(scoreValue, score.toLocaleString('en'));
    put(gateValue, lives + ' / ' + RULES.lives);
    put(hint, seed ? 'Tap an open plot to plant' : picked >= 0 ? 'Choose a plot to move or merge' : 'Drag matching plants together');
    const full = state.cells.every(Boolean);
    for (const { type, button, def } of seedButtons) {
      const disabled = sun < def.cost || full;
      const pressed = String(seed === type);
      if (button.disabled !== disabled) button.disabled = disabled;
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    }
  }
  callout.hidden = !playing || time >= noticeUntil;
}

function bind(button, action) {
  button.addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}
bind(play, 'start');
bind(pause, 'pause');
bind(primary, () => dialogAction);
bind(retry, 'restart');
bind(menu, 'menu');
select.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(select.value) }));
sound.addEventListener('click', () => {
  audio.unlock();
  muted = !muted;
  audio.setMuted(muted);
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * VIEW.width / bounds.width,
    y: (event.clientY - bounds.top) * VIEW.height / bounds.height };
}

function useCell(cell) {
  if (cell < 0) return;
  if (seed) {
    if (sendAction({ type: 'buy', plant: seed, cell })) seed = '';
    else announce(state.cells[cell] ? 'That plot is occupied' : 'Gather more sun');
  } else if (cell === picked) picked = -1;
  else if (picked >= 0 && sendAction({ type: 'move', from: picked, to: cell })) picked = -1;
  else if (state.cells[cell]) picked = cell;
  sync();
}

canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || drag || event.button !== 0) return;
  audio.unlock();
  const { x, y } = point(event);
  const from = hitCell(x, y);
  if (from < 0) return;
  keyboardCell = -1;
  if (seed || !state.cells[from]) {
    useCell(from);
    return;
  }
  drag = { id: event.pointerId, from, to: from, x, y, originX: x, originY: y, active: false, legal: false };
  canvas.setPointerCapture(event.pointerId);
});

function positionDrag(event) {
  const { x, y } = point(event);
  const to = hitCell(x, y);
  const active = drag.active || Math.hypot(x - drag.originX, y - drag.originY) > 6;
  Object.assign(drag, { x, y, to, active, legal: game.canMove(drag.from, to) });
}
canvas.addEventListener('pointermove', event => {
  if (drag?.id === event.pointerId) positionDrag(event);
});
canvas.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  positionDrag(event);
  const { active, legal, from, to } = drag;
  releaseDrag();
  if (!active) useCell(from);
  else {
    if (legal) sendAction({ type: 'move', from, to });
    else if (to >= 0 && to !== from) announce('Match plant type and rank');
    picked = -1;
  }
});
for (const name of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(name, () => { drag = null; });

canvas.addEventListener('keydown', event => {
  if (state.phase !== 'playing') return;
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (direction) {
    event.preventDefault();
    if (keyboardCell < 0) keyboardCell = 0;
    else {
      const lane = Math.max(0, Math.min(FIELD.lanes - 1, keyboardCell % FIELD.lanes + direction[0]));
      const row = Math.max(0, Math.min(FIELD.rows - 1, Math.floor(keyboardCell / FIELD.lanes) + direction[1]));
      keyboardCell = row * FIELD.lanes + lane;
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (keyboardCell < 0) keyboardCell = 0;
    useCell(keyboardCell);
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (seed || picked >= 0 || drag) { clearSelection(); sync(); }
  else if (state.phase === 'playing') sendAction('pause');
  else if (state.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

function resize() {
  const bounds = canvas.getBoundingClientRect(), ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(bounds.width * ratio));
  canvas.height = Math.max(1, Math.round(bounds.height * ratio));
}
new ResizeObserver(resize).observe(canvas);
resize();
sync();
let last = performance.now(), time = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(.04, (now - last) / 1000));
  last = now;
  const before = state.phase;
  game.update(dt);
  if (before !== state.phase) clearSelection();
  if (state.phase !== 'paused' && !reducedMotion) time += dt;
  const cursor = keyboardCell >= 0 ? keyboardCell : picked;
  const selection = cursor >= 0 ? { from: picked, to: cursor, legal: pickAllowed(cursor) } : null;
  renderer.draw(state, time, state.phase === 'paused' ? 0 : dt, drag ?? selection);
  sync();
  requestAnimationFrame(frame);
}
function pickAllowed(cell) {
  if (seed) return !state.cells[cell];
  return picked < 0 || picked === cell || game.canMove(picked, cell);
}
requestAnimationFrame(frame);
bootstrapGameSdk('merge-plants-zombies');
