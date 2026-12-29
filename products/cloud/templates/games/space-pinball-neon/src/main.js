import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, STEP, BALLS, STAGES } from './config.js';
import { clamp, Pinball, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PinballAudio } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const canvas = ui.table;
const renderer = new Renderer(canvas);
const audio = new PinballAudio();
const game = new Pinball((kind, event) => {
  renderer.event(kind, event, game);
  audio.play(kind, event);
});
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const PLAYER = 'player-1';
const pointers = new Map();
const heldKeys = new Set();
let pull = null;
let lastFrame = 0;
let accumulator = 0;
let keyboardPull = 0;
let previousDisplay = '';
let previousMode = '';

function releaseInputs() {
  pointers.clear();
  heldKeys.clear();
  pull = null;
  keyboardPull = 0;
  game.release();
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || !game.action(action)) return false;
  if (['start', 'restart', 'next_level', 'select_level'].includes(action.type)) {
    accumulator = 0;
    releaseInputs();
    renderer.clear();
    if (game.mode === 'playing') audio.play('start');
  }
  if (action.type === 'pause') {
    accumulator = 0;
    releaseInputs();
  }
  updateDisplay();
  return true;
}

window.__omGame = {
  getState() {
    const phase = PHASES[game.mode];
    return {
      selfId: PLAYER,
      players: { [PLAYER]: { connected: true, x: game.ball.x, z: game.ball.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, balls: game.balls,
      goal: game.stage.goal, hits: game.hits, ramps: game.ramps, combo: game.combo,
      multiplier: game.multiplier, charge: game.charge, launched: Number(game.ball.mode !== 'waiting'),
    };
  },
  sendAction,
  runSelfTests,
};

const number = new Intl.NumberFormat('en-US');
const sector = index => String(index + 1).padStart(2, '0');
const score = value => String(value).padStart(6, '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const lights = Array.from({ length: BALLS }, () => document.createElement('i'));
ui.balls.append(...lights);
STAGES.forEach((stage, index) => ui.stage.add(new Option(sector(index) + ' / ' + stage.name, index)));

function updateDisplay() {
  const { mode, score: points, level, stage, balls, multiplier } = game;
  const display = [mode, points, level, balls, multiplier].join();
  if (previousDisplay === display) return;
  previousDisplay = display;
  const modeChanged = previousMode !== mode;
  previousMode = mode;
  ui.overlay.hidden = mode === 'playing';
  ui.intro.hidden = mode !== 'title';
  ui.result.hidden = mode === 'title' || mode === 'playing';
  ui.hud.hidden = mode === 'title';
  ui.deck.hidden = mode !== 'playing';
  ui.stage.value = level;
  ui.score.textContent = score(points);
  ui.stageNumber.textContent = 'SECTOR ' + sector(level);
  ui.stageName.textContent = stage.name.toUpperCase();
  ui.multiplier.textContent = multiplier + '×';
  ui.target.textContent = 'GOAL ' + number.format(stage.goal);
  const progress = Math.min(100, Math.floor(points / stage.goal * 100));
  ui.progress.style.width = progress + '%';
  ui.progress.parentElement.setAttribute('aria-valuenow', progress);
  ui.balls.setAttribute('aria-label', balls + ' balls remaining');
  lights.forEach((light, index) => light.classList.toggle('live', index < balls));
  if (ui.result.hidden) return;
  const paused = mode === 'paused';
  const final = mode === 'victory' && level === STAGES.length - 1;
  ui['result-kicker'].textContent = 'SECTOR ' + sector(level) + ' / ' + stage.name.toUpperCase();
  ui['result-title'].textContent = paused ? 'PAUSED' : final ? 'MISSION COMPLETE' : mode === 'victory' ? 'SECTOR CLEAR' : 'OUT OF BALLS';
  ui['result-score'].textContent = number.format(points) + ' / ' + number.format(stage.goal) + ' points';
  ui.continue.textContent = paused ? 'RESUME' : mode === 'victory' && !final ? 'NEXT SECTOR' : 'PLAY AGAIN';
  if (modeChanged && !document.hidden) ui.continue.focus({ preventScroll: true });
}

function select(index) {
  sendAction({ type: 'select_level', level: (index + STAGES.length) % STAGES.length + 1 });
}

ui.prev.addEventListener('click', () => select(game.level - 1));
ui.next.addEventListener('click', () => select(game.level + 1));
ui.stage.addEventListener('change', () => select(Number(ui.stage.value)));
ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  audio.mute(!audio.muted);
  audio.unlock();
  ui.sound.setAttribute('aria-pressed', audio.muted);
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});
ui.continue.addEventListener('click', () => {
  audio.unlock();
  if (game.mode === 'paused') sendAction('resume');
  else if (game.mode !== 'victory' || !sendAction('next_level')) sendAction('restart');
});
ui.menu.addEventListener('click', () => {
  game.select(game.level);
  releaseInputs();
  renderer.clear();
  updateDisplay();
  ui.play.focus({ preventScroll: true });
});

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return { side: Number(event.clientX >= rect.left + rect.width / 2), y: (event.clientY - rect.top) * HEIGHT / rect.height };
}
function updateSide(side) {
  const keyboard = side === 0 ? ['ArrowLeft', 'KeyA'] : ['ArrowRight', 'KeyD'];
  game.flip(side, keyboard.some(code => heldKeys.has(code)) || [...pointers.values()].includes(side));
}
canvas.addEventListener('pointerdown', event => {
  if (game.mode !== 'playing' || event.button !== 0) return;
  audio.unlock();
  const { side, y } = pointerPosition(event);
  if (game.ball.mode === 'waiting' && (pull || keyboardPull)) return;
  canvas.setPointerCapture(event.pointerId);
  if (game.ball.mode === 'waiting') {
    pull = { id: event.pointerId, y };
    game.charge = 0;
  } else {
    pointers.set(event.pointerId, side);
    updateSide(side);
  }
});
canvas.addEventListener('pointermove', event => {
  if (pull?.id === event.pointerId) game.charge = clamp((pointerPosition(event).y - pull.y) / 107, 0, 1);
});
function finishPointer(event, cancelled) {
  if (pull?.id === event.pointerId) {
    const power = Math.max(game.charge, clamp((pointerPosition(event).y - pull.y) / 107, 0, 1));
    pull = null;
    game.charge = 0;
    if (!cancelled && power > .04) game.launch(power);
  }
  if (!pointers.has(event.pointerId)) return;
  const side = pointers.get(event.pointerId);
  pointers.delete(event.pointerId);
  updateSide(side);
}
canvas.addEventListener('pointerup', event => finishPointer(event, false));
canvas.addEventListener('pointercancel', event => finishPointer(event, true));
canvas.addEventListener('lostpointercapture', event => finishPointer(event, true));

