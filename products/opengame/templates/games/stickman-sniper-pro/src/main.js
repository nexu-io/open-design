import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const state = game.state;
const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('field');
const selector = byId('stage');
const mute = byId('mute');
const advance = byId('continue');
const audio = createAudio();
const keys = new Set();
let pointer = null;
let renderer;
let muted = false;
let shownLevel = -1;
let shownPhase;
let previousTime;

window.__omGame = { getState: game.getState, getStats: game.getStats, sendAction, runSelfTests };

for (const [index, stage] of STAGES.entries()) {
  selector.add(new Option(`${String(index + 1).padStart(2, '0')}  /  ${stage.name}`, String(index + 1)));
}

const endings = {
  paused: ['MISSION PAUSED', 'On standby', 'Resume when you’re ready.', 'RESUME', 'resume'],
  cleared: ['MISSION COMPLETE', 'Marks cleared', 'Remaining time and rounds added to your score.', 'NEXT MISSION', 'next_level'],
  victory: ['CAMPAIGN COMPLETE', 'City secured', 'The final assignment is complete.', 'PLAY AGAIN', 'restart'],
  gameover: ['MISSION FAILED', 'Assignment lost', '', 'RETRY', 'restart'],
};

function write(id, value) {
  const label = byId(id);
  const text = String(value);
  if (label.textContent !== text) label.textContent = text;
}

function syncHUD() {
  const { phase, level } = state;
  if (shownLevel !== level) {
    const stage = STAGES[level];
    selector.value = String(level + 1);
    write('preview-brief', stage.brief);
    write('mission-label', `MISSION ${String(level + 1).padStart(2, '0')} / ${stage.sector.toUpperCase()}`);
    write('mission-name', stage.name);
    write('mission-brief', stage.brief);
    shownLevel = level;
  }
  if (shownPhase !== phase) {
    const result = endings[phase];
    root.dataset.phase = phase;
    byId('title').hidden = phase !== 'title';
    byId('hud').hidden = phase === 'title';
    byId('debrief').hidden = !result;
    byId('hud').inert = Boolean(result);
    if (result) {
      const [label, heading, summary, button, action] = result;
      write('result-label', label);
      write('result-title', heading);
      const description = summary || state.reason;
      write('result-copy', phase === 'paused' ? description : `${description} Score ${state.score.toLocaleString('en-US')}.`);
      advance.textContent = button;
      advance.dataset.action = action;
      advance.focus({ preventScroll: true });
    } else if (phase === 'playing') {
      canvas.focus({ preventScroll: true });
    } else if (shownPhase) {
      byId('play').focus({ preventScroll: true });
    }
    shownPhase = phase;
  }
  if (phase !== 'title') {
    write('marks', `${state.total - state.remaining}/${state.total}`);
    write('rounds', state.ammo);
    write('timer', `${Math.ceil(state.seconds)}s`);
    write('score', state.score.toLocaleString('en-US'));
    const timer = byId('timer');
    const low = String(state.seconds <= 6);
    if (timer.dataset.low !== low) timer.dataset.low = low;
  }
}

function syncEvents(before) {
  for (const event of state.events.splice(0)) {
    renderer?.shot(event);
    audio.play(event.type);
  }
  if (before !== state.phase) {
    if (state.phase === 'cleared') audio.play('clear');
    if (state.phase === 'victory') audio.play('win');
    if (state.phase === 'gameover' && state.reason !== 'A blue-ring civilian was hit.') audio.play('loss');
  }
  syncHUD();
}

function sendAction(input) {
  const before = state.phase;
  const action = typeof input === 'string' ? input : input?.type;
  if (!game.action(input)) return false;
  if (state.phase !== 'playing') {
    pointer = null;
    keys.clear();
  }
  if (['start', 'restart', 'next_level', 'menu', 'select'].includes(action)) {
    renderer?.reset();
    if (state.phase === 'playing') audio.play('start');
  }
  if (action !== 'aim') syncEvents(before);
  return true;
}

renderer = createRenderer(canvas);
new ResizeObserver(() => renderer.resize()).observe(canvas);
canvas.tabIndex = -1;
syncHUD();

function press(action) {
  audio.unlock();
  sendAction(action);
}

byId('play').addEventListener('click', () => press('start'));
selector.addEventListener('change', () => sendAction({ type: 'select', level: Number(selector.value) }));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('menu').addEventListener('click', () => sendAction('menu'));
advance.addEventListener('click', () => {
  if (state.phase === 'victory') press({ type: 'restart', level: 1 });
  else press(advance.dataset.action);
});
mute.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  mute.textContent = muted ? 'SOUND OFF' : 'SOUND ON';
  mute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  mute.setAttribute('aria-pressed', String(muted));
});

function point(event, offsetY = 0) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * FIELD.width,
    y: (event.clientY - rect.top - offsetY) / rect.height * FIELD.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, offsetY: 0 };
  canvas.setPointerCapture(pointer.id);
  sendAction({ type: 'aim', ...point(event) });
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id === event.pointerId) {
    const travel = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y);
    if (event.pointerType === 'touch' && travel > 9) pointer.offsetY = 28;
    sendAction({ type: 'aim', ...point(event, pointer.offsetY) });
  } else if (pointer === null && event.pointerType === 'mouse') {
    sendAction({ type: 'aim', ...point(event) });
  }
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const aim = point(event, pointer.offsetY);
  pointer = null;
  sendAction({ type: 'fire', ...aim });
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, detail => {
    if (pointer?.id === detail.pointerId) pointer = null;
  });
}

const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (state.phase === 'playing') sendAction('pause');
    else if (state.phase === 'paused') sendAction('resume');
    return;
  }
  if (state.phase !== 'playing' || event.target.closest?.('button, select')) return;
  if (Object.hasOwn(directions, event.code)) {
    event.preventDefault();
    keys.add(event.code);
  } else if (event.code === 'Space') {
    event.preventDefault();
    if (!event.repeat) press('fire');
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => {
  keys.clear();
  pointer = null;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  previousTime = undefined;
});

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (keys.size && state.phase === 'playing') {
    let dx = 0;
    let dy = 0;
    for (const code of keys) {
      dx += directions[code][0];
      dy += directions[code][1];
    }
    const speed = 320 * dt / Math.max(1, Math.hypot(dx, dy));
    game.action({ type: 'aim', x: state.aim.x + dx * speed, y: state.aim.y + dy * speed });
  }
  const before = state.phase;
  game.update(dt);
  syncEvents(before);
  renderer.draw(state, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('stickman-sniper-pro');
