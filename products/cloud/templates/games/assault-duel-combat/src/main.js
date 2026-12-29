import { bootstrapGameSdk } from './sdk.js';
import { GEAR, H, STAGES, TUNING, W } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ArenaAudio } from './audio.js';

const $ = id => document.getElementById(id);
const canvas = $('arena');
const deck = $('deck');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new ArenaAudio();
const pad = (n, width = 2) => String(n).padStart(width, '0');
const directions = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const hotkeys = { ShiftLeft: 'dash', ShiftRight: 'dash', KeyG: 'grenade', KeyQ: 'swap' };
const keys = new Set();
const fireSources = new Set();
const coarse = matchMedia('(pointer: coarse)');
let stick = null;
let aimPointer = null;
let firingButton = null;
let renderedPhase = '';
let hudSignature = '';
let previousFrame = 0;
let restoreFocus = null;

function syncMovement() {
  let x = stick?.dx ?? 0;
  let y = stick?.dy ?? 0;
  for (const key of keys) {
    x += directions[key][0];
    y += directions[key][1];
  }
  game.action('move', { x, y });
}

function firing(source, active) {
  if (active) fireSources.add(source);
  else fireSources.delete(source);
  game.action('fire', { active: fireSources.size > 0 });
}

function resetInput() {
  keys.clear();
  fireSources.clear();
  stick = null;
  aimPointer = null;
  firingButton = null;
  game.action('move', { x: 0, y: 0 });
  game.action('fire', { active: false });
}

function run(action, detail) {
  const was = game.phase;
  if (!game.action(action, detail)) return false;
  if (['start', 'restart', 'title', 'next_level'].includes(action)) {
    renderer.reset();
    resetInput();
    if (action !== 'title') audio.play('start');
  } else if (was !== game.phase) {
    resetInput();
  }
  renderUI();
  return true;
}

function readAction(action) {
  if (typeof action === 'string') return run(action);
  if (action && typeof action === 'object') return run(action.type ?? action.action, action);
  return false;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.phase),
  getStats: () => ({ ...(game.getStats()), tick: ++__omTick }),
  sendAction: readAction,
  runSelfTests,
};

function renderSelection() {
  const stage = STAGES[game.selected];
  $('stage-choice').value = pad(game.selected + 1) + ' / ' + STAGES.length;
  $('sector-number').textContent = pad(game.selected + 1);
  $('sector-name').textContent = stage.name;
  $('prev-stage').disabled = game.selected === 0;
  $('next-stage').disabled = game.selected === STAGES.length - 1;
  $('lock-mode').setAttribute('aria-pressed', String(game.mode === 'lock'));
  $('manual-mode').setAttribute('aria-pressed', String(game.mode === 'manual'));
  if (game.mode === 'lock') {
    $('instructions').textContent = coarse.matches ? 'Drag to move · Automatic target lock' : 'WASD to move · Automatic target lock';
  } else {
    $('instructions').textContent = coarse.matches ? 'Drag to move · Tap to aim · Hold Fire' : 'WASD to move · Mouse to aim and fire';
  }
}

