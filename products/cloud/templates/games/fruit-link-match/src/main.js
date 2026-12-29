import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FRUITS, HEIGHT, MAX_FRAME, STAGES, STORAGE_SLOT, WIDTH } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { OrchardAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('orchard');
const game = new Game();
const audio = new OrchardAudio();
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const title = byId('title-screen');
const hud = byId('hud');
const result = byId('result-screen');
const resultAction = byId('result-action');
const boardStatus = byId('board-status');
const hintButton = hud.querySelector('[data-action="hint"]');
const stageButtons = [...title.querySelectorAll('[data-step]')];
const formatted = new Intl.NumberFormat('en');

try {
  const saved = Number(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(saved) && saved > 0) game.best = saved;
} catch {
  // Storage may be unavailable in an embedded preview.
}

const labels = Object.fromEntries([
  'stage-number', 'stage-name', 'stage-note', 'title-best', 'hud-stage', 'hud-name',
  'score', 'clock', 'pairs', 'hints', 'result-label', 'result-title', 'result-copy',
].map(id => [id, byId(id)]));
const timer = byId('timer-fill');
let savedBest = game.best;
let displayedPhase;
let winEffectUntil = 0;
let lastFrame;
let noticeUntil = 0;

function label(id, value) {
  const text = String(value);
  if (labels[id].textContent !== text) labels[id].textContent = text;
}

function sync() {
  const { phase, stageIndex, stage } = game;
  const number = stageIndex + 1;
  const stageNumber = 'Stage ' + number + ' / ' + STAGES.length;
  if (phase === 'title') {
    label('stage-number', stageNumber);
    label('stage-name', stage.name);
    label('stage-note', stage.note);
    label('title-best', formatted.format(game.best));
    stageButtons[0].disabled = stageIndex === 0;
    stageButtons[1].disabled = number === STAGES.length;
  } else {
    const seconds = Math.ceil(game.time);
    label('hud-stage', stageNumber);
    label('hud-name', stage.name);
    label('score', formatted.format(game.score));
    label('clock', Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
    label('pairs', game.left);
    label('hints', game.hints);
    timer.style.transform = 'scaleX(' + game.time / stage.seconds + ')';
    timer.classList.toggle('urgent', seconds <= 10);
    hintButton.disabled = !game.hints || Boolean(game.highlight);
  }

  const visiblePhase = phase === 'victory' && renderer.age < winEffectUntil ? 'celebrating' : phase;
  if (visiblePhase === displayedPhase) return;
  displayedPhase = visiblePhase;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  hud.inert = phase !== 'playing';
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  result.hidden = !['paused', 'victory', 'gameover'].includes(visiblePhase);
  if (result.hidden) return;

  const finalStage = number === STAGES.length;
  const screens = {
    paused: [stageNumber, 'Take a breather', 'The orchard can wait.', 'Resume', 'resume'],
    victory: [stage.name, finalStage ? 'Golden harvest!' : 'Stage cleared!', formatted.format(game.score) + ' points · ' + Math.ceil(game.time) + 's to spare', finalStage ? 'Stage select' : 'Next stage', 'next_level'],
    gameover: [stage.name, 'Time’s up', game.left + (game.left === 1 ? ' pair left' : ' pairs left') + ' · ' + formatted.format(game.score) + ' points', 'Try again', 'restart'],
  };
  const [eyebrow, heading, body, button, action] = screens[visiblePhase];
  label('result-label', eyebrow);
  label('result-title', heading);
  label('result-copy', body);
  resultAction.textContent = button;
  resultAction.dataset.action = action;
  result.querySelector('.secondary').hidden = finalStage && phase === 'victory';
  resultAction.focus({ preventScroll: true });
}

function notice(message) {
  boardStatus.textContent = message;
  noticeUntil = renderer.age + 2.3;
}

function consumeEvents() {
  for (const event of game.events.splice(0)) {
    renderer.add(event, game.board);
    audio.play(event);
    if (event.type === 'shuffle') notice('No moves left. Fruits reshuffled.');
    if (event.type === 'hint') notice('Look for the two marked fruits.');
    if (event.type === 'win') winEffectUntil = renderer.age + .46;
  }
  if (game.best > savedBest) {
    savedBest = game.best;
    try { sdkStorage.setItem(STORAGE_SLOT, String(savedBest)); } catch {
      // The best score is still available for the current session.
    }
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const changed = game.action(action);
  if (!changed) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    renderer.effects = [];
    renderer.cursor = null;
    winEffectUntil = 0;
    boardStatus.textContent = '';
    if (game.phase === 'playing') audio.play({ type: 'start' });
  }
  consumeEvents();
  sync();
  if (type === 'title' || (type === 'next_level' && game.phase === 'title')) {
    title.querySelector('.primary').focus({ preventScroll: true });
  } else if (['start', 'restart', 'resume', 'next_level'].includes(type)) {
    canvas.focus({ preventScroll: true });
  }
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick,
      score: game.score,
      best: game.best,
      level: game.stageIndex + 1,
      remaining: game.left ?? 0,
      seconds: game.time ?? game.stage.seconds,
      combo: game.combo ?? 0,
      hints: game.hints ?? game.stage.hints,
    };
  },
  sendAction,
  runSelfTests,
};

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  audio.unlock();
  if (button.dataset.action) sendAction(button.dataset.action);
  if (button.dataset.step) {
    sendAction({ type: 'select_stage', level: game.stageIndex + 1 + Number(button.dataset.step) });
    if (button.disabled) stageButtons.find(option => !option.disabled)?.focus({ preventScroll: true });
  }
  if (button.id === 'sound') {
    audio.setEnabled(!audio.enabled);
    button.setAttribute('aria-pressed', String(audio.enabled));
    byId('sound-label').textContent = audio.enabled ? 'Sound on' : 'Sound off';
  }
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  renderer.cursor = null;
  const rect = canvas.getBoundingClientRect();
  const position = renderer.hit((event.clientX - rect.left) * WIDTH / rect.width,
    (event.clientY - rect.top) * HEIGHT / rect.height, game.board);
  sendAction({ type: 'tap', ...position });
});

