import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, PHYSICS, UPGRADES } from './config.js';
import { createGame, railBetween, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const cabinet = document.querySelector('.cabinet');
const canvas = byId('scene');
const field = byId('field');
const hero = document.querySelector('.title-art');
const dock = document.querySelector('.dock');
const stageSelect = byId('stages');
const summaryAction = byId('summary-action');
const pauseButton = byId('pause');
const soundButton = byId('audio');
const lives = byId('lives');
const progress = byId('progress');
const audio = createAudio();
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const game = createGame();
const { state } = game;
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const money = (value) => `$${value}`;
const stageNumber = (index) => String(index + 1).padStart(2, '0');

let viewport;
let stroke;
let shownPhase;
let shownHud;
let hintDismissed = false;
let accumulator = 0;
let previousFrame;
let animationTime = 0;
let overlayAction = 'resume';

window.__omGame = {
  getState() {
    const phase = phaseNames[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.ball?.x ?? 0, z: state.ball?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.earned, cash: state.cash, level: state.level + 1, tick: state.tick,
      goal: LEVELS[state.level].goal, time: state.time, bounces: state.bounces,
      balls: state.drops, combo: state.combo, bestCombo: state.bestCombo, activeLines: state.rails.length,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

LEVELS.forEach((level, index) => {
  stageSelect.add(new Option(`${stageNumber(index)} · ${level.name}`, String(index)));
});
const lifeDots = Array.from({ length: PHYSICS.drops }, () => lives.appendChild(document.createElement('i')));
const upgrades = UPGRADES.map(({ id, label }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'upgrade';
  const icon = document.createElement('span');
  icon.className = `glyph glyph-${id}`;
  icon.setAttribute('aria-hidden', 'true');
  const title = document.createElement('span');
  title.className = 'upgrade-name';
  title.textContent = label;
  const cost = document.createElement('span');
  cost.className = 'upgrade-cost';
  button.append(icon, title, cost);
  button.addEventListener('click', () => dispatch({ type: 'upgrade', id }));
  byId('upgrades').append(button);
  return { button, cost };
});

function measure() {
  const bounds = cabinet.getBoundingClientRect();
  const slot = field.getBoundingClientRect();
  const artwork = hero.getBoundingClientRect();
  const scale = Math.max(0.01, Math.min(slot.width / FIELD.width, slot.height / FIELD.height));
  if (!viewport || bounds.width !== viewport.width || bounds.height !== viewport.height) renderer.resize(bounds.width, bounds.height);
  viewport = {
    width: bounds.width, height: bounds.height,
    hero: { y: artwork.top - bounds.top, height: artwork.height },
    field: {
      x: slot.left - bounds.left + (slot.width - FIELD.width * scale) / 2,
      y: slot.top - bounds.top + (slot.height - FIELD.height * scale) / 2,
      scale,
    },
  };
}

function showPhase() {
  if (state.phase === shownPhase) return;
  const before = shownPhase;
  shownPhase = state.phase;
  cabinet.dataset.phase = state.phase;
  const title = state.phase === 'title';
  const dialog = ['paused', 'victory', 'gameover'].includes(state.phase);
  const paused = state.phase === 'paused';
  const won = state.phase === 'victory';
  const final = state.level === LEVELS.length - 1;
  byId('title-view').hidden = !title;
  byId('ledger').hidden = title;
  byId('shop').hidden = title;
  pauseButton.hidden = title;
  byId('veil').hidden = !dialog;
  dock.inert = dialog;
  byId('utility-note').textContent = title
    ? `${LEVELS.length} stages · ${PHYSICS.drops} balls per run`
    : `Rails last ${PHYSICS.lineLife} seconds`;
  if (dialog) {
    byId('summary-kicker').textContent = `STAGE ${stageNumber(state.level)}`;
    byId('summary-title').textContent = paused ? 'Paused' : won ? (final ? 'Vault cleared!' : 'Stage cleared!') : 'Run over';
    byId('summary-detail').textContent = paused ? LEVELS[state.level].name : won ? LEVELS[state.level].name : state.reason;
    byId('summary-earned').textContent = money(state.earned);
    byId('summary-combo').textContent = String(state.bestCombo);
    overlayAction = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
    summaryAction.textContent = paused ? 'Resume' : won && !final ? 'Next stage' : 'Play again';
    summaryAction.focus({ preventScroll: true });
  } else if (before) {
    (title ? byId('play') : canvas).focus({ preventScroll: true });
  }
  measure();
}

function updateHud() {
  showPhase();
  const level = LEVELS[state.level];
  const seconds = Math.ceil(state.time);
  const token = [state.phase, state.level, seconds, state.cash, state.earned, state.drops, state.rails.length, ...state.upgrades, hintDismissed].join('|');
  if (token === shownHud) return;
  shownHud = token;
  if (state.phase === 'title') {
    stageSelect.value = String(state.level);
    byId('stage-target').textContent = `${money(level.goal)} goal`;
    byId('hint').hidden = true;
    return;
  }
  byId('cash').textContent = money(state.cash);
  byId('stage-label').textContent = `${stageNumber(state.level)} · ${level.name}`;
  byId('timer').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  byId('timer').classList.toggle('urgent', seconds <= 10);
  byId('earned').textContent = `${money(state.earned)} / ${money(level.goal)}`;
  progress.setAttribute('aria-valuemax', level.goal);
  progress.setAttribute('aria-valuenow', Math.min(state.earned, level.goal));
  byId('progress-fill').style.width = `${Math.min(100, state.earned / level.goal * 100)}%`;
  lives.setAttribute('aria-label', `${state.drops} balls left`);
  lifeDots.forEach((dot, i) => dot.classList.toggle('spent', i >= state.drops));
  byId('active-rails').textContent = `${state.rails.length}/${UPGRADES[1].values[state.upgrades[1]]} rails active`;
  byId('hint').hidden = state.phase !== 'playing' || hintDismissed;
  upgrades.forEach(({ button, cost }, index) => {
    const tier = state.upgrades[index];
    const price = UPGRADES[index].costs[tier];
    button.disabled = state.phase !== 'playing' || price === undefined || state.cash < price;
    cost.textContent = price === undefined ? 'Maxed' : `${money(price)} · Lv ${tier + 1}`;
    button.setAttribute('aria-label', `${UPGRADES[index].label}, ${cost.textContent}`);
  });
}

function cancelStroke() {
  if (!stroke) return;
  if (canvas.hasPointerCapture(stroke.id)) canvas.releasePointerCapture(stroke.id);
  stroke = null;
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const wasPlaying = state.phase === 'playing';
  const accepted = game.action(action);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level'].includes(type)) {
    accumulator = 0;
    hintDismissed = false;
    canvas.focus({ preventScroll: true });
  }
  if (type === 'select_level') hintDismissed = false;
  if (type === 'draw') hintDismissed = true;
  if (wasPlaying !== (state.phase === 'playing') || type === 'restart') cancelStroke();
  updateHud();
  return true;
}

function pointFrom(event) {
  const { left, top } = canvas.getBoundingClientRect();
  const { x, y, scale } = viewport.field;
  return { x: (event.clientX - left - x) / scale, y: (event.clientY - top - y) / scale };
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', (event) => {
  if (state.phase !== 'playing' || stroke || event.button !== 0) return;
  const point = pointFrom(event);
  if (point.x < 0 || point.x > FIELD.width || point.y < 14 || point.y > FIELD.drain) return;
  audio.unlock();
  canvas.focus({ preventScroll: true });
  stroke = { id: event.pointerId, from: point, to: point };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (stroke?.id === event.pointerId) stroke.to = pointFrom(event);
});
canvas.addEventListener('pointerup', (event) => {
  if (stroke?.id !== event.pointerId) return;
  const { from } = stroke;
  cancelStroke();
  dispatch({ type: 'draw', from, to: pointFrom(event) });
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, (pointer) => {
    if (stroke?.id === pointer.pointerId) cancelStroke();
  });
}

stageSelect.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageSelect.value) }));
byId('play').addEventListener('click', () => { audio.unlock(); dispatch('start'); });
pauseButton.addEventListener('click', () => dispatch('pause'));
summaryAction.addEventListener('click', () => { audio.unlock(); dispatch(overlayAction); });
byId('stage-menu').addEventListener('click', () => dispatch('title'));
soundButton.addEventListener('click', () => {
  const enabled = audio.toggle();
  soundButton.setAttribute('aria-pressed', String(enabled));
  byId('sound-label').textContent = enabled ? 'Sound on' : 'Sound off';
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !byId('veil').hidden) {
    const secondary = byId('stage-menu');
    if (event.shiftKey && document.activeElement === summaryAction) {
      event.preventDefault();
      secondary.focus();
    } else if (!event.shiftKey && document.activeElement === secondary) {
      event.preventDefault();
      summaryAction.focus();
    }
  }
  if (event.key === 'Escape' && ['playing', 'paused'].includes(state.phase)) {
    event.preventDefault();
    dispatch(state.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.code !== 'Space' || event.repeat || event.target.closest('button, select') || state.phase !== 'playing' || !state.ball) return;
  event.preventDefault();
  audio.unlock();
  dispatch('draw');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
  previousFrame = undefined;
});

function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min((now - previousFrame) / 1000, 0.05);
  previousFrame = now;
  animationTime += dt;
  if (state.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && state.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
  } else {
    accumulator = 0;
  }
  if (state.phase !== 'playing') cancelStroke();
  const events = game.drainEvents();
  for (const { type, combo } of events) audio.play(type, combo);
  updateHud();
  const preview = stroke ? railBetween(stroke.from, stroke.to) : null;
  renderer.render(state, viewport, preview, animationTime, dt, events);
  requestAnimationFrame(frame);
}

updateHud();
new ResizeObserver(measure).observe(cabinet);
requestAnimationFrame(frame);
bootstrapGameSdk('3ix3eq7jt7nfxngibmkhvh-sv');
