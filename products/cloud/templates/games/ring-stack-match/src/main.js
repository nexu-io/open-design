import { bootstrapGameSdk } from './sdk.js';
import { COLORS, STAGES } from './config.js';
import { createGame, fits, place, runSelfTests, stepGame } from './game.js';
import { createRenderer, hitPeg, hitTray } from './renderer.js';
import { createAudio } from './audio.js';

const el = id => document.getElementById(id);
const canvas = el('canvas');
const stage = el('stage');
const selector = el('stage-select');
const resultScreen = el('result-screen');
const resultButton = el('result-primary');
const goalCount = document.createTextNode('');
const goalTotal = document.createElement('small');
el('goal').replaceChildren(goalCount, goalTotal);

const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio();
const format = new Intl.NumberFormat('en-US');
const input = { drag: null, hover: -1, keyboard: -1 };
let game = createGame();
let view;
let pointer = null;
let resultDelay = 0;
let resultAction = 'resume';

function getState() {
  const pos = game.lastCell < 0 ? { x: 0, z: 0 } : { x: game.lastCell % 3, z: Math.floor(game.lastCell / 3) };
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, ...pos } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves,
    movesLeft: game.turns, cleared: game.cleared, target: game.goal, streak: game.streak, bestStreak: game.bestStreak,
  };
}

window.__omGame = {
  getState, state: getState, getStats, sendAction, runSelfTests,
  start: () => sendAction('start'),
  restart: () => sendAction('restart'),
};

for (const [i, stageData] of STAGES.entries()) {
  selector.add(new Option(`${String(i + 1).padStart(2, '0')} · ${stageData.name}`, i));
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  view = renderer.resize(rect.width, rect.height, devicePixelRatio);
  for (const [name, value] of Object.entries({
    height: view.height + 'px', 'stage-x': view.x + 'px', 'stage-y': view.y + 'px',
    scale: view.scale, 'board-y': view.boardY + 'px', 'tray-y': view.trayY + 'px',
  })) stage.style.setProperty('--' + name, value);
}
new ResizeObserver(resize).observe(canvas);
resize();

function sync() {
  const ready = game.phase === 'ready';
  stage.dataset.phase = game.phase;
  el('title-screen').hidden = !ready;
  el('hud').hidden = ready;
  el('hud').inert = !resultScreen.hidden;
  el('stage-name').textContent = `Stage ${String(game.level + 1).padStart(2, '0')} · ${game.stage.name}`;
  el('score').textContent = format.format(game.score);
  goalCount.nodeValue = game.cleared + ' ';
  goalTotal.textContent = '/ ' + game.goal;
  el('turns').textContent = game.turns;
  el('turns').toggleAttribute('data-low', game.turns <= 3);
  el('progress-fill').style.setProperty('--progress', Math.min(100, 100 * game.cleared / game.goal) + '%');
  el('tip').textContent = game.stage.tip;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
}

function cancelPointer() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  input.drag = null;
  input.hover = -1;
}

function reset(level, phase, focus = true) {
  cancelPointer();
  input.keyboard = -1;
  game = createGame(level, phase);
  renderer.reset();
  resultDelay = 0;
  resultScreen.hidden = true;
  el('input-hint').textContent = 'Drag or tap a peg to place';
  selector.value = level;
  sync();
  if (!focus) return;
  if (phase === 'playing') {
    audio.play('start');
    canvas.focus({ preventScroll: true });
  } else {
    selector.focus({ preventScroll: true });
  }
}

function showResult() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  const final = won && game.level === STAGES.length - 1;
  const canAdvance = won && !final;
  el('result-label').textContent = game.stage.name;
  el('result-title').textContent = paused ? 'Paused' : final ? 'Supernova!' : won ? 'Stage cleared' : 'Out of moves';
  el('result-copy').textContent = paused
    ? 'Your board is ready when you are.'
    : won
      ? `${format.format(game.score)} points · ${game.cleared} rings cleared`
      : game.turns ? 'The incoming rings have no open peg.' : `You cleared ${game.cleared} of ${game.goal} rings.`;
  resultAction = paused ? 'resume' : canAdvance ? 'next_level' : final ? 'title' : 'restart';
  resultButton.textContent = paused ? 'Resume' : canAdvance ? 'Next stage' : final ? 'Stage select' : 'Try again';
  el('restart').hidden = !paused && !canAdvance && !final;
  el('stages').hidden = final;
  resultScreen.hidden = false;
  sync();
  resultButton.focus({ preventScroll: true });
}

