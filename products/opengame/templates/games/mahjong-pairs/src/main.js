import { bootstrapGameSdk } from './sdk.js';
import { FACES, STAGES, TIMING } from './config.js';
import { MahjongGame, runSelfTests } from './game.js';
import { TileAudio } from './audio.js';
import { TableRenderer } from './renderer.js';

const $ = id => document.getElementById(id);
const canvas = $('scene');
const board = $('board');
const hero = $('hero-art');
const stageSelect = $('stage-select');
const titleScreen = $('title-screen');
const playScreen = $('play-screen');
const overlay = $('overlay');
const renderer = new TableRenderer(canvas);
const audio = new TileAudio();
const game = new MahjongGame();

const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let gesture = null;
let drag = null;
let cursor = null;
let heroBounds;
let renderedPhase;
let lastTime;
let keyboardMode = false;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return { tick: game.tick, score: game.score, level: game.level + 1, slides: game.slides,
      pairs: game.pairs, combo: game.combo, shuffles: game.shuffles };
  },
  sendAction: dispatch,
  runSelfTests
};

function event(event) {
  renderer.event(event, drag);
  audio.event(event);
  if (event.type === 'load') {
    drag = gesture = cursor = null;
    refreshCursor();
  }
}

game.onEvent = event;
STAGES.forEach((stage, index) => {
  stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, String(index)));
});

function put(id, value) {
  const element = $(id);
  if (element.textContent !== String(value)) element.textContent = value;
}

function measure() {
  if (game.phase === 'title') heroBounds = hero.getBoundingClientRect();
  else renderer.setBoard(board.getBoundingClientRect(), game);
}

function resize() {
  const bounds = canvas.getBoundingClientRect();
  renderer.resize(bounds.width, bounds.height, document.querySelector('.shell').getBoundingClientRect());
  measure();
}

function sync() {
  const phaseChanged = renderedPhase !== game.phase;
  renderedPhase = game.phase;
  const title = game.phase === 'title';
  const modal = !title && game.phase !== 'playing';
  titleScreen.hidden = !title;
  playScreen.hidden = title;
  playScreen.inert = modal;
  overlay.hidden = !modal;
  stageSelect.value = String(game.level);
  if (title) {
    if (phaseChanged) measure();
    return;
  }

  const stage = STAGES[game.level];
  put('stage-number', `STAGE ${String(game.level + 1).padStart(2, '0')} / ${STAGES.length}`);
  put('stage-name', stage.name);
  put('score', game.score.toLocaleString());
  put('pairs', game.pairs);
  put('slides', game.slides);
  $('slides').classList.toggle('low', game.slides < 3);
  put('status', game.message);
  if (modal) {
    const pause = game.phase === 'paused';
    const won = game.phase === 'victory';
    const last = game.level === STAGES.length - 1;
    put('overlay-label', stage.name);
    put('overlay-title', pause ? 'Paused' : won ? (last ? 'All tables cleared' : 'Table cleared') : 'Out of slides');
    put('overlay-note', pause ? 'Your tiles are right where you left them.' : won
      ? `${game.score.toLocaleString()} points · ${game.totalPairs} pairs`
      : `${game.pairs} ${game.pairs === 1 ? 'pair' : 'pairs'} left on the table.`);
    put('continue', pause ? 'Resume' : won && !last ? 'Next stage' : won ? 'Stage select' : 'Try again');
    $('retry').hidden = !pause;
    $('stages').hidden = won && last;
    if (phaseChanged) $('continue').focus({ preventScroll: true });
  }
  measure();
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const applied = game.action(action);
  if (applied || type === 'tap') sync();
  if (applied && ['start', 'restart', 'resume', 'next_level'].includes(type)) {
    board.focus({ preventScroll: true });
  }
  if (applied && type === 'title') $('play').focus({ preventScroll: true });
  if (applied) refreshCursor();
  return applied;
}

