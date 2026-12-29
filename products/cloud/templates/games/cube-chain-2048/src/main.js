import { bootstrapGameSdk } from './sdk.js';
import { clamp, cubeColor, FIELD, PHYSICS, STAGES } from './config.js';
import { Game, selfTests } from './game.js';
import { View } from './renderer.js';
import { Sound } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('world');
const selector = byId('stage-select');
const dialog = byId('dialog');
const actionButton = byId('result-action');
const fireButton = byId('fire');
const soundButton = byId('sound');
const pauseButton = byId('pause');
const game = new Game();
const sound = new Sound();
let view;
let pointer = null;
let accumulator = 0;
let previous = performance.now();
let lastHUD = '';
let lastPhase = 'ready';

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.aim, z: FIELD.launch } },
    phase: game.phase,
    result: ['win', 'loss'].includes(game.phase) ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, tick: game.tick, shots: game.shots,
    shotsLeft: game.stage.budget - game.shots, merges: game.merges,
    highest: game.highest, combo: game.chain, bestCombo: game.bestChain,
    target: game.stage.goal,
  }),
  sendAction,
  runSelfTests: selfTests,
};

for (const [index, stage] of STAGES.entries()) {
  selector.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name} · ${stage.goal}`, index));
}

function stageFrom(action, fallback) {
  if (Number.isInteger(action.stage)) return clamp(action.stage, 1, STAGES.length) - 1;
  if (Number.isInteger(action.level)) return clamp(action.level, 1, STAGES.length) - 1;
  return fallback;
}

function cancelPointer() {
  if (pointer === null) return;
  const id = pointer;
  pointer = null;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function sendAction(action) {
  if (typeof action === 'string') action = { type: action };
  if (!action) return false;
  switch (action.type ?? action.action) {
    case 'start':
    case 'restart':
      game.load(stageFrom(action, game.index));
      break;
    case 'select_stage':
      game.load(stageFrom(action, game.index), 'ready');
      break;
    case 'next_level':
      if (game.index >= STAGES.length - 1) return false;
      game.load(game.index + 1);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'aim':
      if (game.phase !== 'playing' || !Number.isFinite(action.x)) return false;
      game.setAim(action.x);
      return true;
    case 'fire':
    case 'shoot':
    case 'launch': {
      const fired = game.fire(action.x);
      if (fired) updateHUD();
      return fired;
    }
    default:
      return false;
  }
  cancelPointer();
  selector.value = game.index;
  accumulator = 0;
  updateHUD();
  return true;
}

function updateHUD() {
  const { phase, stage, index, score, shots, busy, bestChain } = game;
  const signature = [phase, index, score, shots, busy, bestChain].join('|');
  if (signature === lastHUD) return;
  lastHUD = signature;
  cabinet.dataset.phase = phase;
  byId('stage-number').textContent = `Stage ${String(index + 1).padStart(2, '0')}`;
  byId('stage-name').textContent = stage.name;
  byId('score').textContent = score.toLocaleString();
  byId('goal').textContent = stage.goal.toLocaleString();
  byId('shots').textContent = stage.budget - shots;
  byId('shot-hint').textContent = busy ? 'Cubes in motion' : 'Drag to aim · Release to launch';
  const next = game.valueAt(shots + 1);
  const nextCube = byId('next-cube');
  nextCube.textContent = next;
  nextCube.style.backgroundColor = `#${cubeColor(next).toString(16).padStart(6, '0')}`;
  fireButton.disabled = phase !== 'playing' || busy;
  pauseButton.disabled = phase !== 'playing';
  const modal = phase !== 'playing' && phase !== 'ready';
  dialog.hidden = !modal;
  for (const element of [cabinet.querySelector('.top'), cabinet.querySelector('.game-panel')]) element.inert = modal;
  if (modal) {
    const paused = phase === 'paused';
    const won = phase === 'win';
    const final = won && index === STAGES.length - 1;
    byId('result-stage').textContent = `Stage ${index + 1} · ${stage.name}`;
    byId('result-title').textContent = paused ? 'Paused' : final ? 'Beyond 2048' : won ? 'Stage clear' : 'Runway closed';
    byId('result-copy').textContent = paused ? 'Your cubes will be here when you resume.'
      : won ? `You built a ${game.highest.toLocaleString()} cube.`
        : shots >= stage.budget ? 'Out of shots. Give this stage another go.' : 'A cube crossed the limit line.';
    byId('recap').hidden = paused;
    byId('result-score').textContent = score.toLocaleString();
    byId('result-chain').textContent = `${bestChain}×`;
    actionButton.textContent = paused ? 'RESUME' : final ? 'PLAY AGAIN' : won ? 'NEXT STAGE' : 'TRY AGAIN';
    if (lastPhase !== phase) actionButton.focus({ preventScroll: true });
  }
  if (!modal && ['paused', 'win', 'loss'].includes(lastPhase)) {
    (phase === 'ready' ? byId('play') : canvas).focus({ preventScroll: true });
  }
  lastPhase = phase;
}

selector.addEventListener('change', () => sendAction({ type: 'select_stage', stage: Number(selector.value) + 1 }));
byId('play').addEventListener('click', () => {
  sound.unlock();
  sendAction('start');
  canvas.focus({ preventScroll: true });
});
fireButton.addEventListener('click', () => { sound.unlock(); sendAction('fire'); });
pauseButton.addEventListener('click', () => sendAction('pause'));
byId('stage-menu').addEventListener('click', () => sendAction('select_stage'));
soundButton.addEventListener('click', () => {
  sound.muted = !sound.muted;
  soundButton.setAttribute('aria-pressed', String(sound.muted));
  soundButton.setAttribute('aria-label', sound.muted ? 'Unmute sound' : 'Mute sound');
  if (!sound.muted) sound.unlock();
});
actionButton.addEventListener('click', () => {
  sound.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'win' && game.index < STAGES.length - 1) sendAction('next_level');
  else sendAction('restart');
});

function moveAim(event) {
  const rect = canvas.getBoundingClientRect();
  const x = view ? view.aimFrom(event.clientX) : ((event.clientX - rect.left) / rect.width * 2 - 1) * 4;
  game.setAim(x);
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || pointer !== null || game.phase !== 'playing' || game.busy) return;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  sound.unlock();
  moveAim(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) moveAim(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  moveAim(event);
  cancelPointer();
  sendAction('launch');
});
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', () => { pointer = null; });

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (event.key === 'Tab' && !dialog.hidden) {
    event.preventDefault();
    (document.activeElement === actionButton ? byId('stage-menu') : actionButton).focus();
    return;
  }
  if (game.phase !== 'playing' || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    game.setAim(game.aim + (event.key === 'ArrowLeft' ? -0.22 : 0.22));
  } else if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    sound.unlock();
    sendAction('launch');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  view = new View(canvas, byId('effects'));
} catch (error) {
  byId('error').hidden = false;
  console.error(error);
}

function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, 0.05);
  previous = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && game.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
  } else accumulator = 0;
  view?.sync(game, dt);
  for (const event of game.events.splice(0)) {
    sound.play(event);
    view?.effect(event);
  }
  view?.draw(dt);
  updateHUD();
  requestAnimationFrame(frame);
}

updateHUD();
requestAnimationFrame(frame);
bootstrapGameSdk('cube-chain-2048');
