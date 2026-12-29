import { bootstrapGameSdk } from './sdk.js';
import { MOTION, STAGES, VIEW } from './config.js';
import { clamp, createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('course');
const title = byId('titleScreen');
const select = byId('level');
const hud = byId('hud');
const overlay = byId('overlay');
const score = byId('score');
const progress = byId('progressFill');
const resultAction = byId('resultAction');
const sound = byId('sound');
const play = byId('play');
const game = createGame();
const { state } = game;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = createRenderer(canvas, reducedMotion);
const audio = createAudio();
const playerId = 'player-1';
const stageNumber = index => String(index + 1).padStart(2, '0');
const restartActions = ['start', 'restart', 'menu', 'select', 'next_level'];
const inputAliases = { tap: 'jump', up: 'jump', down: 'slide', swipe_up: 'jump', swipe_down: 'slide' };
let accumulator = 0;
let lastTime;
let sceneTime = 0;
let courseTime = 0;
let endDetail = '';
let muted = false;
let resultCommand = 'resume';
let gesture = null;

window.__omGame = {
  getState() {
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: state.x, z: Math.max(0, VIEW.floor - state.y) } },
      phase: state.phase,
      result: state.phase === 'win' || state.phase === 'loss' ? state.phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.level + 1, tick: state.tick, time: state.clock,
      combo: state.streak, bestCombo: state.bestStreak, charges: state.pickups.size,
      cleared: state.cleared, distance: state.x - MOTION.spawn,
    };
  },
  sendAction(command) {
    const name = typeof command === 'string' ? command : command?.type;
    if (typeof name !== 'string') return false;
    if (navigator.userActivation?.isActive) audio.unlock();
    return dispatch(Object.hasOwn(inputAliases, name) ? inputAliases[name] : name, command?.level);
  },
  runSelfTests,
};

STAGES.forEach(({ name }, index) => {
  select.add(new Option(`${stageNumber(index)} · ${name}`, index));
});

function syncScreen(focus = false) {
  const { phase, level, course } = state;
  title.hidden = phase !== 'ready';
  hud.hidden = phase !== 'playing';
  overlay.hidden = phase === 'ready' || phase === 'playing';
  select.value = String(level);
  byId('stageLabel').textContent = `Stage ${stageNumber(level)}`;
  byId('stageName').textContent = course.name;
  if (phase === 'ready' && focus) play.focus({ preventScroll: true });
  if (overlay.hidden) return;

  const lastStage = level === STAGES.length - 1;
  const results = {
    paused: ['Parkour circuit', 'Paused', course.name, 'Resume', 'resume'],
    loss: [`Stage ${stageNumber(level)}`, 'Run ended', endDetail, 'Try again', 'restart'],
    win: [`Stage ${stageNumber(level)} cleared`, lastStage ? 'Circuit complete' : 'Stage clear',
      `${state.score.toLocaleString()} points · ${state.clock.toFixed(2)} s`,
      lastStage ? 'Play again' : 'Next stage', lastStage ? 'restart' : 'next_level'],
  };
  const [kicker, heading, detail, actionLabel, command] = results[phase];
  byId('resultKicker').textContent = kicker;
  byId('resultTitle').textContent = heading;
  byId('resultDetail').textContent = detail;
  resultAction.textContent = actionLabel;
  resultCommand = command;
  if (focus) resultAction.focus({ preventScroll: true });
}

function drawHud() {
  const value = clamp((state.x - MOTION.spawn) / (state.course.finish - MOTION.spawn), 0, 1);
  score.textContent = String(state.score).padStart(4, '0');
  progress.style.transform = `scaleX(${value})`;
  progress.parentElement.setAttribute('aria-valuenow', String(Math.floor(value * 100)));
  const help = byId('runHelp');
  const combo = state.streak;
  help.textContent = combo > 1
    ? `${combo} in a row · ×${Math.min(5, combo)} charge points`
    : 'Tap or ↑ to jump · Swipe down or ↓ to slide';
}

