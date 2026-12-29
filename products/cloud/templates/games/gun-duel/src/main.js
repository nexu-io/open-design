import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES, VIEW } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = document.querySelector('.cabinet');
const canvas = byId('arena');
const audio = createAudio();
const renderer = createRenderer(canvas);
const game = createGame(event => {
  renderer.emit(event, game.state);
  audio.play(event);
});
const { state } = game;
const stageInput = byId('stage');
const portrait = matchMedia('(max-aspect-ratio: 4/5)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const signal = byId('signal');
const popup = byId('popup');
const timer = byId('timer-fill');
const hint = byId('hint').querySelector('span');
let previousView = '';
let primaryAction = '';
let muted = false;
let gesture = null;

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const pulse = ['fire', 'shoot', 'tap', 'swipe', 'draw'].includes(type);
  const accepted = type === 'select_level'
    ? game.select(action.level - 1)
    : game.act(pulse ? 'fire' : type);
  if (accepted) renderUI();
  return accepted;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.x, z: state.z } },
      phase: state.phase,
      result: state.phase === 'win' || state.phase === 'loss' ? state.phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.level + 1, shields: state.shields,
      roundsWon: state.wins, combo: state.streak, bestCombo: state.bestStreak,
      reactionMs: state.reaction, tick: state.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function number(value) {
  return String(value).padStart(2, '0');
}

for (const [index, stage] of STAGES.entries()) {
  stageInput.add(new Option(number(index + 1) + ' / ' + stage.name, index));
}

function segments(element, active, total) {
  const pips = Array.from({ length: total }, (_, index) => {
    const pip = document.createElement('i');
    pip.classList.toggle('active', index < active);
    pip.setAttribute('aria-hidden', 'true');
    return pip;
  });
  element.setAttribute('aria-label', active + ' of ' + total);
  element.replaceChildren(...pips);
}

function signalText() {
  if (state.beat === 'draw') return ['SIGNAL LIVE', 'DRAW!', 'draw'];
  if (state.beat === 'hold') return ['WAIT FOR DRAW', 'HOLD', 'quiet'];
  if (state.beat === 'intro') return ['ROUND ' + number(state.attempt + 1), 'READY', 'quiet'];
  if (state.outcome === 'early') return ['SHIELD LOST', 'TOO SOON', 'miss'];
  if (state.outcome === 'late') return ['SHIELD LOST', 'TOO LATE', 'miss'];
  const caption = state.reaction <= RULES.perfect * 1000 ? 'PERFECT PULSE' : 'ROUND WON';
  return [caption + ' · ' + state.reaction + ' MS', 'HIT!', 'hit'];
}

function renderUI() {
  const view = [state.phase, state.level, state.beat, state.attempt, state.outcome, state.wins, state.shields].join('/');
  if (view === previousView) return;
  previousView = view;
  const stage = STAGES[state.level];
  const ready = state.phase === 'ready';
  const playing = state.phase === 'playing';
  const paused = state.phase === 'paused';
  const won = state.phase === 'win';
  cabinet.dataset.phase = state.phase;
  byId('title-screen').hidden = !ready;
  byId('fight').hidden = ready;
  byId('pause').hidden = !playing;
  byId('pulse').hidden = !playing;
  byId('modal').hidden = ready || playing;
  byId('location').textContent = stage.name;
  byId('stage-number').textContent = 'STAGE ' + number(state.level + 1) + ' / ' + STAGES.length;
  stageInput.value = state.level;
  byId('rival').textContent = stage.rival.toUpperCase();
  byId('score').textContent = String(state.score).padStart(4, '0');
  segments(byId('shields'), state.shields, RULES.shields);
  segments(byId('rounds'), state.wins, stage.rounds);

  const [label, title, tone] = signalText();
  byId('signal-label').textContent = label;
  byId('signal-title').textContent = title;
  signal.dataset.tone = tone;
  popup.hidden = !playing || tone !== 'hit';
  popup.textContent = '+' + state.points + (state.streak > 1 ? '  /  ' + state.streak + ' STREAK' : '');
  hint.textContent = playing && state.beat === 'hold'
    ? 'A flash can be a decoy. Wait for DRAW!'
    : 'Tap, swipe, or press Space to pulse';

  if (!ready && !playing) {
    const last = state.level === STAGES.length - 1;
    primaryAction = paused ? 'resume' : won && !last ? 'next_level' : 'restart';
    byId('modal-label').querySelector('span').textContent = stage.name.toUpperCase();
    byId('modal-title').textContent = paused ? 'Duel paused' : won ? (last ? 'Circuit cleared' : 'Duel won') : 'Shields down';
    byId('modal-detail').textContent = paused
      ? 'The signal will pick up where you left off.'
      : state.score.toLocaleString() + ' points · ' + state.bestStreak + ' best streak';
    byId('modal-primary').textContent = paused ? 'Resume duel' : won && !last ? 'Next stage' : 'Play again';
    byId('modal-primary').focus({ preventScroll: true });
  }
  byId('announcer').textContent = playing ? title : ready ? '' : byId('modal-title').textContent;
}

