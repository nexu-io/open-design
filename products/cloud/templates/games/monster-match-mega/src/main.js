import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, MODES, MONSTERS, RULES } from './config.js';
import { ArcadeGame, runSelfTests } from './game.js';
import { ArcadeRenderer } from './renderer.js';
import { MonsterAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = byId('arcade');
const canvas = byId('scene');
const lobby = byId('lobby');
const playfield = byId('playfield');
const overlay = byId('overlay');
const playButton = byId('play');
const resultButton = byId('result-action');
const soundButton = byId('sound');
const modeOptions = byId('mode-options');
const stageOptions = byId('stage-options');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const game = new ArcadeGame();
const audio = new MonsterAudio();
const renderer = new ArcadeRenderer(canvas, byId('board-slot'), byId('mascots'), motion.matches);
const STORAGE_SLOT = 'monster-pop-arcade.v2';
const number = new Intl.NumberFormat('en');
const modeButtons = new Map();
const stageButtons = new Map();
let resultDelay = 0;
let previous = 0;
let pointer = null;
let cursor = null;
let lastHud = '';
let lastPhase = '';

let saved = {};
try {
  saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
} catch {}
const records = saved.records && typeof saved.records === 'object' ? saved.records : {};
audio.setMuted(saved.muted === true);

function persist() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ records, muted: audio.muted }));
  } catch {}
}

function actionCell(value) {
  return Number.isInteger(value?.x) && Number.isInteger(value?.y) ? { x: value.x, y: value.y } : null;
}

function load(index, phase) {
  if (!game.load(index, phase)) return false;
  renderer.reset();
  resultDelay = 0;
  cursor = pointer = null;
  canvas.setAttribute('aria-label', 'Monster puzzle board');
  lastHud = lastPhase = '';
  if (phase === 'playing') audio.play({ type: 'start' });
  sync();
  if (phase === 'playing') canvas.focus({ preventScroll: true });
  return true;
}

function hint() {
  if (game.phase !== 'playing' || game.pending || !game.hint) return false;
  renderer.showHint(game.hint);
  return true;
}

function finishEvents() {
  for (const event of game.events.splice(0)) {
    renderer.consume(event);
    audio.play(event);
    if (event.type !== 'win' && event.type !== 'loss') continue;
    const record = records[game.index];
    records[game.index] = {
      score: Math.max(record?.score || 0, game.score),
      cleared: Boolean(record?.cleared || event.type === 'win'),
    };
    persist();
    resultDelay = motion.matches ? 0 : .42;
  }
}

function dispatch(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action) return false;
  const { type, level } = action;
  switch (type) {
    case 'start':
      return (level == null || Number.isInteger(level)) && load(level == null ? game.index : level - 1, 'playing');
    case 'restart':
      return load(game.index, 'playing');
    case 'pause':
    case 'resume': {
      const required = type === 'pause' ? 'playing' : 'paused';
      if (game.phase !== required) return false;
      game.phase = type === 'pause' ? 'paused' : 'playing';
      cursor = pointer = null;
      sync();
      if (type === 'resume') canvas.focus({ preventScroll: true });
      return true;
    }
    case 'next_level':
      return game.phase === 'win' && load(game.index + 1 < LEVELS.length ? game.index + 1 : 0, game.index + 1 < LEVELS.length ? 'playing' : 'ready');
    case 'lobby':
      return load(game.index, 'ready');
    case 'select_level':
      return game.phase === 'ready' && Number.isInteger(level) && load(level - 1, 'ready');
    case 'hint':
      return hint();
    case 'tap':
    case 'select':
    case 'pop':
    case 'swipe':
    case 'swap':
    case 'connect': {
      const paired = type === 'swipe' || type === 'swap' || type === 'connect';
      const from = actionCell(action.from ?? action);
      const to = actionCell(action.to);
      if (!from || (paired && !to)) return false;
      const applied = game.input(from, to);
      finishEvents();
      sync();
      return applied;
    }
    default:
      return false;
  }
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, tick: game.tick, moves: game.moves,
    progress: game.progress, goal: game.stage.goal, combo: game.activeCombo, bestCombo: game.bestCombo,
  }),
  sendAction: dispatch,
  runSelfTests,
};

