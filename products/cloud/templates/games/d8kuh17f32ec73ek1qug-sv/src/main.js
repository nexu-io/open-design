import { bootstrapGameSdk } from './sdk.js';
import { STAGES, TUNING } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const audio = createAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let syncUI = () => {};

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  game.action(name);
  if (game.state.phase !== 'playing') audio.motor(0, false, false);
  syncUI();
}

window.__omGame = {
  getState() {
    const { phase, x, distance } = game.state;
    const publicPhase = phaseNames[phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z: distance } },
      phase: publicPhase,
      result: publicPhase === 'win' || publicPhase === 'loss' ? publicPhase : null,
    };
  },
  getStats: game.stats,
  sendAction,
  runSelfTests,
};

const byId = id => document.getElementById(id);
const canvas = byId('road');
const renderer = createRenderer(canvas);
const ui = Object.fromEntries([
  'title', 'stage-number', 'stage-name', 'hud', 'distance', 'coins', 'speed', 'route', 'boost',
  'steering', 'summary', 'result-label', 'result-title', 'run-stats', 'continue',
].map(id => [id, byId(id)]));
const progress = document.querySelector('.progress');
const progressFill = progress.firstElementChild;
let shownPhase;
let shownLevel;

syncUI = function () {
  const { phase, level, turbo } = game.state;
  const stage = STAGES[level];
  const stats = game.stats();
  if (phase !== shownPhase || level !== shownLevel) {
    const active = document.activeElement;
    const showSummary = ['paused', 'victory', 'gameover'].includes(phase);
    ui.title.hidden = phase !== 'title';
    ui.hud.hidden = phase === 'title';
    ui.steering.hidden = phase !== 'playing';
    ui.summary.hidden = !showSummary;
    const stageNumber = String(level + 1).padStart(2, '0');
    ui['stage-number'].textContent = 'STAGE ' + stageNumber + ' / ' + STAGES.length;
    ui['stage-name'].textContent = stage.name;
    ui.route.textContent = stageNumber + ' / ' + stage.name.toUpperCase();
    if (showSummary) {
      ui['result-label'].textContent = phase === 'victory' ? 'STAGE COMPLETE' : stage.name.toUpperCase();
      const finalStage = level === STAGES.length - 1;
      ui['result-title'].textContent = phase === 'paused' ? 'Ride paused'
        : phase === 'victory' ? (finalStage ? 'Circuit complete' : 'Finish line!') : 'Ride over';
      ui.continue.textContent = phase === 'paused' ? 'RESUME'
        : phase === 'victory' && !finalStage ? 'NEXT STAGE' : 'RIDE AGAIN';
      ui['run-stats'].replaceChildren(...[
        ['DISTANCE', stats.distance + ' m'], ['COINS', stats.coins], ['SCORE', stats.score],
      ].map(([label, value]) => {
        const tile = document.createElement('div');
        const caption = document.createElement('small');
        const number = document.createElement('strong');
        caption.textContent = label;
        number.textContent = value;
        tile.append(caption, number);
        return tile;
      }));
      ui.continue.focus({ preventScroll: true });
    } else if (active?.closest('[hidden]')) {
      byId(phase === 'title' ? 'play' : 'pause').focus({ preventScroll: true });
    }
    shownPhase = phase;
    shownLevel = level;
  }
  for (const field of ['distance', 'coins', 'speed']) {
    const value = String(stats[field]);
    if (ui[field].textContent !== value) ui[field].textContent = value;
  }
  const percent = Math.min(100, Math.floor(stats.distance / stage.length * 100));
  if (progress.getAttribute('aria-valuenow') !== String(percent)) {
    progress.setAttribute('aria-valuenow', percent);
    progressFill.style.width = percent + '%';
  }
  ui.boost.hidden = turbo <= 0 || phase !== 'playing';
};

function input(action) {
  audio.unlock();
  sendAction(action);
}

const controls = {
  play: 'start', prev: 'previous_level', next: 'next_level',
  left: 'left', right: 'right', pause: 'pause', menu: 'menu',
};
for (const [id, action] of Object.entries(controls)) {
  byId(id).addEventListener('click', () => input(action));
}
ui.continue.addEventListener('click', () => {
  const { phase, level } = game.state;
  input(phase === 'paused' ? 'resume' : phase === 'victory' && level < STAGES.length - 1 ? 'next_level' : 'restart');
});

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  const key = event.key.toLowerCase();
  const { phase } = game.state;
  const left = key === 'a' || key === 'arrowleft';
  const right = key === 'd' || key === 'arrowright';
  let action;
  if (left || right) {
    if (phase === 'title') action = left ? 'previous_level' : 'next_level';
    if (phase === 'playing') action = left ? 'left' : 'right';
  } else if (key === 'escape' || key === 'p') {
    if (phase === 'playing' || phase === 'paused') action = phase === 'playing' ? 'pause' : 'resume';
  } else if ((key === ' ' || key === 'enter') && !event.target.closest?.('button')) {
    if (phase === 'title') action = 'start';
  }
  if (action) {
    event.preventDefault();
    input(action);
  }
});

let pointer;
canvas.addEventListener('pointerdown', event => {
  if (game.state.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId || game.state.phase !== 'playing') return;
  const delta = event.clientX - pointer.x;
  if (Math.abs(delta) < TUNING.swipePixels) return;
  sendAction(delta < 0 ? 'left' : 'right');
  pointer.x = event.clientX;
  pointer.moved = true;
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const delta = event.clientX - pointer.x;
  if (game.state.phase === 'playing') {
    if (Math.abs(delta) >= TUNING.swipePixels) sendAction(delta < 0 ? 'left' : 'right');
    else if (!pointer.moved && Math.abs(event.clientY - pointer.y) < TUNING.swipePixels) {
      const bounds = canvas.getBoundingClientRect();
      sendAction(event.clientX < bounds.left + bounds.width / 2 ? 'left' : 'right');
    }
  }
  pointer = undefined;
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointer?.id === event.pointerId) pointer = undefined;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state.phase === 'playing') sendAction('pause');
});

let time = 0;
let lastFrame;
function frame(now) {
  const dt = Math.min(TUNING.maxFrame, (now - (lastFrame ?? now)) / 1000);
  lastFrame = now;
  time += dt;
  game.update(dt);
  const events = game.drainEvents();
  for (const event of events) audio.play(event);
  audio.motor(game.state.speed, game.state.turbo > 0, game.state.phase === 'playing');
  renderer.draw(game.state, events, time, dt);
  syncUI();
  requestAnimationFrame(frame);
}

syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('d8kuh17f32ec73ek1qug-sv');
