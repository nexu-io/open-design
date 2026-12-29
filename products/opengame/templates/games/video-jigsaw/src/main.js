import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, MAX_DT, MODES, REELS, STORAGE_SLOT } from './config.js';
import { Game, runSelfTests } from './game.js';
import { PuzzleAudio } from './audio.js';
import { Renderer, contains } from './renderer.js';

const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
const { playfield, title, hud, stage, mode, overlay } = elements;
const game = new Game();
const audio = new PuzzleAudio();
const renderer = new Renderer(playfield);
const input = { drag: null, selected: null, focus: null };
let previousFrame;
let lastHud = '';
let hiddenAt = document.hidden;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function option(select, value, label) {
  const item = document.createElement('option');
  item.value = value;
  item.textContent = label;
  select.append(item);
}

const number = index => String(index + 1).padStart(2, '0');
LEVELS.forEach((level, index) => option(stage, index, number(index) + '  ' + level.title));
Object.entries(MODES).forEach(([value, spec]) => option(mode, value, spec.label));

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
  game.select(saved.stage ?? 0, saved.mode ?? 'guided');
  audio.muted = saved.muted === true;
} catch {
  // Storage may be blocked by the host iframe.
}

function saveSettings() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ stage: game.levelIndex, mode: game.mode, muted: audio.muted }));
  } catch {
    // The template remains playable without persistence.
  }
}

function resize() {
  const layout = renderer.resize();
  for (const [name, value] of Object.entries({
    '--content': layout.content, '--title-top': layout.titleTop, '--film': layout.film, '--hud-top': layout.hudTop,
  })) elements.game.style.setProperty(name, value + 'px');
  measure();
}

function measure() {
  renderer.measure(title.querySelector('.screen-space').getBoundingClientRect(), hud.getBoundingClientRect(), game.level, game.tray.length);
  const board = renderer.board;
  elements.game.style.setProperty('--outcome-top', (renderer.wide ? 48 : board.y + board.h + 8) + 'px');
  elements.game.classList.toggle('side-tray', renderer.wide);
}

function updateHud() {
  const timed = game.mode === 'timed';
  const seconds = timed ? Math.ceil(game.remaining) : Math.floor(game.elapsed);
  const stamp = [seconds, game.placed.size, game.score, game.levelIndex, game.mode, audio.muted].join('/');
  if (stamp === lastHud) return;
  lastHud = stamp;
  elements.pieces.textContent = game.placed.size + ' / ' + game.total;
  elements.score.textContent = game.score.toLocaleString('en');
  elements.time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  elements.time.classList.toggle('urgent', timed && seconds <= 10);
  elements['clock-label'].textContent = timed ? 'TIME LEFT' : 'TIME';
  elements['progress-bar'].style.width = game.placed.size / game.total * 100 + '%';
  elements.sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  elements.sound.setAttribute('aria-pressed', String(!audio.muted));
}

function syncView(moveFocus = false) {
  const ready = game.phase === 'title';
  const playing = game.phase === 'playing';
  const won = game.phase === 'victory';
  const paused = game.phase === 'paused';
  title.hidden = !ready;
  hud.hidden = ready;
  overlay.hidden = ready || playing;
  overlay.classList.toggle('completed', won);
  hud.inert = !overlay.hidden;
  playfield.tabIndex = playing ? 0 : -1;
  stage.value = String(game.levelIndex);
  mode.value = game.mode;
  elements['reel-count'].textContent = number(game.levelIndex) + ' / ' + LEVELS.length;
  elements['reel-name'].textContent = REELS[game.level.reel].name;
  elements['reel-grid'].textContent = game.level.cols + ' × ' + game.level.rows + ' tiles';
  elements['hud-stage'].textContent = 'STAGE ' + number(game.levelIndex) + ' / ' + LEVELS.length;
  elements['hud-name'].textContent = game.level.title;
  elements['outcome-label'].textContent = paused ? 'PAUSED' : won ? 'STAGE COMPLETE' : 'TIME ATTACK';
  elements.outcome.textContent = paused ? 'Take a breather' : won ? 'Film restored' : 'Time’s up';
  elements.summary.textContent = paused ? 'Your frame is right where you left it.' : won
    ? game.score.toLocaleString('en') + ' points · ' + game.total + ' pieces in place'
    : 'You placed ' + game.placed.size + ' of ' + game.total + ' pieces.';
  elements.continue.textContent = paused ? 'Resume' : won
    ? (game.levelIndex < LEVELS.length - 1 ? 'Next stage' : 'Stage select')
    : 'Try again';
  elements.retry.hidden = game.phase === 'gameover';
  elements.menu.hidden = won && game.levelIndex === LEVELS.length - 1;
  renderer.setPlayback(game.level.reel, paused || document.hidden);
  updateHud();
  measure();
  if (moveFocus) (ready ? elements.play : playing ? playfield : elements.continue).focus();
}

