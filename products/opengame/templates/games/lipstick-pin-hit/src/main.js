import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { stages, STORAGE_SLOT } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const get = (id) => document.getElementById(id);
const canvas = get('playfield');
const stageSelect = get('stage');
const title = get('title-screen');
const hud = get('hud');
const outcome = get('result-screen');
const playButton = get('play');
const pauseButton = get('pause');
const soundButton = get('sound');
const resultTitle = get('result-title');
const primary = get('result-primary');
const secondary = get('result-secondary');
const roundCallout = get('round-callout');
const ammoPips = get('ammo-pips');
const roundBars = [...document.querySelectorAll('.round-meter i')];
const renderer = createRenderer(canvas);
const audio = createAudio();
const number = new Intl.NumberFormat('en');
let best = 0;
try {
  const saved = Number(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(saved) && saved >= 0) best = Math.floor(saved);
} catch {
  // Storage may be unavailable in embedded previews.
}

const game = createGame((type, data) => {
  renderer.onEvent(type, data, stages[game.state.stage].palette);
  audio.play(type, data);
  if (['stick', 'clear', 'victory'].includes(type)) setBest(game.state.score);
});
const { state } = game;
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const player = 'player-1';
const aliases = { fire: 'shoot', tap: 'shoot', primary: 'shoot' };

window.__omGame = {
  getState() {
    const phase = phases[state.phase];
    const result = phase === 'win' || phase === 'loss' ? phase : null;
    return { selfId: player, players: { [player]: { connected: true, x: 0, z: 0 } }, phase, result };
  },
  getStats() {
    return {
      score: state.score, level: state.round + 1, stage: state.stage + 1, tick: state.tick,
      combo: state.combo, remaining: state.remaining, bestScore: best,
    };
  },
  sendAction,
  runSelfTests,
};

function setBest(score) {
  if (score <= best) return;
  best = score;
  try {
    sdkStorage.setItem(STORAGE_SLOT, String(score));
  } catch {
    // The current session still tracks its best score.
  }
}

function showOutcome() {
  const paused = state.phase === 'paused';
  const won = state.phase === 'victory';
  get('result-kicker').textContent = paused ? stages[state.stage].name : won ? 'GRAND PRIZE' : 'ROUND ' + (state.round + 1);
  resultTitle.textContent = paused ? 'On pause' : won ? 'You struck gold.' : 'Too close.';
  get('result-copy').textContent = paused
    ? 'Ready when you are.'
    : won
      ? `Three rounds cleared · ${number.format(state.score)} points`
      : `Two tubes collided · ${number.format(state.score)} points`;
  primary.textContent = paused ? 'Resume' : won ? 'Play Again' : 'Retry Stage';
  secondary.textContent = 'Stage Select';
  resultTitle.focus({ preventScroll: true });
}

let drawnPhase;
let hudSignature;
function syncUI() {
  if (drawnPhase !== state.phase) {
    drawnPhase = state.phase;
    title.hidden = state.phase !== 'title';
    hud.hidden = state.phase !== 'playing';
    outcome.hidden = !title.hidden || !hud.hidden;
    if (!outcome.hidden) showOutcome();
    else if (!title.hidden) {
      const bestTitle = get('best-title');
      bestTitle.textContent = `Best score · ${number.format(best)}`;
      bestTitle.hidden = best === 0;
    }
  }

  if (hud.hidden) return;
  const cleared = state.countdown > 0;
  const signature = `${state.stage}/${state.round}/${state.score}/${state.remaining}/${cleared}`;
  if (signature === hudSignature) return;
  hudSignature = signature;
  const stage = stages[state.stage];
  const total = stage.rounds[state.round].shots;
  get('score').textContent = number.format(state.score);
  get('stage-name').textContent = stage.name;
  get('round-number').textContent = `Round ${state.round + 1} / ${stage.rounds.length}`;
  get('ammo-count').textContent = `${state.remaining} ${state.remaining === 1 ? 'lipstick' : 'lipsticks'} left`;
  roundCallout.hidden = !cleared;
  get('round-bonus').textContent = cleared ? `+${(state.round + 1) * 250} POINTS` : '';
  roundBars.forEach((bar, i) => {
    bar.classList.toggle('done', i < state.round || (i === state.round && cleared));
    bar.classList.toggle('current', i === state.round && !cleared);
  });

  if (ammoPips.childElementCount !== total) {
    ammoPips.replaceChildren(...Array.from({ length: total }, () => document.createElement('i')));
  }
  Array.from(ammoPips.children, (pip, i) => pip.classList.toggle('used', i >= state.remaining));
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (typeof type !== 'string') return false;
  const normalized = Object.hasOwn(aliases, type) ? aliases[type] : type;
  if (!game.act(normalized)) return false;
  if (['start', 'restart', 'title'].includes(normalized)) renderer.reset();
  syncUI();
  return true;
}

function input(type, focusTarget) {
  audio.unlock();
  if (sendAction(type)) focusTarget?.focus({ preventScroll: true });
}

stages.forEach((stage, index) => {
  const label = `${String(index + 1).padStart(2, '0')} · ${stage.name}`;
  stageSelect.add(new Option(label, String(index)));
});
stageSelect.addEventListener('change', () => game.selectStage(Number(stageSelect.value)));
canvas.tabIndex = -1;
playButton.addEventListener('click', () => input('start', canvas));
pauseButton.addEventListener('click', () => input('pause'));
primary.addEventListener('click', () => input(state.phase === 'paused' ? 'resume' : 'restart', canvas));
secondary.addEventListener('click', () => input('title', playButton));
soundButton.addEventListener('click', () => {
  const enabled = audio.toggle();
  soundButton.setAttribute('aria-pressed', String(!enabled));
  soundButton.setAttribute('aria-label', enabled ? 'Mute sound' : 'Unmute sound');
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0 && state.phase === 'playing') {
    event.preventDefault();
    input('shoot');
  }
});

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' && ['paused', 'playing'].includes(state.phase)) {
    event.preventDefault();
    if (state.phase === 'paused') input('resume', canvas);
    else input('pause');
  } else if (event.code === 'Space' && state.phase === 'playing' &&
      !event.target.closest?.('button, select')) {
    event.preventDefault();
    input('shoot');
  }
});

let previous;
function frame(time) {
  const dt = previous === undefined ? 0 : Math.min(0.05, Math.max(0, (time - previous) / 1000));
  previous = time;
  game.update(dt);
  syncUI();
  renderer.render(state, dt);
  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => {
  previous = undefined;
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});
new ResizeObserver(renderer.resize).observe(canvas);
syncUI();
renderer.render(state, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('lipstick-pin-hit');
