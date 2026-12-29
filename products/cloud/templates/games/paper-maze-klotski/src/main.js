import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, MOTION, REALMS, STORAGE_SLOT } from './config.js';
import { DIRECTIONS, distanceFor, Game, readBoard } from './game.js';
import { Renderer } from './renderer.js';
import { PaperAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const shell = byId('game');
const picker = byId('stage-select');
const audio = new PaperAudio();
const game = new Game();
const renderer = new Renderer(canvas, byId('board-slot'));
const moveCount = byId('moves');
const score = byId('score');
const undoButton = byId('undo');
const overlay = byId('overlay');
const continueButton = byId('continue');
const live = byId('live');
let selected = null;
let drag = null;
let lastFrame = null;
let best = {};
let keyboard = false;

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
  audio.muted = saved.muted === true;
  best = saved.best && typeof saved.best === 'object' ? saved.best : {};
} catch {
  // Embedded previews can block storage.
}

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ muted: audio.muted, best })); }
  catch { /* Play continues when storage is unavailable. */ }
}

for (const [index, level] of LEVELS.entries()) picker.add(new Option(level.name, index));

function setSound() {
  const button = byId('sound');
  button.setAttribute('aria-pressed', String(audio.muted));
  button.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  button.title = button.getAttribute('aria-label');
}

function announce(message) { live.textContent = message; }

function updateHud() {
  moveCount.textContent = game.history.length;
  score.textContent = game.score;
  undoButton.disabled = game.history.length === 0;
}

function clearDrag() {
  const id = drag?.pointer;
  drag = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function showOverlay() {
  if (!overlay.hidden) return;
  const won = game.phase === 'win';
  const finished = game.level === LEVELS.length - 1;
  byId('dialog-label').textContent = won ? (finished ? 'THE FINAL PAGE' : 'STAGE CLEARED') : 'TAKE A BREATH';
  byId('dialog-title').textContent = won ? (finished ? 'Into the Light' : 'Gate Unfolded') : 'Paused';
  const moves = game.history.length;
  byId('dialog-detail').textContent = won
    ? `${moves} ${moves === 1 ? 'move' : 'moves'} · ${game.score} points`
    : 'The traveler can wait.';
  continueButton.textContent = won ? (finished ? 'CHOOSE STAGE' : 'NEXT STAGE') : 'RESUME';
  byId('chapters').hidden = won && finished;
  for (const id of ['play-panel', 'sound']) byId(id).inert = true;
  canvas.inert = true;
  overlay.hidden = false;
  continueButton.focus();
}

function syncView() {
  const ready = game.phase === 'ready';
  const level = LEVELS[game.level];
  shell.dataset.phase = game.phase;
  byId('masthead').hidden = byId('title-panel').hidden = !ready;
  byId('playhead').hidden = byId('play-panel').hidden = ready;
  canvas.tabIndex = ready ? -1 : 0;
  picker.value = game.level;
  byId('stage-number').textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  byId('stage-name').textContent = level.name;
  byId('previous').disabled = game.level === 0;
  byId('next').disabled = game.level === LEVELS.length - 1;
  byId('chapter').textContent = REALMS[level.realm].name;
  byId('stage-title').textContent = level.name;
  byId('par').textContent = level.par;
  byId('footer-label').textContent = ready ? 'SLIDE · UNFOLD · ESCAPE'
    : Number.isFinite(best[game.level]) ? `BEST · ${best[game.level]} MOVES` : 'THE FOLDED REALMS';
  if (game.phase === 'paused') showOverlay();
  else {
    overlay.hidden = true;
    for (const id of ['play-panel', 'sound']) byId(id).inert = false;
    canvas.inert = false;
  }
  updateHud();
}

function load(level, phase, focus = true) {
  if (!game.load(level, phase)) return false;
  clearDrag();
  selected = null;
  renderer.reset();
  syncView();
  renderer.resize();
  if (focus) byId(phase === 'ready' ? 'play' : 'scene').focus({ preventScroll: true });
  announce(phase === 'playing' ? LEVELS[level].name + '. Guide the traveler to the gate.' : '');
  return true;
}

function slide(id, direction, cells, from) {
  const piece = game.pieces.find(item => item.id === id);
  if (!piece || game.phase !== 'playing') return false;
  const origin = from ?? renderer.position(piece);
  const change = game.slide(id, direction, cells);
  if (!change) {
    audio.play('blocked');
    return false;
  }
  const won = game.phase === 'win';
  renderer.move(change, origin, game.chain, won);
  audio.play(won ? 'win' : 'slide', game.chain, piece.kind === 'hero');
  updateHud();
  if (won) {
    const moves = game.history.length;
    if (!Number.isFinite(best[game.level]) || moves < best[game.level]) {
      best[game.level] = moves;
      save();
    }
    syncView();
    announce('Stage cleared in ' + moves + ' moves.');
  } else if (keyboard) {
    announce(`${piece.kind === 'hero' ? 'Traveler' : 'Tile ' + piece.id.toUpperCase()} moved ${direction}. ${game.history.length} moves.`);
  }
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'start' && game.phase === 'ready') {
    const started = load(game.level, 'playing');
    if (started) audio.play('open');
    return started;
  }
  if (type === 'restart') return load(game.level, 'playing');
  if (type === 'menu') return load(game.level, 'ready');
  if (type === 'select_level' && game.phase === 'ready') return load(action.level - 1, 'ready', false);
  if (type === 'next_level' && game.phase === 'win') {
    return game.level + 1 < LEVELS.length ? load(game.level + 1, 'playing') : load(game.level, 'ready');
  }
  if (type === 'pause' && game.phase === 'playing') {
    clearDrag();
    game.phase = 'paused';
    syncView();
    return true;
  }
  if (type === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
    syncView();
    canvas.focus({ preventScroll: true });
    return true;
  }
  if (type === 'undo') {
    clearDrag();
    const change = game.undo();
    if (!change) return false;
    renderer.move(change, { x: change.x, y: change.y }, 0, false);
    audio.play('undo');
    updateHud();
    announce('Move undone.');
    return true;
  }
  if (type === 'slide' || Object.hasOwn(DIRECTIONS, type)) {
    clearDrag();
    const direction = type === 'slide' ? action.direction : type;
    return slide(action.id ?? selected ?? 'H', direction, action.cells ?? 1);
  }
  return false;
}