const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = movement[event.key];
  if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  audio.unlock();
  const cols = game.board[0].length - 2;
  const rows = game.board.length - 2;
  if (!renderer.cursor) {
    const y = game.board.findIndex(row => row.some(fruit => fruit !== null));
    renderer.cursor = { x: game.board[y].findIndex(fruit => fruit !== null) - 1, y: y - 1 };
  } else if (direction) {
    const [dx, dy] = direction;
    renderer.cursor.x = (renderer.cursor.x + dx + cols) % cols;
    renderer.cursor.y = (renderer.cursor.y + dy + rows) % rows;
  } else {
    sendAction({ type: 'tap', ...renderer.cursor });
  }
  const { x, y } = renderer.cursor;
  const kind = game.board[y + 1][x + 1];
  const fruit = FRUITS[kind]?.name ?? 'Empty';
  const selected = game.selected?.x === x + 1 && game.selected?.y === y + 1;
  notice(fruit + ', row ' + (y + 1) + ', column ' + (x + 1) + (selected ? ', selected' : ''));
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  lastFrame = undefined;
});

function resize() {
  const fit = Math.min(window.innerWidth / WIDTH, window.innerHeight / HEIGHT, 1.18);
  document.querySelector('.game').style.setProperty('--fit', fit);
  renderer.resize(Math.min(2.5, fit * (window.devicePixelRatio || 1)));
}

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(MAX_FRAME, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.update(dt);
  consumeEvents();
  renderer.draw(game, dt);
  if (boardStatus.textContent && renderer.age > noticeUntil) boardStatus.textContent = '';
  sync();
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
resize();
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('fruit-link-match');
