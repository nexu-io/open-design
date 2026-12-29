import { bootstrapGameSdk } from './sdk.js';
import { BOARD, LEVELS, PETS } from './config.js';
import { RescueGame, laneX, pinY, runSelfTests } from './game.js';
import { RescueRenderer } from './renderer.js';
import { RescueAudio } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const audio = new RescueAudio();
const game = new RescueGame();
const buttons = new Map();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const viewport = new ResizeObserver(() => {
  renderer?.resize();
  positionPins();
});
const cargoNames = { water: 'water', ember: 'ember', stone: 'stone' };
const lanes = ['left', 'center', 'right'];
let renderer;
let completedAt = 0;
let currentPhase;
let dialogMain;
let dialogAlt;
let keyboardPull = false;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: (action) => dispatch(action),
  runSelfTests,
};

try {
  renderer = new RescueRenderer(ui.world);
} catch {
  ui.announcement.textContent = 'The 3D board could not start. This game needs WebGL.';
  document.querySelector('.title-copy').textContent = ui.announcement.textContent;
  ui.play.disabled = ui.stages.disabled = true;
}

LEVELS.forEach(({ name }, index) => {
  ui.stages.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index));
});

function positionPins() {
  if (!renderer) return;
  for (const pin of game.pins) {
    const { x, y } = renderer.project(laneX(pin.lane) + BOARD.handle, pinY(pin) + 0.025);
    const button = buttons.get(pin.id);
    if (button) {
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
    }
  }
}

