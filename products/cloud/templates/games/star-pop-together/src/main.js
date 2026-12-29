import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { clusterAt, createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const get = (id) => document.getElementById(id);
const canvas = get('playfield');
const title = get('title-screen');
const hud = get('hud');
const toolbar = get('toolbar');
const overlay = get('overlay');
const launch = get('play');
const proceed = get('continue');
const retry = get('retry');
const menu = get('menu');
const sound = get('sound');
const pause = get('pause');
const score = get('score');
const target = get('target');
const progress = get('progress');
const remaining = get('remaining');
const goal = get('goal-status');
const announcement = get('announcement');
const stageButtons = [];
const game = createGame();
const audio = createAudio();
const STORAGE_SLOT = 'star-pop-party.v2';
const number = new Intl.NumberFormat('en-US');
const emptySelection = new Set();
let selection = emptySelection;
let cursor = null;
let keyboard = false;
let resultDelay = 0;
let nextAction = '';
let muted = false;
let records = {};

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  muted = saved?.muted === true;
  if (saved?.records && typeof saved.records === 'object' && !Array.isArray(saved.records)) records = saved.records;
} catch {
  // Private previews may disable storage.
}

window.__omGame = {
  getState() {
    const { phase } = game.state;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, target, moves, remaining, largest, bonus, tick } = game.state;
    return { score, level: level + 1, target, moves, remaining, largest, bonus, tick };
  },
  sendAction: dispatch,
  runSelfTests,
};

const renderer = createRenderer(canvas);

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ muted, records }));
  } catch {
    // Progress stays available for this visit if storage is unavailable.
  }
}

function soundLabel() {
  sound.setAttribute('aria-pressed', String(!muted));
  sound.querySelector('span').textContent = muted ? 'Sound off' : 'Sound on';
}

function sync() {
  const state = game.state;
  const ready = state.phase === 'ready';
  const playing = state.phase === 'playing';
  const dialogVisible = state.phase === 'paused' ||
    ((state.phase === 'win' || state.phase === 'loss') && resultDelay <= 0);
  const dialogOpening = dialogVisible && overlay.hidden;
  title.hidden = !ready;
  hud.hidden = ready;
  overlay.hidden = !dialogVisible;
  toolbar.inert = dialogVisible;
  pause.hidden = !playing;
  canvas.tabIndex = playing ? 0 : -1;
  if (ready) {
    get('stage-name').textContent = STAGES[state.level].name;
    stageButtons.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === state.level));
      button.toggleAttribute('data-cleared', records[i] > 0);
      button.setAttribute('aria-label', `Stage ${i + 1}, ${STAGES[i].name}${records[i] > 0 ? ', cleared' : ''}`);
    });
  }
  get('level-number').textContent = `Stage ${String(state.level + 1).padStart(2, '0')}`;
  get('level-name').textContent = STAGES[state.level].name;
  score.textContent = number.format(state.score);
  target.textContent = number.format(state.target);
  progress.max = state.target;
  progress.value = Math.min(state.score, state.target);
  remaining.textContent = `${state.remaining} ${state.remaining === 1 ? 'star' : 'stars'} left`;
  goal.textContent = state.score >= state.target ? 'Target reached' : '';
  if (!dialogVisible) return;

  const paused = state.phase === 'paused';
  const won = state.phase === 'win';
  const last = state.level === STAGES.length - 1;
  const perfect = state.remaining === 0;
  const resultScore = get('result-score');
  get('dialog-mark').dataset.phase = state.phase;
  get('dialog-title').textContent = paused ? 'Paused' : won ? (perfect ? 'Perfect clear!' : 'Stage clear!') : 'Out of matches';
  let copy = 'Pick up where you left off.';
  if (won) copy = perfect ? `Every star popped. +${state.bonus} bonus points!` : 'You reached the stage target.';
  if (state.phase === 'loss') copy = `You were ${number.format(state.target - state.score)} points from the target. Save bigger groups for a higher score.`;
  get('dialog-copy').textContent = copy;
  resultScore.hidden = paused;
  resultScore.textContent = number.format(state.score);
  proceed.textContent = paused ? 'Resume' : won ? (last ? 'Stage select' : 'Next stage') : 'Try again';
  nextAction = paused ? 'resume' : won ? (last ? 'menu' : 'next_level') : 'restart';
  retry.hidden = !paused && !won;
  menu.hidden = won && last;
  if (dialogOpening) proceed.focus();
}

