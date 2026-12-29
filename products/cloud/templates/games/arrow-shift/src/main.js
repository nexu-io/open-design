import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DIRECTIONS, LEVELS, SETTINGS } from './config.js';
import { Puzzle, verifyPuzzle } from './game.js';
import { Renderer } from './renderer.js';
import { PuzzleAudio } from './audio.js';

const puzzle = new Puzzle();
const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const arrowCodes = { ArrowRight: 'R', ArrowDown: 'D', ArrowLeft: 'L', ArrowUp: 'U' };
let activeCell = { col: 0, row: 0 };

window.__omGame = {
  getState() {
    const phase = phaseName[puzzle.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: puzzle.score, level: puzzle.index + 1, tick: puzzle.tick, moves: puzzle.moves,
      matches: puzzle.matches, combo: puzzle.combo, stars: puzzle.stars,
      movesLeft: puzzle.level.budget - puzzle.moves, elapsed: puzzle.time,
    };
  },
  sendAction,
  runSelfTests: verifyPuzzle,
};

const byId = (id) => document.getElementById(id);
const main = byId('game');
const board = byId('board');
const select = byId('stage');
const primary = byId('primary');
const progressTrack = byId('progress-track');
const goalToggle = byId('goal-toggle');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = new Renderer(byId('backdrop'), board, byId('goal'), reducedMotion);
const progress = readProgress();
const audio = new PuzzleAudio(progress.sound);
let gesture = null;
let keyboardFocus = false;
let resultDelay = 0;
let showingGoal = false;

function readProgress() {
  try {
    const stored = JSON.parse(sdkStorage.getItem(SETTINGS.storageSlot)) || {};
    return {
      stars: LEVELS.map((_, index) => {
        const stars = stored.stars?.[index];
        return Number.isInteger(stars) && stars > 0 && stars <= 3 ? stars : 0;
      }),
      sound: stored.sound !== false,
    };
  } catch {
    return { stars: LEVELS.map(() => 0), sound: true };
  }
}

function saveProgress() {
  try { sdkStorage.setItem(SETTINGS.storageSlot, JSON.stringify(progress)); }
  catch { /* The game also runs in frames without storage. */ }
}

function labelStage(index) {
  return String(index + 1).padStart(2, '0');
}

function outcomeIcon(phase) {
  const mark = phase === 'victory' ? 'm15 24 6 6 12-13' :
    phase === 'paused' ? 'M20 17v14m8-14v14' : 'M24 15v12m0 6h.01';
  return `<svg viewBox="0 0 48 48" fill="none"><rect x="3" y="3" width="42" height="42" rx="15" fill="currentColor" fill-opacity=".14"/><path d="${mark}" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function updateProgress() {
  const cleared = progress.stars.filter(Boolean).length;
  byId('progress-label').textContent = `${cleared} of ${LEVELS.length} cleared`;
  progressTrack.querySelectorAll('span').forEach((segment, index) => {
    segment.className = progress.stars[index] ? 'cleared' : index === puzzle.index ? 'current' : '';
    select.options[index].textContent = `${labelStage(index)}  ·  ${LEVELS[index].name}${progress.stars[index] ? ` (${progress.stars[index]}/3)` : ''}`;
  });
}

function updateOverlay() {
  const { phase, moves, stars, index } = puzzle;
  const overlay = byId('phase-overlay');
  const outcome = phase === 'victory' || phase === 'gameover';
  overlay.hidden = showingGoal || (!outcome && phase !== 'paused') || resultDelay > 0;
  if (overlay.hidden) return;
  const allCleared = progress.stars.every(Boolean);
  byId('result-icon').innerHTML = outcomeIcon(phase);
  byId('overlay-title').textContent = phase === 'victory' ?
    (allCleared && index === LEVELS.length - 1 ? 'All stages cleared' : 'Pattern matched') :
    phase === 'paused' ? 'Paused' : 'Out of shifts';
  byId('overlay-detail').textContent = phase === 'victory' ? `Solved in ${moves} ${moves === 1 ? 'shift' : 'shifts'}` :
    phase === 'paused' ? '' : 'Undo a shift or try the stage again.';
  byId('stars').innerHTML = phase === 'victory' ? Array.from({ length: 3 }, (_, star) =>
    `<svg viewBox="0 0 24 24" class="${star < stars ? '' : 'empty'}"><path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z" fill="${star < stars ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  ).join('') : '';
}

