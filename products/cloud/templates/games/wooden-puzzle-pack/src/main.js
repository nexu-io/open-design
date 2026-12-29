import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, MODES, VIEW } from './config.js';
import { Game, neighbors, runSelfTests } from './game.js';
import { Renderer, geometry } from './renderer.js';
import { WorkshopAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const area = byId('board-area');
const game = new Game();
const input = { drag: null, cursor: 0, selected: null, keyboard: false, valid: false };
const STORAGE_SLOT = 'wooden-puzzle-pack-v2';
let winTime = -Infinity;
let modalPending = false;
let renderer;
let audio;

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: send,
  runSelfTests,
};

renderer = new Renderer(canvas);
audio = new WorkshopAudio();
restorePreferences();

function restorePreferences() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) ?? '{}');
    if (Array.isArray(saved.cleared)) game.cleared = new Set(saved.cleared.filter(i => Number.isInteger(i) && LEVELS[i]));
    audio.setMuted(saved.muted === true);
  } catch {
    // Storage can be unavailable in embedded previews.
  }
}

function savePreferences() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ cleared: [...game.cleared], muted: audio.muted }));
  } catch {
    // The game remains playable without storage.
  }
}

function announce(message) {
  byId('announcement').textContent = message;
}

function updateMenu() {
  const modes = byId('modes');
  const modeButtons = [...modes.children];
  modeButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.mode === game.level.mode));
  const stages = byId('stage-buttons');
  const oldFocus = document.activeElement?.dataset.stage;
  const fragment = document.createDocumentFragment();
  LEVELS.forEach((level, index) => {
    if (level.mode !== game.level.mode) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.stage = index + 1;
    const complete = game.cleared.has(index);
    button.textContent = complete ? '✓' : String(index + 1).padStart(2, '0');
    button.setAttribute('aria-label', 'Stage ' + (index + 1) + ', ' + level.name + (complete ? ', cleared' : ''));
    button.setAttribute('aria-pressed', index === game.index);
    fragment.append(button);
  });
  stages.replaceChildren(fragment);
  if (oldFocus) [...stages.children].find(button => button.dataset.stage === oldFocus)?.focus();
  byId('selection').textContent = game.level.name;
}

function updateHUD() {
  const { phase, level, index } = game;
  const ready = phase === 'title';
  const overlay = byId('overlay');
  const wasOpen = !overlay.hidden;
  const modal = phase === 'paused' || (phase === 'victory' && !modalPending);
  byId('welcome').hidden = !ready;
  byId('playing-header').hidden = ready;
  byId('menu').hidden = !ready;
  byId('controls').hidden = ready;
  byId('controls').inert = phase !== 'playing';
  byId('sound').inert = modal;
  canvas.inert = phase !== 'playing';
  overlay.hidden = !modal;
  byId('chapter').textContent = MODES[level.mode].label + ' / Stage ' + String(index + 1).padStart(2, '0');
  byId('stage-title').textContent = level.name;
  byId('instructions').textContent = MODES[level.mode].hint;
  canvas.setAttribute('aria-label', level.mode === 'fit'
    ? level.name + '. Use arrows to choose a cell, Q or E to pick a piece, Enter to place it and Backspace to lift it.'
    : level.name + '. Use arrows to choose a tile and Enter to activate it.');
  byId('moves').textContent = game.moves;
  byId('score').textContent = game.score.toLocaleString();
  byId('undo').disabled = !game.history.length;
  byId('sound').textContent = audio.muted ? 'Sound off' : 'Sound on';
  byId('sound').setAttribute('aria-pressed', audio.muted);
  byId('sound').setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  if (ready) updateMenu();
  if (modal) {
    const last = index === LEVELS.length - 1;
    byId('overlay-caption').textContent = phase === 'paused' || last ? level.name : 'Stage ' + (index + 1) + ' cleared';
    byId('overlay-title').textContent = phase === 'paused' ? 'Paused' : last ? 'Final stage cleared' : 'Nicely done';
    byId('overlay-summary').textContent = phase === 'paused' ? 'Your puzzle is right where you left it.' :
      game.moves + ' moves · ' + game.score.toLocaleString() + ' points';
    byId('continue').textContent = phase === 'paused' ? 'Resume' : last ? 'Play again' : 'Next stage';
    if (!wasOpen) byId('continue').focus();
  }
}

