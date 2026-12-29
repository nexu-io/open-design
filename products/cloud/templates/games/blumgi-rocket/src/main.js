import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PHYSICS, clamp } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const { s } = game;
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'slipstream-circuit-v2';
let saved = {};
try {
  const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (data && typeof data === 'object' && !Array.isArray(data)) saved = data;
} catch {
  // Private browsing and embedded previews may disable storage.
}
let muted = saved.muted === true;

function persist() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(saved));
  } catch {
    // The current race remains playable without storage.
  }
}

window.__omGame = {
  getState() {
    const phase = phases[s.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: s.phase === 'title' ? 0 : s.car.x, z: s.phase === 'title' ? 0 : s.car.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: s.score, level: s.index + 1, tick: s.tick, elapsed: s.elapsed, jumps: s.jumps,
      rings: s.picked, combo: s.bestCombo, speed: Math.round(s.car.vx),
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

const $ = id => document.getElementById(id);
const cabinet = $('cabinet');
const canvas = $('track');
const title = $('title-panel');
const preview = $('stage-preview');
const stages = $('stages');
const hud = $('race-hud');
const status = $('status-panel');
const primary = $('status-primary');
const secondary = $('status-secondary');
const pause = $('pause');
const sound = $('sound');
const renderer = createRenderer(canvas);
const audio = createAudio();
audio.setMuted(muted);

const score = $('race-score');
const time = $('race-time');
const speed = $('race-speed');
const progress = $('race-progress');
const charge = $('charge-meter');
const chargeLabel = $('charge-label');
const controls = $('control-copy');
const touch = matchMedia('(pointer: coarse)');
let pointer;
let holding = false;
let phase;
let selected = -1;
let failReason = '';
let pending = [];
let accumulator = 0;

for (const [index, level] of LEVELS.entries()) {
  stages.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, String(index)));
}

function write(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function meter(node, value) {
  const shown = String(Math.round(value * 100));
  if (node.getAttribute('aria-valuenow') === shown) return;
  node.setAttribute('aria-valuenow', shown);
  node.firstElementChild.style.transform = `scaleX(${value})`;
}

function refreshSound() {
  sound.setAttribute('aria-pressed', String(muted));
  const label = muted ? 'Unmute sound' : 'Mute sound';
  sound.setAttribute('aria-label', label);
  sound.title = label;
}

function resetInput() {
  const activePointer = pointer?.id;
  pointer = undefined;
  holding = false;
  if (activePointer !== undefined && canvas.hasPointerCapture(activePointer)) canvas.releasePointerCapture(activePointer);
  accumulator = 0;
}

function refresh() {
  const ready = s.phase === 'title';
  const playing = s.phase === 'playing';
  const paused = s.phase === 'paused';
  const won = s.phase === 'victory';
  if (selected !== s.index) {
    selected = s.index;
    stages.value = String(selected);
    const number = String(selected + 1).padStart(2, '0');
    write($('course-region'), `STAGE ${number} / ${s.level.region.toUpperCase()}`);
    write($('course-name'), s.level.name);
    write($('race-stage'), `${number} / ${s.level.name}`);
  }
  if (phase !== s.phase) {
    phase = s.phase;
    cabinet.dataset.phase = phase;
    title.hidden = preview.hidden = !ready;
    hud.hidden = ready;
    pause.hidden = !playing;
    status.hidden = ready || playing;
    sound.inert = !status.hidden;
    canvas.tabIndex = status.hidden ? 0 : -1;
    if (ready) $('play').focus({ preventScroll: true, focusVisible: false });
    if (playing) canvas.focus({ preventScroll: true, focusVisible: false });
    if (!status.hidden) {
      const last = s.index === LEVELS.length - 1;
      write($('status-overline'), paused ? 'RACE PAUSED' : won ? 'FINISH BEACON REACHED' : 'RUN ENDED');
      write($('status-title'), paused ? 'Take a breath.' : won ? (last ? 'Circuit cleared.' : 'Stage cleared.') : 'Off the track.');
      write($('status-copy'), paused ? s.level.hint : won
        ? `${s.score.toLocaleString()} points · ${s.elapsed.toFixed(2)} s · ${s.picked}/${s.rings.length} rings`
        : failReason);
      write(primary, paused ? 'Resume' : won ? (last ? 'Play again' : 'Next stage') : 'Retry');
      write(secondary, 'Restart');
      secondary.hidden = !paused;
      primary.focus({ preventScroll: true });
    }
  }
  if (ready) {
    const best = Number(saved.best?.[s.index]);
    write($('course-hint'), best > 0 ? `Best: ${best.toLocaleString()} points` : s.level.hint);
  }
  if (!ready) {
    write(score, s.score.toLocaleString());
    write(time, `${s.elapsed.toFixed(2)} s`);
    write(speed, `${Math.round(s.car.vx * 0.47)} km/h`);
    meter(progress, clamp((s.car.x - 104) / (s.level.finish - 104), 0, 1));
    meter(charge, s.charge);
    const runway = s.level.runs[s.car.ground];
    const approachingGap = runway && s.car.ground < s.level.runs.length - 1 && runway.at(-1)[0] - s.car.x < 43;
    const groundHint = s.charging ? (s.charge >= 1 ? 'FULL CHARGE' : 'CHARGING') : 'ROCKET READY';
    write(chargeLabel, runway ? (approachingGap ? (s.charging ? 'RELEASE NOW' : 'JUMP NOW') : groundHint)
      : s.car.airBurst ? 'AIR BURST READY' : 'AIR BURST USED');
  }
  const keyboardHint = 'Hold Space to charge · Release to launch';
  const pointerHint = 'Hold to charge · Release to launch · Swipe up for lift';
  const fullHint = touch.matches ? pointerHint : keyboardHint;
  write(controls, playing && s.car.ground < 0
    ? (s.car.airBurst ? (touch.matches ? 'Tap for an air burst' : 'Tap or press Space for an air burst') : 'Aim for the next runway')
    : playing && s.elapsed > 1 && s.jumps === 0 && !s.charging ? s.level.hint : fullHint);
}

function handleEvents() {
  const events = game.drainEvents();
  for (const event of events) {
    if (event.type === 'crash') failReason = event.reason;
    if (event.type === 'finish') {
      const best = saved.best && typeof saved.best === 'object' ? saved.best : {};
      best[s.index] = Math.max(Number(best[s.index]) || 0, s.score);
      saved.best = best;
      persist();
    }
  }
  pending.push(...events);
  audio.play(events, s.combo);
}

function dispatch(input) {
  const before = s.phase;
  game.action(input);
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  if (before !== s.phase || ['start', 'restart', 'next_level'].includes(type)) resetInput();
  handleEvents();
  refresh();
}

function act(type) {
  audio.unlock();
  dispatch(type);
}

$('play').addEventListener('click', () => act('start'));
stages.addEventListener('change', () => dispatch({ type: 'select', level: Number(stages.value) }));
pause.addEventListener('click', () => act('pause'));
$('course-menu').addEventListener('click', () => act('menu'));
primary.addEventListener('click', () => act(s.phase === 'paused' ? 'resume' : s.phase === 'victory' ? 'next_level' : 'restart'));
secondary.addEventListener('click', () => act('restart'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  saved.muted = muted;
  persist();
  refreshSound();
});

canvas.addEventListener('pointerdown', event => {
  if (s.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  if (holding) return;
  pointer = { id: event.pointerId, y: event.clientY, x: event.clientX };
  canvas.setPointerCapture(event.pointerId);
  act('charge_start');
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const travel = pointer.y - event.clientY;
  const distance = Math.hypot(travel, event.clientX - pointer.x);
  const steer = distance >= 24 ? clamp(travel / 84, -1, 1) : 0;
  pointer = undefined;
  dispatch({ type: 'charge_end', steer });
});

function cancelPointer(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = undefined;
  dispatch('charge_cancel');
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);
canvas.addEventListener('contextmenu', event => event.preventDefault());

window.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !status.hidden) {
    const buttons = [...status.querySelectorAll('button:not([hidden])')];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.repeat) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (s.phase === 'playing' || s.phase === 'paused') {
      event.preventDefault();
      act(s.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (s.phase !== 'playing' || !['Space', 'ArrowUp'].includes(event.code)
      || event.target.closest?.('button, select') || pointer) return;
  event.preventDefault();
  if (holding) return;
  holding = event.code;
  act('charge_start');
});

window.addEventListener('keyup', event => {
  if (holding !== event.code) return;
  event.preventDefault();
  holding = false;
  dispatch({ type: 'charge_end', steer: event.code === 'ArrowUp' ? 0.75 : 0 });
});

function pauseOnLeave() {
  if (s.phase === 'playing') dispatch('pause');
}
window.addEventListener('blur', pauseOnLeave);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseOnLeave();
});

let previous = performance.now();
function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, 0.05);
  previous = now;
  if (s.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && s.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
    if (s.phase !== 'playing') resetInput();
    handleEvents();
    refresh();
  }
  renderer.draw(s, dt, pending);
  pending = [];
  audio.motor(s);
  requestAnimationFrame(frame);
}

refreshSound();
refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('blumgi-rocket');