function updateUI() {
  const { phase, index, level, size, moves, score, matches } = puzzle;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const lost = phase === 'gameover';
  const remaining = level.budget - moves;
  main.dataset.phase = phase;
  select.value = index;
  byId('eyebrow').textContent = title ? 'Sliding puzzle' : `Stage ${labelStage(index)} / ${LEVELS.length}`;
  const headline = byId('headline');
  if (title) {
    if (!headline.firstElementChild) {
      const accent = document.createElement('span');
      accent.textContent = 'Shift';
      headline.replaceChildren('Arrow ', accent);
    }
  } else {
    headline.textContent = level.name;
  }
  byId('description').textContent = title ? 'Slide rows and columns. Match every arrow to the goal.' :
    'Match the goal pattern. Tiles wrap around the edges.';
  byId('counter-label').textContent = title ? 'Grid size' : 'Shifts left';
  byId('counter').textContent = title ? `${size} × ${size}` : remaining;
  byId('counter').parentElement.classList.toggle('is-low', !title && remaining <= 3);
  goalToggle.setAttribute('aria-pressed', showingGoal);
  byId('goal-detail').textContent = showingGoal ? 'Back to board' : 'View full grid';
  byId('tip').textContent = showingGoal ? 'This is the pattern to match.' :
    won ? 'Every arrow is in place.' :
    lost ? 'Your move budget is empty.' :
    paused ? 'Resume when you’re ready.' :
    playing && index === 0 && moves === 0 ? 'Try tapping a mint arrow in the middle row.' :
    title ? 'Tap to follow an arrow. Swipe to choose a direction.' :
    'A dot marks a matching tile. Swipe from any arrow.';
  byId('stage-control').hidden = !title;
  byId('stage-progress').hidden = !title;
  byId('stage-stats').hidden = title;
  byId('matches').textContent = `${matches}/${size * size}`;
  byId('score').textContent = score.toLocaleString();
  byId('par').textContent = `${level.par} ${level.par === 1 ? 'shift' : 'shifts'}`;
  primary.hidden = playing;
  byId('primary-label').textContent = title ? 'Play' : paused ? 'Resume' :
    lost ? 'Try again' : index < LEVELS.length - 1 ? 'Next stage' : 'Stage select';
  byId('quick-actions').hidden = title;
  byId('undo').disabled = (!playing && !lost) || !moves;
  byId('pause').hidden = !playing;
  byId('restart').hidden = lost;
  board.tabIndex = playing && !showingGoal ? 0 : -1;
  byId('announcement').textContent = title ? '' : `${level.name}. ${matches} of ${size * size} matched. ${remaining} shifts left.${won ? ` Stage cleared with ${puzzle.stars} stars.` : lost ? ' Out of shifts.' : paused ? ' Paused.' : ''}`;
  updateOverlay();
}

function load(index, phase) {
  if (!puzzle.load(index, phase)) return false;
  activeCell = { col: 0, row: 0 };
  gesture = null;
  showingGoal = false;
  resultDelay = 0;
  renderer.reset();
  updateUI();
  updateProgress();
  renderer.resize(puzzle.target, puzzle.size);
  renderer.draw(puzzle, null, null, false);
  return true;
}

function playChange(change) {
  if (!change) return false;
  showingGoal = false;
  renderer.playMove(change, puzzle);
  audio.slide(change.direction, change.combo);
  if (puzzle.phase === 'victory' || puzzle.phase === 'gameover') {
    resultDelay = reducedMotion.matches ? 0.17 : 0.78;
    audio.outcome(puzzle.phase === 'victory');
    if (puzzle.stars > progress.stars[puzzle.index]) {
      progress.stars[puzzle.index] = puzzle.stars;
      saveProgress();
      updateProgress();
    }
  } else {
    resultDelay = 0;
  }
  updateUI();
  return true;
}

function sendAction(action) {
  const { type, direction, line, row, col, level } = typeof action === 'string' ?
    parseAction(action) : action || {};
  switch (type) {
    case 'start':
      if (puzzle.phase !== 'title') return false;
      return load(puzzle.index, 'playing');
    case 'restart': return load(puzzle.index, 'playing');
    case 'select_stage':
      return puzzle.phase === 'title' && Number.isInteger(level) && load(level - 1, 'title');
    case 'title': return load(puzzle.index, 'title');
    case 'next_level':
      return puzzle.phase === 'victory' && load(puzzle.index + 1, 'playing');
    case 'pause':
    case 'resume':
      if (puzzle.phase !== (type === 'pause' ? 'playing' : 'paused')) return false;
      puzzle.phase = type === 'pause' ? 'paused' : 'playing';
      gesture = null;
      showingGoal = false;
      updateUI();
      return true;
    case 'undo':
      return playChange(puzzle.undo());
    case 'shift':
      return playChange(puzzle.shift(direction, line));
    case 'tap':
    case 'swipe': {
      if (![row, col].every((part) => Number.isInteger(part) && part >= 0 && part < puzzle.size)) return false;
      const symbol = type === 'tap' ? puzzle.board[row * puzzle.size + col] : direction;
      if (!Object.hasOwn(DIRECTIONS, symbol)) return false;
      return playChange(puzzle.shift(symbol, DIRECTIONS[symbol].x ? row : col));
    }
    default: return false;
  }
}

function parseAction(action) {
  const [type, first, second, third] = action.split(':');
  if (type === 'shift') return { type, direction: first, line: second?.trim() ? Number(second) : NaN };
  if (type === 'tap' || type === 'swipe') {
    return { type, row: first?.trim() ? Number(first) : NaN, col: second?.trim() ? Number(second) : NaN, direction: third };
  }
  return { type };
}

