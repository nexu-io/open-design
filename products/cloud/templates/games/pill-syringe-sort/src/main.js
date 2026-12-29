import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTE, RULES } from './config.js';
import { SortGame, runSelfTests, sealed, top } from './game.js';
import { Renderer } from './renderer.js';
import { LabAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const stage = byId('stage');
const titleScreen = byId('title-screen');
const gameScreen = byId('game-screen');
const syringes = byId('syringes');
const overlay = byId('overlay');
const dialogPrimary = byId('dialog-primary');
const game = new SortGame();
const audio = new LabAudio();
const playerId = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const tapCommands = new Set(['tap', 'select', 'click', 'primary']);
const number = value => String(value).padStart(2, '0');
let renderer;
let buttons = [];
let titleCard;
let outcome = null;
let returnFocus = null;

function getState() {
  const phase = phases[game.phase];
  const columns = Math.ceil(game.board.length / 2);
  const index = Math.max(0, game.lastIndex);
  return {
    selfId: playerId,
    players: { [playerId]: { connected: true, x: index % columns, z: Math.floor(index / columns) } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves,
    sorted: game.sorted, goal: game.goal, combo: game.combo, elapsed: game.elapsed,
  };
}

function indexFor(data) {
  if (Number.isInteger(data)) return data;
  if (Number.isInteger(data?.index)) return data.index;
  if (Number.isInteger(data?.syringe)) return data.syringe;
  const x = data?.col ?? data?.x;
  const z = data?.row ?? data?.z;
  const columns = Math.ceil(game.board.length / 2);
  if (Number.isInteger(x) && Number.isInteger(z) && x >= 0 && x < columns && z >= 0 && z < 2) {
    return z * columns + x;
  }
  return -1;
}

function sendAction(action, details) {
  const command = typeof action === 'string' ? action : action?.type ?? action?.action ?? action?.name;
  const data = typeof action === 'string' ? details : action;
  switch (command) {
    case 'start': {
      if (game.phase !== 'title') return false;
      const level = data?.level === undefined ? game.level : data.level - 1;
      if (!Number.isInteger(level) || !LEVELS[level]) return false;
      load(level, 'playing');
      return true;
    }
    case 'restart':
      load(game.level, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      returnFocus = document.activeElement;
      game.phase = 'paused';
      sync();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      sync();
      if (returnFocus instanceof HTMLElement && gameScreen.contains(returnFocus)) returnFocus.focus();
      else buttons[0]?.focus();
      returnFocus = null;
      return true;
    case 'next_level':
      if (!LEVELS[game.level + 1]) return false;
      load(game.level + 1, game.phase === 'title' ? 'title' : 'playing');
      return true;
    case 'undo':
      if (!game.undo()) return false;
      renderer.clear();
      outcome = null;
      audio.unlock();
      audio.play('undo');
      sync('Move undone.');
      return true;
    case 'transfer':
      return perform(() => game.transfer(data?.from, data?.to));
    default:
      return tapCommands.has(command) && perform(() => game.tap(indexFor(data)));
  }
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

function perform(action) {
  const event = action();
  if (!event) return false;
  audio.unlock();
  renderer.effect(event);
  audio.play(event.kind, event, renderer.motion ? RULES.transferTime : 0);
  if (game.phase === 'victory' || game.phase === 'gameover') {
    outcome = { remaining: renderer.motion ? .92 : .12 };
  }
  const message = event.kind === 'reject'
    ? (game.selected >= 0 ? 'That syringe cannot take the selected color.' : 'Choose a syringe that still needs sorting.')
    : event.didSeal ? `${PALETTE[event.color].name} sorted. +${event.points} points.` : '';
  sync(message);
  return event.kind !== 'reject';
}

function load(level, phase) {
  renderer.clear();
  outcome = null;
  returnFocus = null;
  game.load(level, phase);
  if (phase === 'playing') {
    audio.unlock();
    audio.play('start');
  }
  sync();
  if (phase !== 'title') buttons[0]?.focus({ preventScroll: true, focusVisible: false });
}

function choose(level) {
  if (!LEVELS[level]) return;
  load(level, 'title');
  if (document.activeElement.disabled) {
    (level === 0 ? byId('forward') : byId('previous')).focus();
  }
}

function resize() {
  renderer.resize(canvas.getBoundingClientRect(), stage.getBoundingClientRect());
  placeBoard();
}

function placeBoard() {
  const rect = stage.getBoundingClientRect();
  if (game.phase === 'title') {
    const card = titleScreen.firstElementChild.getBoundingClientRect();
    titleCard = { top: card.top - rect.top, left: card.left - rect.left };
    return;
  }
  const start = gameScreen.querySelector('.game-header').getBoundingClientRect().bottom - rect.top + 10;
  const end = gameScreen.querySelector('.game-footer').getBoundingClientRect().top - rect.top - 9;
  const slots = renderer.layout(game.board.length, start, end, rect.width);
  slots.forEach(({ x, y, width, height }, i) => {
    Object.assign(buttons[i].style, {
      left: `${x - width / 2 + 2}px`, top: `${y - 4}px`, width: `${width - 4}px`, height: `${height + 4}px`,
    });
  });
}

function syncButtons() {
  if (buttons.length !== game.board.length) {
    buttons = game.board.map((_, i) => {
      const button = document.createElement('button');
      button.className = 'syringe';
      button.addEventListener('click', () => sendAction('tap', i));
      return button;
    });
    syringes.replaceChildren(...buttons);
  }
  game.board.forEach((stack, i) => {
    const contents = stack.map(color => PALETTE[color].name).reverse().join(', ');
    const state = sealed(stack) ? 'sorted' : contents || 'empty';
    buttons[i].setAttribute('aria-label', `Syringe ${i + 1}, ${state}`);
    buttons[i].setAttribute('aria-pressed', String(game.selected === i));
  });
}

function sync(message = '') {
  const level = LEVELS[game.level];
  const marker = `Stage ${number(game.level + 1)} / ${number(LEVELS.length)}`;
  const title = game.phase === 'title';
  const result = game.phase === 'victory' || game.phase === 'gameover';
  const showDialog = game.phase === 'paused' || (result && (outcome?.remaining ?? 0) <= 0);
  const opening = overlay.hidden && showDialog;
  titleScreen.hidden = !title;
  gameScreen.hidden = title;
  overlay.hidden = !showDialog;
  gameScreen.inert = game.phase !== 'playing';
  byId('mute').inert = showDialog;
  byId('mast-caption').hidden = !title;

  if (title) {
    byId('stage-number').textContent = marker;
    byId('stage-name').textContent = level.name;
    byId('previous').disabled = game.level === 0;
    byId('forward').disabled = game.level === LEVELS.length - 1;
  } else {
    byId('round-number').textContent = marker;
    byId('round-name').textContent = level.name;
    byId('score').textContent = game.score;
    byId('moves').textContent = game.moves;
    byId('sorted').textContent = `${game.sorted}/${game.goal}`;
    byId('undo').disabled = !game.history.length;
    syncButtons();
    const color = game.selected >= 0 ? PALETTE[top(game.board[game.selected])].name : '';
    byId('hint').textContent = message || (color ? `Tap an empty syringe or one topped with ${color}.` : 'Tap a syringe to lift its top color.');
  }

  if (showDialog) {
    byId('status-icon').dataset.phase = game.phase;
    const end = game.level === LEVELS.length - 1;
    const text = {
      paused: ['Paused', level.name, 'Resume'],
      victory: [end ? 'Final formula complete' : 'Batch complete', `${game.moves} moves · ${game.score} points`, end ? 'Choose stage' : 'Next stage'],
      gameover: ['No moves left', 'Undo the last move to try another route.', 'Undo last move'],
    }[game.phase];
    byId('dialog-title').textContent = text[0];
    byId('dialog-detail').textContent = text[1];
    dialogPrimary.textContent = text[2];
    byId('dialog-stages').hidden = game.phase === 'victory' && end;
    if (opening) dialogPrimary.focus({ preventScroll: true });
  }
  placeBoard();
}

function goToStages() {
  load(game.level, 'title');
  byId('play').focus();
}

renderer = new Renderer(canvas);
renderer.resize(canvas.getBoundingClientRect(), stage.getBoundingClientRect());
sync();

byId('previous').addEventListener('click', () => choose(game.level - 1));
byId('forward').addEventListener('click', () => choose(game.level + 1));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('undo').addEventListener('click', () => sendAction('undo'));
byId('mute').addEventListener('click', event => {
  audio.setMuted(!audio.muted);
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  if (!audio.muted) {
    audio.unlock();
    audio.play('select', { color: 2 });
  }
});
dialogPrimary.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') {
    sendAction('undo');
    buttons[game.lastIndex]?.focus();
  } else if (!sendAction('next_level')) goToStages();
});
byId('dialog-stages').addEventListener('click', goToStages);
byId('dialog-restart').addEventListener('click', () => sendAction('restart'));

canvas.addEventListener('click', event => {
  const { left, top: stageTop } = stage.getBoundingClientRect();
  const x = event.clientX - left;
  const y = event.clientY - stageTop;
  const hit = renderer.rack.findIndex(pos => Math.abs(x - pos.x) < pos.width / 2 && y >= pos.y - 4 && y < pos.y + pos.height);
  if (hit >= 0) sendAction('tap', hit);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const items = [...overlay.querySelectorAll('button:not([hidden])')];
  const edge = event.shiftKey ? items[0] : items.at(-1);
  if (document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0]).focus();
});

window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let previous = performance.now();
let animationTime = 0;
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, RULES.maxFrameStep));
  previous = now;
  game.step(dt);
  if (game.phase !== 'paused') animationTime += dt;
  if (outcome?.remaining > 0) {
    outcome.remaining -= dt;
    if (outcome.remaining <= 0) {
      audio.play(game.phase);
      sync();
    }
  }
  renderer.draw(game, dt, animationTime, titleCard);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('pill-syringe-sort');
