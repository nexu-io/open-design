import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, LIMITS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PrismAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const app = byId('app');
const canvas = byId('field');
const title = byId('title');
const hud = byId('hud');
const paused = byId('paused');
const stage = byId('stage');
const stageNote = byId('stage-note');
const activeStage = byId('active-stage');
const score = byId('score');
const hint = byId('hint');
const sound = byId('sound');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

const game = new Game();
const renderer = new Renderer(canvas, motionPreference.matches);
const audio = new PrismAudio();
let pointer = null;
let previousFrame = null;
let ambience = 0;
let idle = true;

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
    phase: game.phase,
    result: null,
  };
}

function getStats() {
  return { score: game.score, level: game.stage + 1, combo: game.combo, tick: game.tick };
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = typeof action === 'object' && action !== null ? { ...action, y: action.y ?? action.z } : {};
  const phase = game.phase;
  const previousScore = game.score;
  if (!game.action(type, data)) return false;

  if (type === 'draw_start') idle = false;
  if (['draw_start', 'draw_move', 'draw_end'].includes(type)) {
    audio.draw(game.level, game.player.y / game.height, type === 'draw_end');
    if (game.score !== previousScore) score.textContent = game.score.toLocaleString('en-US');
    if (type === 'draw_start') hint.hidden = true;
  } else if (type !== 'draw_cancel') {
    releasePointer();
    if (['start', 'restart', 'next_level', 'select', 'menu'].includes(type)) idle = true;
    updateView(phase);
  }
  return true;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

function updateView(previousPhase) {
  const phase = game.phase;
  app.dataset.phase = phase;
  title.hidden = phase !== 'ready';
  hud.hidden = phase !== 'playing';
  paused.hidden = phase !== 'paused';
  sound.hidden = phase === 'paused';
  stage.value = String(game.stage);
  stageNote.textContent = game.level.note;
  activeStage.textContent = game.level.name;
  score.textContent = game.score.toLocaleString('en-US');
  hint.hidden = !idle;
  if (phase !== previousPhase) {
    if (phase === 'paused') byId('resume').focus();
    else if (phase === 'ready') byId('play').focus();
    else if (phase === 'playing' && (previousPhase === 'paused' || app.contains(document.activeElement))) byId('pause').focus();
  }
}

function releasePointer() {
  if (pointer === null) return;
  const id = pointer;
  pointer = null;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function pointerAction(type, event, bounds = canvas.getBoundingClientRect()) {
  return sendAction({ type, x: event.clientX - bounds.left, y: event.clientY - bounds.top });
}

LEVELS.forEach((level, index) => {
  const number = String(index + 1).padStart(2, '0');
  stage.add(new Option(`${number} / ${level.name}`, index));
});
stage.addEventListener('change', () => sendAction({ type: 'select', index: Number(stage.value) }));
byId('previous').addEventListener('click', () => sendAction({ type: 'select', index: game.stage - 1 }));
byId('next').addEventListener('click', () => sendAction({ type: 'select', index: game.stage + 1 }));

const buttons = {
  play: 'start', pause: 'pause', resume: 'resume', restart: 'restart',
  fields: 'menu', 'pause-fields': 'menu',
};
for (const [id, action] of Object.entries(buttons)) byId(id).addEventListener('click', () => sendAction(action));

sound.addEventListener('click', async () => {
  sound.disabled = true;
  const enabled = await audio.toggle();
  sound.disabled = false;
  sound.setAttribute('aria-pressed', String(enabled));
  sound.textContent = enabled ? 'Sound on' : 'Sound off';
  if (enabled) audio.draw(game.level, 0.56);
});

canvas.addEventListener('pointerdown', (event) => {
  if (pointer !== null || event.button !== 0 || !pointerAction('draw_start', event)) return;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId !== pointer) return;
  const samples = event.getCoalescedEvents?.();
  const bounds = canvas.getBoundingClientRect();
  for (const sample of samples?.length ? samples : [event]) pointerAction('draw_move', sample, bounds);
});
canvas.addEventListener('pointerup', (event) => {
  if (event.pointerId !== pointer) return;
  pointerAction('draw_end', event);
  releasePointer();
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (event.pointerId !== pointer) return;
    sendAction('draw_cancel');
    releasePointer();
  });
}
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.repeat) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && game.phase === 'paused') {
    const first = byId('resume');
    const last = byId('pause-fields');
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden) sendAction('pause');
});
motionPreference.addEventListener('change', (event) => { renderer.reducedMotion = event.matches; });

function resize() {
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  renderer.resize(width, height);
  game.resize(width, height);
}
window.addEventListener('resize', resize);
resize();
updateView(game.phase);

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.min((now - previousFrame) / 1000, LIMITS.frame);
  previousFrame = now;
  if (game.phase !== 'paused') ambience += dt;
  game.step(dt);
  if (!idle && !game.active && game.time - game.lastInput > LIMITS.idleHint) {
    idle = true;
    hint.hidden = false;
  }
  renderer.render(game, ambience);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const loading = byId('loading');
const fallback = byId('fallback');
const background = new Image();
let backgroundFinished = false;
const loadingDelay = setTimeout(() => { loading.hidden = false; }, 180);
const deadline = setTimeout(() => finishBackground(false), LIMITS.backgroundTimeout);

function finishBackground(loaded) {
  if (backgroundFinished) return;
  backgroundFinished = true;
  clearTimeout(loadingDelay);
  clearTimeout(deadline);
  loading.hidden = true;
  if (loaded) {
    renderer.setBackground(background);
  } else {
    fallback.hidden = false;
    setTimeout(() => { fallback.hidden = true; }, 2800);
  }
}

background.addEventListener('load', () => finishBackground(true), { once: true });
background.addEventListener('error', () => finishBackground(false), { once: true });
background.src = './assets/bg.jpg';
bootstrapGameSdk('w5birndowuflk1h7jcdrjc-sv');