function setPhase() {
  const previous = renderedPhase;
  const { phase } = game;
  renderedPhase = phase;
  deck.dataset.phase = phase;
  const opening = phase === 'title';
  const active = phase === 'playing';
  const modal = !active && !opening;

  $('title').hidden = !opening;
  $('loadout').hidden = !opening;
  $('hud').hidden = opening;
  $('command').hidden = !active;
  $('shoot').hidden = game.mode !== 'manual';
  $('pause').hidden = !active;
  $('result').hidden = !modal;
  $('result-restart').hidden = phase !== 'paused';
  canvas.parentElement.inert = modal;
  $('loadout').parentElement.inert = modal;

  if (modal) {
    restoreFocus = document.activeElement;
    resetInput();
    const { score, level, kills } = game.getStats();
    const info = {
      paused: ['OPERATION ON HOLD', 'Paused', 'Your squad can wait.', 'Resume', 'resume'],
      victory: level < STAGES.length
        ? ['WAVE ' + pad(level) + ' COMPLETE', 'Arena clear', score + ' points · Next arena: ' + STAGES[level].name, 'Next wave', 'next_level']
        : ['OPERATION COMPLETE', 'Mission clear', score + ' points · ' + kills + ' eliminations', 'Play again', 'restart'],
      gameover: ['OPERATION FAILED', 'Squad down', 'Wave ' + pad(level) + ' · ' + score + ' points', 'Try again', 'restart'],
    }[phase];
    $('result-kicker').textContent = info[0];
    $('result-title').textContent = info[1];
    $('result-detail').textContent = info[2];
    $('result-primary').textContent = info[3];
    $('result-primary').dataset.action = info[4];
    $('result-primary').focus();
  } else if (previous && previous !== phase) {
    if (opening) $('play').focus();
    else if (previous === 'paused' && restoreFocus === $('pause')) $('pause').focus();
    else if ($('result').contains(document.activeElement)) document.activeElement.blur();
  }
  if (opening) renderSelection();
}

function renderUI() {
  if (renderedPhase !== game.phase) setPhase();
  if (game.phase === 'title') return;
  const s = game.getStats();
  const intro = game.phase === 'playing' && game.intro > 0.55;
  const lock = game.phase === 'playing' && game.mode === 'lock' && !intro && s.level === 1 && s.enemies > 0
    && game.time < 10 && !game.nearest(game.player, true);
  const cooldown = [Math.ceil(s.dash * 30), Math.ceil(s.grenade * 20)];
  const signature = [game.phase, s.level, s.health, s.armor, s.score, s.enemies, s.weapon, intro, lock, ...cooldown].join();
  if (signature === hudSignature) return;
  hudSignature = signature;
  const label = STAGES[s.level - 1].name;
  $('wave').firstChild.textContent = pad(s.level);
  $('map-name').textContent = label;
  $('score').textContent = pad(s.score, 5);
  $('hostiles').textContent = s.enemies + (s.enemies === 1 ? ' hostile' : ' hostiles');
  $('health').value = s.health;
  $('armor').value = s.armor;
  $('hp-number').textContent = s.health;
  $('ar-number').textContent = s.armor;
  $('weapon').textContent = GEAR[game.player.gear].label;
  $('deploy').hidden = !intro;
  $('deploy-wave').textContent = 'WAVE ' + pad(s.level);
  $('deploy-name').textContent = label;
  $('aim-help').hidden = !lock;
  $('aim-help').textContent = 'Move to open a line of fire';
  $('dash').disabled = s.dash > 0;
  $('grenade').disabled = s.grenade > 0;
  $('dash').style.setProperty('--cooldown', Math.min(100, s.dash / TUNING.dashCooldown * 100) + '%');
  $('grenade').style.setProperty('--cooldown', Math.min(100, s.grenade / TUNING.grenadeCooldown * 100) + '%');
}

function begin(action, detail) {
  audio.unlock();
  return run(action, detail);
}

function configure(level, mode) {
  audio.unlock();
  game.configure(level, mode);
  renderSelection();
}

$('play').addEventListener('click', () => begin('start'));
$('prev-stage').addEventListener('click', () => configure(game.selected - 1));
$('next-stage').addEventListener('click', () => configure(game.selected + 1));
$('lock-mode').addEventListener('click', () => configure(game.selected, 'lock'));
$('manual-mode').addEventListener('click', () => configure(game.selected, 'manual'));
$('mute').addEventListener('click', () => {
  const muted = !audio.muted;
  audio.mute(muted);
  if (!muted) audio.unlock();
  $('mute').setAttribute('aria-pressed', String(muted));
  $('mute').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  $('mute').querySelector('span').textContent = muted ? 'Muted' : 'Sound';
});
$('pause').addEventListener('click', () => begin('pause'));
for (const action of ['swap', 'dash', 'grenade']) $(action).addEventListener('click', () => begin(action));
$('result-primary').addEventListener('click', event => begin(event.currentTarget.dataset.action));
$('result-restart').addEventListener('click', () => begin('restart'));
$('menu').addEventListener('click', () => begin('title'));
coarse.addEventListener('change', renderSelection);

