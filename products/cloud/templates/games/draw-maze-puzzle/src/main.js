import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { COLORS, LEVELS, RULES } from './config.js';
import { Maze, runSelfTests, traceCells } from './game.js';
import { Renderer } from './renderer.js';
import { LanternAudio } from './audio.js';

const STORAGE_SLOT = 'draw-maze-puzzle-v2';
const get = selector => document.querySelector(selector);
const root = get('#game');
const canvas = get('#scene');
const board = get('#board');
const picker = get('#picker');
const status = get('#status');
const modeButtons = { calm: get('#calm'), rush: get('#rush') };
const audioButtons = [get('#title-sound'), get('#play-sound')];

function loadPreferences() {
  try {
    return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
  } catch {
    return {};
  }
}

const saved = loadPreferences();
const progress = {
  mode: saved.mode === 'rush' ? 'rush' : 'calm',
  muted: saved.muted === true,
  index: Number.isInteger(saved.index) && LEVELS[saved.index] ? saved.index : 0,
  cleared: {
    calm: Array.isArray(saved.cleared?.calm) ? saved.cleared.calm : [],
    rush: Array.isArray(saved.cleared?.rush) ? saved.cleared.rush : [],
  },
};
const game = new Maze();
const audio = new LanternAudio(progress.muted);
const renderer = new Renderer(canvas, board);
let pointer = null;
let pickerIndex = progress.index;
let pickerMode = progress.mode;
let banner = '';
let bannerUntil = 0;
let hudSnapshot = '';
let dotPattern = '';

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress));
  } catch {
    // The current session still works when storage is unavailable.
  }
}

