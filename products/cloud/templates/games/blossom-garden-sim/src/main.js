import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BED, FLOWERS, LEVELS, VIEW, plotPosition } from './config.js';
import { advance, createGame, play, prepare, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const garden = byId('garden');
const stage = byId('stage');
const result = byId('result');
const playUi = byId('play-ui');
const playButton = byId('play');
const primary = byId('result-primary');
const pickButton = byId('pick');
const game = createGame();
const audio = createAudio();
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));
const STORAGE_SLOT = 'blossom-garden-sim-progress-v2';
const defaultHint = 'Tap soil to plant. Water twice to bloom. Merge matching neighbors.';
let completed = [];
let muted = false;
let focus = 0;
let keyboard = false;
let hint = defaultHint;
let primaryAction = 'resume';

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (Array.isArray(saved)) completed = [...new Set(saved.filter(index => Number.isInteger(index) && LEVELS[index]))];
} catch {
  // Embedded previews can disable storage.
}

function rememberStage() {
  if (completed.includes(game.levelIndex)) return;
  completed.push(game.levelIndex);
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(completed)); } catch {
    // Progress remains available for the current session.
  }
}

function updateHud() {
  const { phase, levelIndex, bouquets, bestTier, moves, score, selection } = game;
  const level = LEVELS[levelIndex];
  const modal = phase !== 'ready' && phase !== 'playing';
  garden.dataset.phase = phase;
  byId('title-screen').hidden = phase !== 'ready';
  playUi.hidden = phase === 'ready';
  playUi.inert = modal;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  result.hidden = !modal;
  stage.value = levelIndex;
  byId('previous').disabled = levelIndex === 0;
  byId('following').disabled = levelIndex === LEVELS.length - 1;
  byId('stage-progress').textContent = `${completed.length} / ${LEVELS.length} gardens complete`;
  byId('stage-number').textContent = `Garden ${String(levelIndex + 1).padStart(2, '0')} / ${LEVELS.length}`;
  byId('stage-name').textContent = level.name;
  byId('bouquets').textContent = `${bouquets} / ${level.bouquets}`;
  byId('bouquets').dataset.met = bouquets >= level.bouquets;
  byId('rare-name').textContent = FLOWERS[level.rare - 1].name;
  byId('rare').textContent = bestTier >= level.rare ? '1 / 1' : '0 / 1';
  byId('rare').dataset.met = bestTier >= level.rare;
  byId('turns').textContent = level.turns - moves;
  byId('score').textContent = `${score.toLocaleString()} pts`;
  byId('hint').textContent = hint;
  pickButton.disabled = selection < 0;
  pickButton.textContent = selection < 0 ? 'Select a bloom to harvest' : `Harvest ${FLOWERS[game.board[selection].tier - 1].name}`;
  if (!modal) return;
  const final = levelIndex === LEVELS.length - 1;
  const message = {
    paused: ['Garden on hold', 'Take a breath', 'Your flowers will be here when you return.', 'Continue', 'resume'],
    win: [final ? 'Final garden complete' : 'Garden complete', 'In full bloom',
      `${bouquets} bouquets picked · ${score.toLocaleString()} points`, final ? 'Choose a garden' : 'Next garden', final ? 'title' : 'next_level'],
    loss: ['Out of turns', 'Try another season',
      `${bouquets} of ${level.bouquets} bouquets picked. ${bestTier < level.rare ? `Merge neighbors to grow a ${FLOWERS[level.rare - 1].name}.` : 'Pick more blooms to fill the order.'}`,
      'Try again', 'restart'],
  }[phase];
  [byId('result-label').textContent, byId('result-title').textContent, byId('result-detail').textContent,
    primary.textContent, primaryAction] = message;
  byId('retry').hidden = phase === 'loss';
  byId('gardens').hidden = phase === 'win' && final;
}

function reset(index, phase) {
  if (!prepare(game, index, phase)) return false;
  keyboard = false;
  focus = 0;
  hint = defaultHint;
  renderer.clear();
  if (phase === 'playing') audio.play('start');
  return true;
}