function drop(cell) {
  const outcome = place(game, cell);
  if (!outcome) {
    if (cell >= 0 && cell < 9 && game.phase === 'playing') {
      renderer.reject(cell);
      audio.play('reject');
      el('input-hint').textContent = 'That peg needs open slots of the same sizes';
    }
    return false;
  }
  renderer.feedback(outcome);
  audio.play('place', outcome);
  el('input-hint').textContent = outcome.waves.length
    ? `${outcome.waves.length > 1 ? 'Chain' : 'Match'} · +${format.format(outcome.points)} points`
    : 'Drag or tap a peg to place';
  if (game.phase !== 'playing') {
    cancelPointer();
    input.keyboard = -1;
    resultDelay = outcome.waves.length ? 1.04 : .34;
  }
  sync();
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      if (game.phase !== 'ready') return false;
      reset(game.level, 'playing');
      return true;
    case 'restart':
      reset(game.level, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelPointer();
      input.keyboard = -1;
      game.phase = 'paused';
      showResult();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      resultScreen.hidden = true;
      sync();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'win' || game.level >= STAGES.length - 1) return false;
      reset(game.level + 1, 'playing');
      return true;
    case 'select_level': {
      const level = action.level - 1;
      if (game.phase !== 'ready' || !Number.isInteger(level) || !STAGES[level]) return false;
      reset(level, 'ready', false);
      return true;
    }
    case 'place':
    case 'drop':
      if (game.phase !== 'playing' || !Number.isInteger(action.cell)) return false;
      return drop(action.cell);
    case 'title':
      reset(game.level, 'ready');
      return true;
    default:
      return false;
  }
}

function local(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left - view.x) / view.scale,
    y: (event.clientY - rect.top - view.y) / view.scale,
  };
}

function pointerTarget(event, point) {
  const cell = hitPeg(view, point.x, point.y);
  if (cell >= 0 || event.pointerType === 'mouse' || !pointer?.fromTray) return cell;
  return hitPeg(view, point.x, point.y - 22);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0 || !view) return;
  const point = local(event);
  const fromTray = hitTray(view, point.x, point.y);
  if (!fromTray && hitPeg(view, point.x, point.y) < 0) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  input.keyboard = -1;
  pointer = { id: event.pointerId, fromTray, start: point };
  canvas.setPointerCapture(event.pointerId);
  if (fromTray) {
    input.drag = point;
    audio.play('pick', game.piece);
  }
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || !view || pointer && event.pointerId !== pointer.id) return;
  const point = local(event);
  input.hover = event.pointerType === 'mouse' || pointer ? pointerTarget(event, point) : -1;
  if (input.hover >= 0) input.keyboard = -1;
  if (!pointer?.fromTray) return;
  const lift = event.pointerType === 'mouse' ? 0 : 22;
  input.drag = { x: point.x, y: point.y - lift };
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = local(event);
  const cell = pointerTarget(event, point);
  const tapped = Math.hypot(point.x - pointer.start.x, point.y - pointer.start.y) < 17;
  const shouldDrop = cell >= 0 && (pointer.fromTray || tapped);
  cancelPointer();
  if (shouldDrop) drop(cell);
});
canvas.addEventListener('pointercancel', event => {
  if (pointer?.id === event.pointerId) cancelPointer();
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointer?.id === event.pointerId) cancelPointer();
});
canvas.addEventListener('pointerleave', () => { if (!pointer) input.hover = -1; });

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (direction) {
    event.preventDefault();
    input.hover = -1;
    const cell = input.keyboard < 0 ? 4 : input.keyboard;
    const confine = value => Math.max(0, Math.min(2, value));
    input.keyboard = confine(Math.floor(cell / 3) + direction[1]) * 3 + confine(cell % 3 + direction[0]);
    const here = game.board[input.keyboard].map(color => COLORS[color]?.name).filter(Boolean).join(', ');
    el('input-hint').textContent = `Peg ${input.keyboard + 1} · ${here || 'Empty'} · ${fits(game.board[input.keyboard], game.piece) ? 'Fits' : 'Blocked'}`;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    if (input.keyboard < 0) input.keyboard = 4;
    drop(input.keyboard);
  }
});

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (event.key === 'Tab' && !resultScreen.hidden) {
    const buttons = [...resultScreen.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) sendAction('pause'); });

function bind(id, action) {
  el(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}
bind('start', 'start');
bind('pause', 'pause');
bind('restart', 'restart');
bind('stages', 'title');
bind('result-primary', () => resultAction);
selector.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(selector.value) + 1 }));
el('sound').addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  el('sound').setAttribute('aria-pressed', String(muted));
  el('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  stepGame(game, dt);
  if (view) renderer.frame(game, input, dt);
  if (resultDelay > 0 && (resultDelay -= dt) <= 0) {
    audio.play(game.phase);
    showResult();
  }
  requestAnimationFrame(frame);
}
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('ring-stack-match');
