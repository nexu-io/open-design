import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, TUNING, VIEW } from './config.js';
import { clamp, SnowballGame, runSelfTests } from './game.js';
import { SnowRenderer } from './renderer.js';
import { IceAudio } from './audio.js';

const find = id => document.getElementById(id);
const canvas = find('rink');
const stage = find('stage');
const title = find('title');
const hud = find('hud');
const modal = find('modal');
const game = new SnowballGame();
const audio = new IceAudio();
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directions = new Map([
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]], ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]], ['ArrowDown', [0, 1]], ['KeyS', [0, 1]],
]);
const pressed = new Set();
let renderer;
let drag = null;
let modalAction = 'resume';
let outcomeDelay = 0;
let hudStamp = '';

window.__omGame = Object.freeze({
  getState() {
    const { x, z } = game.player;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } },
      phase: phaseMap[game.phase], result: game.result };
  },
  getStats() {
    return { score: game.score, level: game.index + 1, rivals: game.rivals,
      size: Number(game.player.r.toFixed(2)), combo: game.combo, time: Math.max(0, game.level.seconds - game.time), tick: game.tick };
  },
  sendAction,
  runSelfTests,
});

function clearInput() {
  const pointer = drag?.id;
  drag = null;
  if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pressed.clear();
  game.move(0, 0);
}

function begin(index) {
  if (!Number.isInteger(index) || !LEVELS[index]) return false;
  reset(index, 'playing');
  audio.cue('start');
  return true;
}

function reset(index, phase) {
  clearInput();
  game.reset(index, phase);
  renderer?.clearEffects();
  outcomeDelay = 0;
  stage.value = String(index);
  find('stage-number').textContent = String(index + 1).padStart(2, '0');
  refreshHud();
  syncScreen();
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start': return begin(request.level === undefined ? game.index : request.level - 1);
    case 'restart': return begin(game.index);
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      audio.roll(0, game.player.r);
      syncScreen();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncScreen();
      return true;
    case 'next_level':
      return game.phase === 'victory' && begin(game.index + 1);
    case 'stage_select':
      reset(game.index, 'title');
      return true;
    case 'drag':
    case 'move':
      if (game.phase !== 'playing') return false;
      return steer(request.x ?? request.dx, request.z ?? request.dz ?? request.dy);
    case 'release':
    case 'throw':
    case 'launch':
      return release();
    case 'stop':
      clearInput();
      return true;
    default: return false;
  }
}

function steer(x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  game.move(x, z);
  return true;
}

function release() {
  if (game.phase !== 'playing') return false;
  const { x, z } = game.input;
  const strength = Math.hypot(x, z);
  if (strength > .12) {
    game.player.facingX = x / strength;
    game.player.facingZ = z / strength;
  }
  game.move(0, 0);
  return game.launch();
}

function syncScreen() {
  const { phase } = game;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  const show = phase === 'paused' || (game.result !== null && outcomeDelay <= 0);
  const wasHidden = modal.hidden;
  modal.hidden = !show;
  hud.inert = phase === 'paused' || game.result !== null;
  if (!show) return;
  const winner = phase === 'victory';
  const paused = phase === 'paused';
  const last = game.index === LEVELS.length - 1;
  find('modal-label').textContent = paused ? game.level.name : winner ? 'ARENA CLEARED' : 'RUN ENDED';
  find('modal-title').textContent = paused ? 'On hold' : winner ? last ? 'Ice champion!' : 'Last one rolling!' : game.player.alive ? 'Time’s up!' : 'Off the ice!';
  find('modal-detail').textContent = paused ? 'The rink will be here when you’re ready.' : `${game.score.toLocaleString()} points · ${game.level.name}`;
  modalAction = paused ? 'resume' : winner ? last ? 'stage_select' : 'next_level' : 'restart';
  find('continue').textContent = paused ? 'RESUME' : winner ? last ? 'ARENA SELECT' : 'NEXT ARENA' : 'TRY AGAIN';
  find('back').hidden = winner && last;
  if (wasHidden && modal.contains(document.activeElement) === false) find('continue').focus({ preventScroll: true });
}