function send(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.send(action)) return false;
  input.drag = null;
  const fresh = ['start', 'restart', 'next_level', 'collection', 'select_stage'].includes(type);
  if (fresh || type === 'undo') {
    renderer.clear();
    modalPending = false;
    input.cursor = 0;
    input.selected = game.board.pieces?.[0].id ?? null;
  }
  if (fresh && type !== 'select_stage' && type !== 'collection') audio.play('pickup');
  if (game.effect) {
    const { win, award, combo, mode } = game.effect;
    renderer.react(game, game.effect);
    audio.play(win ? 'win' : mode, combo);
    if (mode === 'fit' && type === 'place' && game.board.placements[input.selected]) {
      input.selected = game.board.pieces.find(piece => !game.board.placements[piece.id])?.id;
    }
    if (win) {
      modalPending = !renderer.reduced;
      winTime = performance.now() + 520;
      savePreferences();
      announce(game.level.name + ' cleared in ' + game.moves + ' moves.');
    } else if (input.keyboard) {
      announce(award ? 'Move ' + game.moves + ', ' + award + ' points.' : 'Move ' + game.moves + '.');
    }
  }
  updateHUD();
  return true;
}

function activate(action) {
  audio.unlock();
  if (!send(action)) return;
  const type = typeof action === 'string' ? action : action.type;
  if (['start', 'restart', 'resume', 'next_level'].includes(type)) canvas.focus({ preventScroll: true });
  if (type === 'collection') byId('play').focus({ preventScroll: true });
}

const modes = byId('modes');
Object.entries(MODES).forEach(([mode, spec]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.mode = mode;
  button.textContent = spec.label;
  modes.append(button);
});
modes.addEventListener('click', event => {
  const mode = event.target.closest('button')?.dataset.mode;
  if (!mode || mode === game.level.mode) return;
  activate({ type: 'select_stage', level: LEVELS.findIndex(level => level.mode === mode) + 1 });
});
byId('stage-buttons').addEventListener('click', event => {
  const stage = event.target.closest('button')?.dataset.stage;
  if (stage) activate({ type: 'select_stage', level: Number(stage) });
});
for (const [id, action] of [['play', 'start'], ['pause', 'pause'], ['undo', 'undo'], ['restart', 'restart'], ['collection', 'collection']]) {
  byId(id).addEventListener('click', () => activate(action));
}
byId('continue').addEventListener('click', () => activate(game.phase === 'paused'
  ? 'resume' : game.index === LEVELS.length - 1 ? 'restart' : 'next_level'));
byId('sound').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  audio.unlock();
  savePreferences();
  updateHUD();
});

function cellAt(point, g) {
  const { x, y } = point;
  if (x < g.x || y < g.y || x >= g.x + g.w || y >= g.y + g.h) return -1;
  return Math.floor((y - g.y) / g.cell) * game.board.cols + Math.floor((x - g.x) / g.cell);
}

function fitHit(point, g) {
  const { pieces, placements } = game.board;
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i];
    const origin = placements[piece.id];
    const start = origin ? { x: g.x + origin.col * g.cell, y: g.y + origin.row * g.cell, size: g.cell } : g.trays[i];
    const dx = (point.x - start.x) / start.size;
    const dy = (point.y - start.y) / start.size;
    if (piece.cells.some(([c, r]) => Math.floor(dx) === c && Math.floor(dy) === r)) {
      return { id: piece.id, dx: dx * g.cell, dy: dy * g.cell, x: start.x, y: start.y };
    }
  }
  return null;
}