function coordinates(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * W / rect.width,
    y: (event.clientY - rect.top) * H / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  const point = coordinates(event);
  if (event.pointerType === 'mouse') {
    run(game.mode === 'manual' ? 'aim' : 'lock', point);
    firing('mouse', true);
  } else if (!stick) {
    stick = { ...point, id: event.pointerId, dx: 0, dy: 0, dragged: false };
  } else if (game.mode === 'manual' && aimPointer === null) {
    aimPointer = event.pointerId;
    game.action('aim', point);
    firing('aim-touch', true);
  }
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing') return;
  const point = coordinates(event);
  if (stick?.id === event.pointerId) {
    const dx = point.x - stick.x, dy = point.y - stick.y;
    const gap = Math.hypot(dx, dy);
    const magnitude = Math.max(0, Math.min(1, (gap - 9) / 57));
    if (magnitude > 0) stick.dragged = true;
    stick.dx = gap > 0 ? dx / gap * magnitude : 0;
    stick.dy = gap > 0 ? dy / gap * magnitude : 0;
    syncMovement();
  } else if ((event.pointerType === 'mouse' && game.mode === 'manual') || aimPointer === event.pointerId) {
    game.action('aim', point);
  }
});

function finishPointer(event) {
  if (stick?.id === event.pointerId) {
    if (!stick.dragged && event.type === 'pointerup') {
      game.action(game.mode === 'manual' ? 'aim' : 'lock', coordinates(event));
    }
    stick = null;
    syncMovement();
  }
  if (event.pointerType === 'mouse') firing('mouse', false);
  if (aimPointer === event.pointerId) {
    aimPointer = null;
    firing('aim-touch', false);
  }
}

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, finishPointer);
canvas.addEventListener('contextmenu', event => event.preventDefault());

$('shoot').addEventListener('pointerdown', event => {
  if (event.button !== 0 || firingButton !== null) return;
  audio.unlock();
  firingButton = event.pointerId;
  event.currentTarget.setPointerCapture(event.pointerId);
  firing('button', true);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  $('shoot').addEventListener(type, event => {
    if (event.pointerId !== firingButton) return;
    firingButton = null;
    firing('button', false);
  });
}
$('shoot').addEventListener('click', event => {
  if (event.detail !== 0 || game.phase !== 'playing') return;
  firing('accessible-button', true);
  window.setTimeout(() => firing('accessible-button', false), 180);
});

window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.code === 'Tab' && !$('result').hidden) {
    const buttons = [...$('result').querySelectorAll('button:not([hidden])')];
    const first = buttons[0], last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.repeat && (event.code === 'Escape' || event.code === 'KeyP' || hotkeys[event.code])) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    const action = game.phase === 'playing' ? 'pause' : 'resume';
    if (begin(action)) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing') return;
  if (directions[event.code]) {
    event.preventDefault();
    keys.add(event.code);
    syncMovement();
  } else if (hotkeys[event.code]) {
    event.preventDefault();
    begin(hotkeys[event.code]);
  } else if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    audio.unlock();
    firing('key', true);
  }
});

window.addEventListener('keyup', event => {
  if (keys.delete(event.code)) syncMovement();
  if (event.code === 'Space') firing('key', false);
});
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') run('pause');
  previousFrame = 0;
});

function frame(now) {
  const dt = previousFrame ? Math.max(0, Math.min((now - previousFrame) / 1000, 0.034)) : 0;
  previousFrame = now;
  game.update(dt);
  const events = game.takeEvents();
  renderer.consume(events);
  for (const event of events) audio.play(event.kind, event);
  renderer.tick(dt, game.phase !== 'paused');
  renderer.draw(game, stick);
  renderUI();
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
renderUI();
renderer.draw(game, null);
requestAnimationFrame(frame);
bootstrapGameSdk('assault-duel-combat');
