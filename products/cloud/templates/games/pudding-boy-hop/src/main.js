import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, LEVELS, PHYSICS, clamp } from './config.js';
import { advance, createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const frame = canvas.parentElement;
const title = byId('title-screen');
const hud = byId('hud');
const overlay = byId('result-screen');
const select = byId('stage-select');
const play = byId('play');
const pause = byId('pause');
const primary = byId('result-primary');
const sound = byId('sound');
const scoreLabel = byId('score');
const stageLabel = byId('stage-label');
const progress = byId('progress');
const renderer = createRenderer(canvas);
const audio = createAudio();
const STORAGE_SLOT = 'pudding-boy-hop:best';
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const DIRECTIONS = { ArrowLeft: -1, ArrowRight: 1, a: -1, d: 1, A: -1, D: 1 };

let game = createGame();
let selected = 0;
let primaryAction = 'restart';
let muted = false;
let pointer = null;
let best = 0;
let lossReason = '';
let paintedScore = -1;
const held = new Set();

try {
  best = Math.max(0, Number(sdkStorage.getItem(STORAGE_SLOT)) || 0);
} catch {
  // The game also runs when embedded storage is unavailable.
}

function resetInput() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  held.clear();
  game.input.direction = 0;
  game.input.target = null;
}

function syncStage() {
  select.value = String(selected);
  byId('stage-count').textContent = String(selected + 1).padStart(2, '0');
  byId('stage-name').textContent = LEVELS[selected].name;
}

function updateHud() {
  if (game.score !== paintedScore) {
    paintedScore = game.score;
    scoreLabel.textContent = game.score.toLocaleString('en-US');
  }
  progress.value = game.phase === 'victory' ? 1 : Math.min(1, game.high / -game.platforms.at(-1).y);
}

function syncPhase(moveFocus = false) {
  const { phase } = game;
  const isTitle = phase === 'title';
  const playing = phase === 'playing';
  frame.dataset.phase = phase;
  title.hidden = !isTitle;
  hud.hidden = isTitle;
  pause.hidden = !playing;
  overlay.hidden = playing || isTitle;
  stageLabel.textContent = 'Stage ' + (game.level + 1);
  updateHud();

  if (!overlay.hidden) {
    const won = phase === 'victory';
    const paused = phase === 'paused';
    const finalStage = game.level === LEVELS.length - 1;
    byId('result-stage').textContent = LEVELS[game.level].name;
    byId('result-title').textContent = paused ? 'Paused' : won ? (finalStage ? 'Caramel Crown!' : 'Stage clear!') : 'Oh, crumbs!';
    byId('result-detail').textContent = paused ? 'Ready when you are.'
      : (won ? '' : lossReason + ' · ') + 'Score ' + game.score.toLocaleString('en-US') + ' · Best ' + best.toLocaleString('en-US');
    primaryAction = paused ? 'resume' : won && !finalStage ? 'next_level' : 'restart';
    primary.textContent = { resume: 'Resume', next_level: 'Next stage', restart: won ? 'Play again' : 'Try again' }[primaryAction];
    if (moveFocus) primary.focus({ preventScroll: true });
  } else if (moveFocus && isTitle) {
    play.focus({ preventScroll: true });
  }
}

function replaceGame(level, phase) {
  resetInput();
  const tick = game.tick;
  game = createGame(level, phase);
  game.tick = tick;
  selected = level;
  renderer.reset();
  syncStage();
  syncPhase(phase === 'title');
}

function moveTo(x) {
  if (game.phase !== 'playing' || !Number.isFinite(x)) return false;
  game.input.target = clamp(x, FIELD.widthInset, FIELD.width - FIELD.widthInset);
  game.input.direction = 0;
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const { phase, level } = game;

  switch (type) {
    case 'start':
    case 'restart':
      replaceGame(type === 'start' && phase === 'title' ? selected : level, 'playing');
      audio.play('start');
      return true;
    case 'pause':
      if (phase !== 'playing') return false;
      resetInput();
      game.phase = 'paused';
      syncPhase(true);
      return true;
    case 'resume':
      if (phase !== 'paused') return false;
      game.phase = 'playing';
      syncPhase();
      return true;
    case 'next_level':
      if (phase !== 'victory' || level + 1 >= LEVELS.length) return false;
      replaceGame(level + 1, 'playing');
      audio.play('start');
      return true;
    case 'select_level':
      if (phase !== 'title' || !Number.isInteger(action.level) || !LEVELS[action.level - 1]) return false;
      replaceGame(action.level - 1, 'title');
      return true;
    case 'menu':
      replaceGame(level, 'title');
      return true;
    case 'move':
    case 'tap':
    case 'drag':
      return moveTo(action?.x);
    case 'left':
    case 'right':
      if (phase !== 'playing') return false;
      return moveTo(game.player.x + (type === 'left' ? -100 : 100));
    case 'stop':
      if (phase !== 'playing') return false;
      resetInput();
      return true;
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = PHASES[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: -game.player.y || 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, combo, bounces, fruits, springs, high, tick } = game;
    return { score, level: level + 1, combo, bounces, fruits, springs, height: Math.floor(high), best, tick };
  },
  sendAction,
  runSelfTests,
};

LEVELS.forEach(({ name }, i) => {
  select.add(new Option(String(i + 1).padStart(2, '0') + '  ' + name, String(i)));
});
select.addEventListener('change', () => {
  replaceGame(Number(select.value), 'title');
  select.focus({ preventScroll: true });
});
play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
pause.addEventListener('click', () => sendAction('pause'));
primary.addEventListener('click', () => {
  audio.unlock();
  sendAction(primaryAction);
});
byId('stages').addEventListener('click', () => sendAction('menu'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) {
    audio.unlock();
    audio.play('start');
  }
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

function guide(event) {
  const rect = canvas.getBoundingClientRect();
  moveTo((event.clientX - rect.left) * FIELD.width / rect.width);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  guide(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) guide(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === pointer) pointer = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || !DIRECTIONS[event.key]) return;
  event.preventDefault();
  held.delete(event.key);
  held.add(event.key);
  game.input.target = null;
  game.input.direction = DIRECTIONS[event.key];
});
window.addEventListener('keyup', event => {
  if (!held.delete(event.key)) return;
  game.input.direction = DIRECTIONS[[...held].at(-1)] || 0;
});
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
syncStage();
syncPhase();
let lastTime;
function frameLoop(now) {
  const dt = clamp((now - (lastTime ?? now)) / 1000, 0, PHYSICS.maxFrame);
  lastTime = now;
  const wasPlaying = game.phase === 'playing';
  if (wasPlaying) {
    advance(game, dt);
    for (const event of game.events) {
      if (event.kind === 'loss') lossReason = event.reason;
      renderer.emit(event);
      audio.play(event.kind, event.combo);
    }
    game.events.length = 0;
    if (game.score > best) {
      best = game.score;
      try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch { /* Storage can be blocked. */ }
    }
    if (game.phase !== 'playing') {
      resetInput();
      syncPhase(true);
    } else {
      updateHud();
    }
  }
  renderer.draw(game, dt, now / 1000);
  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);
bootstrapGameSdk('pudding-boy-hop');
