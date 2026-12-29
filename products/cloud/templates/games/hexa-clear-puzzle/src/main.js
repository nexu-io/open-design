import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, VIEW } from './config.js';
import { HexaGame, cellId, runSelfTests } from './game.js';
import { boardCell, cellSize, Renderer, traySlot } from './renderer.js';
import { CrystalAudio } from './audio.js';

const game = new HexaGame();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const byId = id => document.getElementById(id);
const canvas = byId('field');
const renderer = new Renderer(canvas);
const audio = new CrystalAudio();
const ui = Object.fromEntries(['hud', 'landing', 'stage-number', 'stage-name', 'score', 'lines', 'combo',
  'progress', 'move-tip', 'sound', 'pause', 'stage-picker', 'stage-goal', 'play', 'dialog-shade',
  'result-label', 'result-title', 'result-copy', 'result-action', 'choose-stage', 'retry', 'announcement']
  .map(id => [id, byId(id)]));
const input = { slot: -1, pointer: null, dragging: false, point: null, anchor: null };
let endingDelay = 0;
const count = new Intl.NumberFormat(document.documentElement.lang);
const ordinal = index => String(index + 1).padStart(2, '0');

function resetInput() {
  if (input.pointer !== null && canvas.hasPointerCapture(input.pointer)) {
    canvas.releasePointerCapture(input.pointer);
  }
  Object.assign(input, { slot: -1, pointer: null, dragging: false, point: null, anchor: null });
}

function refresh(focus = false) {
  const title = game.phase === 'title';
  const won = game.phase === 'victory';
  const paused = game.phase === 'paused';
  const dialog = paused || (game.result !== null && endingDelay <= 0);
  ui.hud.hidden = title;
  ui.landing.hidden = !title;
  ui['dialog-shade'].hidden = !dialog;
  ui.hud.inert = dialog || game.result !== null;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  ui['stage-picker'].value = game.index;
  ui['stage-goal'].textContent = 'Clear ' + game.level.goal + ' lines';
  ui['stage-number'].textContent = 'Stage ' + ordinal(game.index) + ' / ' + LEVELS.length;
  ui['stage-name'].textContent = game.level.name;
  ui.score.textContent = count.format(game.score);
  ui.lines.textContent = game.lines + ' / ' + game.level.goal;
  ui.combo.textContent = '×' + game.combo;
  ui.progress.style.setProperty('--fill', Math.min(100, game.lines / game.level.goal * 100) + '%');
  ui['move-tip'].textContent = game.index === 0 && game.moves === 0
    ? 'Fit the left piece in the glowing gaps.' : 'Drag a shape onto the board.';
  if (dialog) {
    const final = game.index === LEVELS.length - 1;
    ui['result-label'].textContent = paused ? game.level.name : 'Stage ' + ordinal(game.index);
    ui['result-title'].textContent = paused ? 'Paused' : won ? 'Stage cleared' : 'No moves left';
    ui['result-copy'].textContent = paused ? 'Your board is ready when you are.' : won
      ? count.format(game.score) + ' points · ' + game.lines + ' lines cleared'
      : 'You cleared ' + game.lines + ' of ' + game.level.goal + ' lines.';
    ui['result-action'].textContent = paused ? 'Resume' : won ? final ? 'Choose stage' : 'Next stage' : 'Try again';
    ui['choose-stage'].hidden = won && final;
    ui.retry.hidden = !paused;
  }
  if (focus) (title ? ui.play : dialog ? ui['result-action'] : canvas).focus({ preventScroll: true });
}

function begin(index = game.index, phase = 'playing') {
  resetInput();
  renderer.reset();
  endingDelay = 0;
  game.reset(index, phase);
  ui.announcement.textContent = phase === 'playing' ? game.level.name + '. Clear ' + game.level.goal + ' lines.' : '';
  refresh(true);
}

function place(slot, q, r) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= RULES.slots) return false;
  const move = game.place(slot, q, r);
  if (!move) return false;
  resetInput();
  renderer.reward(move, cellSize(game.level.radius));
  audio.play(move.lines.length ? 'clear' : 'place', move);
  ui.announcement.textContent = move.lines.length
    ? move.lines.length + ' cleared. ' + game.lines + ' of ' + game.level.goal + ' lines.'
    : 'Piece placed. ' + count.format(game.score) + ' points.';
  if (game.result) endingDelay = renderer.reduceMotion.matches ? .16 : .78;
  refresh();
  return true;
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (name) {
    case 'start':
      if (game.phase !== 'title') return false;
      audio.unlock();
      begin();
      return true;
    case 'restart':
      audio.unlock();
      begin();
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      resetInput();
      game.phase = 'paused';
      refresh(true);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      refresh(true);
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.index >= LEVELS.length - 1) return false;
      audio.unlock();
      begin(game.index + 1);
      return true;
    case 'select_level': {
      const index = action.level - 1;
      if (game.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
      game.reset(index, 'title');
      refresh();
      return true;
    }
    case 'place':
      return place(action.slot, action.q, action.r);
    default:
      return false;
  }
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: phases[game.phase],
    result: game.result,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, tick: game.tick, lines: game.lines,
    goal: game.level.goal, combo: game.combo, bestCombo: game.bestCombo, moves: game.moves,
  }),
  sendAction,
  runSelfTests,
};

