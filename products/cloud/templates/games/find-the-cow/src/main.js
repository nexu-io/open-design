import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, MODES, SETTINGS } from './config.js';
import { createGame, COW, MARK, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'find-the-cow.v2';
const byId = id => document.getElementById(id);
const game = createGame();

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests,
};

const canvas = byId('scene');
const title = byId('title-view');
const gameView = byId('game-view');
const stageSelect = byId('stage-select');
const modeSelect = byId('mode-select');
const stageName = byId('stage-name');
const stageNumber = byId('stage-number');
const mascotSpace = byId('mascot-space');
const boardSpace = byId('board-space');
const cellReadout = byId('cell-readout');
const controls = byId('board-controls');
const pause = gameView.querySelector('[data-action="pause"]');
const cowsValue = byId('cows-value');
const scoreValue = byId('score-value');
const metricValue = byId('metric-value');
const metricLabel = byId('metric-label');
const hintLabel = byId('hint-label');
const feedback = byId('feedback');
const completion = byId('completion');
const overlay = byId('overlay');
const dialog = overlay.querySelector('.dialog');
const dialogTitle = byId('dialog-title');
const dialogCopy = byId('dialog-copy');
const dialogSymbol = byId('dialog-symbol');
const dialogPrimary = byId('dialog-primary');
const dialogRestart = byId('dialog-restart');
const sound = byId('sound');

const saved = load();
const audio = createAudio(saved.muted);
const renderer = createRenderer(canvas);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let mascotRect;
let previousTime;
let lastMetric;
let feedbackTimer;
let resultTimer;
let winPending = false;

function load() {
  try {
    const store = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    const done = Array.isArray(store?.done) ? store.done.filter(i => Number.isInteger(i) && LEVELS[i]) : [];
    return { done: [...new Set(done)], muted: Boolean(store?.muted) };
  } catch {
    return { done: [], muted: false };
  }
}

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(saved)); } catch { /* Play continues when storage is unavailable. */ }
}

function stageOptions() {
  LEVELS.forEach((level, i) => {
    const option = new Option(`${String(i + 1).padStart(2, '0')} · ${level.name}`, String(i + 1));
    stageSelect.add(option);
  });
}

function measure() {
  if (game.run.phase === 'title') {
    mascotRect = mascotSpace.getBoundingClientRect();
  } else {
    renderer.layout(boardSpace.getBoundingClientRect(), game.run.level.size);
  }
}

function sizeCanvas() {
  renderer.resize();
  measure();
}

function updateMetric(stats) {
  const challenge = MODES[game.run.mode].strikes;
  const value = challenge
    ? `${SETTINGS.strikeLimit - stats.strikes} / ${SETTINGS.strikeLimit}`
    : `${Math.floor(stats.elapsed / 60)}:${String(stats.elapsed % 60).padStart(2, '0')}`;
  if (lastMetric !== value) metricValue.textContent = lastMetric = value;
}

function updateHud() {
  const { run } = game;
  const stats = game.getStats();
  stageNumber.textContent = `Field ${String(stats.level).padStart(2, '0')} / ${String(LEVELS.length).padStart(2, '0')}  ·  ${stats.size} × ${stats.size}`;
  stageName.textContent = run.level.name;
  cowsValue.textContent = `${stats.size - stats.remaining} / ${stats.size}`;
  scoreValue.textContent = String(stats.score).padStart(3, '0');
  metricLabel.textContent = MODES[run.mode].strikes ? 'Chances' : 'Time';
  updateMetric(stats);
  controls.querySelector('[data-action="undo"]').disabled = !run.history.length;
  controls.querySelector('[data-action="hint"]').disabled = stats.hints >= SETTINGS.hintLimit;
  hintLabel.textContent = `Hint · ${SETTINGS.hintLimit - stats.hints}`;
  for (const tool of controls.querySelectorAll('[data-tool]')) {
    tool.setAttribute('aria-pressed', (tool.dataset.tool === 'cow') === (run.tool === COW));
  }
}

function updateReadout() {
  const { run } = game;
  const index = Math.max(0, run.cursor);
  const { size, regions } = run.level;
  const mark = run.cells[index] === COW ? 'cow' : run.cells[index] === MARK ? 'marked' : 'empty';
  cellReadout.textContent = `Row ${Math.floor(index / size) + 1}, column ${index % size + 1}, field ${regions[index] + 1}, ${mark}.`;
}

function updateSound() {
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(!audio.muted));
}

function updateView() {
  const { phase, index, mode } = game.run;
  const atTitle = phase === 'title';
  const modal = !winPending && (phase === 'paused' || phase === 'victory' || phase === 'gameover');
  const opened = modal && overlay.hidden;
  title.hidden = !atTitle;
  gameView.hidden = atTitle;
  gameView.inert = modal;
  canvas.style.cursor = phase === 'playing' ? 'crosshair' : '';
  overlay.hidden = !modal;
  if (atTitle) {
    stageSelect.value = String(index + 1);
    modeSelect.value = mode;
    completion.textContent = `${saved.done.length} / ${LEVELS.length} fields cleared`;
    LEVELS.forEach((level, i) => {
      const completed = saved.done.includes(i) ? ' ✓' : '';
      stageSelect.options[i].textContent = `${String(i + 1).padStart(2, '0')} · ${level.name}${completed}`;
    });
  } else {
    updateHud();
  }
  measure();
  if (!modal) return;

  const stats = game.getStats();
  const lastField = index === LEVELS.length - 1;
  const won = phase === 'victory';
  const lost = phase === 'gameover';
  dialogTitle.textContent = won ? (lastField ? 'High pasture cleared' : 'Field cleared!') : lost ? 'Three strikes' : 'Taking a break?';
  dialogCopy.textContent = won
    ? `${stats.size} cows settled · ${stats.score} points · ${metricTime(stats.elapsed)}`
    : lost ? 'Give each cow a field of its own and a little room to roam.' : 'Your herd will be here when you get back.';
  dialogSymbol.textContent = won ? '✦' : lost ? '×' : 'Ⅱ';
  dialogPrimary.textContent = won ? (lastField ? 'Choose a field' : 'Next field') : lost ? 'Try again' : 'Resume';
  dialogPrimary.dataset.action = won ? (lastField ? 'title' : 'next_level') : lost ? 'restart' : 'resume';
  dialogRestart.hidden = lost;
  updateSound();
  if (opened) dialogPrimary.focus({ preventScroll: true });
}

function metricTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function announce(message = '') {
  clearTimeout(feedbackTimer);
  feedback.textContent = message;
  if (message) feedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 2700);
}

function dispatch(action) {
  const before = game.run.phase;
  const event = game.action(action);
  if (!event) return false;
  const { run } = game;
  if (event.kind === 'cursor') {
    updateReadout();
    return true;
  }
  if (before !== run.phase || event.kind === 'start') {
    clearTimeout(resultTimer);
    winPending = false;
  }
  if (run.phase === 'victory' && before !== 'victory') {
    if (!saved.done.includes(run.index)) {
      saved.done.push(run.index);
      persist();
    }
    if (!motion.matches) {
      winPending = true;
      resultTimer = setTimeout(() => {
        winPending = false;
        updateView();
      }, 480);
    }
  }
  if (before !== run.phase || event.kind === 'start' || run.phase === 'title') updateView();
  else updateHud();
  renderer.respond(event, run);
  audio.play(event.terminal ? game.getState().result : event.kind, run.streak);
  if (event.cell !== undefined) updateReadout();
  if (event.message || before !== run.phase || event.kind === 'start') announce(event.message);
  if (run.phase === 'playing' && (before !== 'playing' || event.kind === 'start')) boardSpace.focus({ preventScroll: true });
  if (run.phase === 'title' && before !== 'title') stageSelect.focus({ preventScroll: true });
  return true;
}

function useAt(event, type) {
  if (game.run.phase !== 'playing') return;
  const index = renderer.hit(event.clientX, event.clientY);
  if (index < 0) return;
  audio.unlock();
  if (document.activeElement === boardSpace) boardSpace.blur();
  dispatch({ type, index });
}

canvas.addEventListener('pointerup', event => {
  if (event.isPrimary && event.button === 0) useAt(event, 'tap');
});
canvas.addEventListener('contextmenu', event => {
  if (game.run.phase !== 'playing') return;
  event.preventDefault();
  // Keyboard context-menu events do not have a pointer position on the board.
  if (event.button === 2) useAt(event, 'mark');
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { action, tool } = button.dataset;
  if (action === 'sound') {
    saved.muted = audio.toggle();
    persist();
    updateSound();
    return;
  }
  audio.unlock();
  if (tool) dispatch({ type: 'tool', tool });
  else if (action) dispatch(action);
});

stageSelect.addEventListener('change', () => dispatch({ type: 'select_stage', level: Number(stageSelect.value) }));
modeSelect.addEventListener('change', () => dispatch({ type: 'select_mode', mode: modeSelect.value }));

boardSpace.addEventListener('focus', () => {
  if (game.run.phase === 'playing' && game.run.cursor < 0 && boardSpace.matches(':focus-visible')) {
    dispatch({ type: 'cursor', index: 0 });
  }
  updateReadout();
});
boardSpace.addEventListener('keydown', event => {
  if (game.run.phase !== 'playing' || event.altKey || event.metaKey || event.ctrlKey) return;
  const { size } = game.run.level;
  const index = Math.max(game.run.cursor, 0);
  const row = Math.floor(index / size), col = index % size;
  const key = event.key.toLowerCase();
  const next = {
    arrowup: [Math.max(0, row - 1), col],
    arrowdown: [Math.min(size - 1, row + 1), col],
    arrowleft: [row, Math.max(0, col - 1)],
    arrowright: [row, Math.min(size - 1, col + 1)],
  }[key];
  if (next) {
    event.preventDefault();
    dispatch({ type: 'cursor', row: next[0], col: next[1] });
    return;
  }
  const type = { ' ': 'tap', enter: 'tap', c: 'place', x: 'mark', z: 'undo', h: 'hint' }[key];
  if (!type) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  dispatch({ type, index });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && dispatch(game.run.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
  if (event.key !== 'Tab' || overlay.hidden) return;
  const buttons = [...dialog.querySelectorAll('button:not([hidden])')];
  if (event.shiftKey && document.activeElement === buttons[0]) {
    event.preventDefault();
    buttons.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
    event.preventDefault();
    buttons[0].focus();
  }
});
window.addEventListener('resize', sizeCanvas);
window.addEventListener('message', event => {
  if (window.parent === window || event.source !== window.parent) return;
  if (event.data?.type === 'og-pause') dispatch('pause');
  if (event.data?.type === 'og-resume') dispatch('resume');
});

function frame(time) {
  const dt = previousTime === undefined ? 0 : Math.min(SETTINGS.maxFrameStep, Math.max(0, (time - previousTime) / 1000));
  previousTime = time;
  game.step(dt);
  if (game.run.phase === 'playing') updateMetric(game.getStats());
  renderer.render(game.run, dt, mascotRect, boardSpace.matches(':focus-visible'));
  requestAnimationFrame(frame);
}

stageOptions();
updateView();
sizeCanvas();
requestAnimationFrame(frame);
bootstrapGameSdk('find-the-cow');