function clearPointer() {
  const id = pointer?.id;
  pointer = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function resetEffects() {
  renderer.resetEffects();
  banner = '';
  bannerUntil = 0;
}

function start(index = progress.index, mode = progress.mode) {
  if (!game.start(index)) return false;
  clearPointer();
  game.mode = mode;
  progress.index = index;
  progress.mode = mode;
  save();
  resetEffects();
  syncPhase();
  return true;
}

function title() {
  clearPointer();
  game.cancel();
  game.phase = 'ready';
  game.load(progress.index);
  resetEffects();
  syncPhase();
}

function pause() {
  if (game.phase !== 'playing') return false;
  clearPointer();
  game.cancel();
  game.phase = 'paused';
  syncPhase();
  return true;
}

function resume() {
  if (game.phase !== 'paused') return false;
  game.phase = 'playing';
  syncPhase();
  return true;
}

function next() {
  if (game.phase !== 'win' || game.index >= LEVELS.length - 1) return false;
  return start(game.index + 1, game.mode);
}

function digits(value) {
  return String(value).padStart(2, '0');
}

function updateSound() {
  for (const button of audioButtons) {
    button.setAttribute('aria-pressed', String(progress.muted));
    button.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
  }
}
for (const button of audioButtons) {
  button.addEventListener('click', () => {
    progress.muted = !progress.muted;
    audio.setMuted(progress.muted);
    save();
    updateSound();
  });
}

function updateHud(now) {
  const linked = game.routes.filter(Boolean).length;
  const seconds = Math.ceil(game.remaining);
  const timed = game.mode === 'rush';
  const instruction = now < bannerUntil ? banner : 'Drag each lantern to its matching portal.';
  const pattern = game.routes.map(route => Number(Boolean(route))).join('');
  const snapshot = [pattern, game.index, game.score, timed ? seconds : '', instruction].join('|');
  if (snapshot === hudSnapshot) return;
  hudSnapshot = snapshot;
  get('#links').textContent = `${linked} / ${game.routes.length}`;
  get('#score').textContent = game.score.toLocaleString('en-US');
  get('#timer-label').textContent = timed ? 'TIME' : 'MODE';
  get('#timer').textContent = timed ? `${Math.floor(seconds / 60)}:${digits(seconds % 60)}` : 'Chill';
  get('#timer').dataset.urgent = String(timed && seconds <= 10);
  get('#instruction').textContent = instruction;
  if (dotPattern === pattern) return;
  dotPattern = pattern;
  const dots = game.routes.map((route, i) => {
    const dot = document.createElement('span');
    dot.className = route ? 'link-dot done' : 'link-dot';
    dot.style.setProperty('--tint', COLORS[i].mid);
    return dot;
  });
  get('#pair-progress').replaceChildren(...dots);
}

function syncPhase() {
  const phase = game.phase;
  const ready = phase === 'ready';
  root.dataset.phase = phase;
  get('.masthead').hidden = !ready;
  get('.progress').hidden = ready;
  get('#title-panel').hidden = !ready;
  get('#play-panel').hidden = ready;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  get('#choose').firstChild.nodeValue = `Stage ${digits(progress.index + 1)} · ${progress.mode === 'rush' ? 'Rush' : 'Chill'} `;
  get('#stage-label').textContent = `Stage ${digits(game.index + 1)} / ${LEVELS.length}`;
  get('#stage-name').textContent = game.level.name;
  if (picker.open) picker.close();
  if (ready || phase === 'playing') {
    if (status.open) status.close();
    if (phase === 'playing') canvas.focus({ preventScroll: true });
  } else {
    const final = game.index === LEVELS.length - 1;
    const labels = {
      paused: ['Paused', 'Your linked trails are saved for this round.', 'Resume'],
      win: [final ? 'Maze mastered' : 'Stage clear', `${game.score.toLocaleString('en-US')} points · All lanterns home`, final ? 'Main menu' : 'Next stage'],
      loss: ['Time’s up', 'Give the lanterns another run.', 'Try again'],
    }[phase];
    get('#status-title').textContent = labels[0];
    get('#status-detail').textContent = labels[1];
    get('#status-main').textContent = labels[2];
    get('#restart').hidden = phase === 'loss';
    get('#home').hidden = phase === 'win' && final;
    if (!status.open) status.showModal();
  }
  updateHud(performance.now());
}

function refreshPicker() {
  for (const [mode, button] of Object.entries(modeButtons)) {
    button.setAttribute('aria-pressed', String(pickerMode === mode));
  }
  get('#mode-description').textContent = pickerMode === 'rush'
    ? 'Link every pair before the clock runs out.'
    : 'Take your time on every board.';
  get('#confirm-stage').textContent = `Play · ${LEVELS[pickerIndex].name}`;
  [...get('#stages').children].forEach((button, index) => {
    button.setAttribute('aria-pressed', String(index === pickerIndex));
    button.classList.toggle('cleared', progress.cleared[pickerMode].includes(index));
  });
}

LEVELS.forEach(({ name }, index) => {
  const button = document.createElement('button');
  button.textContent = digits(index + 1);
  button.setAttribute('aria-label', `Stage ${index + 1}, ${name}`);
  button.addEventListener('click', () => {
    pickerIndex = index;
    refreshPicker();
  });
  get('#stages').append(button);
});
for (const [mode, button] of Object.entries(modeButtons)) {
  button.addEventListener('click', () => {
    pickerMode = mode;
    refreshPicker();
  });
}
get('#play').addEventListener('click', () => { audio.unlock(); start(); });
get('#choose').addEventListener('click', () => {
  pickerMode = progress.mode;
  pickerIndex = progress.index;
  refreshPicker();
  picker.showModal();
});
get('#close-picker').addEventListener('click', () => picker.close());
get('#confirm-stage').addEventListener('click', () => { audio.unlock(); start(pickerIndex, pickerMode); });
get('#pause').addEventListener('click', pause);
get('#restart').addEventListener('click', () => start(game.index, game.mode));
get('#home').addEventListener('click', title);
get('#status-main').addEventListener('click', () => {
  if (game.phase === 'paused') resume();
  else if (game.phase === 'loss') start(game.index, game.mode);
  else if (!next()) title();
});
status.addEventListener('cancel', event => {
  event.preventDefault();
  resume();
});

function gridPosition(event) {
  const rect = board.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * game.level.size,
    y: (event.clientY - rect.top) / rect.height * game.level.size,
  };
}

function tileAt(point) {
  const { size } = game.level;
  if (point.x < 0 || point.y < 0 || point.x >= size || point.y >= size) return null;
  return Math.floor(point.y) * size + Math.floor(point.x);
}