function choice(label, parent) {
  const button = document.createElement('button');
  button.className = 'choice';
  button.type = 'button';
  button.setAttribute('aria-label', label);
  parent.append(button);
  return button;
}

for (const [mode, data] of Object.entries(MODES)) {
  const button = choice(data.name, modeOptions);
  button.style.setProperty('--accent', data.accent);
  const glyph = document.createElement('i');
  glyph.className = 'mode-glyph ' + mode;
  glyph.setAttribute('aria-hidden', 'true');
  button.append(glyph, data.name);
  button.addEventListener('click', () => {
    if (game.stage.mode !== mode) load(LEVELS.findIndex(stage => stage.mode === mode), 'ready');
  });
  modeButtons.set(mode, button);
}

for (const [index, stage] of LEVELS.entries()) {
  const button = choice(stage.name, stageOptions);
  const label = document.createElement('span');
  label.textContent = 'STAGE';
  const clear = document.createElement('i');
  clear.className = 'cleared';
  clear.setAttribute('aria-hidden', 'true');
  button.append(label, String(index + 1).padStart(2, '0'), clear);
  button.addEventListener('click', () => dispatch({ type: 'select_level', level: index + 1 }));
  stageButtons.set(index, { button, clear });
}

function lobbyState() {
  for (const [mode, button] of modeButtons) button.setAttribute('aria-pressed', mode === game.stage.mode);
  for (const [index, { button, clear }] of stageButtons) {
    button.hidden = LEVELS[index].mode !== game.stage.mode;
    button.setAttribute('aria-pressed', game.index === index);
    const cleared = records[index]?.cleared === true;
    clear.hidden = !cleared;
    button.setAttribute('aria-label', 'Stage ' + (index + 1) + ', ' + LEVELS[index].name + (cleared ? ', cleared' : ''));
  }
  const record = records[game.index];
  byId('personal-best').textContent = record?.score ? 'BEST ' + number.format(record.score) : '';
  byId('stage-name').textContent = game.stage.name;
  byId('stage-goal').textContent = game.stage.goal + ' ' + MODES[game.stage.mode].unit.toLowerCase() + ' · ' + game.stage.moves + ' moves';
}

function resultState() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  byId('result-label').textContent = paused ? 'TAKE A BREATHER' : won ? 'STAGE CLEARED' : 'ROUND OVER';
  byId('result-title').textContent = paused ? 'Paused' : won ? 'Monster magic!' : 'So close!';
  byId('result-detail').textContent = paused ? game.stage.name : won ? game.stage.name : game.reason + ' · ' + game.progress + ' of ' + game.stage.goal + ' ' + MODES[game.stage.mode].unit.toLowerCase();
  byId('result-stats').hidden = paused;
  byId('result-score').textContent = number.format(game.score);
  byId('result-combo').textContent = '×' + game.bestCombo;
  resultButton.textContent = paused ? 'RESUME' : won ? (game.index === LEVELS.length - 1 ? 'MODE SELECT' : 'NEXT STAGE') : 'TRY AGAIN';
  byId('retry').hidden = game.phase === 'loss';
}

function sync() {
  const phase = game.phase;
  const ready = phase === 'ready';
  const dialog = phase === 'paused' || ((phase === 'win' || phase === 'loss') && resultDelay <= 0);
  if (lastPhase !== phase) {
    lastPhase = phase;
    const mode = MODES[game.stage.mode];
    cabinet.style.setProperty('--accent', mode.accent);
    lobby.hidden = !ready;
    playfield.hidden = ready;
    canvas.tabIndex = phase === 'playing' ? 0 : -1;
    if (ready) lobbyState();
    else {
      byId('mode-label').textContent = mode.label + '  /  STAGE ' + String(game.index + 1).padStart(2, '0');
      byId('level-name').textContent = game.stage.name;
      byId('goal-label').textContent = mode.unit;
      byId('board-help').textContent = mode.help;
      byId('goal-track').setAttribute('aria-valuemax', game.stage.goal);
    }
    renderer.resize(game);
  }
  if (overlay.hidden === dialog) {
    overlay.hidden = !dialog;
    playfield.inert = dialog;
    if (dialog) {
      resultState();
      resultButton.focus({ preventScroll: true });
    }
  }
  if (ready) return;
  const key = [game.score, game.moves, game.progress, game.activeCombo].join(',');
  if (lastHud === key) return;
  lastHud = key;
  const progress = Math.min(game.progress, game.stage.goal);
  byId('score').textContent = number.format(game.score);
  byId('moves').textContent = game.moves;
  byId('moves').classList.toggle('danger', game.moves <= 3);
  byId('goal-value').textContent = progress + ' / ' + game.stage.goal;
  byId('goal-fill').style.width = progress / game.stage.goal * 100 + '%';
  byId('goal-track').setAttribute('aria-valuenow', progress);
  byId('combo').textContent = '×' + Math.max(1, game.activeCombo);
}