function dispatch(command, level) {
  const before = state.phase;
  if (!game.action(command, level)) return false;
  if (restartActions.includes(command)) {
    accumulator = 0;
    courseTime = 0;
    endDetail = '';
    gesture = null;
    renderer.reset();
  }
  if (before !== state.phase || command === 'select' || command === 'restart') {
    syncScreen(command !== 'select');
    drawHud();
  }
  return true;
}

function userAction(command) {
  audio.unlock();
  return dispatch(command);
}

play.addEventListener('click', () => userAction('start'));
select.addEventListener('change', () => dispatch('select', Number(select.value)));
byId('pause').addEventListener('click', () => dispatch('pause'));
byId('menu').addEventListener('click', () => dispatch('menu'));
resultAction.addEventListener('click', () => userAction(resultCommand));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  if (!muted) audio.unlock();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
  lastTime = undefined;
});

window.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.target === select) return;
  const key = event.key;
  if (event.target instanceof HTMLButtonElement && (key === 'Enter' || key === ' ')) return;
  let command;
  if (key === 'Escape' || key.toLowerCase() === 'p') {
    command = state.phase === 'paused' ? 'resume' : 'pause';
  } else if (state.phase === 'playing') {
    if (['ArrowUp', ' ', 'w', 'W'].includes(key)) command = 'jump';
    if (['ArrowDown', 's', 'S'].includes(key)) command = 'slide';
  } else if (state.phase === 'ready') {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      event.preventDefault();
      if (!event.repeat) dispatch('select', clamp(state.level + (key === 'ArrowRight' ? 1 : -1), 0, STAGES.length - 1));
      return;
    }
    if (['ArrowUp', 'Enter', ' '].includes(key)) command = 'start';
  } else if (key === 'Enter' || key === ' ') {
    command = resultCommand;
  }
  if (!command) return;
  event.preventDefault();
  if (!event.repeat) userAction(command);
});

canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || gesture || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  if (event.pointerType === 'mouse') {
    dispatch('jump');
    return;
  }
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, used: false };
  canvas.setPointerCapture(event.pointerId);
});
function swipe(event) {
  if (!gesture || gesture.id !== event.pointerId || gesture.used) return;
  const dy = event.clientY - gesture.y;
  const dx = event.clientX - gesture.x;
  if (Math.abs(dy) >= 18 && Math.abs(dy) >= Math.abs(dx) * 0.75) {
    gesture.used = true;
    dispatch(dy > 0 ? 'slide' : 'jump');
  }
}
canvas.addEventListener('pointermove', swipe);
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  swipe(event);
  if (!gesture.used) dispatch('jump');
  gesture = null;
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  renderer.draw(state, state.phase === 'ready' ? sceneTime : courseTime);
}

function frame(now) {
  const dt = lastTime === undefined ? 0 : clamp((now - lastTime) / 1000, 0, MOTION.maxFrame);
  lastTime = now;
  const before = state.phase;
  if (before === 'ready') sceneTime += dt;
  if (before === 'playing') {
    accumulator += dt;
    courseTime += dt;
    while (accumulator >= MOTION.step && state.phase === 'playing') {
      game.step(MOTION.step);
      accumulator -= MOTION.step;
    }
  }
  const events = game.drain();
  for (const event of events) {
    if (event.kind === 'loss') endDetail = event.detail;
    audio.play(event);
  }
  if (before !== state.phase) syncScreen(true);
  if (state.phase === 'playing') drawHud();
  renderer.effects(events, state.phase === 'paused' ? 0 : dt);
  renderer.draw(state, state.phase === 'ready' ? sceneTime : courseTime);
  requestAnimationFrame(frame);
}

new ResizeObserver(resize).observe(canvas);
syncScreen();
drawHud();
resize();
requestAnimationFrame(frame);
bootstrapGameSdk('stickman-race');
