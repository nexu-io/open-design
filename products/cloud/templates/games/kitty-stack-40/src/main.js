import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CHAPTERS, KINDS, LEVELS, STORAGE_SLOT, WIDTH } from './config.js';
import { Game, isFree, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { KittyAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('board');
const select = byId('stage-select');
const title = byId('title-screen');
const stageHud = byId('game-hud');
const bottom = byId('game-bottom');
const overlay = byId('overlay');
const resultAction = byId('result-action');
const retry = byId('result-retry');
const sound = byId('sound');
const undo = byId('undo');
const hint = byId('hint');
const announce = message => { byId('announcement').textContent = message; };
const game = new Game();
const art = new Renderer(canvas);
const audio = new KittyAudio();
const format = new Intl.NumberFormat();
let position = null;
let resultAt = 0;
let lastTime;
let saved = {};

try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {}; } catch { /* Storage is optional. */ }
const cleared = new Set(Array.isArray(saved.cleared) ? saved.cleared.filter(validLevel) : []);
let chosen = validLevel(saved.chosen) ? saved.chosen : 1;
audio.muted = saved.muted === true;

function validLevel(level) {
  return Number.isInteger(level) && level >= 1 && level <= LEVELS.length;
}

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ chosen, cleared: [...cleared], muted: audio.muted })); }
  catch { /* The current session remains playable. */ }
}

for (const chapter of CHAPTERS) {
  const group = document.createElement('optgroup');
  group.label = chapter.name;
  for (const level of LEVELS.filter(item => item.chapter === chapter)) {
    const option = new Option('', level.number);
    group.append(option);
  }
  select.append(group);
}

function updateOptions() {
  for (const option of select.options) {
    const number = Number(option.value);
    option.textContent = `${String(number).padStart(2, '0')} · ${LEVELS[number - 1].name}${cleared.has(number) ? ' ✓' : ''}`;
  }
  select.value = String(chosen);
}

function updateHud() {
  const ready = game.phase === 'ready';
  cabinet.dataset.phase = game.phase;
  title.hidden = !ready;
  stageHud.hidden = ready;
  bottom.hidden = ready;
  byId('chapter').textContent = game.level.chapter.name;
  byId('level-index').textContent = String(game.level.number).padStart(2, '0');
  byId('level-name').textContent = game.level.name;
  byId('score').textContent = format.format(game.score);
  const percent = Math.round(game.matches * 300 / game.tiles.length);
  byId('progress').setAttribute('aria-valuenow', percent);
  byId('progress').firstElementChild.style.width = `${percent}%`;
  byId('tray-count').textContent = `${game.tray.length} / ${game.level.capacity}`;
  byId('undo-count').textContent = game.undoLeft;
  byId('hint-count').textContent = game.hintsLeft;
  undo.disabled = !game.undoLeft || !game.undoTile;
  hint.disabled = !game.hintsLeft;
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  sound.setAttribute('aria-pressed', audio.muted);
  updateOverlay();
}

function updateOverlay() {
  const show = game.phase === 'paused' || game.phase === 'loss' ||
    (game.phase === 'win' && art.clock >= resultAt);
  const opening = overlay.hidden && show;
  overlay.hidden = !show;
  for (const node of [title, bottom, sound, canvas]) node.inert = show;
  if (!show) return;

  const final = game.level.number === LEVELS.length;
  let view;
  if (game.phase === 'paused') {
    view = ['Stage paused', 'Catnap', 'Your tiles will be here when you get back.', 'Resume', 'resume', true];
  } else if (game.phase === 'loss') {
    view = ['Tray full', 'Out of room', 'Make room by clearing a trio before your tray fills.', 'Retry stage', 'restart', false];
    if (game.undoLeft && game.undoTile) {
      view[3] = 'Undo last tile';
      view[4] = 'undo';
      view[5] = true;
    }
  } else {
    const allCleared = cleared.size === LEVELS.length;
    view = [`Stage ${game.level.number} cleared`, allCleared ? 'Garden complete!' : 'Purrfect!',
      `${format.format(game.score)} points · ${game.matches} trios · Best combo ×${game.bestCombo}`,
      final ? 'Stage select' : 'Next stage', final ? 'title' : 'next_level', false];
  }
  const [label, heading, detail, button, action, showRetry] = view;
  byId('result-label').textContent = label;
  byId('result-title').textContent = heading;
  byId('result-detail').textContent = detail;
  resultAction.textContent = button;
  resultAction.dataset.action = action;
  retry.hidden = !showRetry;
  overlay.querySelector('.text-action').hidden = action === 'title';
  if (opening) resultAction.focus({ preventScroll: true });
}

function load(number, phase) {
  game.deal(number, phase);
  art.reset();
  art.board = art.layout();
  position = null;
  resultAt = 0;
  updateHud();
}