LEVELS.forEach((level, i) => ui['stage-picker'].add(new Option(ordinal(i) + '  ·  ' + level.name, i)));
ui['stage-picker'].onchange = event => {
  sendAction({ type: 'select_level', level: Number(event.target.value) + 1 });
  audio.unlock();
  audio.play('select');
};
ui.play.onclick = () => sendAction('start');
ui.pause.onclick = () => sendAction('pause');
ui.sound.onclick = () => {
  audio.muted = !audio.muted;
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.title = audio.muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-label', ui.sound.title);
  audio.unlock();
  audio.play('select');
};
ui['result-action'].onclick = () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) begin(game.index, 'title');
};
ui['choose-stage'].onclick = () => begin(game.index, 'title');
ui.retry.onclick = () => sendAction('restart');
ui['dialog-shade'].addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  const buttons = [ui['result-action'], ui['choose-stage'], ui.retry].filter(button => !button.hidden);
  const index = buttons.indexOf(document.activeElement);
  const step = event.shiftKey ? -1 : 1;
  buttons[(index + step + buttons.length) % buttons.length].focus();
  event.preventDefault();
});

function position(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height };
}

function aim(point) {
  input.point = point;
  input.anchor = boardCell(point.x, point.y, game.board, cellSize(game.level.radius));
}

let origin;
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || input.pointer !== null || event.button !== 0) return;
  const point = position(event);
  const slot = traySlot(point.x, point.y);
  audio.unlock();
  if (game.tray[slot]) {
    input.slot = slot;
    input.pointer = event.pointerId;
    input.anchor = null;
    origin = point;
    canvas.setPointerCapture(event.pointerId);
    audio.play('select');
  } else if (input.slot >= 0) {
    aim(point);
    if (input.anchor) place(input.slot, input.anchor.q, input.anchor.r);
  }
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || input.slot < 0) return;
  const point = position(event);
  if (input.pointer === event.pointerId) {
    input.dragging ||= Math.hypot(point.x - origin.x, point.y - origin.y) > 5;
    if (input.dragging) aim({ x: point.x, y: point.y - (event.pointerType === 'touch' ? 32 : 0) });
  } else if (input.pointer === null && event.pointerType !== 'touch') {
    aim(point);
  }
});

canvas.addEventListener('pointerup', event => {
  if (input.pointer !== event.pointerId) return;
  if (input.dragging) {
    const point = position(event);
    aim({ x: point.x, y: point.y - (event.pointerType === 'touch' ? 32 : 0) });
  }
  if (input.dragging && input.anchor && place(input.slot, input.anchor.q, input.anchor.r)) return;
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  Object.assign(input, { pointer: null, dragging: false, point: null, anchor: null });
});

canvas.addEventListener('pointercancel', event => {
  if (input.pointer === event.pointerId) resetInput();
});
canvas.addEventListener('lostpointercapture', event => {
  if (input.pointer === event.pointerId) resetInput();
});
canvas.addEventListener('pointerleave', () => {
  if (input.pointer === null) input.anchor = null;
});

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  Home: [1, -1], End: [-1, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const slot = Number(event.key) - 1;
  if (Number.isInteger(slot) && game.tray[slot]) {
    resetInput();
    input.slot = slot;
    input.anchor = { q: 0, r: 0 };
    audio.unlock();
    audio.play('select');
    event.preventDefault();
  } else if (input.slot >= 0 && event.key in directions) {
    const [dq, dr] = directions[event.key];
    const { q, r } = input.anchor ?? { q: 0, r: 0 };
    const id = cellId(q + dq, r + dr);
    input.anchor = game.board.cells.find(cell => cell.id === id) ?? input.anchor;
    event.preventDefault();
  } else if (input.anchor && (event.key === 'Enter' || event.key === ' ')) {
    place(input.slot, input.anchor.q, input.anchor.r);
    event.preventDefault();
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (input.slot >= 0) resetInput();
  else if (game.phase === 'paused') sendAction('resume');
  else sendAction('pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxDelta, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  if (endingDelay > 0) {
    endingDelay -= dt;
    if (endingDelay <= 0) {
      audio.play(game.result);
      refresh(true);
    }
  }
  renderer.draw(game, input, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
refresh();
renderer.draw(game, input, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('hexa-clear-puzzle');
