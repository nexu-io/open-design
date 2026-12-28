import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ICONS, LAYOUT, RULES, STAGES, VIEW } from './config.js';
import { TileStack, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FarmAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = new TileStack();
const frame = document.querySelector('.game');
const canvas = byId('field');
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const renderer = new Renderer(canvas, motion);
const audio = new FarmAudio();
const picker = byId('stage-select');
const mute = byId('mute');
const modal = document.querySelector('.modal-layer');
const dialog = modal.querySelector('.modal');
const primary = modal.querySelector('.result-primary');
const rescue = modal.querySelector('.result-rescue');
const powerButtons = [...document.querySelectorAll('.powers button')];
const number = new Intl.NumberFormat('en-US');
const topPause = byId('pause');

let keyboardTile;
let pendingDialog;
let lastAnnouncement = '';
let previousFocus;
let boardPointer = false;

function saveMute(muted) {
  audio.setMuted(muted);
  mute.setAttribute('aria-pressed', String(muted));
  mute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  try { sdkStorage.setItem('tile-stack.muted', String(muted)); } catch { /* Storage is optional in embeds. */ }
}

function announce(message) {
  if (message === lastAnnouncement) return;
  lastAnnouncement = message;
  byId('announcement').textContent = message;
}

function canUse(type) {
  if (!game.uses[type]) return false;
  if (type === 'undo') return Boolean(game.lastPick);
  if (type === 'pop_out') return game.tray.length >= RULES.shelfSlots && game.shelf.length === 0;
  const kinds = new Set(game.tiles.filter(tile => tile.zone === 'board').map(tile => tile.kind));
  return kinds.size > 1;
}

function updateHUD() {
  const stats = game.stats();
  frame.dataset.phase = game.phase;
  picker.value = String(game.level);
  byId('stage-number').textContent = 'STAGE ' + String(game.level).padStart(2, '0') + ' / ' + STAGES.length;
  byId('stage-name').textContent = STAGES[game.level - 1].name;
  byId('score').textContent = number.format(game.score);
  byId('progress-fill').style.width = (100 * stats.cleared / stats.total) + '%';
  byId('tray-count').textContent = game.tray.length + ' / ' + RULES.traySlots;
  const note = game.tray.length >= 6 ? 'Tray nearly full!' : game.shelf.length ? 'Pick shelved tiles back when they fit.' :
    game.level === 1 ? 'Pick any bright tile. Three of a kind clear.' :
    'Only uncovered tiles can be picked.';
  byId('board-note').textContent = note;
  for (const button of powerButtons) {
    const type = button.dataset.action;
    button.disabled = game.phase !== 'playing' || !canUse(type);
    button.querySelector('small').textContent = game.uses[type];
  }
  topPause.disabled = game.phase !== 'playing';
}

const seals = {
  paused: '<path d="M9 5v14m6-14v14" stroke-width="3.4"/>',
  victory: '<path d="M7 3h10v6a5 5 0 0 1-10 0V3ZM7 5H3v2c0 3 2 5 5 5m9-7h4v2c0 3-2 5-5 5m-4 2v5m-5 2h10"/>',
  gameover: '<path d="M3 9h18l-1 9H4L3 9Zm3-1 3-4m9 4-3-4m-6 8v3m6-3v3"/>',
};

function showDialog() {
  const { phase } = game;
  if (!seals[phase]) return;
  previousFocus = document.activeElement;
  modal.hidden = false;
  const finished = game.level === STAGES.length;
  const won = phase === 'victory';
  const paused = phase === 'paused';
  const save = !won && !paused && canUse('undo') ? 'undo' :
    !won && !paused && canUse('pop_out') ? 'pop_out' : '';
  const backup = save === 'undo' && canUse('pop_out') ? 'pop_out' : '';
  dialog.querySelector('.result-seal').innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' + seals[phase] + '</svg>';
  dialog.querySelector('.result-kicker').textContent = 'STAGE ' + String(game.level).padStart(2, '0');
  byId('modal-title').textContent = paused ? 'Taking a break?' : won ?
    (finished ? 'Farm complete!' : 'Stage cleared!') : 'Tray full!';
  dialog.querySelector('.result-copy').textContent = paused ? 'Your tiles will be here when you’re ready.' : won ?
    (finished ? 'The last stack is clear.' : game.clean ?
      'Clean harvest! +' + RULES.cleanStageBonus + ' points' : 'Every tile harvested.') :
    (save ? 'Use a power-up to make room for more tiles.' : 'Give the harvest another try.');
  dialog.querySelector('.result-stats').hidden = !won;
  byId('result-score').textContent = number.format(game.score - game.baseScore);
  byId('result-moves').textContent = game.moves;
  primary.dataset.action = paused ? 'resume' : won ? (finished ? 'title' : 'next_level') : save || 'restart';
  primary.textContent = paused ? 'Resume' : won ? (finished ? 'Stage select' : 'Next stage') :
    save === 'undo' ? 'Undo last tile' : save === 'pop_out' ? 'Pop out three tiles' : 'Try again';
  rescue.hidden = !backup;
  rescue.dataset.action = backup;
  rescue.textContent = 'Pop out three tiles';
  modal.querySelector('[data-action="restart"]:not(.result-primary)').hidden = primary.dataset.action === 'restart';
  modal.querySelector('.modal-links [data-action="title"]').hidden = primary.dataset.action === 'title';
  primary.focus({ preventScroll: true });
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'mute') {
    saveMute(!audio.muted);
    return true;
  }
  const before = game.phase;
  const priorTiles = game.tiles;
  const accepted = game.send(action);
  if (priorTiles !== game.tiles) {
    renderer.reset();
    keyboardTile = undefined;
  }
  for (const event of game.events.splice(0)) {
    renderer.consume(event, game);
    audio.play(event.type, event);
    if (event.type === 'match') announce(ICONS[event.kind] + ' triple cleared.');
    if (event.type === 'blocked') announce('That tile is covered.');
    if (event.type === 'pop_out') announce('Three tiles moved to the shelf.');
  }
  if (!accepted) return false;
  updateHUD();
  if (before !== game.phase) {
    clearTimeout(pendingDialog);
    const wasOpen = !modal.hidden;
    modal.hidden = true;
    if (game.phase === 'paused') showDialog();
    if (game.phase === 'victory' || game.phase === 'gameover') {
      audio.play(game.phase);
      pendingDialog = setTimeout(showDialog, motion.matches ? 120 : game.phase === 'victory' ? 540 : 300);
    }
    if (game.phase === 'playing') {
      if (priorTiles !== game.tiles) audio.play('start');
      if (wasOpen || before === 'title') {
        const focus = type === 'resume' && previousFocus === topPause ? topPause : canvas;
        focus.focus({ preventScroll: true });
      }
    }
    if (game.phase === 'title') picker.focus({ preventScroll: true });
  }
  return true;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.phase),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
};

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = String(index + 1);
  option.textContent = (index + 1) + ' · ' + stage.name;
  picker.append(option);
}