function pick(id, keyboard = false) {
  const event = game.play(id);
  if (!event) return false;
  const kind = KINDS[event.tile.kind].name;
  position = event.tile;
  art.effect(event, game);
  if (keyboard) art.focusId = game.tiles.find(isFree)?.id ?? null;
  if (game.phase === 'win') {
    cleared.add(game.level.number);
    chosen = Math.min(LEVELS.length, game.level.number + 1);
    resultAt = art.clock + .63;
    updateOptions();
    save();
    announce(`Stage ${game.level.number} cleared`);
    audio.play('win', event.tile.kind, game.combo);
  } else if (game.phase === 'loss') {
    announce('Tray full');
    audio.play('loss');
  } else {
    announce(event.points ? `${kind} trio. ${event.points} points.` : `${kind} added to the tray.`);
    audio.play(event.points ? 'trio' : 'tile', event.tile.kind, game.combo);
  }
  updateHud();
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': {
      const requested = action?.level;
      if (requested !== undefined && !validLevel(requested)) return false;
      chosen = requested ?? (game.phase === 'ready' ? chosen : game.level.number);
      updateOptions();
      save();
      load(chosen, 'playing');
      audio.play('start');
      return true;
    }
    case 'restart':
      load(game.phase === 'ready' ? chosen : game.level.number, 'playing');
      audio.play('start');
      return true;
    case 'pause':
    case 'resume':
      if (game.phase !== (type === 'pause' ? 'playing' : 'paused')) return false;
      game.phase = type === 'pause' ? 'paused' : 'playing';
      updateHud();
      return true;
    case 'next_level':
      if (game.phase !== 'win' || game.level.number === LEVELS.length) return false;
      return sendAction({ type: 'start', level: game.level.number + 1 });
    case 'title':
      load(chosen, 'ready');
      return true;
    case 'pick':
    case 'tap': {
      const tile = Number.isFinite(action?.x) && Number.isFinite(action?.y)
        ? art.hit(game, action.x, action.y) : null;
      return pick(action?.id ?? action?.tileId ?? tile?.id);
    }
    case 'hint': {
      const tile = game.hint();
      if (!tile) {
        if (game.phase === 'playing' && game.hintsLeft) announce('No safe move. Try Undo if available.');
        return false;
      }
      art.hintId = tile.id;
      announce(`Try ${KINDS[tile.kind].name}`);
      audio.play('hint');
      updateHud();
      return true;
    }
    case 'undo':
      if (!game.undo()) return false;
      art.reset();
      position = null;
      announce('Tile returned to the board');
      audio.play('undo');
      updateHud();
      return true;
    case 'mute':
      audio.mute(!audio.muted);
      save();
      updateHud();
      return true;
    default:
      return false;
  }
}

// Tile picks accept a numeric tile id or x/y in the 390-unit canvas coordinate space.
window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: position?.x ?? 0, z: position?.y ?? 0 } },
    phase: game.phase,
    result: ['win', 'loss'].includes(game.phase) ? game.phase : null,
  }),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

select.addEventListener('change', () => {
  chosen = Number(select.value);
  save();
  load(chosen, 'ready');
});
cabinet.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  audio.unlock();
  if (!sendAction(button.dataset.action)) return;
  if (game.phase === 'playing' && !['hint', 'undo', 'mute'].includes(button.dataset.action)) canvas.focus();
  if (game.phase === 'ready' && button.dataset.action === 'title') title.querySelector('[data-action="start"]').focus();
  if (game.phase === 'playing' && button === resultAction) canvas.focus();
});
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  const rect = canvas.getBoundingClientRect();
  const scale = WIDTH / rect.width;
  art.focusId = null;
  sendAction({ type: 'tap', x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale });
});

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = directions[event.key];
  const options = game.tiles.filter(isFree);
  const current = options.find(tile => tile.id === art.focusId);
  if (direction) {
    event.preventDefault();
    const start = current && art.position(current);
    const [dx, dy] = direction;
    let best = Infinity;
    let next = current ?? options[0];
    for (const tile of start ? options : []) {
      const target = art.position(tile);
      const x = target.x - start.x, y = target.y - start.y;
      const forward = dx * x + dy * y;
      const cost = forward + 2 * Math.abs(dx * y - dy * x);
      if (forward > 3 && cost < best) { best = cost; next = tile; }
    }
    if (next) {
      art.focusId = next.id;
      announce(KINDS[next.kind].name);
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    pick((current ?? options[0])?.id, true);
  }
});
canvas.addEventListener('blur', () => { art.focusId = null; });

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) {
      event.preventDefault();
      if (game.phase === 'playing') canvas.focus();
    }
  } else if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

new ResizeObserver(() => { art.resize(); art.board = art.layout(); }).observe(cabinet);
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.min(.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  game.step(dt);
  art.draw(game, game.phase === 'paused' ? 0 : dt);
  if (game.phase === 'win' && overlay.hidden && art.clock >= resultAt) updateOverlay();
  requestAnimationFrame(frame);
}

updateOptions();
load(chosen, 'ready');
requestAnimationFrame(frame);
bootstrapGameSdk('kitty-stack-40');
