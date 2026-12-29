import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { createGame, isBoosting, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const audio = createAudio();
const player = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'wheel-master.v2.records';
let graphics;
let muted = false;
let records = {};
let previousPhase;
let hudSignature;
let gesture;

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'cabinet', 'track', 'effects', 'garage', 'garage-footer', 'stage', 'stage-index', 'start', 'briefing',
  'hud', 'run-index', 'run-name', 'score', 'power', 'hull', 'charge', 'drive-panel', 'drive-hint',
  'progress', 'progress-text', 'pause', 'boost', 'dialog', 'result-stage', 'result-title',
  'result-description', 'result-stats', 'final-score', 'best', 'final-combo', 'result-action', 'stages', 'retry', 'notice',
].map(id => [id, byId(id)]));

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  const value = input?.value ?? input?.lane ?? input?.level;
  return game.action(type, value);
}

window.__omGame = {
  getState() {
    const state = game.state;
    const phase = phases[state.phase];
    return {
      selfId: player,
      players: { [player]: { connected: true, x: state.x, z: state.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const s = game.state;
    const info = graphics?.info();
    return {
      score: s.score, level: s.level + 1, power: s.power, hull: s.hull, charge: s.charge,
      combo: s.combo, bestCombo: s.bestCombo, smashed: s.smashed, distance: s.z,
      drawCalls: info?.calls ?? 0, triangles: info?.triangles ?? 0,
      tick: s.tick,
    };
  },
  sendAction,
  runSelfTests,
};

try {
  records = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
  if (typeof records !== 'object' || Array.isArray(records)) records = {};
} catch {
  // Scores still work with storage disabled.
}

try {
  graphics = createRenderer(ui.track, ui.effects);
} catch {
  ui.notice.textContent = '3D graphics are unavailable in this browser.';
  ui.notice.hidden = false;
}

const format = new Intl.NumberFormat('en');
const ordinal = index => String(index + 1).padStart(2, '0');
const soundButtons = document.querySelectorAll('.sound');
const segments = (element, count) => Array.from(element.children).forEach((item, i) => {
  item.toggleAttribute('data-full', i < count);
});

STAGES.forEach((stage, index) => {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = stage.name;
  ui.stage.append(option);
});

function dispatch(input) {
  audio.unlock();
  sendAction(input);
  updateUI();
}

function bestScore(state) {
  const record = Number(records[state.level]);
  return Number.isFinite(record) ? record : 0;
}

function saveScore(state) {
  if (state.score <= bestScore(state)) return;
  records[state.level] = state.score;
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records));
  } catch {
    // The current session keeps its best score.
  }
}

function resultAction(state) {
  if (state.phase === 'paused') return 'resume';
  return state.phase === 'victory' && state.level + 1 < STAGES.length ? 'next_level' : 'restart';
}

function updateUI() {
  const state = game.state;
  const { phase, level, score, power, hull, charge, z } = state;
  const stage = STAGES[level];
  const showingTitle = phase === 'title';
  const playing = phase === 'playing';
  const showingDialog = !showingTitle && !playing;
  const boosting = isBoosting(state);
  const percent = Math.floor(100 * z / state.finish);
  const signature = [phase, level, score, hull, power, charge, percent, boosting, z < 24].join('/');
  if (signature === hudSignature) return;
  hudSignature = signature;

  ui.cabinet.dataset.phase = phase;
  ui.garage.hidden = ui['garage-footer'].hidden = !showingTitle;
  ui.hud.hidden = showingTitle;
  ui['drive-panel'].hidden = !playing;
  ui.dialog.hidden = !showingDialog;
  ui.stage.value = String(level);
  ui['stage-index'].textContent = ordinal(level);
  ui.briefing.textContent = stage.briefing;
  ui['run-index'].textContent = 'Stage ' + ordinal(level) + ' / ' + STAGES.length;
  ui['run-name'].textContent = stage.name;

  ui.score.textContent = format.format(score);
  ui.power.textContent = power;
  segments(ui.hull, hull);
  segments(ui.charge, charge);
  ui.hull.setAttribute('aria-label', hull + ' hull remaining');
  ui.boost.disabled = charge !== RULES.maxCharge || boosting;
  ui.boost.firstElementChild.textContent = boosting ? 'Boosting' : 'Overdrive';
  ui.boost.setAttribute('aria-label', boosting ? 'Overdrive active' : 'Overdrive, ' + charge + ' of ' + RULES.maxCharge + ' charge');
  ui.progress.value = percent;
  ui['progress-text'].textContent = percent + '%';
  ui['drive-hint'].textContent = boosting ? 'Overdrive active' :
    charge === RULES.maxCharge ? 'Overdrive ready · Swipe up or press Space' :
      z < 24 ? 'Tap a lane or swipe · Arrow keys to steer' : '';

  if (phase !== previousPhase) {
    const lastPhase = previousPhase;
    previousPhase = phase;
    if (showingTitle && lastPhase) ui.start.focus({ preventScroll: true });
    if (showingDialog) {
      const paused = phase === 'paused';
      const won = phase === 'victory';
      const lastStage = level === STAGES.length - 1;
      if (!paused) saveScore(state);
      ui['result-stage'].textContent = 'Stage ' + ordinal(level) + ' · ' + stage.name;
      ui['result-title'].textContent = paused ? 'Run paused' : won ? (lastStage ? 'Circuit mastered' : 'Stage cleared') : 'Wheel wrecked';
      ui['result-description'].textContent = paused ? 'Resume when you’re ready.' : won ?
        state.smashed + (state.smashed === 1 ? ' barrier smashed.' : ' barriers smashed.') :
        'Collect gears to break tougher barriers and steer around spikes.';
      ui['result-stats'].hidden = paused;
      ui['final-score'].textContent = format.format(score);
      ui.best.textContent = format.format(bestScore(state));
      ui['final-combo'].textContent = state.bestCombo + '×';
      ui['result-action'].textContent = paused ? 'Resume' : won ? (lastStage ? 'Run again' : 'Next stage') : 'Try again';
      ui.retry.hidden = !paused;
      ui['result-action'].focus({ preventScroll: true });
    }
  }
}