function runSelfTests() {
  const check = (detail, evaluate) => {
    try { return { pass: Boolean(evaluate()), detail }; }
    catch (error) { return { pass: false, detail: detail + '. ' + error.message }; }
  };
  const fixture = new Game();
  fixture.load(0);
  return {
    layouts: check('Ten valid rectangular layouts with an open-to-play start', () => LEVELS.length === 10 &&
      LEVELS.every(level => readBoard(level.rows).length >= 5 && REALMS[level.realm] && Number.isFinite(level.par))),
    boundaries: check('Tiles stop at walls and cannot pass through another tile', () =>
      fixture.slide('a', 'left') === false && fixture.slide('H', 'down', 4) === false),
    longSlides: check('A multi-cell slide counts as one move', () =>
      fixture.slide('f', 'right', 3)?.piece.x === 3 && fixture.getStats().moves === 1),
    undo: check('Undo restores position, score and move count', () =>
      fixture.undo()?.piece.x === 0 && fixture.getStats().score === 0 && fixture.getStats().moves === 0),
    victory: check('Clearing the gate lane lets the traveler win and updates live coordinates', () => {
      fixture.slide('e', 'right');
      fixture.slide('H', 'down', 2);
      const state = fixture.getState();
      return state.phase === 'win' && state.result === 'win' && state.players['player-1'].z === 3;
    }),
    ticks: check('Only simulation updates while playing advance the tick', () => {
      const tick = fixture.getStats().tick;
      fixture.update(.02);
      if (fixture.getStats().tick !== tick) return false;
      fixture.load(1);
      fixture.update(.02);
      fixture.phase = 'paused';
      fixture.update(.02);
      return fixture.getStats().tick === tick + 1 && fixture.getStats().tick === tick + 1;
    }),
    restart: check('Reloading a stage restores its board and stage stats', () =>
      fixture.load(0) && fixture.getStats().level === 1 && fixture.getStats().moves === 0 &&
      fixture.getState().players['player-1'].z === 1 && fixture.getStats().score === 0),
  };
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function boardPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left - renderer.left) / renderer.cell,
    y: (event.clientY - rect.top - renderer.top) / renderer.cell,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  const point = boardPoint(event);
  const piece = game.pieces.find(item => point.x >= item.x && point.x < item.x + item.w &&
    point.y >= item.y && point.y < item.y + item.h);
  if (!piece) return;
  event.preventDefault();
  audio.unlock();
  keyboard = false;
  selected = piece.id;
  renderer.animations.delete(piece.id);
  drag = { id: piece.id, pointer: event.pointerId, start: point, position: { x: piece.x, y: piece.y } };
  canvas.setPointerCapture(event.pointerId);
});