function clearInput() {
  const pointer = input.drag?.pointer;
  input.drag = input.selected = input.focus = null;
  if (pointer !== undefined && playfield.hasPointerCapture(pointer)) playfield.releasePointerCapture(pointer);
}

function sendAction(action) {
  const { type, level, stage: chosenStage, mode: chosenMode, piece, slot } = typeof action === 'string'
    ? { type: action } : action ?? {};
  let changed;
  switch (type) {
    case 'start': changed = game.start(chosenStage ?? (level === undefined ? game.levelIndex : level - 1), chosenMode); break;
    case 'restart': changed = game.start(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'next_level': changed = game.next(); break;
    case 'menu': changed = game.menu(); break;
    case 'place':
    case 'drop':
    case 'primary':
      if (type !== 'primary' || game.phase !== 'title') {
        if (!Number.isInteger(piece ?? input.selected) || !Number.isInteger(slot)) return false;
        const placed = game.place(piece ?? input.selected, slot);
        consumeEvents();
        return placed;
      }
      changed = game.start();
      break;
    case 'select_piece':
      if (game.phase !== 'playing' || !game.tray.includes(piece) || game.placed.has(piece)) return false;
      input.selected = piece;
      return true;
    default: return false;
  }
  if (!changed) return false;
  clearInput();
  if (type !== 'pause' && type !== 'resume') renderer.effects = [];
  if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'primary') {
    audio.unlock('start');
  }
  saveSettings();
  syncView(true);
  return true;
}

function selectSetup() {
  game.select(Number(stage.value), mode.value);
  saveSettings();
  syncView();
}

stage.addEventListener('change', selectSetup);
mode.addEventListener('change', selectSetup);
elements.play.addEventListener('click', () => sendAction('start'));
elements.pause.addEventListener('click', () => sendAction('pause'));
elements.retry.addEventListener('click', () => sendAction('restart'));
elements.menu.addEventListener('click', () => sendAction('menu'));
elements.continue.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) sendAction('menu');
});
elements.sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  if (!audio.muted) audio.unlock('start');
  saveSettings();
  updateHud();
});

function position(event) {
  const rect = playfield.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

playfield.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || input.drag || event.button !== 0) return;
  const { x, y } = position(event);
  const tile = renderer.tiles.findIndex(rect => contains(rect, x, y));
  const id = game.tray[tile];
  input.focus = null;
  if (id !== undefined && !game.placed.has(id)) {
    event.preventDefault();
    audio.unlock();
    input.drag = { id, x, y, startX: x, startY: y, pointer: event.pointerId, moved: false };
    playfield.setPointerCapture(event.pointerId);
  } else if (input.selected !== null) {
    const slot = renderer.slots.findIndex(rect => contains(rect, x, y));
    if (slot !== -1) drop(input.selected, slot);
  }
});