function setupBoard() {
  renderer?.load(game);
  ui.effects.replaceChildren();
  ui['pin-controls'].replaceChildren();
  buttons.clear();
  keyboardPull = false;
  for (const pin of game.pins) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pin-target';
    const cargo = PETS[pin.cargo]?.name ?? cargoNames[pin.cargo];
    const chute = pin.outlet !== pin.lane ? `, chute toward ${lanes[pin.outlet]} exit` : '';
    button.setAttribute('aria-label', `Pull ${lanes[pin.lane]} ${cargo} pin${chute}`);
    button.addEventListener('pointerdown', (event) => {
      if (event.isPrimary && event.button === 0 && !game.busy) button.setPointerCapture(event.pointerId);
    });
    button.addEventListener('pointerup', (event) => {
      if (button.hasPointerCapture(event.pointerId)) dispatch({ type: 'pull', id: pin.id });
    });
    button.addEventListener('click', (event) => {
      if (event.detail === 0 && dispatch({ type: 'pull', id: pin.id })) keyboardPull = true;
    });
    ui['pin-controls'].append(button);
    buttons.set(pin.id, button);
  }
  ui.stages.value = game.level;
  ui['stage-number'].textContent = `Stage ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  ui['stage-name'].textContent = game.stage.name;
  ui.tip.textContent = game.stage.tip;
  ui.announcement.textContent = '';
  positionPins();
  sync();
}

function sync() {
  const { phase, busy } = game;
  const result = phase === 'win' || phase === 'loss';
  const changed = phase !== currentPhase;
  if (changed && result) completedAt = performance.now();
  currentPhase = phase;
  ui['title-screen'].hidden = phase !== 'ready';
  ui.hud.hidden = phase === 'ready';
  ui['play-tools'].hidden = phase !== 'playing';
  ui.rescued.textContent = `${game.rescued} / ${game.total} rescued`;
  ui.score.textContent = `${game.score} pts`;
  for (const pin of game.pins) {
    const button = buttons.get(pin.id);
    button.hidden = phase !== 'playing' || pin.open;
    button.setAttribute('aria-disabled', String(busy));
  }
  if (keyboardPull && phase === 'playing' && !busy) {
    keyboardPull = false;
    [...buttons.values()].find((button) => !button.hidden)?.focus();
  }
  if (phase === 'paused' && changed) showDialog();
  else if (!result && phase !== 'paused') ui.dialog.hidden = true;
}

function showDialog() {
  const { phase, level } = game;
  const paused = phase === 'paused';
  const won = phase === 'win';
  const finished = won && level === LEVELS.length - 1;
  ui['result-label'].textContent = paused ? `Stage ${level + 1}` : won ? 'Rescue complete' : 'Try another order';
  ui['result-title'].textContent = paused ? 'Paused' : finished ? 'Everyone is home!' : won ? 'Safe and sound!' : 'Rescue interrupted';
  ui['result-copy'].textContent = paused ? game.stage.name : won
    ? `${game.rescued} pets rescued · ${game.score} points`
    : game.reason;
  ui['result-main'].textContent = paused ? 'Resume' : finished ? 'Stage select' : won ? 'Next stage' : 'Retry stage';
  dialogMain = paused ? 'resume' : finished ? 'menu' : won ? 'next_level' : 'restart';
  dialogAlt = finished ? 'restart' : 'menu';
  ui['result-alt'].textContent = finished ? 'Replay stage' : 'Stage select';
  ui.dialog.hidden = false;
  ui['result-main'].focus({ preventScroll: true });
}

function dispatch(action) {
  audio.unlock();
  const previous = game.phase;
  const accepted = game.sendAction(action);
  if (!accepted) return false;
  sync();
  if (previous !== 'ready' && game.phase === 'ready') ui.play.focus({ preventScroll: true });
  if (previous === 'paused' && game.phase === 'playing') ui.pause.focus({ preventScroll: true });
  return true;
}

game.events = (event) => {
  if (event.type === 'load') {
    setupBoard();
    return;
  }
  audio.play(event);
  renderer?.effect(event);
  if (event.type === 'rescue') ui.announcement.textContent = `${PETS[event.kind].name} rescued. ${game.rescued} of ${game.total} safe.`;
  if (!renderer || !event.points) return;
  const position = renderer.project(event.x, event.y + 0.85);
  const popup = document.createElement('span');
  popup.className = 'popup';
  popup.textContent = event.combo > 1 ? `+${event.points} · ${event.combo}× rescue` : `+${event.points}`;
  popup.style.left = `${position.x}px`;
  popup.style.top = `${position.y}px`;
  ui.effects.append(popup);
  setTimeout(() => popup.remove(), reduceMotion ? 480 : 850);
};

ui.play.addEventListener('click', () => {
  if (dispatch({ type: 'start', level: Number(ui.stages.value) })) ui.pause.focus({ preventScroll: true });
});
ui.stages.addEventListener('change', () => game.load(Number(ui.stages.value), 'ready'));
ui.pause.addEventListener('click', () => dispatch('pause'));
ui.restart.addEventListener('click', () => dispatch('restart'));
ui.sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  if (!audio.muted) audio.unlock();
  ui.sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
});
ui['result-main'].addEventListener('click', () => {
  if (dispatch(dialogMain) && game.phase === 'playing' && dialogMain !== 'resume') ui.pause.focus({ preventScroll: true });
});
ui['result-alt'].addEventListener('click', () => {
  if (dispatch(dialogAlt) && game.phase === 'playing') ui.pause.focus({ preventScroll: true });
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  if (event.key === 'Tab' && !ui.dialog.hidden) {
    event.preventDefault();
    (document.activeElement === ui['result-main'] ? ui['result-alt'] : ui['result-main']).focus();
  }
});

setupBoard();
viewport.observe(ui.cabinet);
let previousTime = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  const wasBusy = game.busy;
  const oldPhase = game.phase;
  game.step(dt);
  if (wasBusy !== game.busy || oldPhase !== game.phase) sync();
  renderer?.draw(game, dt);
  if (completedAt && ui.dialog.hidden && (game.phase === 'win' || game.phase === 'loss')
      && now - completedAt >= (reduceMotion ? 130 : 640)) showDialog();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('save-the-pets');
