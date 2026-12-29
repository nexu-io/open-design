import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PLAYER } from './config.js';
import { clamp, Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { CircuitAudio } from './audio.js';

const id = name => document.getElementById(name);
const canvas = id('field');
const renderer = new Renderer(canvas);
const audio = new CircuitAudio();
const game = new Game((type, data) => {
  renderer.event(type, data);
  audio.event(type, data);
});

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

const title = id('title-screen');
const hud = id('live-hud');
const mission = id('mission');
const overlay = id('overlay');
const stagePicker = id('stage');
const previous = id('previous');
const following = id('following');
const play = id('play');
const pause = id('pause');
const next = id('continue');
const score = id('score');
const stageLabel = id('stage-label');
const wave = id('wave');
const timeBar = id('time-bar');
const meter = timeBar.parentElement;
const energy = id('energy');
const combo = id('combo');
const shields = id('shields');
let hudSnapshot = '';
let pointer = null;
const held = new Set();
let primaryAction = 'resume';

const stageDots = LEVELS.map((stage, index) => {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = String(index + 1).padStart(2, '0') + ' / ' + stage.name;
  stagePicker.append(option);
  const dot = document.createElement('i');
  id('stage-progress').append(dot);
  return dot;
});
const shieldIcons = Array.from({ length: PLAYER.shields }, () => {
  const shield = document.createElement('i');
  shield.setAttribute('aria-hidden', 'true');
  shields.append(shield);
  return shield;
});

function updateStagePicker() {
  stagePicker.value = game.level;
  previous.disabled = game.level === 0;
  following.disabled = game.level === LEVELS.length - 1;
  stageDots.forEach((dot, index) => dot.classList.toggle('active', index === game.level));
}

function syncScreen(moveFocus = false) {
  const phase = game.phase;
  const playing = phase === 'playing';
  const ready = phase === 'title';
  const modal = !playing && !ready;
  title.hidden = !ready;
  mission.hidden = hud.hidden = !playing;
  overlay.hidden = !modal;
  if (ready) {
    updateStagePicker();
    if (moveFocus) play.focus();
    return;
  }
  if (playing) {
    if (moveFocus) canvas.focus();
    return;
  }

  const paused = phase === 'paused';
  const cleared = phase === 'victory';
  const finalStage = game.level === LEVELS.length - 1;
  const scoreLine = game.score.toLocaleString('en') + ' points · ' + game.captured + '/' + game.stage.goal + ' energy';
  const label = 'STAGE ' + String(game.level + 1).padStart(2, '0');
  id('overlay-label').textContent = paused ? label + ' / ON HOLD' : label + (cleared ? ' / CLEAR' : ' / FAILED');
  id('overlay-title').textContent = paused ? 'Paused' : cleared ? (finalStage ? 'Circuit cleared' : 'Stage cleared') : 'Run ended';
  const lossDetail = game.reason === 'quota' ? 'The energy quota was missed.' : 'All shields depleted.';
  id('overlay-detail').textContent = (phase === 'gameover' ? lossDetail + ' ' : '') + scoreLine;
  primaryAction = paused ? 'resume' : cleared ? (finalStage ? 'title' : 'next_level') : 'restart';
  next.textContent = paused ? 'Resume' : cleared ? (finalStage ? 'Choose Stage' : 'Next Stage') : 'Try Again';
  id('stages').textContent = cleared && finalStage ? 'Replay Stage' : 'Stage Select';
  if (moveFocus) next.focus();
}

function updateHud() {
  const progress = clamp(game.elapsed / game.stage.seconds, 0, 1);
  timeBar.style.transform = 'scaleX(' + progress + ')';
  const percent = String(Math.floor(progress * 100));
  if (meter.getAttribute('aria-valuenow') !== percent) meter.setAttribute('aria-valuenow', percent);

  const snapshot = [game.level, game.wave, game.score, game.captured, game.combo, game.shields].join('/');
  if (snapshot === hudSnapshot) return;
  hudSnapshot = snapshot;
  score.textContent = String(game.score).padStart(5, '0');
  stageLabel.textContent = game.stage.name;
  wave.textContent = 'Wave ' + (game.wave + 1) + ' / 3';
  energy.textContent = Math.min(game.captured, game.stage.goal) + ' / ' + game.stage.goal;
  energy.parentElement.setAttribute('aria-label', game.captured + ' energy captured out of ' + game.stage.goal);
  combo.hidden = game.combo < 2;
  combo.textContent = '×' + game.combo + ' COMBO';
  shields.setAttribute('aria-label', game.shields + ' shields');
  shieldIcons.forEach((shield, index) => shield.classList.toggle('active', index < game.shields));
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'steer' || type === 'drag') return game.steer(action.x, action.z ?? action.y);
  if (type === 'select_stage') {
    const accepted = game.select(action.level - 1);
    if (accepted) updateStagePicker();
    return accepted;
  }
  if (!game.transition(type)) return false;
  releasePointer();
  held.clear();
  if (game.phase === 'playing') updateHud();
  syncScreen(true);
  return true;
}

