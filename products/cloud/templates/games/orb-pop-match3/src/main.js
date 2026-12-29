import { bootstrapGameSdk } from './sdk.js';
import { BOARD_SIZE, PALETTE, STAGES } from './config.js';
import { colOf, createGame, rowOf, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const id = (name) => document.getElementById(name);
const game = createGame();
const { state } = game;
const canvas = id('canvas');
const title = id('title');
const field = id('field');
const dialog = id('dialog');
const picker = id('stage-picker');
const progress = id('progress');
const note = id('field-note');
const renderer = createRenderer(canvas, id('board-space'), document.querySelector('.launch'));
const audio = createAudio();
const playerId = 'player-1';
const instructions = 'Tap a cluster or swipe through 3+ matching orbs.';
const number = (value) => String(value).padStart(2, '0');
const size = BOARD_SIZE;
let path = [];
let gesture = null;
let focusCell = -1;
let shownPhase;
let shownLevel;
let shownScore;
let shownMoves;
let shownNote;
let previousFrame;

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = index + 1;
  option.textContent = stage.name;
  picker.append(option);
}
id('sound').setAttribute('aria-pressed', 'true');
id('sound').lastElementChild.textContent = 'Sound on';

function clearGesture() {
  if (gesture && canvas.hasPointerCapture(gesture.id)) canvas.releasePointerCapture(gesture.id);
  gesture = null;
  path = [];
}

function refresh() {
  if (state.phase !== shownPhase || state.level !== shownLevel) {
    const entered = state.phase !== shownPhase;
    const menu = state.phase === 'ready';
    const modal = ['paused', 'win', 'loss'].includes(state.phase);
    title.hidden = !menu;
    field.hidden = menu;
    field.inert = modal;
    dialog.hidden = !modal;
    canvas.tabIndex = menu || modal ? -1 : 0;
    picker.value = state.level + 1;
    id('stage-index').textContent = `${number(state.level + 1)} / ${number(STAGES.length)}`;
    id('previous').disabled = state.level === 0;
    id('following').disabled = state.level + 1 === STAGES.length;
    id('stage-number').textContent = `STAGE ${number(state.level + 1)}`;
    id('stage-name').textContent = state.stage.name;
    id('target').textContent = state.stage.target.toLocaleString();
    progress.max = state.stage.target;
    progress.value = state.score;
    if (modal) {
      const paused = state.phase === 'paused';
      const won = state.phase === 'win';
      const final = state.level === STAGES.length - 1;
      id('result-label').textContent = `STAGE ${number(state.level + 1)}  /  ${state.stage.name.toUpperCase()}`;
      id('dialog-title').textContent = paused ? 'Paused' : won ? (final ? 'Spectrum mastered' : 'Stage clear') : 'Out of moves';
      id('result-copy').textContent = paused ? 'Your grid is right where you left it.'
        : won ? `${state.score.toLocaleString()} points · Best combo ${state.bestCombo}×`
          : `${state.score.toLocaleString()} of ${state.stage.target.toLocaleString()} points`;
      id('continue').textContent = paused ? 'Resume' : won && !final ? 'Next stage' : 'Play again';
      id('continue').dataset.action = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
      if (entered) id('continue').focus({ preventScroll: true });
    } else if (entered && shownPhase !== undefined) {
      (menu ? id('play') : canvas).focus({ preventScroll: true });
    }
    renderer.resize();
    shownPhase = state.phase;
    shownLevel = state.level;
  }
  if (shownScore !== state.score) {
    id('score').textContent = state.score.toLocaleString();
    progress.value = state.score;
    shownScore = state.score;
  }
  if (shownMoves !== state.moves) {
    id('moves').textContent = state.moves;
    id('moves').classList.toggle('low', state.moves <= 3);
    shownMoves = state.moves;
  }
  const message = state.step === 'shuffle' ? 'Orbs reshuffled. No move spent.'
    : state.hint.length ? 'Try the glowing group.'
      : state.step !== 'idle' && state.combo > 1 ? `${state.combo}× cascade!` : instructions;
  if (shownNote !== message) {
    note.textContent = message;
    shownNote = message;
  }
}

