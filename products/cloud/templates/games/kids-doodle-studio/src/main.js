import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PAGE, PALETTE } from './config.js';
import { DoodleGame, selfTests } from './game.js';
import { Renderer, geometry } from './renderer.js';
import { StudioAudio } from './audio.js';

const named = id => document.getElementById(id);
const studio = document.querySelector('.studio');
const paper = named('paper');
const game = new DoodleGame(geometry);
const painter = new Renderer(paper, named('backdrop'));
const audio = new StudioAudio();
const ui = Object.fromEntries([
  'intro', 'work', 'kit', 'launch', 'veil', 'stage', 'play', 'palette', 'tools', 'undo', 'pause', 'sound', 'finish',
  'sheet-number', 'sheet-title', 'page-count', 'track', 'progress', 'progress-label', 'hint',
  'dialog-label', 'dialog-title', 'dialog-copy', 'dialog-main', 'dialog-alt',
].map(id => [id, named(id)]));
const toolButtons = [...ui.tools.querySelectorAll('[data-tool]')];
let pointer = null;
let cursor = null;
let keyboardCursor = { x: PAGE.width / 2, y: PAGE.height / 2 };
let keyboardActive = false;
let lastUI = '';
let lastPhase = '';

LEVELS.forEach((level, index) => ui.stage.add(new Option(level.title, index)));
const swatches = PALETTE.map(([name, color], index) => {
  const button = document.createElement('button');
  button.className = 'swatch';
  button.style.setProperty('--paint', color);
  button.setAttribute('aria-label', name);
  button.title = name;
  button.addEventListener('click', () => send('select_color', { color: index }));
  ui.palette.append(button);
  return button;
});