function refreshHud() {
  const seconds = Math.max(0, Math.ceil(game.level.seconds - game.time));
  const size = game.player.r;
  const charge = Math.round(clamp((size - TUNING.baseRadius) / (TUNING.maxRadius - TUNING.baseRadius), 0, 1) * 100);
  const charged = size >= TUNING.launchRadius;
  const shrinking = game.scale < .995;
  const snapshot = [seconds, charge, charged, shrinking, game.score, game.rivals, game.index].join('/');
  if (snapshot === hudStamp) return;
  hudStamp = snapshot;
  find('rivals').textContent = game.rivals;
  find('score').textContent = game.score.toLocaleString();
  find('arena').textContent = game.level.name;
  find('clock').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  find('clock').classList.toggle('urgent', shrinking);
  find('charge-meter').value = charge;
  find('charge-status').textContent = charge === 100 ? 'MAX POWER' : charged ? 'READY TO THROW' : 'BUILDING';
  find('match-hint').textContent = shrinking ? 'Ice is shrinking · Stay inside the rim' : 'Drag to roll · Release to throw';
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * VIEW.width / rect.width, y: (event.clientY - rect.top) * VIEW.height / rect.height };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  audio.unlock();
  const { x, y } = point(event);
  pressed.clear();
  game.move(0, 0);
  drag = { id: event.pointerId, x, y, dx: 0, dy: 0, moved: false };
  canvas.setPointerCapture(event.pointerId);
});

function track(event) {
  const { x, y } = point(event);
  drag.dx = x - drag.x;
  drag.dy = y - drag.y;
  drag.moved ||= Math.hypot(drag.dx, drag.dy) > 6;
  const gain = drag.moved ? 1 / 31 : 0;
  steer(drag.dx * gain, drag.dy * gain * 1.12);
}

canvas.addEventListener('pointermove', event => {
  if (drag?.id === event.pointerId) track(event);
});
canvas.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  track(event);
  const moved = drag.moved;
  clearPointer(event.pointerId);
  if (moved) release();
  else game.move(0, 0);
});
function clearPointer(id) {
  drag = null;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}
function cancelPointer(event) {
  if (drag?.id !== event.pointerId) return;
  clearPointer(event.pointerId);
  game.move(0, 0);
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

function keyboardSteer() {
  let x = 0;
  let z = 0;
  for (const code of pressed) {
    const [dx, dz] = directions.get(code);
    x += dx;
    z += dz;
  }
  steer(x, z);
}

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || drag) return;
  if (directions.has(event.code)) {
    event.preventDefault();
    audio.unlock();
    pressed.add(event.code);
    keyboardSteer();
  } else if (event.code === 'Space' && !['BUTTON', 'SELECT'].includes(event.target.tagName)) {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      release();
      keyboardSteer();
    }
  }
});
window.addEventListener('keyup', event => {
  if (pressed.delete(event.code)) keyboardSteer();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

for (let i = 0; i < LEVELS.length; i++) stage.add(new Option(LEVELS[i].name, i));
stage.addEventListener('change', () => reset(Number(stage.value), 'title'));
find('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); canvas.focus({ preventScroll: true }); });
find('pause').addEventListener('click', () => sendAction('pause'));
find('back').addEventListener('click', () => { sendAction('stage_select'); stage.focus(); });
find('continue').addEventListener('click', () => {
  audio.unlock();
  sendAction(modalAction);
  if (game.phase === 'playing') canvas.focus({ preventScroll: true });
  else if (game.phase === 'title') stage.focus();
});
canvas.tabIndex = -1;
renderer = new SnowRenderer(canvas);
new ResizeObserver(() => renderer.resize()).observe(canvas);
refreshHud();

let previous = null;
let visualTime = 0;
function frame(now) {
  const dt = previous === null ? 0 : clamp((now - previous) / 1000, 0, TUNING.maxStep);
  previous = now;
  if (game.phase === 'playing') {
    game.step(dt);
    refreshHud();
    if (game.result) {
      clearInput();
      outcomeDelay = .64;
      syncScreen();
    }
  }
  const events = game.events.splice(0);
  renderer.consume(events);
  for (const event of events) {
    if (event.player || event.type === 'fall') audio.cue(event.type, event);
  }
  const speed = game.phase === 'playing' ? Math.hypot(game.player.vx, game.player.vz) : 0;
  audio.roll(speed, game.player.r);
  if (outcomeDelay > 0) {
    outcomeDelay = Math.max(0, outcomeDelay - dt);
    if (outcomeDelay === 0) syncScreen();
  }
  if (game.phase !== 'paused') {
    visualTime += dt;
    renderer.stepEffects(dt);
  }
  renderer.draw(game, visualTime, drag);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('snowball-rush-io');
