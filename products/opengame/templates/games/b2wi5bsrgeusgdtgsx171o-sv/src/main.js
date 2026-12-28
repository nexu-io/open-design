import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, MAX_DT, RELAYS, STORAGE_SLOT } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('field');
const titleScreen = byId('title-screen');
const stagePicker = byId('stage');
const hud = byId('hud');
const score = byId('score');
const fuses = byId('fuses');
const circuit = byId('circuit');
const progressLabel = byId('progress-label');
const progressFill = byId('progress-track').firstElementChild;
const instruction = hud.querySelector('.instruction');
const prompt = byId('prompt');
const hint = byId('hint');
const pause = byId('pause');
const resultScreen = byId('result-screen');
const resultTitle = byId('result-title');
const resultLabel = byId('result-label');
const resultDetail = byId('result-detail');
const primary = byId('continue');
const secondary = byId('secondary');
const sound = byId('sound');
const soundLabel = byId('sound-label');
const announcement = byId('announcement');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const game = createGame();
const renderer = createRenderer(canvas);
const { state } = game;
let lastSnapshot = '';
let lastPhase;
let soundEnabled = true;
try { soundEnabled = sdkStorage.getItem(STORAGE_SLOT) !== 'off'; } catch {}

const audio = createAudio(soundEnabled);
const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const playerId = 'player-1';
const pad = (value, digits = 2) => String(value).padStart(digits, '0');

function syncSound() {
  sound.setAttribute('aria-pressed', String(soundEnabled));
  soundLabel.textContent = soundEnabled ? 'SOUND ON' : 'SOUND OFF';
}

function syncHud() {
  const { phase, stage, step, cooldown, combo } = state;
  const relay = game.target();
  const armed = cooldown <= 0;
  const snapshot = [phase, stage, step, state.score, state.fuses, armed].join('/');
  if (snapshot === lastSnapshot) return;
  lastSnapshot = snapshot;
  const isTitle = phase === 'title';
  const playing = phase === 'playing';
  const won = phase === 'victory';
  const lost = phase === 'gameover';
  const paused = phase === 'paused';
  const final = stage === LEVELS.length - 1;
  const phaseChanged = lastPhase !== undefined && phase !== lastPhase;
  lastPhase = phase;

  cabinet.dataset.phase = phase;
  titleScreen.hidden = !isTitle;
  hud.hidden = isTitle;
  instruction.hidden = !playing;
  resultScreen.hidden = !(won || lost || paused);
  pause.hidden = !playing;
  stagePicker.value = String(stage);

  if (isTitle) {
    if (phaseChanged) byId('play').focus({ preventScroll: true });
    announcement.textContent = '';
    return;
  }

  score.textContent = pad(state.score, 5);
  fuses.setAttribute('aria-label', `${state.fuses} fuses remaining`);
  Array.from(fuses.children).forEach((element, i) => element.toggleAttribute('data-live', i < state.fuses));
  circuit.textContent = `${pad(stage + 1)} / ${game.level().name.toUpperCase()}`;
  const total = game.level().route.length;
  progressLabel.textContent = `${step} / ${total} RELAYS`;
  progressFill.style.transform = `scaleX(${step / total})`;
  prompt.textContent = step === 0 && !armed ? 'Get ready' : 'Tap the lit relay';
  hint.textContent = playing && armed ? `Relay ${relay + 1} · Tap or press ${relay + 1}` : 'Tap or press its number';

  if (playing) {
    const cue = armed ? `Relay ${relay + 1}. ${state.fuses} fuses remaining.` : step === 0 ? 'Get ready.' : '';
    if (cue && announcement.textContent !== cue) announcement.textContent = cue;
    if (!armed && step > 0) announcement.textContent = combo > 1 ? `Chain ${combo}.` : '';
    if (phaseChanged) canvas.focus({ preventScroll: true });
    return;
  }

  resultLabel.textContent = paused ? 'CIRCUIT PAUSED' : won ? 'CURRENT STABLE' : 'POWER INTERRUPTED';
  resultTitle.textContent = paused ? 'On standby' : won ? (final ? 'Grid stabilized' : 'Circuit closed') : 'Blackout';
  resultDetail.textContent = paused ? 'Your charge is holding.' : `${state.score.toLocaleString()} points · ${step}/${total} relays`;
  primary.textContent = paused ? 'RESUME' : won && !final ? 'NEXT CIRCUIT' : won ? 'REPLAY CIRCUIT' : 'TRY AGAIN';
  secondary.hidden = !paused && !(won && !final);
  secondary.textContent = 'Restart circuit';
  if (phaseChanged) {
    announcement.textContent = resultTitle.textContent;
    primary.focus({ preventScroll: true });
  }
}

function sendAction(action) {
  const applied = game.action(action);
  if (applied) syncHud();
  return applied;
}

window.__omGame = {
  getState() {
    const phase = publicPhase[state.phase];
    const relay = RELAYS[state.lastRelay];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: relay?.[0] ?? 0, z: relay?.[1] ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: state.tick, level: state.stage + 1, score: state.score, best: state.best,
      relays: state.step, fuses: state.fuses, combo: state.combo, timeRemaining: state.timer,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  stagePicker.add(new Option(`${pad(index + 1)}  /  ${level.name}`, String(index)));
}
stagePicker.addEventListener('change', () => sendAction({ type: 'select', stage: Number(stagePicker.value) }));
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
pause.addEventListener('click', () => sendAction('pause'));
primary.addEventListener('click', () => {
  audio.unlock();
  sendAction(state.phase === 'paused' ? 'resume' :
    state.phase === 'victory' && state.stage < LEVELS.length - 1 ? 'next_level' : 'restart');
});
secondary.addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
byId('home').addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  audio.mute(!soundEnabled);
  try { sdkStorage.setItem(STORAGE_SLOT, soundEnabled ? 'on' : 'off'); } catch {}
  syncSound();
});

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  const relay = renderer.relayAt(event.clientX, event.clientY);
  if (relay >= 0) sendAction({ type: 'tap', relay });
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape' && (state.phase === 'playing' || state.phase === 'paused')) {
    event.preventDefault();
    sendAction(state.phase === 'playing' ? 'pause' : 'resume');
  } else if (state.phase === 'playing' && /^[1-6]$/.test(event.key)) {
    event.preventDefault();
    audio.unlock();
    sendAction({ type: 'tap', relay: Number(event.key) - 1 });
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

syncSound();
syncHud();
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(MAX_DT, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  for (const signal of game.drain()) {
    renderer.event(signal, game.level().tint);
    audio.play(signal);
  }
  syncHud();
  renderer.draw(game, dt, reduceMotion.matches);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('b2wi5bsrgeusgdtgsx171o-sv');