function resolveCell(value) {
  if (Number.isInteger(value)) return value;
  const row = value?.row;
  const col = value?.col;
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= size || col < 0 || col >= size) return -1;
  return row * size + col;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = action?.payload ?? action ?? {};
  const payload = type === 'tap' || type === 'pop' ? { cell: resolveCell(data.cell ?? data) }
    : type === 'swipe' && Array.isArray(data.path) ? { path: data.path.map(resolveCell) } : data;
  const applied = game.action(type, payload);
  if (!applied) return false;
  if (['start', 'restart', 'next_level', 'title', 'select_stage'].includes(type)) {
    clearGesture();
    focusCell = -1;
    canvas.setAttribute('aria-label', 'Orb playfield. Use arrow keys to move and Enter to pop.');
    renderer.reset();
    if (state.phase === 'playing') audio.play('start');
  }
  if (['pause', 'tap', 'pop', 'swipe'].includes(type)) clearGesture();
  refresh();
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: state.lastCell < 0 ? 0 : colOf(state.lastCell), z: state.lastCell < 0 ? 0 : rowOf(state.lastCell) } },
      phase: state.phase,
      result: state.phase === 'win' || state.phase === 'loss' ? state.phase : null,
    };
  },
  getStats() {
    const { tick, score, level, moves, popped, combo, bestCombo } = state;
    return { tick, score, level: level + 1, moves, popped, combo, bestCombo, target: state.stage.target };
  },
  sendAction,
  runSelfTests,
};

function button(name, action) {
  id(name).addEventListener('click', () => { audio.unlock(); action(); });
}
button('play', () => sendAction('start'));
button('previous', () => sendAction({ type: 'select_stage', level: state.level }));
button('following', () => sendAction({ type: 'select_stage', level: state.level + 2 }));
button('pause', () => sendAction('pause'));
button('hint', () => sendAction('hint'));
button('continue', () => sendAction(id('continue').dataset.action));
button('leave', () => sendAction('title'));
button('sound', () => {
  const active = audio.toggle();
  id('sound').setAttribute('aria-pressed', String(active));
  id('sound').lastElementChild.textContent = active ? 'Sound on' : 'Sound off';
});
picker.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(picker.value) }));

function extend(cell) {
  const last = path.at(-1);
  if (cell < 0 || last === cell) return;
  if (path.length > 1 && cell === path.at(-2)) {
    path.pop();
    return;
  }
  if (state.board[cell] === state.board[path[0]] && !path.includes(cell)
    && Math.abs(rowOf(last) - rowOf(cell)) + Math.abs(colOf(last) - colOf(cell)) === 1) {
    path.push(cell);
    audio.play('link', { color: state.board[cell], length: path.length });
  }
}

canvas.addEventListener('pointerdown', (event) => {
  if (gesture || event.button !== 0 || state.phase !== 'playing' || state.step !== 'idle') return;
  const cell = renderer.cellAt(event.clientX, event.clientY);
  if (cell < 0) return;
  event.preventDefault();
  audio.unlock();
  focusCell = -1;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  path = [cell];
  canvas.setPointerCapture(event.pointerId);
});

function track(event) {
  if (!gesture || event.pointerId !== gesture.id) return;
  const { x, y } = gesture;
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  const distance = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(distance / 8));
  for (let step = 1; step <= steps; step++) {
    const cell = renderer.cellAt(x + dx * step / steps, y + dy * step / steps);
    if (cell !== path[0]) gesture.moved = true;
    extend(cell);
  }
  gesture.x = event.clientX;
  gesture.y = event.clientY;
}

canvas.addEventListener('pointermove', track);
canvas.addEventListener('pointerup', (event) => {
  if (!gesture || event.pointerId !== gesture.id) return;
  track(event);
  const move = gesture.moved ? { type: 'swipe', path } : { type: 'tap', cell: path[0] };
  clearGesture();
  sendAction(move);
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (event.pointerId === gesture?.id) clearGesture();
  });
}

canvas.addEventListener('keydown', (event) => {
  if (state.phase !== 'playing' || state.step !== 'idle') return;
  const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (move) {
    event.preventDefault();
    const cell = Math.max(0, focusCell);
    const col = Math.min(size - 1, Math.max(0, colOf(cell) + move[0]));
    const row = Math.min(size - 1, Math.max(0, rowOf(cell) + move[1]));
    focusCell = row * size + col;
    canvas.setAttribute('aria-label', `Row ${row + 1}, column ${col + 1}, ${PALETTE[state.board[focusCell]].name} orb`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    sendAction({ type: 'tap', cell: Math.max(0, focusCell) });
  }
});
canvas.addEventListener('blur', () => { focusCell = -1; });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(state.phase)) {
    event.preventDefault();
    sendAction(state.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && !dialog.hidden) {
    event.preventDefault();
    (document.activeElement === id('continue') ? id('leave') : id('continue')).focus();
  }
});

new ResizeObserver(renderer.resize).observe(id('cabinet'));
refresh();

function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min(.034, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  game.update(dt);
  for (const event of state.events.splice(0)) {
    renderer.event(event);
    audio.play(event.type, event);
  }
  refresh();
  renderer.frame(state, dt, path, focusCell);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('orb-pop-match3');
