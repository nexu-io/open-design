import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RIDE, clamp } from './config.js';
import { createRide, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('course');
const title = byId('title');
const stage = byId('stage');
const hud = byId('hud');
const overlay = byId('overlay');
const score = byId('score');
const hint = byId('hint');
const progress = byId('progress');
const routeFill = byId('routeFill');
const resultAction = byId('resultAction');
const sound = byId('sound');
const ride = createRide();
const audio = createAudio();
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'opengame.stickman-bike.v2';
const player = 'player-1';
const numbers = new Intl.NumberFormat('en');
const stageName = level => `${String(level.index + 1).padStart(2, '0')} / ${level.name}`;
const touch = matchMedia('(pointer: coarse)');
const inputs = new Map();
const keys = new Map();
const gestures = new Map();
const buttons = new Map();
let renderer;
let lastTime;
let lastScore = -1;
let lastProgress = -1;
let lastHint = '';
let muted = false;
let best = {};

function getState() {
  const s = ride.state;
  const phase = PHASES[s.phase];
  return {
    selfId: player,
    players: { [player]: { connected: true, x: phase === 'ready' ? 0 : s.x, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  const s = ride.state;
  return {
    score: s.score, level: ride.level.index + 1, tick: s.tick,
    distance: Math.floor(s.distance), speed: s.phase === 'title' ? 0 : Math.round(s.speed),
    coins: s.coins.size, combo: s.combo, time: Math.round(s.time * 100) / 100,
  };
}

function dispatch(action) {
  const prior = ride.state;
  const phase = prior.phase;
  if (!ride.act(action)) return false;
  if (prior !== ride.state || phase !== ride.state.phase) {
    clearInput();
    if (prior !== ride.state) {
      renderer?.reset();
      lastScore = lastProgress = -1;
      lastHint = '';
      hint.textContent = '';
    }
    syncScreen();
  }
  return true;
}

window.__omGame = { getState, getStats, sendAction: dispatch, runSelfTests };

renderer = createRenderer(canvas);

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved && typeof saved === 'object') {
    best = Object.fromEntries(LEVELS.flatMap(({ index }) =>
      Number.isFinite(saved.best?.[index]) ? [[index, saved.best[index]]] : []));
    muted = saved.muted === true;
  }
} catch { /* An embedded preview may disable storage. */ }

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ best, muted })); }
  catch { /* The current session still works without storage. */ }
}

function setSound(pressed) {
  sound.setAttribute('aria-pressed', String(pressed));
  sound.setAttribute('aria-label', pressed ? 'Unmute sound' : 'Mute sound');
}
setSound(muted);
if (muted) audio.setMuted(true);

for (const level of LEVELS) stage.add(new Option(stageName(level), level.index));

function updateStageLabels() {
  for (const option of stage.options) {
    const index = Number(option.value);
    option.text = stageName(LEVELS[index]) + (best[index] > 0 ? ' · Cleared' : '');
  }
}

function clearInput() {
  inputs.clear();
  gestures.clear();
  keys.clear();
  for (const [action, button] of buttons) {
    delete button.dataset.pressed;
    if (action !== 'hop') button.setAttribute('aria-pressed', 'false');
  }
}

function syncScreen() {
  const { state: s, level } = ride;
  title.hidden = s.phase !== 'title';
  hud.hidden = s.phase !== 'playing';
  overlay.hidden = !hud.hidden || !title.hidden;
  if (!title.hidden) {
    updateStageLabels();
    stage.value = level.index;
  }
  if (!hud.hidden) {
    byId('routeName').textContent = stageName(level);
    syncHUD();
  }
  if (overlay.hidden) return;
  const paused = s.phase === 'paused';
  const won = s.phase === 'victory';
  const final = level.index === LEVELS.length - 1;
  byId('overlayStage').textContent = stageName(level);
  byId('overlayHeading').textContent = paused ? 'Ride paused' : won ? (final ? 'Circuit complete' : 'Stage clear') : 'Trail wipeout';
  byId('overlayMessage').textContent = paused ? 'Take a breather.' : won
    ? `${numbers.format(s.score)} points · Best ${numbers.format(best[level.index] ?? s.score)}`
    : `${Math.floor(clamp(s.distance / (level.finish - RIDE.start), 0, 1) * 100)}% of the trail · ${numbers.format(s.score)} points`;
  resultAction.textContent = paused ? 'RESUME' : won && !final ? 'NEXT STAGE' : 'RIDE AGAIN';
  resultAction.dataset.action = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
}

function syncHUD() {
  const s = ride.state;
  const { level } = ride;
  const fraction = clamp(s.distance / (level.finish - RIDE.start), 0, 1);
  const percent = Math.floor(fraction * 100);
  if (lastScore !== s.score) {
    score.textContent = numbers.format(s.score);
    lastScore = s.score;
  }
  if (lastProgress !== percent) {
    routeFill.style.transform = `scaleX(${fraction})`;
    progress.setAttribute('aria-valuenow', percent);
    lastProgress = percent;
  }
  const gap = level.segments.find(segment => segment.gap && segment.x >= s.x - 12 && segment.x - s.x < 255);
  let prompt = '';
  if (gap) {
    prompt = gap.width > 250 ? 'Long gap ahead · Pedal, then hop at the lip' : 'Gap ahead · Keep your speed';
  } else if (s.time < 4) {
    prompt = touch.matches ? 'Hold to pedal · Tap to hop · Swipe to lean' : 'Hold ↑ to pedal · Space to hop · ← → to lean';
  }
  if (prompt !== lastHint) {
    hint.textContent = prompt;
    lastHint = prompt;
  }
}

