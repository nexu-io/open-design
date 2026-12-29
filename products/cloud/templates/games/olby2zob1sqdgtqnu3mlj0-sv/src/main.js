import { bootstrapGameSdk } from './sdk.js';
import { modes, settings, clamp } from './config.js';
import { SpiralGame, runSelfTests } from './game.js';
import { SpiralAudio } from './audio.js';
import { SpiralRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const field = byId('field');
const modePicker = byId('mode');
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const game = new SpiralGame(motion.matches);
const audio = new SpiralAudio();
const held = new Set();
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let tick = 0;
let pointer = null;
let backdropStatus = 0;
let previousFrame = null;
let drawnPhase = null;

function releaseInputs() {
  if (pointer !== null && field.hasPointerCapture(pointer)) field.releasePointerCapture(pointer);
  pointer = null;
  held.clear();
  game.release();
}

function syncHud() {
  document.body.dataset.scene = game.phase === 'ready' ? 'title' : game.phase;
  byId('title').hidden = game.phase !== 'ready';
  byId('hud').hidden = game.phase !== 'playing';
  byId('paused').hidden = game.phase !== 'paused';
  byId('mode-name').textContent = game.mode.name;
  byId('mode-count').textContent = String(game.modeIndex + 1).padStart(2, '0') + ' / ' + modes.length;
  byId('active-mode').textContent = game.mode.name;
  modePicker.value = String(game.modeIndex);
  audio.paused = game.phase !== 'playing';
  audio.updateVolume();
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data.type !== 'string') return false;
  const { type } = data;
  if (type === 'drag' || type === 'press' || type === 'move' || type === 'release') return game.action(type, data);

  const phase = game.phase;
  const accepted = game.action(type, data);
  if (!accepted) return false;
  if (type !== 'select_mode') releaseInputs();
  syncHud();
  if (phase !== game.phase) {
    const focusId = { ready: 'play', paused: 'resume', playing: 'field' };
    byId(focusId[game.phase]).focus({ preventScroll: true });
  }
  return true;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.x, z: game.z } },
    phase: game.phase,
    result: null,
  }),
  getStats: () => ({
    score: 0, level: game.modeIndex + 1, tick, notes: game.notes,
    circles: game.layers.length, speed: game.pace, backdropStatus,
  }),
  sendAction,
  runSelfTests,
};

const renderer = new SpiralRenderer(field);
for (const [index, mode] of modes.entries()) modePicker.add(new Option(mode.name, index));
syncHud();

function startFromGesture() {
  void audio.unlock();
  sendAction('start');
}

byId('play').addEventListener('click', startFromGesture);
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('resume').addEventListener('click', () => {
  void audio.unlock();
  sendAction('resume');
});
byId('back').addEventListener('click', () => sendAction('title'));
byId('sound').addEventListener('click', event => {
  audio.muted = !audio.muted;
  if (!audio.muted) void audio.unlock();
  audio.updateVolume();
  event.currentTarget.textContent = audio.muted ? 'Sound off' : 'Sound on';
  event.currentTarget.setAttribute('aria-pressed', String(!audio.muted));
});
modePicker.addEventListener('change', () => sendAction({ type: 'select_mode', index: Number(modePicker.value) }));

function pointerAction(type, event) {
  const rect = field.getBoundingClientRect();
  sendAction({ type, x: (event.clientX - rect.left) / rect.width, z: (event.clientY - rect.top) / rect.height });
}

field.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || pointer !== null) return;
  event.preventDefault();
  if (game.phase === 'ready') sendAction('start');
  if (game.phase !== 'playing') return;
  void audio.unlock();
  field.focus({ preventScroll: true });
  pointer = event.pointerId;
  field.setPointerCapture(pointer);
  pointerAction('press', event);
});
field.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) pointerAction('drag', event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  field.addEventListener(type, event => {
    if (event.pointerId === pointer) releaseInputs();
  });
}

field.addEventListener('keydown', event => {
  if (!Object.hasOwn(directions, event.key) || game.phase !== 'playing') return;
  event.preventDefault();
  if (pointer === null) {
    held.add(event.key);
    if (!event.repeat) void audio.unlock();
  }
});
window.addEventListener('keyup', event => {
  if (held.delete(event.key) && held.size === 0 && pointer === null) game.release();
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat || !byId('loading').hidden) return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') {
    void audio.unlock();
    sendAction('resume');
  }
});
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', () => {
  renderer.resize();
  drawnPhase = null;
});
motion.addEventListener('change', event => { game.reducedMotion = event.matches; });

const image = new Image();
const loading = byId('loading');
const continueButton = byId('continue');
let focusBeforeLoading = null;
function showLoading(visible) {
  if (visible && loading.hidden) focusBeforeLoading = document.activeElement;
  loading.hidden = !visible;
  for (const id of ['field', 'title', 'hud', 'paused']) byId(id).inert = visible;
  if (!visible && focusBeforeLoading) {
    const focusId = { ready: 'play', paused: 'resume', playing: 'field' };
    const target = focusBeforeLoading.getClientRects().length && focusBeforeLoading !== document.body
      ? focusBeforeLoading : byId(focusId[game.phase]);
    target.focus({ preventScroll: true });
    focusBeforeLoading = null;
  }
}
const loadingTimer = setTimeout(() => {
  if (game.phase === 'ready') showLoading(true);
}, 360);
const backdropTimer = setTimeout(() => {
  backdropStatus = -1;
  if (loading.hidden) return;
  byId('load-message').textContent = 'Backdrop unavailable. The spiral is ready.';
  continueButton.hidden = false;
  showLoading(true);
  continueButton.focus({ preventScroll: true });
}, settings.backdropTimeout);

function finishBackdrop(loaded) {
  clearTimeout(loadingTimer);
  clearTimeout(backdropTimer);
  backdropStatus = loaded ? 1 : -1;
  if (loaded) {
    renderer.setBackground(image);
    drawnPhase = null;
  }
  showLoading(false);
}
image.onload = () => finishBackdrop(true);
image.onerror = () => finishBackdrop(false);
continueButton.addEventListener('click', () => finishBackdrop(false));
image.src = './assets/bg.jpg';

function frame(now) {
  const dt = previousFrame === null ? 0 : clamp((now - previousFrame) / 1000, 0, settings.maxStep);
  previousFrame = now;
  if (!document.hidden && game.phase === 'playing') {
    tick++;
    if (pointer === null && held.size) {
      let dx = 0;
      let dz = 0;
      for (const key of held) {
        dx += directions[key][0];
        dz += directions[key][1];
      }
      game.aim(game.targetX + dx * dt * 0.5, game.targetZ + dz * dt * 0.5, false);
    }
  }
  if (!document.hidden) {
    const note = game.step(dt);
    if (note) audio.play(note);
    if (game.phase !== 'paused' || drawnPhase !== 'paused') {
      renderer.render(game);
      drawnPhase = game.phase;
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('olby2zob1sqdgtqnu3mlj0-sv');