function trackDrag(event) {
  if (event.pointerId !== drag?.pointer) return;
  const point = boardPoint(event);
  const x = point.x - drag.start.x;
  const y = point.y - drag.start.y;
  if (!drag.axis && Math.max(Math.abs(x), Math.abs(y)) > .12) drag.axis = Math.abs(x) > Math.abs(y) ? 'x' : 'y';
  if (!drag.axis) return;
  const axis = drag.axis;
  const piece = game.pieces.find(item => item.id === drag.id);
  const delta = axis === 'x' ? x : y;
  const direction = axis === 'x' ? (delta < 0 ? 'left' : 'right') : (delta < 0 ? 'up' : 'down');
  const [dx, dy] = DIRECTIONS[direction];
  const available = distanceFor(game.pieces, piece, dx, dy);
  const travel = Math.min(Math.abs(delta), available);
  drag.position = { x: piece.x + dx * travel, y: piece.y + dy * travel };
  drag.direction = direction;
  drag.cells = travel < MOTION.dragThreshold ? 0 : Math.max(1, Math.round(travel));
  drag.blocked = !available && Math.abs(delta) >= MOTION.dragThreshold;
}

canvas.addEventListener('pointermove', trackDrag);
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== drag?.pointer) return;
  trackDrag(event);
  const { id, direction, cells, position, blocked } = drag;
  clearDrag();
  if (cells) slide(id, direction, cells, position);
  else {
    const piece = game.pieces.find(item => item.id === id);
    renderer.move({ piece }, position, 0, false);
    if (blocked) audio.play('blocked');
  }
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => { if (event.pointerId === drag?.pointer) clearDrag(); });
}

const arrows = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (event.code !== 'Space' && !Object.hasOwn(arrows, event.key) && event.key.toLowerCase() !== 'z') return;
  event.preventDefault();
  audio.unlock();
  keyboard = true;
  if (event.code === 'Space') {
    const index = game.pieces.findIndex(piece => piece.id === (selected ?? 'H'));
    const piece = game.pieces[(index + (event.shiftKey ? -1 : 1) + game.pieces.length) % game.pieces.length];
    selected = piece.id;
    announce(piece.id === 'H' ? 'Traveler selected.' : `Tile ${piece.id.toUpperCase()} selected.`);
  } else if (Object.hasOwn(arrows, event.key)) {
    selected ??= 'H';
    sendAction({ type: 'slide', id: selected, direction: arrows[event.key] });
  } else sendAction('undo');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
  const first = buttons[0];
  const last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

function onClick(id, callback) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    callback();
  });
}

picker.addEventListener('change', () => load(Number(picker.value), 'ready', false));
onClick('previous', () => load(game.level - 1, 'ready', false));
onClick('next', () => load(game.level + 1, 'ready', false));
onClick('play', () => sendAction('start'));
onClick('undo', () => sendAction('undo'));
onClick('restart', () => sendAction('restart'));
onClick('pause', () => sendAction('pause'));
onClick('replay', () => sendAction('restart'));
onClick('chapters', () => sendAction('menu'));
onClick('continue', () => sendAction(game.phase === 'paused' ? 'resume' : 'next_level'));
onClick('sound', () => {
  audio.muted = !audio.muted;
  if (!audio.muted) audio.unlock();
  setSound();
  save();
});
window.addEventListener('resize', () => { clearDrag(); renderer.resize(); });
document.addEventListener('visibilitychange', () => {
  lastFrame = null;
  if (document.hidden) sendAction('pause');
});

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min(MOTION.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.update(dt);
  renderer.draw(game, dt, drag, keyboard && game.phase === 'playing' ? selected : null);
  if (game.phase === 'win' && !renderer.departing) showOverlay();
  requestAnimationFrame(frame);
}

setSound();
syncView();
renderer.resize();
renderer.draw(game, 0, null, null);
requestAnimationFrame(frame);
bootstrapGameSdk('paper-maze-klotski');