function syncInput() {
  const held = [...inputs.values(), ...keys.values()];
  const drag = [...gestures.values()].at(-1);
  const lean = Number(held.includes('forward')) - Number(held.includes('back'));
  ride.act({ type: 'pedal', value: held.includes('pedal') || Boolean(drag) });
  ride.act({ type: 'lean', value: lean || drag?.lean || 0 });
  for (const [action, button] of buttons) {
    button.toggleAttribute('data-pressed', held.includes(action));
    if (action !== 'hop') button.setAttribute('aria-pressed', String(keys.has(action)));
  }
}

function focusForPhase() {
  if (!overlay.hidden) resultAction.focus({ preventScroll: true });
  else if (!title.hidden) byId('play').focus({ preventScroll: true });
  else canvas.focus({ preventScroll: true });
}

function uiAction(action) {
  audio.unlock();
  if (dispatch(action)) focusForPhase();
}

canvas.tabIndex = -1;
stage.addEventListener('change', () => dispatch({ type: 'select_level', value: Number(stage.value) }));
byId('play').addEventListener('click', () => uiAction('start'));
byId('pause').addEventListener('click', () => uiAction('pause'));
byId('stages').addEventListener('click', () => uiAction('title'));
resultAction.addEventListener('click', () => uiAction(resultAction.dataset.action));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  setSound(muted);
  persist();
});

for (const action of ['back', 'forward', 'hop', 'pedal']) {
  const button = byId(action);
  buttons.set(action, button);
  if (action !== 'hop') button.setAttribute('aria-pressed', 'false');
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || ride.state.phase !== 'playing') return;
    event.preventDefault();
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    inputs.set(event.pointerId, action);
    if (action === 'hop') ride.act('hop');
    syncInput();
  });
  for (const type of ['lostpointercapture', 'pointercancel', 'pointerup']) {
    button.addEventListener(type, event => {
      if (inputs.delete(event.pointerId)) syncInput();
    });
  }
  button.addEventListener('click', event => {
    if (event.detail !== 0) return;
    audio.unlock();
    if (action === 'hop') ride.act('hop');
    else {
      const active = keys.get(action) === action;
      if (active) keys.delete(action);
      else keys.set(action, action);
      syncInput();
    }
  });
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || ride.state.phase !== 'playing') return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  gestures.set(event.pointerId, { x: event.clientX, y: event.clientY, time: performance.now(), lean: 0, moved: false });
  syncInput();
});

canvas.addEventListener('pointermove', event => {
  const drag = gestures.get(event.pointerId);
  if (!drag) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved && dy < -30 && Math.abs(dy) > Math.abs(dx) * 1.15) ride.act('hop');
  drag.moved ||= Math.hypot(dx, dy) > 23;
  drag.lean = Math.abs(dx) < 12 ? 0 : clamp(dx / 50, -1, 1);
  syncInput();
});

for (const type of ['lostpointercapture', 'pointercancel', 'pointerup']) {
  canvas.addEventListener(type, event => {
    const drag = gestures.get(event.pointerId);
    if (!drag) return;
    gestures.delete(event.pointerId);
    if (type === 'pointerup' && !drag.moved && performance.now() - drag.time < 245) ride.act('hop');
    syncInput();
  });
}

const binding = {
  ArrowUp: 'pedal', KeyW: 'pedal', ArrowLeft: 'back', KeyA: 'back',
  ArrowRight: 'forward', KeyD: 'forward', Space: 'hop',
};

window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.target === stage) return;
  const phase = ride.state.phase;
  if (['Escape', 'KeyP'].includes(event.code) && (phase === 'playing' || phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) uiAction(phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const action = binding[event.code];
  if (phase !== 'playing' || !action || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  keys.set(event.code, action);
  if (action === 'hop') ride.act('hop');
  syncInput();
});

window.addEventListener('keyup', event => {
  if (keys.delete(event.code)) syncInput();
});

function pauseOnLeave() {
  if (dispatch('pause')) focusForPhase();
  lastTime = undefined;
}
window.addEventListener('blur', pauseOnLeave);
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseOnLeave(); });
new ResizeObserver(renderer.resize).observe(canvas);

function frame(timestamp) {
  const dt = lastTime === undefined ? 0 : clamp((timestamp - lastTime) / 1000, 0, .05);
  lastTime = timestamp;
  const playing = ride.state.phase === 'playing';
  if (playing) ride.step(dt);
  for (const event of ride.events) {
    renderer.onEvent(event);
    audio.onEvent(event);
    if (event.kind === 'victory') {
      const index = ride.level.index;
      best[index] = Math.max(best[index] ?? 0, ride.state.score);
      persist();
    }
  }
  ride.events.length = 0;
  if (playing && ride.state.phase !== 'playing') {
    clearInput();
    syncScreen();
    focusForPhase();
  } else if (playing) syncHUD();
  audio.update(ride);
  renderer.render(ride, dt);
  requestAnimationFrame(frame);
}

syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('stickman-bike');
