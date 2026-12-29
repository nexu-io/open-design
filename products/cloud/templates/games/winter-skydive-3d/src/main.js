import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FLIGHT, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'winter-skydive-3d.v2';
const el = id => document.getElementById(id);
const canvas = el('flight');
const frame = el('game');
const title = el('title-screen');
const hud = el('flight-hud');
const results = el('end-screen');
const select = el('stage-select');
const ringTrack = el('ring-track');
const actions = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' };
const keys = new Set();
const game = createGame();
const { state } = game;
const buttons = document.querySelectorAll('.sound');
const byNumber = new Intl.NumberFormat('en-US');

let profile = { best: {}, sound: true };
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved?.best && typeof saved.best === 'object') profile.best = saved.best;
  if (typeof saved?.sound === 'boolean') profile.sound = saved.sound;
} catch { /* Storage can be unavailable in embedded previews. */ }

const audio = createAudio(profile.sound);
const persist = () => {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(profile)); }
  catch { /* The current session can still track scores. */ }
};
let renderer;
let drag;
let previousPhase;
let previousIndex = -1;
let previousAt;
let previousMarks = -1;
let graphicsAvailable = true;

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: state.x, z: state.z } },
    phase: state.phase,
    result: state.result,
  }),
  getStats: () => ({
    score: state.score, level: state.index + 1, tick: state.tick, altitude: state.altitude,
    rings: state.hits, combo: state.combo, bestCombo: state.bestCombo, accuracy: state.accuracy,
  }),
  sendAction: dispatch,
  runSelfTests,
};

for (const [index, stage] of STAGES.entries()) {
  const option = new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, String(index));
  select.add(option);
}

const write = (node, value) => {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
};

function soundLabels() {
  for (const button of buttons) {
    button.textContent = audio.enabled ? 'Sound on' : 'Sound off';
    button.setAttribute('aria-pressed', String(audio.enabled));
  }
}
soundLabels();

function updateHud(force = false) {
  const { phase, index, stage, marks } = state;
  const changedStage = previousIndex !== index;
  const changedPhase = previousPhase !== phase;
  if (changedStage) {
    previousIndex = index;
    select.value = String(index);
    write(el('route-name'), stage.name);
    write(el('route-grade'), stage.grade);
    write(el('stage-count'), `${String(index + 1).padStart(2, '0')} / ${STAGES.length}`);
    write(el('current-route'), stage.name);
    el('previous').disabled = index === 0;
    el('next').disabled = index === STAGES.length - 1;
    ringTrack.replaceChildren(...marks.map(() => document.createElement('i')));
  }
  if (changedPhase) {
    previousPhase = phase;
    frame.dataset.phase = phase;
    title.hidden = phase !== 'ready';
    hud.hidden = phase !== 'playing';
    results.hidden = phase === 'ready' || phase === 'playing';
    if (phase !== 'playing') clearInput();
    if (phase === 'win' || phase === 'loss' || phase === 'paused') {
      const paused = phase === 'paused';
      const hasNext = phase === 'win' && index < STAGES.length - 1;
      if (!paused && state.score > (profile.best[index] ?? 0)) {
        profile.best[index] = state.score;
        persist();
      }
      write(el('end-label'), paused ? stage.name : phase === 'win' ? 'Flight cleared' : 'Flight ended');
      write(el('end-title'), paused ? 'Flight paused' : state.heading);
      write(el('end-message'), paused ? 'Resume your descent when you’re ready.'
        : phase === 'win' && !hasNext ? 'You’ve cleared the final drop zone.' : state.message);
      el('result-stats').hidden = paused;
      write(el('final-score'), byNumber.format(state.score));
      write(el('best-score'), byNumber.format(profile.best[index] ?? 0));
      write(el('final-rings'), `${state.hits}/${stage.rings.length}`);
      el('result-primary').dataset.action = paused ? 'resume' : hasNext ? 'next_level' : 'restart';
      write(el('result-primary'), paused ? 'Resume' : hasNext ? 'Next drop zone' : 'Jump again');
      const secondary = el('result-secondary');
      secondary.hidden = !paused && !hasNext;
      secondary.dataset.action = 'restart';
      write(secondary, 'Restart');
      el('end-title').focus({ preventScroll: true });
    } else if (phase === 'ready' && !force) {
      el('play').focus({ preventScroll: true });
    } else if (phase === 'playing') {
      canvas.focus({ preventScroll: true });
    }
  }
  if (phase !== 'playing') return;
  write(el('score'), byNumber.format(state.score));
  write(el('altitude'), `${Math.ceil(state.altitude)}m`);
  write(el('ring-score'), `Rings ${state.hits} / ${stage.quota} to qualify`);
  el('alt-fill').style.height = `${100 * state.altitude / stage.height}%`;
  if (force || changedStage || previousMarks !== state.ringIndex) {
    previousMarks = state.ringIndex;
    marks.forEach((mark, index) => { ringTrack.children[index].dataset.mark = mark ?? ''; });
  }
  write(el('flight-mode'), state.canopy ? 'Canopy' : 'Freefall');
  write(el('flight-hint'), state.canopy ? 'Center the dot to land on target' : 'Drag to steer through rings');
  el('approach').hidden = !state.canopy;
  if (state.canopy) {
    const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
    const x = clamp((state.x - stage.pad[0]) * 30 / stage.landingRadius, 29);
    const z = clamp((state.z - stage.pad[1]) * 30 / stage.landingRadius, 29);
    el('pad-dot').style.transform = `translate(${x}px, ${z}px)`;
  }
}