function showEvent(event) {
  const { type, tier, growth } = event;
  const name = FLOWERS[tier - 1]?.name;
  const messages = {
    blocked: 'A stone fills this plot. Tend another bed.',
    plant: 'Seed planted. Tap it again to water.',
    water: growth === 2 ? `${name} is ready to merge or pick.` : 'The bud is growing. Water it once more.',
    select: tier === FLOWERS.length ? `${name} is ready to harvest. Tap it again to pick.`
      : `${name} selected. Tap a matching neighbor to merge, or tap it again to pick.`,
    merge: tier >= LEVELS[game.levelIndex].rare ? `${name} is ready to harvest for your order.`
      : `${name} selected. Merge again or harvest this bloom.`,
    harvest: `${name} picked.${event.combo > 1 ? ` Harvest streak ×${event.combo}.` : ''}`,
  };
  hint = messages[type];
  renderer.emit(event);
  audio.play(type, tier);
  if (game.phase === 'win') rememberStage();
  if (game.phase === 'win' || game.phase === 'loss') audio.play(game.phase);
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  const oldPhase = game.phase;
  let accepted = false;
  switch (type) {
    case 'start':
    case 'restart':
      accepted = reset(input.levelIndex ?? game.levelIndex, 'playing');
      break;
    case 'title':
      accepted = reset(game.levelIndex, 'ready');
      break;
    case 'select_level':
      if (game.phase === 'ready') accepted = reset(input.index, 'ready');
      break;
    case 'next_level':
      if (game.phase === 'win') accepted = reset(game.levelIndex + 1, 'playing');
      break;
    case 'pause':
      if (game.phase === 'playing') {
        game.phase = 'paused';
        accepted = true;
      }
      break;
    case 'resume':
      if (game.phase === 'paused') {
        game.phase = 'playing';
        accepted = true;
      }
      break;
    case 'mute':
      muted = typeof input.muted === 'boolean' ? input.muted : !muted;
      audio.setMuted(muted);
      byId('sound').setAttribute('aria-pressed', String(muted));
      byId('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
      accepted = true;
      break;
    case 'tap':
    case 'plant':
    case 'water':
    case 'merge':
    case 'harvest': {
      const event = play(game, type, input.to ?? input.index ?? (type === 'harvest' ? game.selection : focus), input.from);
      if (event) showEvent(event);
      accepted = Boolean(event && event.type !== 'blocked');
      break;
    }
    default:
      return false;
  }
  updateHud();
  if (oldPhase !== game.phase) {
    if (game.phase === 'ready') playButton.focus({ preventScroll: true });
    else if (game.phase === 'playing') canvas.focus({ preventScroll: true });
    else primary.focus({ preventScroll: true });
  }
  return accepted;
}

window.__omGame = {
  getState() {
    const { phase } = game;
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, levelIndex, tick, moves, bouquets, bestTier, combo, elapsed } = game;
    return { score, level: levelIndex + 1, tick, moves, movesLeft: LEVELS[levelIndex].turns - moves, bouquets, bestTier, combo, elapsed };
  },
  sendAction,
  runSelfTests,
};

function activate(action) {
  audio.unlock();
  return sendAction(action);
}

LEVELS.forEach(({ name }, index) => stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index)));
stage.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(stage.value) }));
byId('previous').addEventListener('click', () => sendAction({ type: 'select_level', index: game.levelIndex - 1 }));
byId('following').addEventListener('click', () => sendAction({ type: 'select_level', index: game.levelIndex + 1 }));
playButton.addEventListener('click', () => activate('start'));
pickButton.addEventListener('click', () => {
  activate('harvest');
  if (game.phase === 'playing') canvas.focus({ preventScroll: true });
});
byId('pause').addEventListener('click', () => activate('pause'));
byId('sound').addEventListener('click', () => sendAction('mute'));
byId('retry').addEventListener('click', () => activate('restart'));
byId('gardens').addEventListener('click', () => sendAction('title'));
primary.addEventListener('click', () => activate(primaryAction));

canvas.addEventListener('click', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * VIEW.width / rect.width;
  const y = (event.clientY - rect.top) * VIEW.height / rect.height;
  const index = game.board.findIndex((_, i) => {
    const plot = plotPosition(i);
    return x >= plot.x && x <= plot.x + BED.size && y >= plot.y && y <= plot.y + BED.size;
  });
  if (index < 0) return;
  keyboard = false;
  focus = index;
  activate({ type: 'tap', index });
});

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const { columns, rows } = BED;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  if (direction) {
    event.preventDefault();
    keyboard = true;
    const col = (focus % columns + direction[0] + columns) % columns;
    const row = (Math.floor(focus / columns) + direction[1] + rows) % rows;
    focus = row * columns + col;
    const item = game.board[focus];
    const description = !item ? 'empty soil' : item.stone ? 'stone' :
      `${FLOWERS[item.tier - 1].name}, ${['seed', 'bud', 'ready to pick'][item.growth]}`;
    hint = `Row ${row + 1}, bed ${col + 1} · ${description}.`;
    updateHud();
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    keyboard = true;
    activate({ type: 'tap', index: focus });
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key !== 'Tab' || result.hidden) return;
  const buttons = [...result.querySelectorAll('button:not([hidden])')];
  const target = event.shiftKey ? buttons.at(-1) : buttons[0];
  if (document.activeElement === (event.shiftKey ? buttons[0] : buttons.at(-1))) {
    event.preventDefault();
    target.focus();
  }
});

function resize() {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
}
new ResizeObserver(resize).observe(garden);
resize();
reset(0, 'ready');
updateHud();

let previous = null;
let time = 0;
function frame(now) {
  const dt = previous === null ? 0 : Math.min(VIEW.maxDelta, Math.max(0, (now - previous) / 1000));
  previous = now;
  time += dt;
  advance(game, dt);
  const showFocus = game.phase === 'playing' && document.activeElement === canvas &&
    (keyboard || canvas.matches(':focus-visible'));
  renderer.draw(game, time, dt, showFocus ? focus : -1);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('blossom-garden-sim');
