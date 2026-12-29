import { bootstrapGameSdk } from './sdk.js';
import { GRID, STAGES, TROOPS, VIEW } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const canvas = element('field');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const renderer = createRenderer(canvas, reducedMotion);
const audio = createAudio();
const game = createGame(event => {
  renderer.event(event);
  audio.event(event);
});
const { state } = game;
let selection = null;
let pointer = null;
let hover = null;
let keyboard = null;
let lastScreen = '';
let lastModal = '';
let modalAction = 'resume';
let blurred = false;

const title = element('title-screen');
const hud = element('hud');
const controls = element('controls');
const modal = element('modal');
const pause = element('pause');
const selector = element('stage-select');
const announce = element('announcement');

function changeText(id, text) {
  const output = element(id);
  if (output.textContent !== text) output.textContent = text;
}

function clearInput() {
  selection = pointer = hover = keyboard = null;
}

function sendAction(action) {
  const accepted = game.sendAction(action);
  if (accepted) {
    clearInput();
    syncUI();
  }
  return accepted;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

const number = value => String(value).padStart(2, '0');
STAGES.forEach((stage, index) => selector.add(new Option(`${number(index + 1)} · ${stage.name}`, index)));
Object.values(TROOPS).forEach(unit => {
  const item = document.createElement('span');
  item.textContent = `${unit.name} › ${TROOPS[unit.counters].name}`;
  element('roster').append(item);
});

function syncUI() {
  const screen = state.phase === 'title' ? 'title' : state.phase;
  const formation = state.round === 'formation';
  const showModal = screen === 'paused' || screen === 'victory' || screen === 'gameover';
  const stats = game.getStats();
  if (lastScreen !== screen) {
    clearInput();
    lastScreen = screen;
  }
  title.hidden = screen !== 'title';
  hud.hidden = screen === 'title';
  controls.hidden = screen !== 'playing' || !formation;
  canvas.tabIndex = screen === 'playing' && formation ? 0 : -1;
  pause.hidden = screen !== 'playing';
  modal.hidden = !showModal;
  element('sound').inert = showModal;
  canvas.inert = showModal;

  selector.value = String(state.stage);
  changeText('stage-number', `Stage ${number(stats.level)} / ${STAGES.length}`);
  changeText('stage-name', STAGES[state.stage].name);
  changeText('score', `${stats.score.toLocaleString('en-US')} pts`);
  changeText('enemy-count', `Rivals ${number(stats.enemies)}`);
  changeText('ally-count', `Allies ${number(stats.allies)}`);
  changeText('brief', STAGES[state.stage].brief);

  if (showModal && lastModal !== screen) {
    lastModal = screen;
    const final = state.stage === STAGES.length - 1;
    const copy = {
      paused: ['Battle on hold', 'Paused', STAGES[state.stage].name, 'Resume', 'resume'],
      victory: [`Stage ${number(stats.level)} cleared`, final ? 'Campaign won' : 'Victory',
        `${stats.score.toLocaleString('en-US')} points · ${stats.allies} surviving`, final ? 'Replay final' : 'Next stage',
        final ? 'restart' : 'next_level'],
      gameover: ['Formation defeated', 'Defeat', 'Rearrange your troops and try the stage again.', 'Retry stage', 'restart'],
    }[screen];
    changeText('modal-kicker', copy[0]);
    changeText('modal-title', copy[1]);
    changeText('modal-detail', copy[2]);
    changeText('modal-action', copy[3]);
    modalAction = copy[4];
    element('modal-action').focus();
  } else if (!showModal && lastModal) {
    lastModal = '';
    if (screen === 'title') element('play').focus();
    else if (formation) canvas.focus();
    else pause.focus();
  }
}

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * VIEW.width / bounds.width,
    y: (event.clientY - bounds.top) * VIEW.height / bounds.height };
}

function cellAt({ x, y }) {
  const col = Math.floor((x - GRID.x) / GRID.cellX);
  const row = Math.floor((y - GRID.y) / GRID.cellY);
  return col >= 0 && col < GRID.cols && row >= GRID.divide && row < GRID.rows ? { col, row } : null;
}

function unitAt(cell) {
  return cell && state.units.find(unit => unit.side === 'ally' && unit.col === cell.col && unit.row === cell.row);
}