try {
  if (sdkStorage.getItem('tile-stack.muted') === 'true') saveMute(true);
} catch { /* Storage is optional in embeds. */ }

frame.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  audio.wake();
  if (button === mute) sendAction('mute');
  else if (button === topPause) sendAction('pause');
  else if (button.dataset.action) sendAction(button.dataset.action);
});
picker.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(picker.value) }));

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  audio.wake();
  boardPointer = true;
  keyboardTile = undefined;
  const point = canvas.getBoundingClientRect();
  sendAction({
    type: 'tap',
    x: (event.clientX - point.left) * VIEW.width / point.width,
    y: (event.clientY - point.top) * VIEW.height / point.height,
  });
});

function openPositions() {
  return game.tiles.filter(tile => game.isOpen(tile)).map(tile => ({
    id: tile.id,
    x: tile.zone === 'shelf' ? LAYOUT.shelf.first + game.shelf.indexOf(tile.id) * LAYOUT.shelf.step : tile.x,
    y: tile.zone === 'shelf' ? LAYOUT.shelf.y : tile.y,
  })).sort((a, b) => a.y - b.y || a.x - b.x);
}

function navigateTile(key) {
  const positions = openPositions();
  const selected = positions.find(tile => tile.id === keyboardTile);
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const axis = horizontal ? 'x' : 'y';
  const cross = horizontal ? 'y' : 'x';
  const neighbors = selected ? positions.filter(tile => sign * (tile[axis] - selected[axis]) > 1) : [];
  const distance = tile => Math.abs(tile[axis] - selected[axis]) + 2 * Math.abs(tile[cross] - selected[cross]);
  neighbors.sort((a, b) => distance(a) - distance(b));
  keyboardTile = (neighbors[0] ?? positions[sign > 0 ? 0 : positions.length - 1])?.id;
  if (keyboardTile !== undefined) announce(ICONS[game.tiles[keyboardTile].kind] + ', available.');
}

window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused') sendAction('resume');
    else if (game.phase === 'playing') sendAction('pause');
    return;
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...dialog.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
    return;
  }
  if (document.activeElement !== canvas || game.phase !== 'playing') return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    boardPointer = false;
    navigateTile(event.key);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.wake();
    if (!game.isOpen(game.tiles[keyboardTile] ?? { zone: '' })) navigateTile('ArrowRight');
    if (keyboardTile !== undefined) sendAction({ type: 'tap', id: keyboardTile });
  }
});

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
updateHUD();

let lastFrame = performance.now();
function tick(now) {
  const dt = Math.max(0, Math.min(.05, (now - lastFrame) / 1000));
  lastFrame = now;
  game.step(dt);
  const showFocus = !boardPointer && document.activeElement === canvas && game.isOpen(game.tiles[keyboardTile] ?? { zone: '' });
  renderer.draw(game, dt, showFocus ? keyboardTile : undefined);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
bootstrapGameSdk('tile-stack');