ui.start.addEventListener('click', () => dispatch('start'));
ui.stage.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(ui.stage.value) }));
ui.pause.addEventListener('click', () => dispatch('pause'));
ui.boost.addEventListener('click', () => dispatch('boost'));
ui['result-action'].addEventListener('click', () => dispatch(resultAction(game.state)));
ui.stages.addEventListener('click', () => dispatch('menu'));
ui.retry.addEventListener('click', () => dispatch('restart'));
soundButtons.forEach(button => button.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  for (const control of soundButtons) {
    control.textContent = muted ? 'Sound off' : 'Sound on';
    control.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    control.setAttribute('aria-pressed', String(muted));
  }
}));

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const phase = game.state.phase;
  if (event.key === 'Enter' && event.target instanceof HTMLButtonElement) return;
  const directions = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'boost', ' ': 'boost', ArrowDown: 'pause' };
  let action;
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    action = phase === 'paused' ? 'resume' : 'pause';
  } else if (event.key === 'Enter') {
    action = phase === 'title' ? 'start' : phase === 'playing' ? undefined : resultAction(game.state);
  } else if (phase === 'playing') {
    action = directions[event.key];
  }
  if (action) {
    event.preventDefault();
    if (!event.repeat || action === 'left' || action === 'right') dispatch(action);
  }
});

ui.track.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.state.phase !== 'playing') return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
  ui.track.setPointerCapture(event.pointerId);
});
function swipe(dx, dy) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 23) return false;
  if (Math.abs(dx) > Math.abs(dy)) dispatch(dx > 0 ? 'right' : 'left');
  else if (dy < 0) dispatch('boost');
  return true;
}
ui.track.addEventListener('pointermove', event => {
  if (!gesture || event.pointerId !== gesture.id || gesture.swiped) return;
  gesture.swiped = swipe(event.clientX - gesture.x, event.clientY - gesture.y);
});
ui.track.addEventListener('pointerup', event => {
  if (!gesture || event.pointerId !== gesture.id) return;
  if (!gesture.swiped && !swipe(event.clientX - gesture.x, event.clientY - gesture.y)) {
    const rect = ui.track.getBoundingClientRect();
    const fraction = (event.clientX - rect.left) / rect.width;
    dispatch({ type: 'lane', lane: fraction < 0.36 ? -1 : fraction > 0.64 ? 1 : 0 });
  }
  gesture = undefined;
});
ui.track.addEventListener('lostpointercapture', () => { gesture = undefined; });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  sendAction('pause');
  audio.drive(false, 0, false);
  updateUI();
});

let lastTime;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - (lastTime ?? now)) / 1000));
  lastTime = now;
  game.step(dt);
  const state = game.state;
  const events = game.drain();
  events.forEach(event => audio.cue(event.kind, event.combo));
  audio.drive(state.phase === 'playing', state.speed, isBoosting(state));
  graphics?.draw(state, dt, events);
  updateUI();
  requestAnimationFrame(frame);
}
updateUI();
requestAnimationFrame(frame);
bootstrapGameSdk('wheel-master');