function followDrag(point, g) {
  const drag = input.drag;
  if (drag.id) {
    drag.x = point.x - drag.dx;
    drag.y = point.y - drag.dy;
    const col = Math.round((drag.x - g.x) / g.cell);
    const row = Math.round((drag.y - g.y) / g.cell);
    const near = point.x >= g.x - 10 && point.y >= g.y - 10 && point.x <= g.x + g.w + 10 && point.y <= g.y + g.h + 10;
    drag.target = near ? { col, row, valid: game.canPlace(drag.id, col, row) } : null;
  } else if (game.level.mode === 'slide') {
    const gap = game.board.cells.indexOf(0);
    const cols = game.board.cols;
    const dx = gap % cols - drag.index % cols;
    const dy = Math.floor(gap / cols) - Math.floor(drag.index / cols);
    drag.fraction = Math.max(0, Math.min(1, ((point.x - drag.start.x) * dx + (point.y - drag.start.y) * dy) / g.cell));
  }
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || input.drag || event.button !== 0) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  audio.unlock();
  input.keyboard = false;
  const point = renderer.point(event.clientX, event.clientY);
  const g = geometry(game.board);
  if (game.level.mode === 'fit') {
    const hit = fitHit(point, g);
    if (!hit) return;
    input.drag = hit;
  } else {
    const index = cellAt(point, g);
    if (index < 0) return;
    if (game.level.mode === 'slide' && !neighbors(game.board.cells.indexOf(0), game.board.cols).includes(index)) {
      audio.play('miss');
      return;
    }
    input.drag = { index, start: point, fraction: 0 };
  }
  input.drag.pointer = event.pointerId;
  followDrag(point, g);
  canvas.setPointerCapture(event.pointerId);
  audio.play('pickup');
});
canvas.addEventListener('pointermove', event => {
  if (input.drag?.pointer === event.pointerId) followDrag(renderer.point(event.clientX, event.clientY), geometry(game.board));
});
canvas.addEventListener('pointerup', event => {
  const drag = input.drag;
  if (drag?.pointer !== event.pointerId) return;
  const point = renderer.point(event.clientX, event.clientY);
  const g = geometry(game.board);
  followDrag(point, g);
  input.drag = null;
  let action;
  if (drag.id) {
    if (drag.target?.valid) action = { type: 'place', id: drag.id, col: drag.target.col, row: drag.target.row };
    if (point.y >= 290 && point.y <= VIEW.height && point.x >= 25 && point.x <= 375) action = { type: 'return_piece', id: drag.id };
  } else if (game.level.mode === 'logic') {
    const index = cellAt(point, g);
    if (index >= 0) action = { type: 'toggle', index };
  } else {
    const distance = Math.hypot(point.x - drag.start.x, point.y - drag.start.y);
    if (distance < 10 || drag.fraction >= 0.35) action = { type: 'slide', index: drag.index };
  }
  if (!action || !send(action)) audio.play('miss');
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, message => {
    if (input.drag?.pointer === message.pointerId) input.drag = null;
  });
}

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const { cols, rows, pieces } = game.board;
  const key = event.key.toLowerCase();
  let col = input.cursor % cols;
  let row = Math.floor(input.cursor / cols);
  switch (key) {
    case 'arrowleft': col = Math.max(0, col - 1); break;
    case 'arrowright': col = Math.min(cols - 1, col + 1); break;
    case 'arrowup': row = Math.max(0, row - 1); break;
    case 'arrowdown': row = Math.min(rows - 1, row + 1); break;
    case 'q':
    case 'e': {
      if (!pieces) return;
      const current = pieces.findIndex(piece => piece.id === input.selected);
      const next = current < 0 ? 0 : (current + (key === 'q' ? -1 : 1) + pieces.length) % pieces.length;
      input.selected = pieces[next].id;
      announce('Piece ' + input.selected + ' selected.');
      break;
    }
    case 'backspace': {
      if (!pieces) return;
      const piece = pieces.find(({ id, cells }) => {
        const origin = game.board.placements[id];
        return origin && cells.some(([x, y]) => origin.col + x === col && origin.row + y === row);
      });
      if (piece) {
        input.selected = piece.id;
        send({ type: 'return_piece', id: piece.id });
      }
      break;
    }
    case 'enter':
    case ' ':
      input.keyboard = true;
      audio.unlock();
      if (!send(pieces ? { type: 'place', id: input.selected, col, row } : { type: 'tap', index: input.cursor })) {
        audio.play('miss');
        announce('That piece cannot move there.');
      }
      break;
    default: return;
  }
  event.preventDefault();
  input.keyboard = true;
  input.cursor = row * cols + col;
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused') activate('resume');
    else if (game.phase === 'playing') activate('pause');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') send('pause');
});

const resize = () => renderer.resize(area.getBoundingClientRect());
const observer = new ResizeObserver(resize);
observer.observe(area);
observer.observe(byId('table'));
updateHUD();
resize();

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(VIEW.maxDt, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  if (modalPending && now >= winTime) {
    modalPending = false;
    updateHUD();
  }
  input.valid = input.keyboard && game.canPlace(input.selected, input.cursor % game.board.cols, Math.floor(input.cursor / game.board.cols));
  renderer.render(game, dt, game.phase === 'playing' ? input : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('wooden-puzzle-pack');