function sync() {
  const signature = [game.phase, game.level, game.color, game.tool, game.colored, game.history.length].join();
  if (signature === lastUI) return;
  lastUI = signature;
  const oldPhase = lastPhase;
  lastPhase = game.phase;
  const title = game.phase === 'title';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const modal = paused || won;
  const lastSheet = game.level === LEVELS.length - 1;
  studio.dataset.phase = game.phase;
  ui.intro.hidden = !title;
  ui.launch.hidden = !title;
  ui.work.hidden = title;
  ui.kit.hidden = title;
  ui.veil.hidden = !modal;
  ui.work.inert = modal;
  ui.kit.inert = modal;
  paper.tabIndex = game.phase === 'playing' ? 0 : -1;
  paper.inert = modal;
  ui.stage.value = game.level;
  ui['page-count'].textContent = `PAGE ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  ui['sheet-number'].textContent = `PAGE ${String(game.level + 1).padStart(2, '0')}`;
  ui['sheet-title'].textContent = game.sheet.title;
  const progress = Math.min(game.colored, game.sheet.goal);
  ui.progress.style.width = `${progress / game.sheet.goal * 100}%`;
  ui.track.setAttribute('aria-valuenow', progress);
  ui.track.setAttribute('aria-valuemax', game.sheet.goal);
  ui['progress-label'].textContent = `${progress} / ${game.sheet.goal} colored`;
  ui.finish.disabled = !game.readyToFinish;
  ui.undo.disabled = !game.history.length;
  const hints = {
    brush: 'Drag to color inside the outlines.',
    fill: 'Tap a shape to fill it with color.',
    stamp: 'Tap or drag to leave a trail of stars.',
    eraser: 'Drag to lift paint from the paper.',
  };
  const hint = game.readyToFinish ? 'Your page is ready. Keep painting or tap Done.' : hints[game.tool];
  if (ui.hint.textContent !== hint) ui.hint.textContent = hint;
  swatches.forEach((button, index) => button.setAttribute('aria-pressed', index === game.color));
  toolButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.tool === game.tool));

  if (modal) {
    ui['dialog-label'].textContent = paused ? 'TAKE YOUR TIME' : 'LOOKING GOOD';
    ui['dialog-title'].textContent = paused ? 'Brush break' : lastSheet ? 'Collection finished!' : 'Page complete!';
    ui['dialog-copy'].textContent = paused ? 'Your painting is right here when you’re ready.' :
      `${game.sheet.title} · ${game.score.toLocaleString()} points`;
    ui['dialog-main'].textContent = paused ? 'Keep painting' : lastSheet ? 'Choose a page' : 'Next page';
    ui['dialog-alt'].textContent = paused ? 'Choose a page' : 'Paint again';
    if (oldPhase !== game.phase) ui['dialog-main'].focus();
  } else if (oldPhase === 'paused' || oldPhase === 'victory') {
    (title ? ui.play : paper).focus();
  }
}

function send(action, data) {
  const name = typeof action === 'object' && action !== null ? (action.type ?? action.action) : action;
  const detail = data ?? (typeof action === 'object' && action !== null ? action : {});
  const changed = game.action(name, detail);
  if (!changed) return false;
  const freshSheet = ['start', 'restart', 'next_level', 'title', 'select_level'].includes(name);
  if (freshSheet) {
    keyboardCursor = { x: PAGE.width / 2, y: PAGE.height / 2 };
    keyboardActive = false;
    cursor = null;
  }
  if ((freshSheet || game.phase !== 'playing') && pointer !== null) {
    const captured = pointer;
    pointer = null;
    if (paper.hasPointerCapture(captured)) paper.releasePointerCapture(captured);
  }
  if (['start', 'restart', 'next_level', 'select_color', 'select_tool', 'undo'].includes(name)) audio.play('pick');
  sync();
  return true;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: send,
  runSelfTests: () => selfTests(geometry),
};

game.effect = (name, data) => {
  painter.effect(name, data);
  audio.play(name, data);
};

function stepPage(delta) {
  send('select_level', { level: (game.level + delta + LEVELS.length) % LEVELS.length });
}
named('previous').addEventListener('click', () => stepPage(-1));
named('next').addEventListener('click', () => stepPage(1));
ui.stage.addEventListener('change', () => send('select_level', { level: Number(ui.stage.value) }));
ui.play.addEventListener('click', () => {
  if (send('start')) paper.focus({ preventScroll: true });
});
ui.pause.addEventListener('click', () => send('pause'));
ui.finish.addEventListener('click', () => send('finish'));
ui.undo.addEventListener('click', () => send('undo'));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  const label = muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label;
  ui.sound.querySelector('use').setAttribute('href', muted ? '#icon-mute' : '#icon-sound');
});
toolButtons.forEach(button => button.addEventListener('click', () => send('select_tool', { tool: button.dataset.tool })));
ui['dialog-main'].addEventListener('click', () => send(game.phase === 'paused' ? 'resume' :
  game.level === LEVELS.length - 1 ? 'title' : 'next_level'));
ui['dialog-alt'].addEventListener('click', () => send(game.phase === 'paused' ? 'title' : 'restart'));

document.addEventListener('pointerdown', () => audio.unlock(), { passive: true, capture: true });
document.addEventListener('keydown', () => audio.unlock(), { capture: true });
paper.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  keyboardActive = false;
  const point = painter.point(event.clientX, event.clientY);
  if (!send('paint_start', point)) return;
  pointer = event.pointerId;
  cursor = event.pointerType === 'mouse' ? game.player : null;
  paper.setPointerCapture(pointer);
});
paper.addEventListener('pointermove', event => {
  if (game.phase !== 'playing') return;
  const position = painter.point(event.clientX, event.clientY);
  if (event.pointerType === 'mouse') {
    keyboardActive = false;
    cursor = position;
  }
  if (event.pointerId === pointer) send('paint_move', position);
});
function release(event) {
  if (event.pointerId !== pointer) return;
  pointer = null;
  send('paint_end');
}
paper.addEventListener('pointerup', release);
paper.addEventListener('pointercancel', release);
paper.addEventListener('lostpointercapture', release);
paper.addEventListener('pointerleave', () => { cursor = null; });
paper.addEventListener('blur', () => {
  if (keyboardActive) send('paint_end');
  keyboardActive = false;
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    send(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !ui.veil.hidden) {
    const first = ui['dialog-main'];
    const last = ui['dialog-alt'];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && game.phase === 'playing') {
    event.preventDefault();
    send('undo');
  }
});
paper.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer !== null) return;
  const directions = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] };
  const direction = directions[event.key];
  if (!direction && event.code !== 'Space' && event.key !== 'Enter') return;
  event.preventDefault();
  keyboardActive = true;
  if (direction) {
    keyboardCursor = game.locate(keyboardCursor.x + direction[0], keyboardCursor.y + direction[1]);
    if (event.shiftKey) {
      if (!game.stroke) send('paint_start', keyboardCursor);
      else send('paint_move', keyboardCursor);
    }
  } else if (!event.repeat) send('paint', keyboardCursor);
});
document.addEventListener('keyup', event => {
  if (event.key === 'Shift' && keyboardActive) send('paint_end');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') send('pause');
});

sync();
let previousTime = performance.now();
function animate(time) {
  const dt = Math.max(0, Math.min(.045, (time - previousTime) / 1000));
  previousTime = time;
  game.frame(dt);
  painter.frame(game, dt, keyboardActive ? keyboardCursor : cursor);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
bootstrapGameSdk('kids-doodle-studio');