function refreshCursor() {
  board.toggleAttribute('data-keyboard', Boolean(cursor));
  const tile = cursor ? game.board[cursor[0]]?.[cursor[1]] : null;
  board.setAttribute('aria-label', cursor
    ? `Tile board, row ${cursor[0] + 1}, column ${cursor[1] + 1}, ${FACES[tile]?.[2] ?? 'empty'}`
    : 'Tile board');
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || gesture || event.button !== 0) return;
  const cell = renderer.hit(event.clientX, event.clientY);
  if (!cell) return;
  audio.unlock();
  renderer.motion = null;
  board.focus({ preventScroll: true });
  cursor = null;
  refreshCursor();
  canvas.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, cell };
});

function track(event) {
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!drag && Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
  const axis = drag?.axis ?? (Math.abs(dx) >= Math.abs(dy) ? 'r' : 'c');
  drag = { axis, line: gesture.cell[axis === 'r' ? 0 : 1], offset: axis === 'r' ? dx : dy };
}

canvas.addEventListener('pointermove', event => {
  if (gesture?.id === event.pointerId && game.phase === 'playing') track(event);
});

canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  if (game.phase === 'playing') {
    track(event);
    if (drag) {
      const size = drag.axis === 'r' ? renderer.grid.w : renderer.grid.h;
      const length = drag.axis === 'r' ? renderer.grid.cols : renderer.grid.rows;
      const cells = Math.min(length - 1, Math.round(Math.abs(drag.offset) / size));
      if (cells > 0) dispatch({ type: 'slide', axis: drag.axis, line: drag.line, steps: cells * Math.sign(drag.offset) });
    } else {
      const [row, col] = gesture.cell;
      dispatch({ type: 'tap', row, col });
    }
  }
  gesture = drag = null;
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) gesture = drag = null;
  });
}

board.addEventListener('focus', () => {
  if (keyboardMode) cursor ??= [0, 0];
  refreshCursor();
});
board.addEventListener('blur', () => {
  cursor = null;
  refreshCursor();
});

const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
board.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const move = arrows[event.key];
  if (!move && !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  audio.unlock();
  cursor ??= [0, 0];
  const [row, col] = cursor;
  if (!move) dispatch({ type: 'tap', row, col });
  else {
    const [dr, dc] = move;
    if (event.shiftKey) dispatch({ type: 'slide', axis: dr ? 'c' : 'r', line: dr ? col : row, steps: dr || dc });
    else cursor = [Math.max(0, Math.min(game.board.length - 1, row + dr)), Math.max(0, Math.min(game.board[0].length - 1, col + dc))];
  }
  refreshCursor();
});

document.addEventListener('pointerdown', () => { keyboardMode = false; }, true);
document.addEventListener('keydown', () => { keyboardMode = true; }, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
    dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (game.phase === 'playing' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const shortcut = { h: 'hint', r: 'shuffle' }[event.key.toLowerCase()];
    if (shortcut) {
      event.preventDefault();
      audio.unlock();
      dispatch(shortcut);
      refreshCursor();
    }
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const index = buttons.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === buttons.length - 1)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
  }
});

function button(id, action) {
  $(id).addEventListener('click', () => {
    audio.unlock();
    dispatch(typeof action === 'function' ? action() : action);
  });
}
stageSelect.addEventListener('change', () => dispatch({ type: 'title', level: Number(stageSelect.value) }));
button('play', 'start');
button('hint', 'hint');
button('shuffle', 'shuffle');
button('pause', 'pause');
button('retry', 'restart');
button('stages', 'title');
button('continue', () => {
  if (game.phase === 'paused') return 'resume';
  if (game.phase === 'gameover') return 'restart';
  return game.level === STAGES.length - 1 ? 'title' : 'next_level';
});
$('sound').addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  if (audio.out) audio.out.gain.setTargetAtTime(audio.enabled ? .44 : 0, audio.context.currentTime, .012);
  audio.unlock();
  put('sound', audio.enabled ? 'Sound on' : 'Sound off');
  $('sound').setAttribute('aria-pressed', String(audio.enabled));
});

window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});
sync();
resize();

function frame(time) {
  const dt = lastTime === undefined ? 0 : Math.min(TIMING.frameCap, Math.max(0, (time - lastTime) / 1000));
  lastTime = time;
  game.update(dt);
  renderer.draw(dt, game, heroBounds, drag, cursor);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mahjong-pairs');
