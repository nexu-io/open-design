import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, TRAY_SIZE, FACES } from './config.js';
import { createGame, isAvailable, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const audio = createAudio();
const get = id => document.getElementById(id);
const shell = get('game');
const canvas = get('world');
const title = get('title-screen');
const hud = get('hud');
const tray = get('tray-interface');
const overlay = get('overlay');
const stageSelect = get('stage-select');
const resultAction = get('result-action');
const sound = get('sound');
const announcement = get('announcement');
let renderer;
let resultTimer;
let resultCommand = 'resume';
let keyboardId = null;
let lastFrame = 0;

window.__omGame = { getState: game.getState, getStats: game.getStats, sendAction, runSelfTests };

function updateHud() {
  const { phase, level, score, board, total, tray: held, boosters } = game.state;
  const count = held.length;
  shell.dataset.phase = phase;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  title.hidden = phase !== 'ready';
  hud.hidden = tray.hidden = phase === 'ready';
  stageSelect.value = level;
  get('stage-number').textContent = String(level + 1).padStart(2, '0');
  get('stage-name').textContent = LEVELS[level].name;
  get('score').textContent = score.toLocaleString('en');
  get('remaining').textContent = `${board.length} ${board.length === 1 ? 'tile' : 'tiles'} left`;
  get('progress').value = (total - board.length) / total;
  get('tray-count').textContent = `${count} / ${TRAY_SIZE}`;
  get('undo-count').textContent = boosters.undo;
  get('undo').disabled = phase !== 'playing' || !game.canUndo();
  get('shuffle-count').textContent = boosters.shuffle;
  get('shuffle').disabled = phase !== 'playing' || !boosters.shuffle || board.length < 2;
}

function showOverlay() {
  const { phase, score, bestCombo, level } = game.state;
  const last = level === LEVELS.length - 1;
  const copy = {
    paused: ['Paused', LEVELS[level].name, 'Resume', 'resume', '碰'],
    win: [
      last ? 'Summit cleared!' : 'Stage cleared!',
      `${score.toLocaleString('en')} points · Best chain ×${bestCombo}`,
      last ? 'Play again' : 'Next stage',
      last ? 'restart' : 'next_level',
      '勝'
    ],
    loss: ['Tray full', `${score.toLocaleString('en')} points · ${LEVELS[level].name}`, 'Try again', 'restart', '滿']
  }[phase];
  if (!copy) return;
  const [heading, summary, buttonLabel, command, seal] = copy;
  resultCommand = command;
  get('result-title').textContent = heading;
  get('result-summary').textContent = summary;
  get('result-seal').textContent = seal;
  resultAction.textContent = buttonLabel;
  canvas.inert = hud.inert = tray.inert = true;
  overlay.hidden = false;
  resultAction.focus({ preventScroll: true });
  if (phase !== 'paused') audio.play(phase);
}

function hideOverlay() {
  clearTimeout(resultTimer);
  overlay.hidden = true;
  canvas.inert = hud.inert = tray.inert = false;
}

function sendAction(action) {
  const prior = game.state.phase;
  const event = game.send(action);
  if (!event) return false;
  const { phase } = game.state;
  renderer?.sync(game.state, event);
  updateHud();
  if (event.type === 'reset' || event.type === 'resume') {
    hideOverlay();
    keyboardId = null;
    if (phase === 'playing') canvas.focus({ preventScroll: true });
    if (phase === 'ready' && prior !== 'ready') get('play').focus({ preventScroll: true });
  }
  if (event.type !== 'reset' || phase === 'playing') audio.play(event.type, event.combo);
  if (event.type === 'blocked') announcement.textContent = 'This tile is covered.';
  if (event.type === 'pick') announcement.textContent = `${FACES[event.tile.kind].name}, ${game.state.tray.length} tiles in tray.`;
  if (event.type === 'match') announcement.textContent = `Meld for ${event.points} points. Chain ${event.combo}.`;
  if (phase === 'paused') showOverlay();
  if (phase === 'win' || phase === 'loss') resultTimer = setTimeout(showOverlay, 620);
  return event.type !== 'blocked';
}

function fromUI(action) {
  audio.unlock();
  return sendAction(action);
}

function navigateBoard(key) {
  const forward = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  const available = game.state.board.filter(tile => isAvailable(tile, game.state.board));
  if (!available.length) return;
  const vertical = key === 'ArrowDown' || key === 'ArrowUp';
  available.sort(vertical ? (a, b) => a.x - b.x || a.y - b.y : (a, b) => a.y - b.y || a.x - b.x);
  const index = available.findIndex(tile => tile.id === keyboardId);
  const tile = available[index < 0 ? (forward > 0 ? 0 : available.length - 1) :
    (index + forward + available.length) % available.length];
  keyboardId = tile.id;
  renderer?.focus(keyboardId);
  announcement.textContent = FACES[tile.kind].name;
}

LEVELS.forEach((level, index) => {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = `${String(index + 1).padStart(2, '0')} · ${level.name}`;
  stageSelect.append(option);
});
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
get('play').addEventListener('click', () => fromUI('start'));
get('pause').addEventListener('click', () => fromUI('pause'));
get('undo').addEventListener('click', () => fromUI('undo'));
get('shuffle').addEventListener('click', () => fromUI('shuffle'));
get('back').addEventListener('click', () => fromUI('title'));
resultAction.addEventListener('click', () => fromUI(resultCommand));
sound.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
canvas.addEventListener('pointerdown', event => {
  if (game.state.phase !== 'playing' || event.button !== 0) return;
  const id = renderer?.pick(event.clientX, event.clientY);
  if (id === undefined) return;
  event.preventDefault();
  keyboardId = null;
  renderer.focus(null);
  fromUI({ type: 'pick', id });
});
canvas.addEventListener('keydown', event => {
  if (game.state.phase !== 'playing') return;
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    navigateBoard(event.key);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (keyboardId !== null && fromUI({ type: 'pick', id: keyboardId })) {
      keyboardId = null;
      renderer?.focus(null);
    }
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.state.phase)) {
    fromUI(game.state.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const back = get('back');
    if (event.shiftKey && document.activeElement === resultAction) {
      event.preventDefault();
      back.focus();
    } else if (!event.shiftKey && document.activeElement === back) {
      event.preventDefault();
      resultAction.focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  lastFrame = 0;
  if (document.hidden && game.state.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = lastFrame ? Math.min(.05, Math.max(0, (now - lastFrame) / 1000)) : 0;
  lastFrame = now;
  game.step(dt);
  renderer?.draw(dt);
  requestAnimationFrame(frame);
}

updateHud();
try {
  renderer = createRenderer(canvas, get('popups'));
  renderer.sync(game.state, { type: 'reset' });
  new ResizeObserver(() => renderer.resize()).observe(shell);
} catch (error) {
  shell.dataset.graphics = 'unavailable';
  get('play').disabled = true;
  title.querySelector('.play-panel p').textContent = 'Enable WebGL to play Mahjong Meld Pop.';
  console.error(error);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mahjong-meld-pop');
