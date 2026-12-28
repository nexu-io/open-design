import { bootstrapGameSdk } from './sdk.js';
import { MODES, RULES, STAGES } from './config.js';
import { advance, createGame, runSelfTests, tap } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const el = id => document.getElementById(id);
const stageSelect = el('stage-select');
const modes = [...document.querySelectorAll('[data-mode]')];
const pedals = { left: el('left'), right: el('right') };
const audio = createAudio();
const format = new Intl.NumberFormat('en-US');
let game = createGame();
let lastFrame = null;
let shownIndex = -1;
let shownLives = -1;
let time = 0;
let overlayAction = 'resume';

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.x, z: game.z } },
    phase: game.phase,
    result: game.result,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, stageCount: STAGES.length, tick: game.tick,
    elapsed: game.elapsed, combo: game.combo, bestCombo: game.bestCombo,
    lives: game.lives, completed: game.index, target: game.stage.pattern.length,
  };
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests });
const renderer = createRenderer(el('pitch'));

function syncSelection() {
  const mode = game.stage.mode;
  modes.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
  stageSelect.replaceChildren(...STAGES.flatMap((stage, index) => {
    if (stage.mode !== mode) return [];
    return [new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, String(index))];
  }));
  stageSelect.value = String(game.level);
}

function updateHud() {
  if (shownIndex !== game.index) {
    el('score').textContent = format.format(game.score);
    el('objective').textContent = `${MODES[game.stage.mode].goal} ${game.index}/${game.stage.pattern.length}`;
    Array.from(el('progress').children).forEach((segment, index) => segment.classList.toggle('filled', index < game.index));
    shownIndex = game.index;
  }
  if (shownLives !== game.lives) {
    el('lives').setAttribute('aria-label', `${game.lives} balls left`);
    Array.from(el('lives').children).forEach((ball, index) => ball.classList.toggle('spent', index >= game.lives));
    shownLives = game.lives;
  }
}

function updatePhase(moveFocus = true) {
  const { phase, stage, level } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  el('title-view').hidden = !ready;
  el('hud').hidden = ready;
  el('controls').hidden = !playing;
  el('pause').disabled = !playing;
  el('overlay').hidden = ready || playing;

  if (ready || playing) {
    if (moveFocus) (ready ? el('play') : el('pitch')).focus({ preventScroll: true });
    return;
  }

  const paused = phase === 'paused';
  const won = phase === 'win';
  const final = level === STAGES.length - 1;
  el('overlay-label').textContent = `STAGE ${String(level + 1).padStart(2, '0')} · ${stage.name.toUpperCase()}`;
  el('overlay-title').textContent = paused ? 'TRAINING PAUSED' : won ? (final ? 'FINAL CLEARED' : 'STAGE CLEAR') : 'OUT OF BALLS';
  el('overlay-detail').textContent = paused ? 'Your drill will pick up where you left it.'
    : `${format.format(game.score)} points · Best streak ${game.bestCombo}`;
  overlayAction = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
  el('overlay-primary').textContent = paused ? 'RESUME' : overlayAction === 'next_level' ? 'NEXT STAGE' : 'PLAY AGAIN';
  if (moveFocus) el('overlay-primary').focus({ preventScroll: true });
}

function load(level, phase, moveFocus = true) {
  if (!Number.isInteger(level) || !STAGES[level]) return false;
  game = createGame(level, phase);
  lastFrame = null;
  shownIndex = -1;
  shownLives = -1;
  renderer.reset();
  const mode = MODES[game.stage.mode];
  el('drill').textContent = `${mode.name.toUpperCase()} / ${String(level + 1).padStart(2, '0')}`;
  el('drill-name').textContent = game.stage.name;
  el('guide').textContent = mode.guide;
  el('progress').replaceChildren(...game.stage.pattern.map(() => document.createElement('i')));
  el('lives').replaceChildren(...Array.from({ length: RULES.lives }, () => document.createElement('i')));
  Object.values(pedals).forEach((button, index) => {
    button.querySelector('span').textContent = mode.controls[index];
    button.classList.remove('pressed');
  });
  syncSelection();
  updateHud();
  updatePhase(moveFocus);
  if (phase === 'playing') {
    const round = game;
    audio.unlock(() => {
      if (game === round && game.phase === 'playing') audio.cue({ type: 'start' }, game.stage.mode);
    });
  }
  return true;
}

