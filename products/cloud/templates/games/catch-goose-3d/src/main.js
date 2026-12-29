import { bootstrapGameSdk } from './sdk.js';
import { ITEMS, STAGES, TRAY_SIZE } from './config.js';
import { Game, runSelfTests } from './game.js';
import { FarmAudio } from './audio.js';
import { View } from './renderer.js';

const byId = id => document.getElementById(id);
const game = new Game();
const audio = new FarmAudio();
const root = byId('game');
const canvas = byId('world');
const slots = byId('slots');
const overlay = byId('overlay');
const status = byId('status');
const overlayTitle = byId('overlay-title');
const progress = byId('progress');
const continueButton = byId('continue');
const firstPauseControl = root.querySelector('[data-action="pause"]');
const powers = Object.fromEntries(['undo', 'shuffle', 'magnet'].map(name => [name, root.querySelector(`[data-action="${name}"]`)]));
const number = new Intl.NumberFormat('en-US');
let view;
let noticeTimer;
let viewMode = '';
let pointer = null;
let lastPick = 0;
let viewError = false;
let suspendedByTab = false;

function notice(message) {
  status.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = message && setTimeout(() => { status.textContent = ''; }, 2700);
}

function soundState() {
  const control = byId('sound');
  control.setAttribute('aria-label', audio.muted ? 'Unmute' : 'Mute');
  control.setAttribute('aria-pressed', String(audio.muted));
  control.querySelector('use').setAttribute('href', audio.muted ? '#muted' : '#volume');
}

function action(command, input, y) {
  const data = typeof command === 'object' && command ? command : {};
  command = data.action ?? data.type ?? command;
  if (command === 'mute') {
    audio.toggle();
    soundState();
    return true;
  }
  if (viewError && command === 'start' && !input && !data.level) return false;
  audio.unlock();
  if (['pick', 'tap', 'primary'].includes(command)) {
    let id = data.id ?? data.itemId ?? input;
    const x = data.clientX ?? data.x ?? (y === undefined ? undefined : input);
    const pointY = data.clientY ?? data.y ?? y;
    if (Number.isFinite(x) && Number.isFinite(pointY)) id = view?.pick(x, pointY);
    const picked = game.action('pick', id);
    flush();
    return picked;
  }
  const result = game.action(command, data.level ?? input);
  flush();
  return result;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(({ ...game.stats(), muted: Number(audio.muted) })), tick: ++__omTick }),
  sendAction: action,
  runSelfTests,
};

for (let i = 0; i < TRAY_SIZE; i++) {
  const slot = document.createElement('div');
  slot.className = 'slot';
  slots.append(slot);
}
for (let i = 0; i < STAGES.length; i++) progress.append(document.createElement('i'));

function updateHud() {
  const stats = game.stats();
  const stage = STAGES[stats.level - 1];
  const cleared = stats.matches * 3 / stats.total;
  byId('stage-number').textContent = `STAGE ${stats.level} / ${STAGES.length}`;
  byId('stage-name').textContent = stage.name;
  byId('score').textContent = number.format(stats.score);
  byId('course-number').textContent = `STAGE ${game.selected} / ${STAGES.length}`;
  byId('course-name').textContent = STAGES[game.selected - 1].name;
  byId('tray-count').textContent = `${stats.tray} / ${TRAY_SIZE}`;
  slots.classList.toggle('danger', stats.tray >= 5);
  [...slots.children].forEach((element, index) => {
    const item = game.tray[index];
    element.classList.toggle('filled', Boolean(item));
    element.setAttribute('aria-label', item ? ITEMS[item.type] : 'Empty');
  });
  progress.setAttribute('aria-valuenow', Math.round(cleared * 100));
  [...progress.children].forEach((element, index) => {
    element.style.setProperty('--fill', Math.min(100, Math.max(0, (cleared * STAGES.length - index) * 100)) + '%');
  });
  Object.entries(powers).forEach(([name, button]) => {
    const availability = { undo: stats.tray > 0, shuffle: stats.remaining > 1, magnet: stats.remaining > 0 };
    byId(name + '-count').textContent = stats[name];
    button.disabled = game.state !== 'playing' || Boolean(game.pending) || stats[name] === 0 || !availability[name];
  });
}