function dispatch(action) {
  const previous = game.state.phase;
  const event = game.action(action);
  if (!event) return false;
  const state = game.state;
  renderer.effect(event, state);
  if (event.type === 'load') audio.play(state.phase === 'ready' ? 'select' : 'launch');
  if (event.type === 'pop' || event.type === 'miss') audio.play(event.type, event, state.phase);
  if (event.type === 'pop') {
    selection = emptySelection;
    renderer.layout(state.grid);
    announcement.textContent = `${event.group.length} stars popped, ${event.points} points.`;
    if (state.phase !== 'playing') {
      resultDelay = state.bonus ? .94 : .66;
      if (state.phase === 'win' && state.score > (records[state.level] || 0)) {
        records[state.level] = state.score;
        save();
      }
    }
  }
  if (event.type === 'miss') announcement.textContent = 'That star needs a matching neighbor.';
  if (event.type === 'load') {
    resultDelay = 0;
    cursor = null;
    keyboard = false;
    selection = emptySelection;
    renderer.layout(state.grid, true);
  }
  sync();
  if (previous !== 'playing' && state.phase === 'playing') canvas.focus({ preventScroll: true });
  if (previous !== 'ready' && state.phase === 'ready') launch.focus({ preventScroll: true });
  return true;
}

function use(action) {
  audio.unlock();
  dispatch(action);
}

for (const [index] of STAGES.entries()) {
  const button = document.createElement('button');
  button.className = 'stage';
  button.type = 'button';
  button.textContent = String(index + 1).padStart(2, '0');
  button.addEventListener('click', () => use({ type: 'select_level', level: index }));
  get('stages').append(button);
  stageButtons.push(button);
}

launch.addEventListener('click', () => use('start'));
proceed.addEventListener('click', () => use(nextAction));
retry.addEventListener('click', () => use('restart'));
menu.addEventListener('click', () => use('menu'));
pause.addEventListener('click', () => use('pause'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setEnabled(!muted);
  soundLabel();
  save();
});

function highlight(spot) {
  const { grid } = game.state;
  const group = spot ? clusterAt(grid, spot.row, spot.col) : [];
  selection = group.length > 1 ? new Set(group.map(({ row, col }) => row * grid[0].length + col)) : emptySelection;
}

function findSpot(event) {
  const rect = canvas.getBoundingClientRect();
  return renderer.hit((event.clientX - rect.left) * FIELD.width / rect.width,
    (event.clientY - rect.top) * FIELD.height / rect.height);
}

canvas.addEventListener('pointermove', (event) => {
  if (game.state.phase !== 'playing' || event.pointerType === 'touch') return;
  keyboard = false;
  highlight(findSpot(event));
});
canvas.addEventListener('pointerleave', () => {
  if (!keyboard) highlight(null);
});
canvas.addEventListener('pointerup', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.state.phase !== 'playing') return;
  keyboard = false;
  const spot = findSpot(event);
  if (spot) use({ type: 'tap', row: spot.row, col: spot.col });
});

const directions = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
canvas.addEventListener('keydown', (event) => {
  if (game.state.phase !== 'playing') return;
  const direction = Object.hasOwn(directions, event.key) ? directions[event.key] : null;
  if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const { grid } = game.state;
  cursor ??= { row: grid.length - 1, col: 0 };
  keyboard = true;
  if (direction) {
    cursor.row = Math.max(0, Math.min(grid.length - 1, cursor.row + direction[0]));
    cursor.col = Math.max(0, Math.min(grid[0].length - 1, cursor.col + direction[1]));
  } else if (!event.repeat) {
    use({ type: 'tap', ...cursor });
  }
  highlight(cursor);
});
canvas.addEventListener('blur', () => {
  keyboard = false;
  highlight(null);
});

document.addEventListener('keydown', (event) => {
  const { phase } = game.state;
  if (event.key === 'Escape' && (phase === 'paused' || phase === 'playing')) {
    event.preventDefault();
    use(phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const controls = [proceed, retry, menu].filter((button) => !button.hidden);
  if (event.shiftKey && document.activeElement === controls[0]) {
    event.preventDefault();
    controls.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
    event.preventDefault();
    controls[0].focus();
  }
});

if (muted) audio.setEnabled(false);
soundLabel();
renderer.layout(game.state.grid, true);
renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
sync();

let previousFrame;
function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min(.05, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  game.advance(dt);
  renderer.update(dt);
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) sync();
  }
  renderer.draw(game.state, selection, keyboard ? cursor : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('star-pop-together');