function interact(action) {
  audio.wake();
  sendAction(action);
}

function releasePointer() {
  if (!pointer) return;
  const { id: pointerId } = pointer;
  pointer = null;
  if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  audio.wake();
  const point = renderer.point(event.clientX, event.clientY);
  pointer = { id: event.pointerId, point, x: game.player.x, y: game.player.y };
  canvas.setPointerCapture(event.pointerId);
  game.steer(pointer.x, pointer.y);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = renderer.point(event.clientX, event.clientY);
  game.steer(pointer.x + (point.x - pointer.point.x) * 1.42, pointer.y + (point.y - pointer.point.y) * 1.42);
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (pointer?.id !== event.pointerId) return;
    releasePointer();
    if (eventName !== 'pointerup') game.steer(game.player.x, game.player.y);
  });
}

const movement = new Map([
  ['ArrowLeft', 'left'], ['KeyA', 'left'], ['ArrowRight', 'right'], ['KeyD', 'right'],
  ['ArrowUp', 'up'], ['KeyW', 'up'], ['ArrowDown', 'down'], ['KeyS', 'down'],
]);
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    interact(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || !movement.has(event.code)) return;
  event.preventDefault();
  held.add(event.code);
});
window.addEventListener('keyup', event => {
  if (held.delete(event.code) && !held.size && !pointer) game.steer(game.player.x, game.player.y);
});
window.addEventListener('blur', () => {
  if (game.phase === 'playing') game.steer(game.player.x, game.player.y);
  held.clear();
  releasePointer();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

play.addEventListener('click', () => interact('start'));
pause.addEventListener('click', () => interact('pause'));
next.addEventListener('click', () => interact(primaryAction));
id('stages').addEventListener('click', () => interact(primaryAction === 'title' ? 'restart' : 'title'));
stagePicker.addEventListener('change', () => sendAction({ type: 'select_stage', level: stagePicker.selectedIndex + 1 }));
previous.addEventListener('click', () => sendAction({ type: 'select_stage', level: game.level }));
following.addEventListener('click', () => sendAction({ type: 'select_stage', level: game.level + 2 }));

function followKeyboard() {
  if (!held.size || pointer) return;
  const directions = new Set([...held].map(code => movement.get(code)));
  const x = Number(directions.has('right')) - Number(directions.has('left'));
  const y = Number(directions.has('down')) - Number(directions.has('up'));
  const scale = 68 / Math.max(1, Math.hypot(x, y));
  game.steer(game.player.x + x * scale, game.player.y + y * scale);
}

let last = null;
function frame(now) {
  const dt = last === null ? 0 : clamp((now - last) / 1000, 0, .033);
  last = now;
  if (game.phase === 'playing') {
    followKeyboard();
    game.update(dt);
    if (game.phase === 'playing') {
      updateHud();
      audio.update(game.elapsed, game.wave);
    } else {
      releasePointer();
      held.clear();
      syncScreen(!document.hidden);
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

const observer = new ResizeObserver(() => renderer.resize());
observer.observe(canvas);
renderer.resize();
syncScreen();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('red-dot-clash');
