import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES, TREASURES, trayPoint } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TrayAudio } from './audio.js';

const game = new Game();
const byId = id => document.getElementById(id);
const canvas = byId('scene');
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = new TrayAudio();
const stage = byId('stage');
const menu = byId('menu');
const panel = byId('panel');
const score = byId('score');
const playUi = byId('play-ui');
const pause = byId('pause');
const undo = byId('undo');
const notice = byId('notice');
const sound = byId('sound');
const primary = byId('panel-primary');
const secondary = byId('panel-secondary');
let focusId = null;
let previousFrame = null;
let noticeTime = 0;
let revealTime = 0;

STAGES.forEach((entry, index) => stage.add(new Option(
  `${String(index + 1).padStart(2, '0')}  ·  ${entry.name}`, index + 1,
)));
byId('menu-summary').textContent = `${STAGES.length} STAGES · NO TIMER`;

function announce(message) {
  notice.textContent = message;
  noticeTime = 2.6;
}

function refresh() {
  const { phase } = game;
  const title = phase === 'title';
  const paused = phase === 'paused';
  const victory = phase === 'victory';
  const last = game.level === STAGES.length;
  menu.hidden = !title;
  byId('mast-title').hidden = title;
  panel.hidden = !paused && !(victory && revealTime <= 0);
  playUi.hidden = title;
  score.hidden = title;
  pause.hidden = phase !== 'playing';
  undo.disabled = phase !== 'playing' || !game.tray.some(Boolean);
  byId('points').textContent = game.score.toLocaleString('en');
  byId('stage-number').textContent = `STAGE ${String(game.level).padStart(2, '0')} / ${STAGES.length}`;
  byId('stage-name').textContent = game.stage.name;
  const pairs = game.remaining / 2;
  byId('remaining').textContent = pairs ? `${pairs} ${pairs === 1 ? 'pair' : 'pairs'} left` : 'All pairs matched';
  byId('board-help').textContent = game.level <= 3 ? 'Tap two of the same kind.' : 'Match the top pieces to uncover more.';
  if (!panel.hidden) {
    byId('panel-label').textContent = paused ? `STAGE ${game.level}` : last ? 'THE LAST DRAWER' : 'STAGE CLEARED';
    byId('panel-title').textContent = paused ? 'On pause' : last ? 'All tidy' : 'Tray cleared';
    byId('panel-copy').textContent = paused ? 'Pick up where you left off.' :
      `${game.score.toLocaleString('en')} points · Best combo ×${game.bestCombo}`;
    primary.textContent = paused ? 'Resume' : last ? 'Play from Stage 1' : 'Next stage';
    secondary.textContent = paused ? 'Restart stage' : 'Choose stage';
  }
}

function run(action) {
  const type = action?.type ?? action;
  const before = game.phase;
  const input = type === 'start' ? { type, level: action.level ?? Number(stage.value) } : action;
  const changed = game.dispatch(input);
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.play(event);
    if (event.type === 'full') announce('Tray full. Match a piece or tap Undo.');
    if (event.type === 'start') {
      stage.value = game.level;
      notice.textContent = '';
      noticeTime = 0;
      revealTime = 0;
    }
    if (event.cleared) {
      revealTime = renderer.reduced ? .22 : .64;
      if (document.activeElement === canvas) announce('Stage cleared.');
    }
  }
  if (changed) {
    if (before !== game.phase || type === 'restart') focusId = null;
    if (game.phase === 'title') renderer.clearEffects();
    refresh();
  }
  return changed;
}

function tapPoint({ x, y }) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || game.phase !== 'playing') return false;
  const hit = point => Math.abs(x - point.x) <= 34 && Math.abs(y - point.y) <= 35;
  const cell = game.cells.find(hit);
  if (cell) return run({ type: 'tap', id: cell.id });
  const slot = game.tray.findIndex((entry, index) => entry && hit(trayPoint(index, game.stage.slots)));
  return slot >= 0 && run({ type: 'undo', slot });
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: action => {
    if (action?.type === 'tap' && action.id == null) return tapPoint(action);
    return run(action);
  },
  runSelfTests,
};

function activate(action, target) {
  audio.unlock();
  if (run(action)) target?.focus({ preventScroll: true });
}

byId('play').addEventListener('click', () => activate('start', canvas));
pause.addEventListener('click', () => activate('pause', primary));
undo.addEventListener('click', () => activate('undo', canvas));
primary.addEventListener('click', () => activate(game.phase === 'paused' ? 'resume' : 'next_level', canvas));
secondary.addEventListener('click', () => game.phase === 'paused'
  ? activate('restart', canvas) : activate('title', stage));
sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(audio.enabled));
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  focusId = null;
  audio.unlock();
  tapPoint(renderer.point(event.clientX, event.clientY));
});

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const available = cell => !cell.held && cell.depth < cell.stack.length;

function moveCursor(dx, dy) {
  const cells = game.cells.filter(available);
  const current = cells.find(cell => cell.id === focusId);
  const candidates = current ? cells.filter(cell => (cell.column-current.column)*dx+(cell.row-current.row)*dy > 0) : [];
  const cost = cell => dx ? Math.abs(cell.row-current.row)*5 + Math.abs(cell.column-current.column) :
    Math.abs(cell.column-current.column)*5 + Math.abs(cell.row-current.row);
  const target = candidates.sort((a, b) => cost(a) - cost(b))[0] ?? current ?? cells[0];
  if (target) {
    focusId = target.id;
    announce(`${TREASURES[target.stack[target.depth]].name} · Row ${target.row + 1}, column ${target.column + 1}`);
  }
}

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (arrows[event.key]) {
    event.preventDefault();
    moveCursor(...arrows[event.key]);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    const open = game.cells.filter(available);
    const cell = open.find(entry => entry.id === focusId) ?? open[0];
    if (cell) {
      audio.unlock();
      if (run({ type: 'tap', id: cell.id }) && game.phase === 'playing') {
        focusId = available(cell) ? cell.id : null;
        moveCursor(0, 0);
      }
    }
  }
});

window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.target === stage) return;
  if (game.phase === 'playing') activate('pause', primary);
  else if (game.phase === 'paused') activate('resume', canvas);
});
window.addEventListener('resize', () => renderer.resize());
document.addEventListener('visibilitychange', () => { previousFrame = null; });

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.min(RULES.maxStep, (now - previousFrame) / 1000);
  previousFrame = now;
  if (game.phase === 'playing' && dt > 0) game.step(dt);
  renderer.update(dt, game.phase === 'paused');
  renderer.draw(game, focusId);
  if (noticeTime > 0 && (noticeTime -= dt) <= 0) notice.textContent = '';
  if (revealTime > 0 && (revealTime -= dt) <= 0 && game.phase === 'victory') {
    refresh();
    primary.focus({ preventScroll: true });
  }
  requestAnimationFrame(frame);
}
refresh();
renderer.draw(game, focusId);
requestAnimationFrame(frame);
bootstrapGameSdk('super-stress-box');
