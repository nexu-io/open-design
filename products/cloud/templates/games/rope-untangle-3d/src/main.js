import { bootstrapGameSdk } from './sdk.js';
import { BOARD, LEVELS, PALETTE, slotPoint } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { KnotAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('canvas');
const stages = byId('stages');
const overlay = byId('overlay');
const overlayPrimary = byId('overlay-primary');
const marker = byId('keyboard-marker');
const notice = byId('notice');
const game = new Game();
const audio = new KnotAudio();
let renderer;
let pointer = null;
let focusSlot = null;
let overlayTimer = 0;
let overlayAction = 'resume';
let visiblePhase;
let keyboard = false;

const pad = number => String(number).padStart(2, '0');

function showOverlay() {
  const phase = game.phase;
  const last = game.index === LEVELS.length - 1;
  const content = {
    paused: ['On hold', 'Paused', game.level.name, 'Resume', 'resume'],
    win: ['Stage cleared', last ? 'Master knot!' : 'Knots undone', game.score.toLocaleString() + ' points · ' +
      game.moves + (game.moves === 1 ? ' move left' : ' moves left'), last ? 'Stage select' : 'Next stage',
    last ? 'title' : 'next_level'],
    loss: ['Out of moves', 'Still tangled', game.pairs.length + (game.pairs.length === 1 ? ' crossing remains.' :
      ' crossings remain.'), 'Try again', 'restart'],
  }[phase];
  if (!content) return;
  const [kicker, title, body, label, action] = content;
  byId('overlay-kicker').textContent = kicker;
  byId('overlay-title').textContent = title;
  byId('overlay-body').textContent = body;
  overlayPrimary.textContent = label;
  byId('overlay-secondary').hidden = action === 'title';
  overlayAction = action;
  overlay.hidden = false;
  overlayPrimary.focus({ preventScroll: true });
}

function sync() {
  const ready = game.phase === 'ready';
  const playing = game.phase === 'playing';
  root.dataset.phase = game.phase;
  byId('intro').hidden = byId('launch').hidden = !ready;
  byId('hud').hidden = byId('tools').hidden = ready;
  byId('restart').disabled = byId('pause').disabled = !playing;
  byId('stage-number').textContent = 'Stage ' + pad(game.index + 1) + ' / ' + LEVELS.length;
  byId('stage-name').textContent = game.level.name;
  stages.value = game.index + 1;
  byId('moves').textContent = game.moves;
  byId('moves').classList.toggle('low', game.moves <= 2);
  byId('crossings').textContent = game.pairs.length;
  byId('score').textContent = game.score.toLocaleString();
  byId('progress').textContent = ready ? LEVELS.length + ' stages' : 'Stage ' + pad(game.index + 1);
  canvas.tabIndex = playing ? 0 : -1;
  if (visiblePhase === game.phase) return;
  visiblePhase = game.phase;
  clearTimeout(overlayTimer);
  overlay.hidden = true;
  for (const id of ['intro', 'hud', 'launch', 'tools']) byId(id).inert = !ready && !playing;
  byId('sound').inert = !ready && !playing;
  if (game.phase === 'paused') showOverlay();
  if (game.result) overlayTimer = setTimeout(showOverlay, game.result === 'win' ? 660 : 370);
  renderer?.resize();
}

function finishMove(event) {
  if (!event) {
    audio.play('miss');
    notice.textContent = 'Choose an empty socket.';
    return false;
  }
  renderer?.burst(event);
  audio.play(event.result || (event.freed > 0 ? 'clear' : 'place'), event.combo);
  notice.textContent = game.pairs.length + ' crossings, ' + game.moves + ' moves left.';
  sync();
  return true;
}

function releasePointer() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  root.removeAttribute('data-dragging');
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const type = data.type ?? data.action;
  const result = game.action(type, data);
  if (type === 'move_pin') {
    if (!result) return false;
    releasePointer();
    return finishMove(result);
  }
  if (!result) return false;

  releasePointer();
  keyboard = false;
  focusSlot = null;
  if (['start', 'restart', 'next_level', 'select_level', 'title'].includes(type)) {
    byId('effects').replaceChildren();
    renderer?.reset(game);
  }
  if (['start', 'restart', 'next_level'].includes(type)) audio.play('start');
  sync();
  if (game.phase === 'playing') canvas.focus({ preventScroll: true });
  if (type === 'title') stages.focus({ preventScroll: true });
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

stages.replaceChildren(...LEVELS.map((level, index) =>
  new Option(pad(index + 1) + '  /  ' + level.name, index + 1)));
stages.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stages.value) }));
for (const name of ['play', 'restart', 'pause']) {
  byId(name).addEventListener('click', () => {
    audio.unlock();
    sendAction(name === 'play' ? 'start' : name);
  });
}
overlayPrimary.addEventListener('click', () => sendAction(overlayAction));
byId('overlay-secondary').addEventListener('click', () => sendAction('title'));
byId('sound').addEventListener('click', () => {
  const enabled = audio.toggle();
  byId('sound').setAttribute('aria-pressed', enabled);
  byId('sound-label').textContent = enabled ? 'Sound on' : 'Sound off';
  if (enabled) audio.play('place');
});

