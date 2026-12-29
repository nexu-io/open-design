import { bootstrapGameSdk } from './sdk.js';
import { clamp, LEVELS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const shell = byId('game');
const canvas = byId('track');
const title = byId('title-screen');
const hud = byId('hud');
const outcome = byId('outcome');
const play = byId('play');
const next = byId('continue');
const previous = byId('previous');
const forward = byId('forward');
const pause = byId('pause');
const sound = byId('sound');
const bar = byId('progress');
const fill = bar.firstElementChild;
const squad = byId('squad');
const score = byId('score');
const tip = byId('run-tip');
const game = new Game();
const audio = createAudio();
const number = new Intl.NumberFormat('en');
const formatStage = index => String(index + 1).padStart(2, '0');
const playerId = 'player-1';
const pressed = new Set();
let pointer = null;
let view;
let resultDelay = 0;
let visiblePhase;

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function releaseInput() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  pressed.clear();
}

function showPhase() {
  const { phase, stage, level } = game;
  if (phase === visiblePhase) return;
  const was = visiblePhase;
  visiblePhase = phase;
  shell.dataset.phase = phase;
  title.hidden = phase !== 'ready';
  hud.hidden = phase !== 'playing';
  outcome.hidden = phase === 'playing' || phase === 'ready';
  if (!outcome.hidden) {
    const paused = phase === 'paused';
    const won = phase === 'win';
    byId('outcome-stage').textContent = 'Stage ' + formatStage(level) + ' / ' + stage.name;
    byId('outcome-title').textContent = paused ? 'Run paused' : won ? 'Fortress taken' : 'Squad down';
    byId('outcome-copy').textContent = paused ? 'Your squad is holding position.'
      : won ? (level === LEVELS.length - 1 ? 'All the sky routes are yours.' : 'The next sky route awaits.')
        : 'Choose the stronger gate and flank the rivals.';
    byId('result-stats').hidden = paused;
    byId('run-score').textContent = number.format(game.score);
    byId('peak').textContent = number.format(game.peak);
    next.textContent = paused ? 'Resume' : won ? (level === LEVELS.length - 1 ? 'Stage select' : 'Next stage') : 'Try again';
    byId('stages').hidden = won && level === LEVELS.length - 1;
    next.focus({ preventScroll: true });
  } else if (phase === 'playing') {
    if (was !== undefined && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  } else if (was !== undefined) {
    play.focus({ preventScroll: true });
  }
}

function updateStage() {
  const label = 'Stage ' + formatStage(game.level);
  byId('stage-count').textContent = label + ' / ' + LEVELS.length;
  byId('stage-name').textContent = game.stage.name;
  byId('hud-stage').textContent = label + ' · ' + game.stage.zone;
  byId('hud-name').textContent = game.stage.name;
  previous.disabled = game.level === 0;
  forward.disabled = game.level === LEVELS.length - 1;
}

function updateHud() {
  setText(squad, number.format(game.squad));
  setText(score, number.format(game.score));
  const progress = game.player.z / game.stage.finish;
  const percent = String(Math.floor(progress * 100));
  if (bar.getAttribute('aria-valuenow') !== percent) bar.setAttribute('aria-valuenow', percent);
  fill.style.transform = 'scaleX(' + progress + ')';
  tip.hidden = game.time > 3.1;
}

function loadStage(level, phase) {
  releaseInput();
  resultDelay = 0;
  game.reset(level, phase);
  view?.reset(game);
  updateStage();
  updateHud();
  showPhase();
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
    case 'restart':
      loadStage(game.level, 'playing');
      audio.play('start');
      return true;
    case 'select_level':
      if (!Number.isInteger(request.level) || request.level < 1 || request.level > LEVELS.length) return false;
      loadStage(request.level - 1, 'ready');
      return true;
    case 'next_level':
      if (game.level >= LEVELS.length - 1) return false;
      loadStage(game.level + 1, 'playing');
      audio.play('start');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      releaseInput();
      game.phase = 'paused';
      showPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      showPhase();
      return true;
    case 'steer':
      if (game.phase !== 'playing' || !Number.isFinite(request.x)) return false;
      game.steer(request.x);
      return true;
    case 'left':
    case 'right':
    case 'stop':
      if (game.phase !== 'playing') return false;
      game.steer(request.type === 'left' ? -1 : request.type === 'right' ? 1 : 0);
      return true;
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const { x, z } = game.player;
    const { phase } = game;
    return { selfId: playerId, players: { [playerId]: { connected: true, x, z } }, phase,
      result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return { score: game.score, level: game.level + 1, tick: game.tick, squad: game.squad,
      peakSquad: game.peak, combo: game.combo, bestCombo: game.bestCombo, armor: game.armor,
      progress: game.player.z / game.stage.finish };
  },
  sendAction,
  runSelfTests,
};

function selectStage(level) {
  audio.unlock();
  if (sendAction({ type: 'select_level', level })) audio.play('select');
}

play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
pause.addEventListener('click', () => sendAction('pause'));
previous.addEventListener('click', () => selectStage(game.level));
forward.addEventListener('click', () => selectStage(game.level + 2));
byId('stages').addEventListener('click', () => selectStage(game.level + 1));
next.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (!sendAction('next_level')) selectStage(game.level + 1);
});
sound.addEventListener('click', () => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  pointer = { id: event.pointerId, start: event.clientX, origin: game.player.x / RULES.steerLimit };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const change = (event.clientX - pointer.start) / (canvas.clientWidth * 0.37);
  game.steer(pointer.origin + change);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

const left = ['ArrowLeft', 'KeyA'];
const right = ['ArrowRight', 'KeyD'];
const steering = [...left, ...right];
window.addEventListener('keydown', event => {
  if (event.repeat) {
    if (game.phase === 'playing' && steering.includes(event.code)) event.preventDefault();
    return;
  }
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (game.phase !== 'playing' || !steering.includes(event.code)) return;
  event.preventDefault();
  pressed.add(event.code);
});
window.addEventListener('keyup', event => {
  if (pressed.delete(event.code) && pressed.size === 0 && !pointer) game.target = game.player.x;
});
window.addEventListener('blur', releaseInput);

let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : clamp((now - lastTime) / 1000, 0, 0.04);
  lastTime = now;
  const wasPlaying = game.phase === 'playing';
  if (wasPlaying) {
    if (pressed.size && !pointer) {
      const axis = Number(right.some(key => pressed.has(key))) - Number(left.some(key => pressed.has(key)));
      if (axis) game.steer(axis);
      else game.target = game.player.x;
    }
    game.step(dt);
    updateHud();
  }
  for (const event of game.drain()) {
    view?.effect(event);
    audio.play(event.kind);
  }
  if (wasPlaying && game.phase !== 'playing') {
    resultDelay = 0.58;
    releaseInput();
    hud.hidden = true;
    shell.dataset.phase = game.phase;
  }
  resultDelay = Math.max(0, resultDelay - dt);
  if (!resultDelay) showPhase();
  view?.draw(game, dt);
  requestAnimationFrame(frame);
}

try {
  view = createRenderer(canvas, byId('popups'));
} catch (error) {
  console.error(error);
  byId('error').hidden = false;
  play.disabled = true;
}
loadStage(0, 'ready');
requestAnimationFrame(frame);
bootstrapGameSdk('crowd-rush-3d');
