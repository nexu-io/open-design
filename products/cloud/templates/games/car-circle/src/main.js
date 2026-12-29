import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { PALETTE, RULES, STAGES } from './config.js';
import { Race, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { RaceAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('track');
const stagePicker = byId('stage');
const dialog = byId('dialog');
const dialogAction = byId('result-action');
const sound = byId('sound');
const play = byId('play');
const pause = byId('pause');
const race = new Race();

window.__omGame = Object.freeze({
  getState: () => race.state(),
  getStats: () => race.stats(),
  sendAction: (action) => apply(typeof action === 'string' ? action : action?.type, action),
  runSelfTests,
});

const renderer = new Renderer(canvas);
const audio = new RaceAudio();
const STORAGE_SLOT = 'car-circle.v2';

function readRecords() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return Array.from({ length: STAGES.length }, (_, i) => {
      const score = saved?.[i];
      return Number.isFinite(score) && score >= 0 ? score : 0;
    });
  } catch {
    return STAGES.map(() => 0);
  }
}

const records = readRecords();

function recordScore() {
  if (race.score <= records[race.level]) return;
  records[race.level] = race.score;
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records));
  } catch {
    // The race can also run in previews where storage is unavailable.
  }
}

for (const [level, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = level;
  option.textContent = String(level + 1).padStart(2, '0') + '  ' + stage.name;
  stagePicker.append(option);
}

const scoreLabel = byId('score');
const health = byId('health');
const healthPips = Array.from({ length: RULES.health }, () => health.appendChild(document.createElement('i')));
const progress = byId('progress');
const lapText = byId('lap-text');
const formatNumber = new Intl.NumberFormat('en');
let hudScore = -1;
let hudHealth = -1;
let hudLap = '';
let pointer = null;
let steeringCode = null;

function showHud() {
  const stats = race.stats();
  if (hudScore !== stats.score) {
    hudScore = stats.score;
    scoreLabel.textContent = formatNumber.format(stats.score);
  }
  if (hudHealth !== stats.health) {
    hudHealth = stats.health;
    health.setAttribute('aria-label', hudHealth + ' of ' + RULES.health + ' integrity');
    healthPips.forEach((pip, i) => pip.classList.toggle('spent', i >= hudHealth));
  }
  const laps = 'Lap ' + stats.lap + ' / ' + stats.laps;
  if (hudLap !== laps) {
    hudLap = laps;
    lapText.textContent = laps;
  }
  progress.value = stats.distance / stats.laps;
}

function advanceAvailable() {
  return race.phase === 'victory' && race.level + 1 < STAGES.length;
}

function syncScreen() {
  const title = race.phase === 'title';
  const playing = race.phase === 'playing';
  const paused = race.phase === 'paused';
  const won = race.phase === 'victory';
  const modal = !title && !playing;
  byId('intro').hidden = !title;
  byId('start-panel').hidden = !title;
  byId('race-hud').hidden = title;
  byId('race-footer').hidden = !playing;
  pause.hidden = !playing;
  sound.inert = modal;
  dialog.hidden = !modal;
  document.documentElement.style.setProperty('--accent', race.stage.accent);
  document.documentElement.style.setProperty('--driver', PALETTE.driver);
  stagePicker.value = race.level;
  byId('stage-number').textContent = String(race.level + 1).padStart(2, '0');
  byId('stage-name').textContent = race.stage.name;
  byId('stage-laps').textContent = race.stage.laps.length + (race.stage.laps.length === 1 ? ' lap' : ' laps');
  byId('race-name').textContent = race.stage.name;
  showHud();

  if (modal) {
    const best = formatNumber.format(records[race.level]);
    const score = formatNumber.format(race.score);
    byId('result-tag').textContent = race.stage.name;
    byId('result-title').textContent = paused ? 'Race paused'
      : won ? advanceAvailable() ? 'Circuit cleared' : 'Final circuit cleared' : 'Car disabled';
    byId('result-detail').textContent = paused ? 'Resume when you’re ready.' : score + ' pts  ·  Best ' + best;
    dialogAction.firstElementChild.textContent = paused ? 'Resume' : advanceAvailable() ? 'Next circuit' : 'Race again';
    dialogAction.focus({ preventScroll: true });
  }
}

function clearInputs() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  steeringCode = null;
  race.release();
}

