import { bootstrapGameSdk } from './sdk.js';
import { GEMS, LEVELS, MAX_DT, SIZE } from './config.js';
import { Game, runSelfTests } from './game.js';
import { MarbleAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const game = new Game();
const board = byId('board');
const renderer = new Renderer(byId('scene'));
const audio = new MarbleAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const gemNames = ['ruby', 'mint', 'sapphire', 'amber', 'violet', 'copper', 'silver'];
const overlay = byId('overlay');
const continueButton = byId('continue');
const stages = byId('stages');
const forecast = byId('forecast');
let pointer = null;
let cursor = null;
let position = null;
let previousPhase = null;
let lastForecast = '';

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    const cell = game.selected ?? position;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: cell === null ? 0 : cell % SIZE,
        z: cell === null ? 0 : Math.floor(cell / SIZE) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves,
      lines: game.lines, goal: LEVELS[game.level].goal, combo: game.streak,
      pieces: game.board.reduce((count, color) => count + Number(color !== 0), 0),
    };
  },
  sendAction,
  runSelfTests,
};

function resetRound(phase) {
  game.reset(phase);
  renderer.reset();
  cursor = null;
  position = null;
  pointer = null;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data.type !== 'string') return false;
  let changed = true;
  switch (data.type) {
    case 'start':
      if (game.phase !== 'title') return false;
      resetRound('playing');
      break;
    case 'restart':
      resetRound('playing');
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pointer = null;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= LEVELS.length - 1) return false;
      game.level++;
      resetRound('playing');
      break;
    case 'stage_menu':
      resetRound('title');
      break;
    case 'select_level':
      if (game.phase !== 'title' || !game.selectLevel(data.level - 1)) return false;
      renderer.reset();
      break;
    case 'tap':
      changed = game.tap(data.cell ?? coordinate(data.x, data.z ?? data.y));
      break;
    case 'move':
    case 'swipe':
      changed = game.move(readCell(data.from), readCell(data.to));
      break;
    default:
      return false;
  }
  dispatchEvents();
  sync();
  return changed;
}

function coordinate(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIZE && y < SIZE
    ? y * SIZE + x : null;
}

function readCell(value) {
  return Number.isInteger(value) ? value : coordinate(value?.x, value?.z ?? value?.y);
}

function dispatchEvents() {
  let delay = 0;
  let blocked = false;
  for (const event of game.events.splice(0)) {
    renderer.receive(event);
    if (event.type === 'move') {
      position = event.path.at(-1);
      delay = event.duration;
    }
    audio.play(event, event.type === 'move' ? 0 : delay);
    if (event.type === 'blocked') blocked = true;
  }
  const tip = blocked ? 'No open path to that tile.'
    : game.selected !== null ? 'Choose an empty tile with an open path.'
      : 'Tap a stone or swipe it to an open tile.';
  if (byId('hint').textContent !== tip) byId('hint').textContent = tip;
}

function sync() {
  const { phase, level, lines, score, queue } = game;
  const stage = LEVELS[level];
  const title = phase === 'title';
  const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  byId('game').dataset.phase = phase;
  byId('title').hidden = !title;
  byId('setup').hidden = !title;
  byId('hud').hidden = title;
  byId('controls').hidden = title;
  byId('controls').inert = modal;
  board.inert = modal || title;
  board.tabIndex = phase === 'playing' ? 0 : -1;
  overlay.hidden = !modal;

  stages.value = String(level + 1);
  byId('stage-number').textContent = 'Stage ' + (level + 1);
  byId('stage-name').textContent = stage.name;
  byId('score').textContent = score.toLocaleString();
  byId('lines').textContent = lines + ' / ' + stage.goal;
  const track = byId('goal-track');
  track.setAttribute('aria-valuemax', stage.goal);
  track.setAttribute('aria-valuenow', Math.min(lines, stage.goal));
  track.firstElementChild.style.width = Math.min(100, lines / stage.goal * 100) + '%';
  const preview = queue.join();
  if (preview !== lastForecast) {
    forecast.replaceChildren(...queue.map(color => {
      const gem = GEMS[color - 1];
      const marker = document.createElement('i');
      marker.style.setProperty('--gem-light', gem.light);
      marker.style.setProperty('--gem-mid', gem.mid);
      marker.style.setProperty('--gem-dark', gem.dark);
      marker.setAttribute('aria-hidden', 'true');
      return marker;
    }));
    forecast.setAttribute('role', 'img');
    forecast.setAttribute('aria-label', queue.map(color => gemNames[color - 1]).join(', '));
    lastForecast = preview;
  }

  if (modal) {
    const final = level === LEVELS.length - 1;
    const copy = {
      paused: ['Paused', stage.name, 'Resume'],
      victory: [final ? 'All stages cleared' : 'Stage cleared', score.toLocaleString() + ' points',
        final ? 'Play again' : 'Next stage'],
      gameover: ['Board full', score.toLocaleString() + ' points', 'Try again'],
    }[phase];
    byId('outcome').textContent = copy[0];
    byId('summary').textContent = copy[1];
    continueButton.textContent = copy[2];
  }

  if (previousPhase !== null && phase !== previousPhase) {
    if (modal) continueButton.focus({ preventScroll: true });
    else if (title) byId('play').focus({ preventScroll: true });
    else if (phase === 'playing') board.focus({ preventScroll: true });
  }
  previousPhase = phase;
}

