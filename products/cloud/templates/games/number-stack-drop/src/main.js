import { bootstrapGameSdk } from './sdk.js';
import { BOARD, ENDLESS, STAGES, TIMING, VIEW } from './config.js';
import { StackGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { GardenAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const title = byId('title-screen');
const hud = byId('hud');
const overlay = byId('overlay');
const announcement = byId('announcement');
const select = byId('stage');
const primary = byId('continue');
const retry = byId('retry');
const sound = byId('sound');
const game = new StackGame();
const renderer = new Renderer(canvas);
const audio = new GardenAudio();
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const displayNumber = value => value < 100000 ? value.toLocaleString('en') : compact.format(value);
let tick = 0;
let previousTime = null;
let primaryAction = 'resume';

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.focus, z: game.columns[game.focus].length } },
    phase: game.phase,
    result: game.result,
  };
}

function getStats() {
  return {
    score: game.score,
    level: game.index + 1,
    tick,
    drops: game.turn,
    highestTile: game.peak,
    bestCombo: game.bestCombo,
    goal: game.stage.goal,
    movesLeft: Number.isFinite(game.stage.moves) ? Math.max(0, game.stage.moves - game.turn) : -1,
  };
}

function begin(index = game.index) {
  game.reset(index);
  renderer.clear();
  audio.unlock();
  audio.play('start');
  syncScreen();
  canvas.focus({ preventScroll: true });
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': {
      const level = typeof action === 'object' ? action.level : undefined;
      const index = level === undefined ? game.index : level - 1;
      if (!Number.isInteger(index) || index < 0 || index > STAGES.length) return false;
      return begin(index);
    }
    case 'restart': return begin();
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      syncScreen();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncScreen();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.result !== 'win' || game.index >= STAGES.length) return false;
      return begin(game.index + 1);
    case 'menu':
      game.select(game.index);
      select.value = String(game.index);
      renderer.clear();
      syncScreen();
      byId('play').focus({ preventScroll: true });
      return true;
    case 'select_level':
      if (game.phase !== 'ready' || !game.select(action?.level - 1)) return false;
      select.value = String(game.index);
      return true;
    case 'drop':
    case 'tap':
      audio.unlock();
      return game.drop(action?.column ?? action?.col ?? game.focus);
    case 'left': return game.phase === 'playing' && game.aim(Math.max(0, game.focus - 1));
    case 'right': return game.phase === 'playing' && game.aim(Math.min(BOARD.columns - 1, game.focus + 1));
    default: return false;
  }
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests });

function syncStats() {
  const { score, goal, highestTile, movesLeft, drops } = getStats();
  byId('score').textContent = displayNumber(score);
  byId('goal').textContent = displayNumber(goal || highestTile);
  byId('moves').textContent = displayNumber(goal ? movesLeft : drops);
  byId('goal-label').textContent = goal ? 'Goal' : 'Highest';
  byId('moves-label').textContent = goal ? 'Moves left' : 'Drops';
}

function syncScreen() {
  const { phase, stage } = game;
  const modal = phase === 'paused' || phase === 'win' || phase === 'loss';
  title.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  hud.inert = modal;
  canvas.inert = modal;
  sound.inert = modal;
  overlay.hidden = !modal;
  byId('stage-name').textContent = stage.name;
  byId('stage-number').textContent = stage.goal ? `Stage ${game.index + 1} of ${STAGES.length}` : 'Endless';
  announcement.textContent = '';
  syncStats();
  if (!modal) return;

  let configuration;
  if (phase === 'paused') {
    configuration = ['Ⅱ', 'Paused', 'Your stack will be here when you return.', 'Resume', 'resume'];
  } else if (phase === 'win') {
    const label = game.index === STAGES.length - 1 ? 'Play Endless' : 'Next stage';
    configuration = [displayNumber(stage.goal), 'Stage cleared!', `You grew a ${displayNumber(stage.goal)} tile.`, label, 'next_level'];
  } else {
    const reason = game.turn >= stage.moves ? 'Out of moves' : 'No room left';
    configuration = [displayNumber(game.peak), reason, `You scored ${displayNumber(game.score)} points.`, 'Try again', 'restart'];
  }
  const [mark, heading, copy, button, action] = configuration;
  byId('result-mark').textContent = mark;
  byId('overlay-title').textContent = heading;
  byId('overlay-copy').textContent = copy;
  primary.textContent = button;
  primaryAction = action;
  retry.hidden = phase === 'loss';
  primary.focus({ preventScroll: true });
}

[...STAGES, ENDLESS].forEach((stage, index) => {
  const prefix = stage.goal ? `${String(index + 1).padStart(2, '0')} · ` : 'Endless · ';
  select.add(new Option(prefix + stage.name, index));
});
select.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(select.value) + 1 }));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('home').addEventListener('click', () => sendAction('menu'));
primary.addEventListener('click', () => sendAction(primaryAction));
retry.addEventListener('click', () => sendAction('restart'));
sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  if (!audio.muted) {
    audio.unlock();
    audio.play('start');
  }
});

for (let column = 0; column < BOARD.columns; column++) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = String(column + 1);
  button.setAttribute('aria-label', `Drop in column ${column + 1}`);
  button.addEventListener('focus', () => game.aim(column));
  button.addEventListener('click', () => sendAction({ type: 'drop', column }));
  byId('drop-targets').append(button);
}

function pointerColumn(event) {
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * VIEW.width / bounds.width;
  const y = (event.clientY - bounds.top) * VIEW.height / bounds.height;
  if (y < BOARD.y - 13 || y > BOARD.y + BOARD.rows * BOARD.row + 41) return -1;
  return Math.floor((x - BOARD.x) / BOARD.cell);
}

canvas.addEventListener('pointermove', event => {
  if (game.phase === 'playing' && event.pointerType === 'mouse') game.aim(pointerColumn(event));
});
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  const column = pointerColumn(event);
  if (column < 0 || column >= BOARD.columns) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  sendAction({ type: 'drop', column });
});

document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (!overlay.hidden && event.key === 'Tab') {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const current = buttons.indexOf(document.activeElement);
    if (current === -1 || (event.shiftKey ? current === 0 : current === buttons.length - 1)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
    return;
  }
  if (game.phase !== 'playing' || event.target.closest('button, select')) return;
  const column = Number(event.key) - 1;
  if (Number.isInteger(column) && column >= 0 && column < BOARD.columns) {
    sendAction({ type: 'drop', column });
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    sendAction(event.key === 'ArrowLeft' ? 'left' : 'right');
  } else if (event.key === ' ' || event.key === 'Enter' || event.key === 'ArrowDown') {
    event.preventDefault();
    sendAction('drop');
  }
});

document.addEventListener('visibilitychange', () => {
  previousTime = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousTime === null ? 0 : Math.min(TIMING.maxFrame, (now - previousTime) / 1000);
  previousTime = now;
  if (game.phase === 'playing') {
    tick++;
    game.update(dt);
  }
  for (const event of game.drain()) {
    renderer.event(event);
    audio.play(event.type, event.combo);
    if (event.type === 'drop' || event.type === 'merge') syncStats();
    if (event.type === 'merge') announcement.textContent = `Merged to ${event.tile.value}. Combo ${event.combo}.`;
    if (event.type === 'blocked') announcement.textContent = `Column ${event.column + 1} is full.`;
    if (event.type === 'win' || event.type === 'loss') syncScreen();
  }
  renderer.frame(game, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => {
  renderer.resize();
  renderer.frame(game, 0);
}).observe(canvas);
renderer.resize();
renderer.frame(game, 0);
syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('number-stack-drop');