function apply(type, payload) {
  const prior = race.phase;
  if (type === 'tap' || type === 'press' || type === 'release') return race.action(type);
  const selected = type === 'select_level';
  const accepted = selected ? race.select(payload?.level - 1) : race.action(type);
  if (!accepted) return false;

  clearInputs();
  if (type !== 'resume' && type !== 'pause') renderer.reset();
  if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'resume') {
    audio.unlock()?.then(() => {
      if (type !== 'resume' && race.phase === 'playing' && race.time < 0.5) audio.cue('start');
    });
    canvas.focus({ preventScroll: true });
  }
  syncScreen();
  if (race.phase === 'title' && prior !== 'title') play.focus({ preventScroll: true });
  return true;
}

stagePicker.addEventListener('change', () => apply('select_level', { level: Number(stagePicker.value) + 1 }));
play.addEventListener('click', () => apply('start'));
pause.addEventListener('click', () => apply('pause'));
sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  sound.setAttribute('aria-pressed', String(audio.enabled));
  if (race.phase === 'playing') canvas.focus({ preventScroll: true });
});
dialogAction.addEventListener('click', () => apply(
  race.phase === 'paused' ? 'resume' : advanceAvailable() ? 'next_level' : 'restart',
));
byId('menu').addEventListener('click', () => apply('menu'));

canvas.addEventListener('pointerdown', (event) => {
  if (race.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  apply('press');
});

function endPointer(event) {
  if (pointer !== event.pointerId) return;
  pointer = null;
  if (!steeringCode) apply('release');
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('lostpointercapture', endPointer);
canvas.addEventListener('pointercancel', (event) => {
  if (pointer !== event.pointerId) return;
  endPointer(event);
  if (!steeringCode) race.release();
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());

const steerCodes = new Set(['Space', 'ArrowRight', 'ArrowUp', 'KeyD']);
window.addEventListener('keydown', (event) => {
  if (event.code === 'Tab' && !dialog.hidden) {
    const menu = byId('menu');
    if ((event.shiftKey && document.activeElement === dialogAction) || (!event.shiftKey && document.activeElement === menu)) {
      event.preventDefault();
      (event.shiftKey ? menu : dialogAction).focus({ preventScroll: true });
    }
    return;
  }

  if (event.code === 'Escape' && (race.phase === 'playing' || race.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) apply(race.phase === 'playing' ? 'pause' : 'resume');
    return;
  }

  if (race.phase === 'playing' && steerCodes.has(event.code) && !event.target.closest('button, select')) {
    event.preventDefault();
    if (!event.repeat && !steeringCode) {
      audio.unlock();
      steeringCode = event.code;
      apply('press');
    }
  }
});
window.addEventListener('keyup', (event) => {
  if (event.code !== steeringCode) return;
  steeringCode = null;
  if (pointer === null) apply('release');
});
window.addEventListener('blur', clearInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) apply('pause');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
syncScreen();

const MAX_FRAME_SECONDS = 0.05;
let previousFrame = performance.now();
let visualTime = 0;

function frame(now) {
  const dt = Math.max(0, Math.min(MAX_FRAME_SECONDS, (now - previousFrame) / 1000));
  previousFrame = now;
  visualTime += dt;
  const prior = race.phase;
  if (prior === 'playing') {
    race.update(dt);
    for (const event of race.drainEvents()) {
      renderer.react(event, race);
      audio.cue(event.type);
    }
    if (race.phase !== prior) {
      clearInputs();
      recordScore();
      syncScreen();
    } else {
      showHud();
    }
  }
  audio.drive(race);
  renderer.draw(race, visualTime, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('car-circle');
