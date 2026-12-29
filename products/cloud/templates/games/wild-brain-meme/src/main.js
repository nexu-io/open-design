import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, LEVELS, MAX_DT, WIDTH } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PuzzleAudio } from './audio.js';

const game = new Game();
const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const renderer = new Renderer(canvas);
const audio = new PuzzleAudio();
const stage = byId('stage');
const mode = byId('mode');
const clues = byId('clues');
const overlay = byId('overlay');
const progress = byId('progress');
const playUI = byId('play-ui');
let pointer;
let selection;
let lastRevision = -1;
let shownLevel;
let outcomeAt = 0;
let beforeDialog;
let previousTime;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests
};

LEVELS.forEach((level, index) => {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.title}`, index));
});

function clearPointer() {
  if (!pointer) return;
  const { id } = pointer;
  pointer = undefined;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function dispatch(action) {
  const phase = game.phase;
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.send(action)) return false;
  if (type !== 'hint' && type !== 'select_level') selection = undefined;
  if (phase !== game.phase || ['start', 'restart', 'next_level'].includes(type)) clearPointer();
  if (['start', 'restart', 'next_level', 'menu'].includes(type)) renderer.reset();
  if ((type === 'menu' || game.phase === 'playing') && phase !== game.phase) {
    outcomeAt = 0;
  }
  for (const event of game.events.splice(0)) {
    renderer.react(event, game);
    audio.play(event.type, event.combo);
  }
  if (phase !== game.phase && ['win', 'loss'].includes(game.phase)) {
    outcomeAt = performance.now() + (renderer.reduced ? 110 : 880);
  }
  updateHUD();
  return true;
}

function updateHUD() {
  if (lastRevision === game.revision) return;
  lastRevision = game.revision;
  const ready = game.phase === 'ready';
  byId('title').hidden = !ready;
  playUI.hidden = ready;
  byId('game').dataset.phase = game.phase;
  stage.value = String(game.index);
  if (ready) return;

  const level = game.level;
  const stats = game.getStats();
  byId('case-number').textContent = `CASE ${String(stats.level).padStart(2, '0')} / ${LEVELS.length}`;
  byId('score').textContent = `${stats.score} PTS`;
  byId('case-title').textContent = level.title;
  byId('prompt').textContent = level.prompt;
  byId('feedback').textContent = game.feedback;
  byId('interaction').textContent = level.steps[game.step]?.from ? 'Drag or choose two clues' : 'Tap a clue';
  byId('tries').textContent = game.mode === 'blitz' ? `${game.tries} ${game.tries === 1 ? 'try' : 'tries'} left` : 'Story mode';
  if (shownLevel !== level) {
    shownLevel = level;
    clues.replaceChildren(...level.clues.map(clue => {
      const button = document.createElement('button');
      button.textContent = clue.name;
      button.dataset.clue = clue.id;
      return button;
    }));
  }
  updateSelection();
  progress.setAttribute('aria-valuemax', level.steps.length);
  progress.setAttribute('aria-valuenow', game.step);
  progress.replaceChildren(...level.steps.map((_, i) => {
    const segment = document.createElement('i');
    segment.classList.toggle('done', i < game.step);
    return segment;
  }));
}

function updateSelection() {
  for (const button of clues.children) button.setAttribute('aria-pressed', button.dataset.clue === selection);
}

function updateDialog(now) {
  const phase = game.phase;
  const show = phase === 'paused' || (['win', 'loss'].includes(phase) && now >= outcomeAt);
  if (show === !overlay.hidden && (!show || overlay.dataset.phase === phase)) return;
  const wasOpen = !overlay.hidden;
  overlay.hidden = !show;
  overlay.dataset.phase = phase;
  playUI.inert = show;
  if (!show) {
    if (wasOpen && game.phase === 'ready') byId('play').focus({ preventScroll: true });
    else if (wasOpen && phase === 'playing') {
      const focus = playUI.contains(beforeDialog) ? beforeDialog : byId('pause');
      if (focus.isConnected) focus.focus({ preventScroll: true });
      else byId('pause').focus({ preventScroll: true });
    }
    beforeDialog = undefined;
    return;
  }

  beforeDialog ||= document.activeElement;
  const final = game.index === LEVELS.length - 1;
  byId('overlay-label').textContent = phase === 'paused' ? 'INTERMISSION' : phase === 'loss' ? 'BLITZ OVER' : 'CASE CLOSED';
  byId('overlay-title').textContent = phase === 'paused' ? 'Taking a breather?' : phase === 'loss' ? 'Plot twist.' : final ? 'That’s a wrap!' : 'Well spotted.';
  byId('overlay-copy').textContent = phase === 'paused' ? 'Your clues will be here.' : phase === 'loss' ? 'Three misses. Give this case another shot.' : game.level.punch;
  byId('continue').textContent = phase === 'paused' ? 'Resume' : phase === 'loss' ? 'Retry case' : final ? 'Case selection' : 'Next case →';
  byId('menu').hidden = phase === 'win' && final;
  byId('continue').focus({ preventScroll: true });
}

function activateClue(id) {
  if (game.phase !== 'playing' || !id) return;
  if (!game.level.steps[game.step].from) {
    dispatch({ type: 'tap', target: id });
  } else if (selection && selection !== id) {
    dispatch({ type: 'combine', from: selection, to: id });
  } else {
    selection = selection === id ? undefined : id;
    updateSelection();
  }
}

function position(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * WIDTH / rect.width, y: (event.clientY - rect.top) * HEIGHT / rect.height };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const { x, y } = position(event);
  const from = game.hit(x, y);
  if (!from) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, from, sx: x, sy: y, x, y, dragging: false };
});

canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  Object.assign(pointer, position(event));
  pointer.dragging ||= Math.hypot(pointer.x - pointer.sx, pointer.y - pointer.sy) >= 10;
  pointer.over = game.hit(pointer.x, pointer.y);
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { x, y } = position(event);
  const from = pointer.from;
  const dragging = pointer.dragging || Math.hypot(x - pointer.sx, y - pointer.sy) >= 10;
  clearPointer();
  if (dragging) dispatch({ type: 'drag', from, to: game.hit(x, y) });
  else activateClue(from);
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) clearPointer();
  });
}

clues.addEventListener('click', event => {
  const id = event.target.closest('button')?.dataset.clue;
  audio.unlock();
  activateClue(id);
});
stage.addEventListener('change', () => dispatch({ type: 'select_level', index: Number(stage.value) }));
byId('play').addEventListener('click', () => {
  audio.unlock();
  dispatch({ type: 'start', level: Number(stage.value) + 1, mode: mode.value });
  clues.firstElementChild?.focus({ preventScroll: true });
});
byId('pause').addEventListener('click', () => dispatch('pause'));
byId('sound').addEventListener('click', event => event.currentTarget.setAttribute('aria-pressed', audio.toggle()));
byId('hint').addEventListener('click', () => dispatch('hint'));
byId('continue').addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') dispatch('resume');
  else if (game.phase === 'loss') dispatch('restart');
  else dispatch(game.index === LEVELS.length - 1 ? 'menu' : 'next_level');
});
byId('menu').addEventListener('click', () => dispatch('menu'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused') dispatch('resume');
    else if (game.phase === 'playing') dispatch('pause');
  } else if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
updateHUD();

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(MAX_DT, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase === 'playing') game.advance();
  updateDialog(now);
  renderer.frame(game, pointer, selection, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('wild-brain-meme');