playfield.addEventListener('pointermove', event => {
  if (input.drag?.pointer !== event.pointerId) return;
  const { x, y } = position(event);
  input.drag.x = x;
  input.drag.y = y;
  input.drag.moved ||= Math.hypot(x - input.drag.startX, y - input.drag.startY) > 5;
});

playfield.addEventListener('pointerup', event => {
  if (input.drag?.pointer !== event.pointerId) return;
  const { id, moved, startX, startY } = input.drag;
  input.drag = null;
  const { x, y } = position(event);
  const slot = renderer.slots.findIndex(rect => contains(rect, x, y));
  if (slot !== -1) drop(id, slot);
  else if (!moved && Math.hypot(x - startX, y - startY) <= 5) input.selected = input.selected === id ? null : id;
  else input.selected = null;
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  playfield.addEventListener(name, event => {
    if (input.drag?.pointer === event.pointerId) clearInput();
  });
}

function drop(id, slot) {
  if (sendAction({ type: 'place', piece: id, slot })) input.selected = null;
}

playfield.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const horizontal = { ArrowLeft: -1, ArrowRight: 1 };
  if (![...Object.keys(horizontal), 'ArrowUp', 'ArrowDown', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  const onBoard = input.selected !== null;
  const area = onBoard ? 'board' : 'tray';
  const options = onBoard ? renderer.slots.map((_, id) => id) : game.tray.map((_, id) => id).filter(id => !game.placed.has(game.tray[id]));
  if (input.focus?.area !== area) input.focus = { area, index: options[0] };
  if (!options.includes(input.focus.index)) input.focus.index = options[0];
  if (event.key === 'Enter' || event.key === ' ') {
    audio.unlock();
    if (onBoard) drop(input.selected, input.focus.index);
    else input.selected = game.tray[input.focus.index];
    if (game.phase === 'playing' && input.selected !== null && !onBoard) input.focus = { area: 'board', index: 0 };
  } else {
    const rects = onBoard ? renderer.slots : renderer.tiles;
    const rect = rects[input.focus.index];
    const direction = horizontal[event.key] ?? (event.key === 'ArrowUp' ? -1 : 1);
    const isHorizontal = event.key in horizontal;
    const candidate = options.filter(id => {
      const item = rects[id];
      return isHorizontal ? item.y === rect.y && (item.x - rect.x) * direction > 0
        : (item.y - rect.y) * direction > 0;
    }).sort((a, b) => {
      const distance = item => isHorizontal ? Math.abs(item.x - rect.x) : Math.abs(item.y - rect.y) * 10 + Math.abs(item.x - rect.x);
      return distance(rects[a]) - distance(rects[b]);
    })[0];
    input.focus.index = candidate ?? input.focus.index;
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (input.selected !== null || input.drag) clearInput();
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const target = event.shiftKey ? buttons.at(-1) : buttons[0];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge || !overlay.contains(document.activeElement)) {
      event.preventDefault();
      target.focus();
    }
  }
});

function consumeEvents() {
  for (const event of game.events.splice(0)) {
    audio.cue(event.type, event.combo);
    renderer.emit(event);
    if (event.type === 'match') elements.live.textContent = game.placed.size + ' of ' + game.total + ' pieces in place';
    if (event.type === 'miss') elements.live.textContent = 'Try another slot';
    if (event.type === 'win' || event.type === 'loss') {
      clearInput();
      syncView(true);
    }
  }
  updateHud();
}

function frame(now) {
  const dt = Math.min(MAX_DT, Math.max(0, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  if (!hiddenAt) {
    game.step(dt);
    if (game.events.length) consumeEvents();
    else if (game.phase === 'playing') updateHud();
    renderer.draw(game, input, dt);
  }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  hiddenAt = document.hidden;
  previousFrame = undefined;
  if (hiddenAt) clearInput();
  renderer.setPlayback(game.level.reel, hiddenAt || game.phase === 'paused');
});
resize();
syncView();
requestAnimationFrame(frame);
bootstrapGameSdk('video-jigsaw');