function showEvents() {
  for (const event of game.events.splice(0)) {
    renderer.burst(event, game);
    audio.cue(event, game.stage.mode);
    if (event.type === 'win' || event.type === 'loss') updatePhase();
  }
  updateHud();
}

// Host stage numbers are one-based. Gameplay actions use the same input buffer as the pedals.
function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start': return load(request.level === undefined ? game.level : request.level - 1, 'playing');
    case 'restart': return load(game.level, 'playing');
    case 'next_level': return game.phase === 'win' && load(game.level + 1, 'playing');
    case 'stage_select': return load(request.level === undefined ? game.level : request.level - 1, 'ready');
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      game.pending = null;
      Object.values(pedals).forEach(button => button.classList.remove('pressed'));
      updatePhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      lastFrame = null;
      game.phase = 'playing';
      updatePhase();
      return true;
    case 'left':
    case 'right':
    case 'both':
    case 'tap_left':
    case 'tap_right':
    case 'tap_both':
    case 'tap': {
      const direction = request.type === 'tap' ? request.direction : request.type.replace('tap_', '');
      if (!Object.hasOwn(pedals, direction) && direction !== 'both') return false;
      const applied = tap(game, direction);
      showEvents();
      return applied;
    }
    default: return false;
  }
}

el('play').addEventListener('click', () => sendAction('start'));
el('pause').addEventListener('click', () => sendAction('pause'));
el('overlay-primary').addEventListener('click', () => sendAction(overlayAction));
el('overlay-secondary').addEventListener('click', () => sendAction('stage_select'));
el('sound').addEventListener('click', event => {
  const muted = audio.toggle();
  audio.unlock();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.textContent = muted ? 'Sound muted' : 'Sound on';
});

stageSelect.addEventListener('change', () => {
  const level = Number(stageSelect.value);
  load(level, 'ready', false);
});
modes.forEach(button => button.addEventListener('click', () => {
  const level = STAGES.findIndex(stage => stage.mode === button.dataset.mode);
  if (game.stage.mode !== button.dataset.mode) load(level, 'ready', false);
}));

function press(direction) {
  if (game.phase !== 'playing') return;
  audio.unlock();
  if (direction === 'both') Object.values(pedals).forEach(button => button.classList.add('pressed'));
  else pedals[direction].classList.add('pressed');
  sendAction(direction);
}

for (const [direction, button] of Object.entries(pedals)) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    press(direction);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(event, () => button.classList.remove('pressed'));
  }
  button.addEventListener('click', event => {
    if (event.detail !== 0) return;
    press(direction);
    button.classList.remove('pressed');
  });
}

const keyboardDirections = { KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'both' };
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  const direction = keyboardDirections[event.code];
  if (game.phase !== 'playing' || !direction) return;
  if (event.code === 'Space' && event.target === el('pause')) return;
  event.preventDefault();
  if (!event.repeat) press(direction);
});
window.addEventListener('keyup', event => {
  const direction = keyboardDirections[event.code];
  if (direction === 'both') Object.values(pedals).forEach(button => button.classList.remove('pressed'));
  else if (direction) pedals[direction].classList.remove('pressed');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
window.addEventListener('blur', () => Object.values(pedals).forEach(button => button.classList.remove('pressed')));

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, RULES.frameLimit);
  lastFrame = now;
  if (game.phase !== 'paused') time += dt;
  advance(game, dt);
  showEvents();
  renderer.render(game, time, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

load(0, 'ready', false);
requestAnimationFrame(frame);
bootstrapGameSdk('dual-hand-soccer');