function move(unit, cell) {
  if (!unit || !cell) return false;
  const target = unitAt(cell);
  const merging = game.canMerge(unit, target);
  const accepted = sendAction({ type: 'deploy', fromCol: unit.col, fromRow: unit.row, toCol: cell.col, toRow: cell.row });
  if (accepted) {
    announce.textContent = merging ? `${TROOPS[target.kind].name} merged to rank ${target.rank}.`
      : `${TROOPS[unit.kind].name} moved to column ${cell.col + 1}, row ${cell.row - GRID.divide + 1}.`;
  }
  return accepted;
}

function tapCell(cell) {
  const unit = unitAt(cell);
  if (selection && selection !== unit && move(selection, cell)) return;
  selection = !cell || selection === unit ? null : unit;
  if (selection) announce.textContent = `${TROOPS[selection.kind].name}, rank ${selection.rank}, selected. Choose a destination.`;
}

const canDeploy = () => state.phase === 'playing' && state.round === 'formation';

canvas.addEventListener('pointerdown', event => {
  if (!canDeploy() || pointer || event.button !== 0) return;
  audio.unlock();
  canvas.focus({ preventScroll: true });
  keyboard = null;
  const at = point(event);
  const cell = cellAt(at);
  pointer = { id: event.pointerId, start: at, unit: unitAt(cell), moved: false, ...at };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const at = point(event);
  Object.assign(pointer, at);
  pointer.moved ||= Math.hypot(at.x - pointer.start.x, at.y - pointer.start.y) > 7;
  hover = pointer.moved && pointer.unit ? cellAt(at) : null;
  if (hover) hover.merge = game.canMerge(pointer.unit, unitAt(hover));
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const cell = cellAt(point(event));
  if (pointer.moved && pointer.unit) {
    move(pointer.unit, cell);
    selection = null;
  } else tapCell(cell);
  pointer = hover = null;
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = hover = null;
  });
}

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (!canDeploy()) return;
  const direction = directions[event.key];
  if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  audio.unlock();
  keyboard ??= { col: 2, row: GRID.divide + 1 };
  if (direction) {
    keyboard.col = Math.min(GRID.cols - 1, Math.max(0, keyboard.col + direction[0]));
    keyboard.row = Math.min(GRID.rows - 1, Math.max(GRID.divide, keyboard.row + direction[1]));
    const unit = unitAt(keyboard);
    keyboard.merge = Boolean(selection && unit !== selection && game.canMerge(selection, unit));
    announce.textContent = `Column ${keyboard.col + 1}, row ${keyboard.row - GRID.divide + 1}${unit ? ', ' + TROOPS[unit.kind].name + ', rank ' + unit.rank : ', empty'}.`;
  } else {
    const location = keyboard;
    tapCell(location);
    keyboard = location;
  }
});
canvas.addEventListener('blur', () => { keyboard = null; });

function command(id, action) {
  element(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(action());
  });
}
command('play', () => 'start');
command('battle', () => 'battle');
command('pause', () => 'pause');
command('modal-action', () => modalAction);
command('modal-exit', () => 'title');
selector.addEventListener('change', () => sendAction({ type: 'select_stage', stage: Number(selector.value) }));
element('sound').addEventListener('click', event => {
  const off = audio.toggle();
  event.currentTarget.textContent = off ? 'Sound off' : 'Sound on';
  event.currentTarget.setAttribute('aria-pressed', String(off));
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (state.phase === 'playing') sendAction('pause');
    else if (state.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    event.preventDefault();
    (document.activeElement === element('modal-action') ? element('modal-exit') : element('modal-action')).focus();
  }
});

const inBackground = () => blurred || document.hidden;
function updateActivity() {
  accumulator = 0;
  if (inBackground()) clearInput();
  audio.setActive(!inBackground());
}
window.addEventListener('blur', () => { blurred = true; updateActivity(); });
window.addEventListener('focus', () => { blurred = false; updateActivity(); });
document.addEventListener('visibilitychange', updateActivity);

renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
syncUI();
let previous = performance.now();
let accumulator = 0;
const step = 1 / 60;
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (inBackground()) {
    requestAnimationFrame(frame);
    return;
  }
  if (state.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= step && state.phase === 'playing') {
      game.update(step);
      accumulator -= step;
    }
    if (state.round === 'battle') syncUI();
  } else accumulator = 0;
  renderer.draw(state, state.phase === 'paused' ? 0 : dt, selection ?? pointer?.unit, hover,
    pointer?.moved ? pointer : null, keyboard);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('battlefield-formation');
