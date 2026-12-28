import { bootstrapGameSdk } from './sdk.js';
import { STAGES, TUNING } from './config.js';
import { Puzzle, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { WorkshopAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('workbench');
const titlePanel = byId('title-panel');
const playPanel = byId('play-panel');
const stages = byId('stage-select');
const dialog = byId('dialog');
const dialogPrimary = byId('dialog-primary');
const renderer = new Renderer(canvas);
const audio = new WorkshopAudio();
const game = new Puzzle((event) => {
  audio.play(event);
  renderer.effect(event, game);
});
let pointer = null;
let lastPhase;
let dialogAction;

function action(input) {
  const type = typeof input === 'string' ? input : input?.type;
  const request = input === 'start' ? { type, level: Number(stages.value) } : input;
  const accepted = game.action(request);
  if (accepted && ['start', 'restart', 'next_level', 'title'].includes(type)) {
    renderer.effects.length = 0;
    renderer.shake = 0;
    pointer = null;
    if (type !== 'title') stages.value = game.level;
  }
  if (accepted && type === 'pause') pointer = null;
  updateHUD();
  return accepted;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: action,
  runSelfTests,
};

STAGES.forEach((stage, index) => {
  stages.add(new Option(String(index + 1).padStart(2, '0') + ' / ' + stage.name, index));
});

function write(id, value) {
  const element = byId(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function updateHUD() {
  const { phase, level, stage, moves, fitted, total, score } = game;
  const overlay = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  const title = phase === 'title';
  if (phase !== lastPhase) {
    titlePanel.hidden = !title;
    playPanel.hidden = title;
    playPanel.inert = overlay;
    canvas.tabIndex = phase === 'playing' ? 0 : -1;
    canvas.setAttribute('aria-hidden', String(title || overlay));
    dialog.hidden = !overlay;
    dialog.toggleAttribute('data-victory', phase === 'victory');
    if (overlay) {
      const final = level === STAGES.length - 1;
      let detail;
      let heading;
      let primary;
      if (phase === 'paused') {
        heading = 'Paused';
        detail = stage.name + ' · ' + fitted + ' of ' + total + ' fitted';
        primary = 'Resume';
        dialogAction = 'resume';
      } else if (phase === 'victory') {
        heading = final ? 'Master fit!' : 'Stage clear!';
        detail = moves + ' moves · ' + (moves <= stage.par ? 'On par' : 'Par ' + stage.par) + ' · '
          + score.toLocaleString('en-US') + ' points';
        primary = final ? 'Play again' : 'Next stage';
        dialogAction = final ? { type: 'start', level: 0 } : 'next_level';
      } else {
        heading = 'Out of moves';
        detail = fitted + ' of ' + total + ' parts fitted. Give the stage another try.';
        primary = 'Retry stage';
        dialogAction = 'restart';
      }
      write('dialog-kicker', 'Stage ' + String(level + 1).padStart(2, '0'));
      write('dialog-title', heading);
      write('dialog-detail', detail);
      write('dialog-primary', primary);
      dialogPrimary.focus({ preventScroll: true });
    } else if (lastPhase) {
      (title ? byId('play') : canvas).focus({ preventScroll: true });
    }
    lastPhase = phase;
  }

  if (title) return;
  write('stage-number', 'Stage ' + String(level + 1).padStart(2, '0') + ' / ' + STAGES.length);
  write('stage-name', stage.name);
  write('fitted', fitted + ' / ' + total);
  write('remaining', stage.limit - moves);
  byId('remaining').toggleAttribute('data-low', stage.limit - moves <= 3);
  write('score', score.toLocaleString('en-US'));
  let instruction = 'Match each part to its numbered socket.';
  if (game.hintTime) instruction = game.hint;
  else if (game.selected >= 0 && game.holes(game.selected).length) instruction = 'Tap a highlighted socket to slide.';
  else if (moves === 0) instruction = 'Tap or drag a part into a neighboring empty socket.';
  write('instruction', instruction);
}

function destination(deltaX, deltaY, from) {
  const horizontal = Math.abs(deltaX) >= Math.abs(deltaY);
  const offset = horizontal ? Math.sign(deltaX) : Math.sign(deltaY) * game.stage.cols;
  const to = from + offset;
  if (!game.neighbors(from).includes(to)) return -1;
  if (horizontal && Math.floor(from / game.stage.cols) !== Math.floor(to / game.stage.cols)) return -1;
  return to;
}

canvas.addEventListener('pointerdown', (event) => {
  if (pointer || !event.isPrimary || event.button !== 0 || game.phase !== 'playing' || game.slide) return;
  const from = renderer.hit(event, game.stage);
  if (from < 0) return;
  event.preventDefault();
  audio.unlock();
  pointer = { id: event.pointerId, from, x: event.clientX, y: event.clientY, to: -1, progress: 0 };
  game.focus = -1;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId || !game.board[pointer.from]) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer.to = destination(dx, dy, pointer.from);
  pointer.progress = Math.min(0.36, Math.hypot(dx, dy) / (renderer.scale * 150));
});

canvas.addEventListener('pointerup', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const { from, x, y } = pointer;
  pointer = null;
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  if (Math.hypot(dx, dy) >= TUNING.dragThreshold * renderer.scale && game.board[from]) {
    const hit = renderer.hit(event, game.stage);
    const to = hit >= 0 && hit !== from ? hit : destination(dx, dy, from);
    action({ type: 'move', from, to });
  } else {
    action({ type: 'tap', index: from });
  }
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

canvas.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const delta = deltas[event.key];
  if (delta) {
    event.preventDefault();
    const next = game.focus < 0 ? 0 : destination(...delta, game.focus);
    if (next >= 0) game.focus = next;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (game.focus < 0) game.focus = 0;
    action({ type: 'tap', index: game.focus });
  }
});
canvas.addEventListener('blur', () => { game.focus = -1; });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    action(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !dialog.hidden) {
    event.preventDefault();
    (document.activeElement === dialogPrimary ? byId('stages') : dialogPrimary).focus();
  }
});

byId('play').addEventListener('click', () => { audio.unlock(); action('start'); });
byId('pause').addEventListener('click', () => action('pause'));
byId('restart').addEventListener('click', () => action('restart'));
byId('stages').addEventListener('click', () => action('title'));
dialogPrimary.addEventListener('click', () => { audio.unlock(); action(dialogAction); });
byId('sound').addEventListener('click', (event) => {
  const enabled = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', enabled);
  write('sound-label', enabled ? 'Sound' : 'Muted');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
updateHUD();

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(TUNING.maxFrame, Math.max(0, (now - previous) / 1000));
  previous = now;
  const wasSliding = game.slide;
  const hadHint = game.hintTime > 0;
  game.step(dt);
  if ((wasSliding && !game.slide) || (hadHint && !game.hintTime)) updateHUD();
  renderer.draw(game, dt, pointer);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('nuts-and-bolts-2');
