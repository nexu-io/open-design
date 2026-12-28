import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DIRECTIONS, LEVELS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = new Game();
const byId = id => document.getElementById(id);
const shell = document.querySelector('.game-shell');
const canvas = byId('world');
const select = byId('stage-select');
const renderer = createRenderer(canvas, byId('board-area'));
const audio = createAudio();
const ids = ['intro', 'hud', 'title-panel', 'controls', 'pause-panel', 'win-panel',
  'stage-index', 'stage-name', 'placed', 'moves', 'score', 'win-title', 'win-summary', 'next'];
const ui = Object.fromEntries(ids.map(id => [id, byId(id)]));
const mute = document.querySelector('[data-action="mute"]');
const undo = document.querySelector('[data-action="undo"]');
let save = {};
try {
  save = JSON.parse(sdkStorage.getItem(RULES.storageSlot)) ?? {};
} catch {
  // Storage can be disabled in an embedded player.
}
let muted = save.muted === true;
const best = LEVELS.map((_, index) => {
  const moves = save.best?.[index];
  return Number.isSafeInteger(moves) && moves > 0 ? moves : null;
});
const stages = LEVELS.map((_, index) => {
  const option = document.createElement('option');
  option.value = index;
  select.append(option);
  return option;
});

function persist() {
  try {
    sdkStorage.setItem(RULES.storageSlot, JSON.stringify({ muted, best }));
  } catch {
    // Stage progress still works for the current session.
  }
}

function paintStagePicker() {
  stages.forEach((option, index) => {
    const record = best[index] ? ` · Best ${best[index]}` : '';
    option.textContent = `${String(index + 1).padStart(2, '0')} / ${LEVELS[index].name}${record}`;
  });
}

function paint() {
  const title = game.phase === 'title';
  const won = game.phase === 'victory';
  const lastStage = game.level === LEVELS.length - 1;
  shell.dataset.phase = game.phase;
  ui.intro.hidden = !title;
  ui.hud.hidden = title;
  ui['title-panel'].hidden = !title;
  ui.controls.hidden = game.phase !== 'playing';
  ui['pause-panel'].hidden = game.phase !== 'paused';
  ui['win-panel'].hidden = !won;
  ui['stage-index'].textContent = `Stage ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  ui['stage-name'].textContent = LEVELS[game.level].name;
  ui.placed.textContent = `${game.placed}/${game.goals.size}`;
  ui.moves.textContent = game.moves;
  ui.score.textContent = game.score;
  undo.disabled = game.history.length === 0;
  if (undo.disabled && document.activeElement === undo) {
    document.querySelector('[data-action="up"]').focus({ preventScroll: true });
  }
  mute.textContent = muted ? 'Unmute' : 'Mute';
  mute.setAttribute('aria-pressed', String(muted));
  if (won) {
    ui['win-title'].textContent = best.every(Boolean) ? 'Warehouse cleared' : 'Stage cleared';
    ui['win-summary'].textContent = `${game.moves} ${game.moves === 1 ? 'move' : 'moves'} · ${game.score} points`;
    ui.next.hidden = lastStage;
  }
}

function focusPhase() {
  const action = { title: 'start', paused: 'resume', victory: game.level === LEVELS.length - 1 ? 'restart' : 'next_level' }[game.phase];
  if (action) {
    shell.querySelector(`section:not([hidden]) [data-action="${action}"]`)?.focus({ preventScroll: true });
  } else {
    canvas.focus({ preventScroll: true });
  }
}

function load(level, phase) {
  if (!game.load(level, phase)) return false;
  select.value = level;
  renderer.reset(game);
  paint();
  renderer.resize();
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const direction = type === 'move' ? action?.direction ?? action?.dir : type;
  if (Object.hasOwn(DIRECTIONS, direction)) {
    const event = game.move(direction);
    if (!event) return false;
    renderer.impact(event);
    if (!muted) audio.play(event.type, event.combo);
    if (game.phase === 'victory') {
      best[game.level] = Math.min(best[game.level] ?? Infinity, game.moves);
      persist();
      paintStagePicker();
      if (!muted) audio.play('victory');
    }
    if (event.type !== 'bump') paint();
    if (game.phase === 'victory') {
      renderer.resize();
      focusPhase();
    }
    return event.type !== 'bump';
  }
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      if (!load(action?.level === undefined ? +select.value : action.level - 1, 'playing')) return false;
      if (!muted) audio.play('start');
      break;
    case 'restart':
      load(game.level, 'playing');
      if (!muted) audio.play('start');
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      if (game.level + 1 === LEVELS.length) load(game.level, 'title');
      else {
        load(game.level + 1, 'playing');
        if (!muted) audio.play('start');
      }
      break;
    case 'title':
      load(game.level, 'title');
      break;
    case 'undo': {
      const wasVictory = game.phase === 'victory';
      if (!game.undo()) return false;
      if (!muted) audio.play('undo');
      renderer.reset(game);
      paint();
      if (!wasVictory) return true;
      break;
    }
    case 'mute':
      muted = !muted;
      persist();
      paint();
      return true;
    default:
      return false;
  }
  paint();
  renderer.resize();
  focusPhase();
  return true;
}

const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
window.__omGame = Object.freeze({
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player % game.width, z: Math.floor(game.player / game.width) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.level + 1, moves: game.moves, pushes: game.pushes,
      placed: game.placed, goals: game.goals.size, elapsed: game.elapsed, combo: game.combo, tick: game.tick };
  },
  sendAction,
  runSelfTests,
});

function input(action) {
  audio.unlock();
  return sendAction(action);
}

canvas.tabIndex = -1;
shell.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button && !button.disabled) input(button.dataset.action);
});
select.addEventListener('change', () => load(+select.value, 'title'));

const bindings = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  w: 'up', s: 'down', a: 'left', d: 'right', z: 'undo', r: 'restart',
};
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.target === select) return;
  if (event.key === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
    event.preventDefault();
    if (!event.repeat) input(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const action = bindings[event.key] ?? bindings[event.key.toLowerCase()];
  if (typeof action !== 'string' || game.phase !== 'playing') return;
  event.preventDefault();
  if (event.repeat && (action === 'restart' || action === 'undo')) return;
  input(action);
});

let swipe;
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (swipe?.id !== event.pointerId) return;
  const x = event.clientX - swipe.x;
  const y = event.clientY - swipe.y;
  swipe = undefined;
  if (Math.max(Math.abs(x), Math.abs(y)) < RULES.swipeDistance) return;
  input(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up'));
});
canvas.addEventListener('lostpointercapture', () => { swipe = undefined; });

let previous;
document.addEventListener('visibilitychange', () => {
  previous = undefined;
  if (document.hidden) sendAction('pause');
});
function frame(now) {
  const dt = Math.max(0, Math.min((now - (previous ?? now)) / 1000, RULES.maxFrameTime));
  previous = now;
  game.update(dt);
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

paintStagePicker();
load(0, 'title');
requestAnimationFrame(frame);
bootstrapGameSdk('classic-sokoban-box');