function clearInput() {
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  drag = undefined;
  keys.clear();
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (!graphicsAvailable && ['start', 'restart', 'next_level'].includes(type)) return false;
  const accepted = game.act(action);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level'].includes(type)) {
    clearInput();
    audio.unlock();
    audio.cue('start');
  }
  if (type === 'resume') audio.unlock();
  updateHud(true);
  audio.update(state);
  return true;
}

frame.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.classList.contains('sound')) {
    profile.sound = audio.toggle();
    persist();
    soundLabels();
  } else if (button.dataset.action) {
    dispatch(button.dataset.action);
  } else if (button.id === 'previous' || button.id === 'next') {
    dispatch({ type: 'select_stage', index: state.index + (button.id === 'next' ? 1 : -1) });
  }
});
select.addEventListener('change', () => dispatch({ type: 'select_stage', index: Number(select.value) }));

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || drag || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  drag = {
    id: event.pointerId, x: event.clientX, y: event.clientY,
    worldX: state.targetX, worldZ: state.targetZ,
  };
  event.preventDefault();
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const scale = 52 / Math.max(240, canvas.clientWidth);
  game.steer(drag.worldX + (event.clientX - drag.x) * scale,
    drag.worldZ + (event.clientY - drag.y) * scale * 0.68);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, ({ pointerId }) => { if (drag?.id === pointerId) drag = undefined; });
}
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (state.phase === 'playing' || state.phase === 'paused') {
      event.preventDefault();
      dispatch(state.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (state.phase === 'playing' && actions[event.code]) {
    event.preventDefault();
    keys.add(actions[event.code]);
  }
});
window.addEventListener('keyup', event => keys.delete(actions[event.code]));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  previousAt = undefined;
  if (document.hidden && state.phase === 'playing') dispatch('pause');
});

updateHud(true);
try {
  renderer = createRenderer(canvas, el('effects'));
} catch (error) {
  console.error(error);
  graphicsAvailable = false;
  el('play').disabled = true;
  el('graphics-error').hidden = false;
}

function animate(at) {
  const dt = previousAt === undefined ? 0 : Math.min((at - previousAt) / 1000, 0.05);
  previousAt = at;
  if (!document.hidden) {
    if (state.phase === 'playing') {
      const dx = Number(keys.has('right')) - Number(keys.has('left'));
      const dz = Number(keys.has('down')) - Number(keys.has('up'));
      if (dx || dz) game.steer(state.targetX + dx * 24 * dt, state.targetZ + dz * 15 * dt);
      game.step(dt);
    }
    const events = game.drain();
    for (const event of events) audio.cue(event.type, event.combo);
    audio.update(state);
    updateHud();
    renderer.draw(state, dt, events);
  }
  requestAnimationFrame(animate);
}
if (renderer) requestAnimationFrame(animate);
bootstrapGameSdk('winter-skydive-3d');