function movement(event) {
  if (!pointer || !game.active) return;
  const point = gridPosition(event);
  const tile = tileAt(point);
  if (tile === null) {
    pointer.last = null;
    return;
  }

  const head = game.active.path.at(-1);
  const from = pointer.last;
  if (from && tileAt(from) === head) {
    for (const crossed of traceCells(from, point, game.level.size)) {
      if (!game.move(crossed) || !game.active) break;
    }
  } else if (tile === head) game.move(tile);
  pointer.last = point;
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer || game.phase !== 'playing') return;
  const point = gridPosition(event);
  if (!game.begin(tileAt(point))) return;
  audio.unlock();
  pointer = { id: event.pointerId, last: point };
  canvas.setPointerCapture(event.pointerId);
  event.preventDefault();
});

canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const samples = event.getCoalescedEvents?.() ?? [];
  for (const sample of samples) movement(sample);
  movement(event);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  movement(event);
  game.cancel();
  clearPointer();
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (pointer?.id !== event.pointerId) return;
    game.cancel();
    clearPointer();
  });
}

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (pointer || game.phase !== 'playing') return;
  if (event.code === 'Escape') {
    if (game.active) game.cancel();
    else pause();
    return;
  }
  if (/^[1-5]$/.test(event.key)) {
    const pair = game.level.pairs[Number(event.key) - 1];
    if (!pair) return;
    audio.unlock();
    game.cancel();
    game.begin(pair.start);
  } else if (arrows[event.key] && game.active) {
    event.preventDefault();
    const size = game.level.size;
    const head = game.active.path.at(-1);
    const [dx, dy] = arrows[event.key];
    const x = head % size + dx;
    const y = Math.floor(head / size) + dy;
    if (x >= 0 && x < size && y >= 0 && y < size) game.move(y * size + x);
  }
});

function sendAction(action) {
  const { type, tile, level, mode } = typeof action === 'string' ? { type: action } : action ?? {};
  switch (type) {
    case 'start': return start(level === undefined ? progress.index : level - 1, mode === 'rush' || mode === 'calm' ? mode : progress.mode);
    case 'restart': return start(game.index, game.mode);
    case 'pause': return pause();
    case 'resume': return resume();
    case 'next_level': return next();
    case 'begin_path': return game.begin(tile);
    case 'extend_path': return game.move(tile);
    case 'cancel_path': game.cancel(); clearPointer(); return true;
    default: return false;
  }
}

window.__omGame = {
  getState() {
    const tile = game.position;
    const size = game.level.size;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: tile === null ? 0 : tile % size, z: tile === null ? 0 : Math.floor(tile / size) } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick,
      links: game.routes.filter(Boolean).length, totalLinks: game.routes.length,
      chain: game.chain, misses: game.misses, elapsed: game.elapsed,
      timeLeft: game.mode === 'rush' ? game.remaining : 0,
    };
  },
  sendAction,
  runSelfTests,
};

function consumeEvents(now) {
  for (const event of game.events.splice(0)) {
    audio.play(event);
    renderer.event(event, game.level.size);
    if (event.type === 'bump') {
      banner = 'Trail blocked. Pull back and try another way.';
      bannerUntil = now + 1700;
    } else if (event.type === 'link') {
      banner = `${COLORS[event.pair].name} lantern linked!`;
      bannerUntil = now + 1300;
    } else if (event.type === 'win' || event.type === 'loss') {
      clearPointer();
      if (event.type === 'win' && !progress.cleared[game.mode].includes(game.index)) {
        progress.cleared[game.mode].push(game.index);
        save();
      }
    }
  }
}

let previousFrame = null;
function frame(now) {
  const dt = previousFrame === null ? 0 : Math.min((now - previousFrame) / 1000, RULES.maxFrameSeconds);
  previousFrame = now;
  game.step(dt);
  consumeEvents(now);
  if (root.dataset.phase !== game.phase) syncPhase();
  updateHud(now);
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

canvas.setAttribute('aria-label', 'Maze board. Press 1 to 5 to select a lantern, then use arrow keys to draw.');
new ResizeObserver(() => renderer.resize()).observe(root);
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden) pause();
});

updateSound();
title();
requestAnimationFrame(frame);
bootstrapGameSdk('draw-maze-puzzle');