const sideByCode = { ArrowLeft: 0, KeyA: 0, ArrowRight: 1, KeyD: 1 };
window.addEventListener('keydown', event => {
  if (event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' && ['paused', 'playing'].includes(game.mode)) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.mode === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.mode !== 'playing') return;
  const side = sideByCode[event.code];
  if (side === undefined && event.code !== 'Space') return;
  if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  heldKeys.add(event.code);
  if (side !== undefined) updateSide(side);
  else if (game.ball.mode === 'waiting' && !pull) keyboardPull = performance.now();
});
window.addEventListener('keyup', event => {
  heldKeys.delete(event.code);
  const side = sideByCode[event.code];
  if (side !== undefined) updateSide(side);
  if (event.code === 'Space' && keyboardPull) {
    keyboardPull = 0;
    game.launch(Math.max(.2, game.charge));
  }
});
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'playing') sendAction('pause');
});

function frame(time) {
  const dt = lastFrame ? clamp((time - lastFrame) / 1000, 0, .05) : 0;
  lastFrame = time;
  if (game.mode === 'playing') {
    if (keyboardPull && game.ball.mode === 'waiting') game.charge = clamp((time - keyboardPull) / 680, 0, 1);
    accumulator += dt;
    while (accumulator >= STEP && game.mode === 'playing') {
      game.step();
      accumulator -= STEP;
    }
    if (game.mode !== 'playing') releaseInputs();
  } else {
    accumulator = 0;
  }
  renderer.draw(game, dt, time / 1000);
  updateDisplay();
  requestAnimationFrame(frame);
}

updateDisplay();
requestAnimationFrame(frame);
bootstrapGameSdk('space-pinball-neon');