function pointerXY(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

canvas.addEventListener('pointerdown', event => {
  if (!renderer || game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  keyboard = false;
  const { x, y } = pointerXY(event);
  const pin = renderer.pickPin(x, y, game);
  if (game.drag) {
    const slot = renderer.pickSlot(x, y, game);
    if (pin === game.drag.pin || (pin === null && !game.isOpen(slot))) {
      game.drag = null;
      root.removeAttribute('data-dragging');
      return;
    }
    if (pin === null) {
      finishMove(game.drop(slot));
      root.removeAttribute('data-dragging');
      return;
    }
    game.drag = null;
  }
  if (pin === null || !game.grab(pin)) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, x, y, moved: false };
  root.setAttribute('data-dragging', '');
  audio.play('grab');
});

function aim(event) {
  const { x, y } = pointerXY(event);
  const p = renderer.dragPoint(x, y);
  const slot = renderer.pickSlot(x, y, game);
  game.aim(p.x, p.z, slot);
  return slot;
}

canvas.addEventListener('pointermove', event => {
  if (!game.drag || keyboard) return;
  if (pointer && pointer.id !== event.pointerId) return;
  if (pointer) {
    const { x, y } = pointerXY(event);
    pointer.moved ||= Math.hypot(x - pointer.x, y - pointer.y) > 6;
    if (!pointer.moved) return;
  }
  aim(event);
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { x, y } = pointerXY(event);
  if (pointer.moved || Math.hypot(x - pointer.x, y - pointer.y) > 6) {
    finishMove(game.drop(aim(event)));
  }
  releasePointer();
});

function cancelPointer(event) {
  if (pointer?.id !== event.pointerId) return;
  game.drag = null;
  releasePointer();
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);
canvas.addEventListener('blur', () => {
  if (game.drag && !pointer) game.drag = null;
  keyboard = false;
});

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

canvas.addEventListener('keydown', event => {
  const direction = directions[event.key];
  const confirm = event.key === 'Enter' || event.key === ' ';
  if (game.phase !== 'playing' || (!direction && !confirm)) return;
  event.preventDefault();
  audio.unlock();
  keyboard = true;
  focusSlot ??= game.endpoints[0];
  if (direction) {
    const from = slotPoint(focusSlot);
    let weight = Infinity;
    let next = focusSlot;
    for (const slot of game.level.sockets) {
      const to = slotPoint(slot);
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const forward = dx * direction[0] + dz * direction[1];
      const side = Math.abs(dx * direction[1] - dz * direction[0]);
      if (forward <= 0.01 || forward + side * 2.4 >= weight) continue;
      next = slot;
      weight = forward + side * 2.4;
    }
    focusSlot = next;
  } else if (game.drag) {
    if (game.isOpen(focusSlot)) {
      finishMove(game.drop(focusSlot));
    } else if (game.endpoints[game.drag.pin] === focusSlot) {
      game.drag = null;
    } else {
      audio.play('miss');
    }
  } else if (game.grab(game.endpoints.indexOf(focusSlot))) {
    audio.play('grab');
  }
  const p = slotPoint(focusSlot);
  game.aim(p.x, p.z, focusSlot);
  const pin = game.endpoints.indexOf(focusSlot);
  notice.textContent = (pin < 0 ? 'Empty socket' : PALETTE[Math.floor(pin / 2)].name + ' pin') +
    ' ' + 'ABCDE'[focusSlot % BOARD.columns] + (Math.floor(focusSlot / BOARD.columns) + 1) +
    (game.drag ? ', pin held.' : '.');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !overlay.hidden) {
    event.preventDefault();
    const second = byId('overlay-secondary');
    (document.activeElement === overlayPrimary && !second.hidden ? second : overlayPrimary).focus();
  }
  if (event.key !== 'Escape') return;
  if (game.drag) {
    game.drag = null;
    releasePointer();
  } else if (game.phase === 'playing' || game.phase === 'paused') {
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  renderer = new Renderer(canvas, byId('backdrop'), byId('board-area'), byId('effects'));
  renderer.reset(game);
  new ResizeObserver(() => renderer.resize()).observe(root);
} catch (error) {
  console.error('Unable to start the 3D board', error);
  byId('play').disabled = true;
  const message = document.createElement('p');
  message.className = 'board-error';
  message.textContent = 'The 3D board is unavailable. Enable WebGL and reload to play.';
  byId('board-area').removeAttribute('aria-hidden');
  byId('board-area').append(message);
}
sync();

let last = performance.now();
function frame(now) {
  const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000));
  last = now;
  game.step();
  renderer?.update(game, dt);
  marker.hidden = !(renderer && keyboard && focusSlot !== null && game.phase === 'playing');
  if (!marker.hidden) {
    const p = slotPoint(focusSlot);
    const screen = renderer.project(renderer.surfacePoint.set(p.x, 0.15, p.z));
    marker.style.left = screen.x + 'px';
    marker.style.top = screen.y + 'px';
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('rope-untangle-3d');