for (const [index, stage] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = String(index + 1);
  option.textContent = String(index + 1).padStart(2, '0') + ' · ' + stage.name;
  stages.append(option);
}
stages.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stages.value) }));
byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('stage-menu').addEventListener('click', () => sendAction('stage_menu'));
continueButton.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.level < LEVELS.length - 1) sendAction('next_level');
  else sendAction('restart');
});
byId('sound').addEventListener('click', event => {
  audio.enabled = !audio.enabled;
  audio.unlock();
  event.currentTarget.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  event.currentTarget.setAttribute('aria-pressed', String(audio.enabled));
});

board.addEventListener('pointerdown', event => {
  if (pointer || !event.isPrimary || event.button !== 0) return;
  const cell = renderer.cellAt(event.clientX, event.clientY);
  if (cell === null) return;
  event.preventDefault();
  audio.unlock();
  cursor = null;
  pointer = { id: event.pointerId, cell };
  board.setPointerCapture(event.pointerId);
});
board.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const from = pointer.cell;
  const to = renderer.cellAt(event.clientX, event.clientY);
  pointer = null;
  if (to === null) return;
  if (from !== to && game.board[from]) sendAction({ type: 'swipe', from, to });
  else sendAction({ type: 'tap', cell: to });
});
function releasePointer(event) {
  if (pointer?.id === event.pointerId) pointer = null;
}
board.addEventListener('pointercancel', releasePointer);
board.addEventListener('lostpointercapture', releasePointer);

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const clamp = value => Math.max(0, Math.min(SIZE - 1, value));
board.addEventListener('keydown', event => {
  const direction = directions[event.key];
  const activate = event.key === 'Enter' || event.key === ' ';
  if ((!direction && !activate) || game.phase !== 'playing') return;
  event.preventDefault();
  if (cursor === null) cursor = game.selected ?? Math.max(0, game.board.findIndex(Boolean));
  if (direction) {
    cursor = coordinate(clamp(cursor % SIZE + direction[0]), clamp(Math.floor(cursor / SIZE) + direction[1]));
  } else {
    audio.unlock();
    sendAction({ type: 'tap', cell: cursor });
  }
  const color = game.board[cursor];
  board.setAttribute('aria-label', `Puzzle board, row ${Math.floor(cursor / SIZE) + 1}, column ${cursor % SIZE + 1}, ${color ? gemNames[color - 1] : 'empty'}`);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const menu = byId('stage-menu');
  if (event.shiftKey && document.activeElement === continueButton) {
    event.preventDefault();
    menu.focus();
  } else if (!event.shiftKey && document.activeElement === menu) {
    event.preventDefault();
    continueButton.focus();
  }
});

const resize = () => renderer.resize(board);
addEventListener('resize', resize);
resize();
sync();

let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(MAX_DT, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.update(dt);
  if (game.phase !== 'paused') renderer.update(dt);
  renderer.draw(game, document.activeElement === board ? cursor : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('lines98');
