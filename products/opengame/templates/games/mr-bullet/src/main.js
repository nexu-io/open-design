import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, WORLD } from './config.js';
import { createAudio } from './audio.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('arena');
const title = byId('title-panel');
const hud = byId('hud');
const dialog = byId('dialog');
const continueButton = byId('continue');
const stageSelect = byId('stage-select');
const instructions = byId('controls');
const stageNumber = byId('stage-number');
const stageName = byId('stage-name');
const ammo = byId('ammo');
const cells = byId('cells');
const score = byId('score');
const pause = byId('pause');
const retry = byId('retry');
const announcement = byId('announcement');
const audio = createAudio();
const renderer = createRenderer(canvas);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let shownPhase;
let guide = null;
let activePointer = null;
let resultDelay = 0;

const game = createGame((event) => {
  renderer.effect(event);
  audio.play(event);
  if (event.type === 'reset') {
    guide = null;
    resultDelay = 0;
  }
  if (event.type === 'launch') guide = null;
  if (!reduced.matches && (event.type === 'win' || event.type === 'loss')) resultDelay = .62;
});
const { state } = game;

function result() {
  return state.phase === 'win' || state.phase === 'loss' ? state.phase : null;
}

function hudValues() {
  stageNumber.textContent = `STAGE ${String(state.index + 1).padStart(2, '0')} / ${LEVELS.length}`;
  stageName.textContent = state.level.name;
  ammo.textContent = state.ammo;
  cells.textContent = `${state.cells.filter((cell) => cell.lit).length}/${state.cells.length}`;
  score.textContent = state.score.toLocaleString();
  instructions.textContent = state.level.hint;
}

function updateUI(focus = true) {
  const phase = state.phase;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const showResult = phase === 'paused' || (result() && resultDelay <= 0);
  const showStage = phase !== 'ready';
  title.hidden = !ready;
  hud.hidden = !showStage;
  instructions.hidden = !showStage;
  dialog.hidden = !showResult;
  pause.disabled = !playing;
  canvas.dataset.playable = String(playing);
  canvas.tabIndex = playing ? 0 : -1;
  stageSelect.value = String(state.index + 1);
  if (showStage) hudValues();
  if (showResult) {
    const won = phase === 'win';
    const paused = phase === 'paused';
    const final = state.index === LEVELS.length - 1;
    byId('result-kicker').textContent = paused ? 'PAUSED' : won ? 'STAGE CLEAR' : 'OUT OF ORBS';
    byId('result-title').textContent = paused ? state.level.name : won ? (final ? 'Vault powered' : 'Circuit complete') : 'Circuit unpowered';
    byId('result-body').textContent = paused ? 'The orb will resume from the same spot.' :
      won ? `${state.score.toLocaleString()} points · ${state.ammo} spare ${state.ammo === 1 ? 'orb' : 'orbs'}` : 'Try a new angle and charge the remaining cells.';
    continueButton.textContent = paused ? 'Resume' : won ? (final ? 'Replay stage' : 'Next stage') : 'Try again';
    retry.hidden = !paused;
  }
  const view = showResult ? phase + '-dialog' : phase;
  if (focus && shownPhase !== view) {
    if (showResult) continueButton.focus({ preventScroll: true });
    else if (ready) byId('play').focus({ preventScroll: true });
    else if (playing) canvas.focus({ preventScroll: true });
  }
  shownPhase = view;
}

function dispatch(input) {
  const oldPhase = state.phase;
  const accepted = game.action(input);
  if (!accepted) return false;
  if (state.phase !== oldPhase) activePointer = null;
  if (state.phase === 'paused') guide = null;
  const type = typeof input === 'string' ? input : input.type ?? input.action;
  if (type === 'aim') guide = game.guide();
  else updateUI();
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.x, z: state.y } },
      phase: state.phase,
      result: result(),
    };
  },
  getStats() {
    return {
      score: state.score, level: state.index + 1, tick: state.tick, shots: state.shots,
      orbs: state.ammo, cells: state.cells.filter((cell) => cell.lit).length,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')}  ${level.name}`, index + 1));
}
stageSelect.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageSelect.value) }));
byId('play').addEventListener('click', () => { audio.unlock(); dispatch('start'); });
pause.addEventListener('click', () => dispatch('pause'));
retry.addEventListener('click', () => dispatch('restart'));
byId('menu').addEventListener('click', () => dispatch('menu'));
continueButton.addEventListener('click', () => {
  if (state.phase === 'paused') dispatch('resume');
  else if (state.phase === 'loss' || state.index === LEVELS.length - 1) dispatch('restart');
  else dispatch('next_level');
});
byId('sound').addEventListener('click', (event) => {
  const enabled = audio.toggle();
  event.currentTarget.textContent = enabled ? 'Sound on' : 'Sound off';
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
});

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * WORLD.width / rect.width,
    y: (event.clientY - rect.top) * WORLD.height / rect.height };
}

canvas.addEventListener('pointerdown', (event) => {
  if (activePointer !== null || event.button !== 0 || state.phase !== 'playing' || state.orb) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  activePointer = event.pointerId;
  canvas.setPointerCapture(activePointer);
  dispatch({ type: 'aim', ...point(event) });
});
canvas.addEventListener('pointermove', (event) => {
  if (activePointer === event.pointerId) dispatch({ type: 'aim', ...point(event) });
});
canvas.addEventListener('pointerup', (event) => {
  if (activePointer !== event.pointerId) return;
  activePointer = null;
  if (!dispatch({ type: 'shoot', ...point(event) })) guide = null;
});
function cancelAim(event) {
  if (activePointer !== event.pointerId) return;
  activePointer = null;
  guide = null;
}
canvas.addEventListener('pointercancel', cancelAim);
canvas.addEventListener('lostpointercapture', cancelAim);

canvas.addEventListener('keydown', (event) => {
  if (state.phase !== 'playing') return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    const sign = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1;
    const angle = state.angle + sign * (event.shiftKey ? .01 : .06);
    dispatch({ type: 'aim', x: state.x + Math.cos(angle) * 100, y: state.y + Math.sin(angle) * 100 });
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    if (!event.repeat) { audio.unlock(); dispatch('fire'); }
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (state.phase === 'playing') dispatch('pause');
  else if (state.phase === 'paused') dispatch('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') dispatch('pause');
});
new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
updateUI(false);

let lastTime;
function frame(time) {
  const dt = lastTime === undefined ? 0 : Math.min(.034, Math.max(0, (time - lastTime) / 1000));
  lastTime = time;
  const oldPhase = state.phase;
  const oldScore = state.score;
  if (oldPhase === 'playing') game.update(dt);
  if (resultDelay > 0) resultDelay = Math.max(resultDelay - dt, 0);
  if (oldPhase !== state.phase || (result() && resultDelay === 0 && dialog.hidden)) {
    updateUI();
    if (oldPhase !== state.phase) announcement.textContent = state.phase === 'win' ? 'Stage cleared.' : 'Out of orbs.';
  } else if (oldScore !== state.score) {
    hudValues();
    announcement.textContent = `Cell charged. ${cells.textContent} complete.`;
  }
  renderer.draw(state, state.phase === 'playing' ? guide : null, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mr-bullet');