function soundLabel() {
  soundButton.setAttribute('aria-pressed', audio.muted);
  soundButton.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function activate(event, action) {
  if (event.isTrusted) audio.unlock();
  return dispatch(action);
}

playButton.addEventListener('click', event => activate(event, 'start'));
byId('pause').addEventListener('click', event => activate(event, 'pause'));
byId('hint').addEventListener('click', event => activate(event, 'hint'));
byId('retry').addEventListener('click', event => activate(event, 'restart'));
byId('lobby-button').addEventListener('click', event => {
  activate(event, 'lobby');
  playButton.focus({ preventScroll: true });
});
resultButton.addEventListener('click', event => {
  activate(event, game.phase === 'paused' ? 'resume' : game.phase === 'win' ? 'next_level' : 'restart');
  if (game.phase === 'ready') playButton.focus({ preventScroll: true });
});
soundButton.addEventListener('click', event => {
  audio.setMuted(!audio.muted);
  if (event.isTrusted) audio.unlock();
  soundLabel();
  persist();
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  const from = renderer.cellAt(event.clientX, event.clientY);
  if (!from) return;
  if (event.isTrusted) audio.unlock();
  cursor = null;
  pointer = { id: event.pointerId, from, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { from, x, y } = pointer;
  pointer = null;
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  if (game.stage.mode === 'pop' || Math.hypot(dx, dy) < renderer.layout.size * .27) {
    dispatch({ type: 'tap', ...from });
    return;
  }
  const to = game.stage.mode === 'classic'
    ? { x: from.x + (Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0), y: from.y + (Math.abs(dx) < Math.abs(dy) ? Math.sign(dy) : 0) }
    : renderer.cellAt(event.clientX, event.clientY);
  if (to) dispatch({ type: 'swipe', from, to });
});
function cancelPointer(event) {
  if (pointer?.id === event.pointerId) pointer = null;
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const step = directions[event.key];
  if (!step && ![' ', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  if (event.isTrusted) audio.unlock();
  cursor ??= { x: 0, y: 0 };
  if (!step) {
    dispatch({ type: 'tap', ...cursor });
    return;
  }
  cursor = {
    x: Math.max(0, Math.min(game.board[0].length - 1, cursor.x + step[0])),
    y: Math.max(0, Math.min(game.board.length - 1, cursor.y + step[1])),
  };
  const tile = game.board[cursor.y][cursor.x];
  canvas.setAttribute('aria-label', 'Monster puzzle board. Row ' + (cursor.y + 1) + ', column ' + (cursor.x + 1) + ', ' + (tile ? MONSTERS[tile.color].name : 'empty'));
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    dispatch(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  previous = 0;
  if (document.hidden) dispatch('pause');
});
window.addEventListener('blur', () => dispatch('pause'));
motion.addEventListener('change', () => { renderer.reduced = motion.matches; });
new ResizeObserver(() => renderer.resize(game)).observe(cabinet);
window.addEventListener('resize', () => renderer.resize(game));

function frame(now) {
  const dt = previous ? Math.min(RULES.frameLimit, Math.max(0, (now - previous) / 1000)) : 0;
  previous = now;
  if (game.phase === 'playing' && !document.hidden) game.update(dt);
  resultDelay = Math.max(0, resultDelay - dt);
  finishEvents();
  sync();
  renderer.draw(game, dt, game.phase === 'playing' ? cursor : null);
  requestAnimationFrame(frame);
}

soundLabel();
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('monster-match-mega');