function interact(type) {
  audio.unlock();
  return sendAction(type);
}

byId('play').addEventListener('click', () => interact('start'));
byId('pause').addEventListener('click', () => interact('pause'));
byId('pulse').addEventListener('click', () => interact('fire'));
byId('modal-primary').addEventListener('click', () => interact(primaryAction));
byId('modal-secondary').addEventListener('click', () => {
  interact('menu');
  stageInput.focus({ preventScroll: true });
});
stageInput.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageInput.value) + 1 }));
byId('sound').addEventListener('click', event => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  const button = event.currentTarget;
  button.textContent = muted ? 'Sound off' : 'Sound on';
  button.setAttribute('aria-pressed', String(muted));
});
byId('sound').setAttribute('aria-label', 'Mute sound');

cabinet.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || !event.isPrimary || event.button !== 0 || event.target.closest('button, select')) return;
  audio.unlock();
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, fired: false };
  cabinet.setPointerCapture(event.pointerId);
});
cabinet.addEventListener('pointermove', event => {
  if (!gesture || gesture.id !== event.pointerId || gesture.fired) return;
  if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < RULES.swipeDistance) return;
  gesture.fired = true;
  sendAction('swipe');
});
cabinet.addEventListener('pointerup', event => {
  if (!gesture || gesture.id !== event.pointerId) return;
  if (!gesture.fired) sendAction('tap');
  gesture = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  cabinet.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.code === 'Escape' || (event.code === 'KeyP' && !event.target.closest?.('select'))) {
    if (state.phase === 'playing' || state.phase === 'paused') {
      event.preventDefault();
      interact(state.phase === 'paused' ? 'resume' : 'pause');
    }
    return;
  }
  if (event.code !== 'Space' || event.target.closest?.('button, select')) return;
  if (state.phase === 'playing' || state.phase === 'ready') {
    event.preventDefault();
    interact(state.phase === 'ready' ? 'start' : 'fire');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    gesture = null;
    sendAction('pause');
  }
});

new ResizeObserver(() => {
  const pixelRatio = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
  const h = Math.max(1, Math.round(w * VIEW.height / VIEW.width));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}).observe(canvas);

let previousTime;
function frame(now) {
  const dt = Math.max(0, Math.min((now - (previousTime ?? now)) / 1000, RULES.maxDelta));
  previousTime = now;
  game.update(dt);
  renderUI();
  timer.style.transform = 'scaleX(' + Math.max(0, 1 - state.elapsed / state.duration) + ')';
  if (!popup.hidden) {
    const progress = state.elapsed / state.duration;
    popup.style.transform = 'translate(-50%, ' + (reduced.matches ? 0 : -42 * progress) + 'px)';
    popup.style.opacity = String(Math.min(1, (1 - progress) * 3));
  }
  renderer.render(dt, state, state.phase === 'ready' && !portrait.matches);
  requestAnimationFrame(frame);
}

renderUI();
requestAnimationFrame(frame);
bootstrapGameSdk('gun-duel');