function updateScreen() {
  const previous = root.dataset.state;
  const state = game.state;
  const final = state === 'victory' && game.level === STAGES.length;
  const modal = state === 'paused' || state === 'victory' || state === 'gameover';
  root.dataset.state = state;
  root.dataset.final = String(final);
  for (const selector of ['.hud', '.dock', '.launch']) root.querySelector(selector).inert = modal;
  overlay.hidden = !modal;
  if (modal) {
    const copy = {
      paused: ['TAKE A BREATHER', 'Paused', 'Your pile will be here when you’re ready.', 'Resume', 'resume', 'pause-icon'],
      victory: final
        ? ['THE FARMYARD IS CLEAR', 'Goose caught!', `${number.format(game.score)} points in the final stage. Honk!`, 'Stage select', 'title', 'star-icon']
        : ['STAGE COMPLETE', 'Pile cleared!', `${number.format(game.score)} points. The goose is one stage closer.`, 'Next stage', 'next_level', 'star-icon'],
      gameover: ['NO ROOM LEFT', 'Tray full!', `You made ${game.matches} ${game.matches === 1 ? 'triple' : 'triples'} this round.`, 'Try again', 'restart', 'undo-icon'],
    };
    const [label, title, detail, button, command, icon] = copy[state];
    byId('overlay-label').textContent = label;
    overlayTitle.textContent = title;
    byId('overlay-detail').textContent = detail;
    continueButton.textContent = button;
    continueButton.dataset.action = command;
    byId('overlay-icon').setAttribute('href', '#' + icon);
    byId('overlay-restart').hidden = state === 'gameover';
    overlay.querySelector('.overlay-actions [data-action="title"]').hidden = final;
    if (previous !== state) overlayTitle.focus();
  } else if (previous === 'paused') {
    firstPauseControl.focus();
  } else if (previous !== state && state === 'title') {
    root.querySelector('.launch [data-action="start"]').focus();
  }
  const nextMode = state === 'title' ? 'title' : final ? 'final' : 'game';
  if (viewMode !== nextMode) {
    viewMode = nextMode;
    view?.setMode(state, final);
  }
}

function flush() {
  if (!game.events.length) return;
  for (const event of game.events.splice(0)) {
    switch (event.type) {
      case 'board':
        notice('');
        view?.reset(game.pile);
        break;
      case 'collect':
        lastPick = event.items[0].slot;
        view?.collect(event.items);
        view?.sync(game.pile);
        audio.play('pick', lastPick);
        break;
      case 'land': audio.play('land', lastPick); break;
      case 'match':
        view?.match(event.ids, event.slots, event.points, event.combo);
        view?.rearrange(game.tray);
        audio.play('match', event.combo);
        break;
      case 'shuffle':
        view?.sync(game.pile);
        audio.play('shuffle');
        notice('Pile shuffled');
        break;
      case 'undo':
        view?.returnItem(event.item, game.pile);
        view?.sync(game.pile);
        audio.play('undo');
        notice('Last pick returned');
        break;
      case 'magnet':
        audio.play('magnet');
        notice('Magnet found a triple');
        break;
      case 'state':
        if (game.state === 'gameover') audio.play('full');
        if (game.state === 'victory') {
          view?.celebrate();
          audio.play(game.level === STAGES.length ? 'goose' : 'clear');
        }
        if (game.state === 'playing' && !game.time) {
          audio.play('start');
          if (game.level === 1) notice('Tap 3 of a kind · Drag to turn the tray');
        }
        if (game.state !== 'playing') notice('');
        break;
    }
  }
  updateHud();
  updateScreen();
}

root.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button && !button.disabled) action(button.dataset.action);
});

canvas.addEventListener('pointerdown', event => {
  if (game.state !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientX, moved: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id) return;
  if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 8) pointer.moved = true;
  if (pointer.moved) view?.rotate((event.clientX - pointer.last) * .012);
  pointer.last = event.clientX;
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer?.id) return;
  if (!pointer.moved) action('tap', event.clientX, event.clientY);
  pointer = null;
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointer?.id === event.pointerId) pointer = null;
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.state === 'playing' || game.state === 'paused')) {
    event.preventDefault();
    action(game.state === 'playing' ? 'pause' : 'resume');
  } else if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const current = buttons.indexOf(document.activeElement);
    if (current === -1 || (event.shiftKey ? current === 0 : current === buttons.length - 1)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  suspendedByTab = document.hidden;
  pointer = null;
});

soundState();
try {
  view = new View(canvas, byId('effects'), slots);
  const resize = () => {
    view.resize();
    const { width, height } = view;
    const cue = Math.min(height * .73, view.slotsPositions[0].y - Math.max(39, width * .10));
    root.style.setProperty('--cue-y', cue + 'px');
  };
  resize();
  new ResizeObserver(resize).observe(root);
} catch (error) {
  console.error(error);
  viewError = true;
  root.querySelector('.launch [data-action="start"]').disabled = true;
}
flush();
if (viewError) notice('This game needs WebGL to show the 3D pile.');

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - lastFrame) / 1000, .045));
  lastFrame = now;
  if (!suspendedByTab) {
    game.tick(dt);
    view?.render(dt, game.state === 'paused');
    // Advance animation through its final frame before processing landing and match events.
    flush();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('catch-goose-3d');