for (const level of LEVELS) {
  select.add(new Option(level.name));
  progressTrack.append(document.createElement('span'));
}
progressTrack.style.setProperty('--stage-count', LEVELS.length);

select.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(select.value) + 1 }));
[...select.options].forEach((option, index) => { option.value = index; });
goalToggle.addEventListener('click', () => {
  showingGoal = !showingGoal;
  gesture = null;
  updateUI();
});
function focusGame() {
  (puzzle.phase === 'playing' ? board : puzzle.phase === 'title' ? select : primary).focus({ preventScroll: true });
}
primary.addEventListener('click', () => {
  audio.unlock();
  const action = { title: 'start', paused: 'resume', gameover: 'restart', victory: puzzle.index < LEVELS.length - 1 ? 'next_level' : 'title' };
  if (sendAction(action[puzzle.phase])) focusGame();
});
for (const [id, action] of [['undo', 'undo'], ['restart', 'restart'], ['pause', 'pause'], ['stages', 'title']]) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    if (sendAction(action)) focusGame();
  });
}
function syncSound() {
  byId('sound').setAttribute('aria-pressed', audio.enabled);
  byId('sound-label').textContent = audio.enabled ? 'Sound on' : 'Sound off';
}
byId('sound').addEventListener('click', () => {
  progress.sound = audio.toggle();
  audio.unlock();
  syncSound();
  saveProgress();
});

board.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || gesture || showingGoal || puzzle.phase !== 'playing' || renderer.motion) return;
  const area = board.getBoundingClientRect();
  const cell = renderer.cellAt(event.clientX - area.left, event.clientY - area.top, puzzle.size);
  if (!cell) return;
  audio.unlock();
  keyboardFocus = false;
  gesture = { ...cell, x: event.clientX, y: event.clientY, id: event.pointerId };
  board.setPointerCapture(event.pointerId);
});
board.addEventListener('pointerup', (event) => {
  if (gesture?.id !== event.pointerId) return;
  const { row, col, x, y } = gesture;
  gesture = null;
  activeCell = { col, row };
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  const swipe = Math.max(Math.abs(dx), Math.abs(dy)) >= SETTINGS.swipeDistance;
  const direction = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'L' : 'R') : (dy < 0 ? 'U' : 'D');
  sendAction({ type: swipe ? 'swipe' : 'tap', row, col, direction });
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  board.addEventListener(event, ({ pointerId }) => {
    if (gesture?.id === pointerId) gesture = null;
  });
}

board.addEventListener('focus', () => { keyboardFocus = board.matches(':focus-visible'); });
board.addEventListener('blur', () => { keyboardFocus = false; });
board.addEventListener('keydown', (event) => {
  if (puzzle.phase !== 'playing' || showingGoal || !['Enter', ' ', ...Object.keys(arrowCodes)].includes(event.key)) return;
  event.preventDefault();
  if (renderer.motion || event.repeat) return;
  keyboardFocus = true;
  const direction = arrowCodes[event.key];
  if (direction && !event.shiftKey) {
    const { x, y } = DIRECTIONS[direction];
    activeCell.col = Math.max(0, Math.min(puzzle.size - 1, activeCell.col + x));
    activeCell.row = Math.max(0, Math.min(puzzle.size - 1, activeCell.row + y));
    const { row, col } = activeCell;
    const index = row * puzzle.size + col;
    byId('announcement').textContent = `Row ${row + 1}, column ${col + 1}. ${DIRECTIONS[puzzle.board[index]].name}. ${puzzle.board[index] === puzzle.target[index] ? 'Matched.' : ''}`;
    return;
  }
  audio.unlock();
  if (sendAction({ type: direction ? 'swipe' : 'tap', direction, ...activeCell }) && puzzle.phase !== 'playing') focusGame();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (showingGoal) {
    showingGoal = false;
    updateUI();
    goalToggle.focus({ preventScroll: true });
  } else if (sendAction(puzzle.phase === 'paused' ? 'resume' : 'pause')) {
    focusGame();
  }
});

let lastFrame = null;
function frame(timestamp) {
  const dt = lastFrame === null ? 0 : Math.min(SETTINGS.maxFrame, (timestamp - lastFrame) / 1000);
  lastFrame = timestamp;
  puzzle.step(dt);
  renderer.update(dt);
  if (resultDelay > 0 && (resultDelay -= dt) <= 0) updateOverlay();
  renderer.draw(puzzle, keyboardFocus ? activeCell : null, gesture, showingGoal);
  requestAnimationFrame(frame);
}

syncSound();
load(0, 'title');
const resize = () => {
  gesture = null;
  renderer.resize(puzzle.target, puzzle.size);
};
window.addEventListener('resize', resize);
requestAnimationFrame(frame);
bootstrapGameSdk('arrow-shift');
