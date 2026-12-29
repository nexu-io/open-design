import { bootstrapGameSdk } from './sdk.js';
import { createAudio } from './audio.js';
import { LEVELS, MODES, SCENE } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const scene = byId('scene');
const canvas = byId('canvas');
const game = createGame();
const audio = createAudio();
const renderer = createRenderer(canvas);
const arrows = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const held = new Set();
const overlay = byId('overlay');
const primary = byId('primary');
const secondary = byId('secondary');
const levelPicker = byId('level');
const modePicker = byId('mode');
const sceneStatus = byId('scene-status');
const clues = byId('clues');
const time = byId('time');
const timer = byId('timer-fill');
const timerTrack = byId('timer-track');
let clueItems = [];
let soundEnabled = true;
let focusCursor = false;
let statusLeft = 0;
let lastWarning = 0;
let previousFrame;
let view;
let box;
let layoutDirty = true;

window.__omGame = {
  getState() {
    const { phase, cursor } = game;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: cursor.x, z: cursor.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: game.score, level: game.levelIndex + 1, levelCount: LEVELS.length, tick: game.tick,
      found: game.found.size, targets: game.level.clues.length, combo: game.combo,
      bestCombo: game.bestCombo, misses: game.misses, elapsed: game.elapsed,
      timeLeft: game.mode === 'timed' ? game.remaining : 0
    };
  },
  sendAction(action) {
    return dispatch(typeof action === 'string' ? { type: action } : action);
  },
  runSelfTests
};

const caseNumber = i => String(i + 1).padStart(2, '0');
LEVELS.forEach((level, i) => levelPicker.add(new Option(caseNumber(i) + ' · ' + level.name, i + 1)));
Object.entries(MODES).forEach(([mode, rules]) => modePicker.add(new Option(rules.label, mode)));

function setSceneStatus(message, miss = false) {
  sceneStatus.textContent = message;
  sceneStatus.classList.toggle('miss', miss);
  statusLeft = message ? 1.8 : 0;
}

function updateChecklist() {
  clueItems = game.level.clues.map(({ name }) => {
    const item = document.createElement('li');
    item.textContent = name;
    return item;
  });
  clues.replaceChildren(...clueItems);
  byId('case-number').textContent = 'CASE ' + caseNumber(game.levelIndex);
  byId('scene-name').textContent = game.level.name;
  byId('era').textContent = game.level.era;
  byId('case-mode').textContent = MODES[game.mode].label + ' / ' + caseNumber(game.levelIndex);
  levelPicker.value = game.levelIndex + 1;
  modePicker.value = game.mode;
}

function updateProgress() {
  clueItems.forEach((item, i) => {
    const found = game.found.has(i);
    item.classList.toggle('found', found);
    item.setAttribute('aria-label', game.level.clues[i].name + (found ? ', found' : ', still missing'));
  });
  const total = game.level.clues.length;
  byId('score').textContent = game.score.toLocaleString('en-US');
  byId('count').textContent = game.found.size + ' / ' + total;
  const remaining = total - game.found.size;
  byId('evidence-count').textContent = remaining ? remaining + ' remaining' : 'Complete';
}

const titleCopy = 'Tap the out-of-place objects before time runs out.';
function updatePhase() {
  const { phase } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'win';
  const last = game.levelIndex === LEVELS.length - 1;
  cabinet.dataset.phase = phase;
  ['readouts', 'evidence', 'toolbar'].forEach(id => { byId(id).hidden = ready; });
  byId('toolbar').inert = !playing;
  scene.tabIndex = playing ? 0 : -1;
  scene.inert = !playing;
  overlay.hidden = playing;
  layoutDirty = true;
  if (playing) return;

  held.clear();
  byId('selectors').hidden = !ready;
  byId('overlay-kicker').textContent = ready ? 'TIME ANOMALY DIVISION' :
    'CASE ' + caseNumber(game.levelIndex) + ' / ' + game.level.name;
  const heading = byId('overlay-title');
  const labels = { paused: 'Case paused', loss: 'Time’s up', win: last ? 'Vault secured' : 'Case closed' };
  if (ready) {
    const point = document.createElement('span');
    point.textContent = '.';
    heading.replaceChildren('Eagle Eye', document.createElement('br'), 'Spotter', point);
  } else {
    heading.textContent = labels[phase];
  }
  byId('overlay-copy').textContent = ready ? titleCopy : paused ?
    'The scene and timer will pick up where you left off.' : won ?
      game.score.toLocaleString('en-US') + ' points · Best combo ×' + game.bestCombo :
      'You found ' + game.found.size + ' of ' + game.level.clues.length + ' clues.';
  primary.textContent = ready ? 'Play' : paused ? 'Resume' : won && !last ? 'Next case' : 'Retry case';
  primary.dataset.action = ready ? 'start' : paused ? 'resume' : won && !last ? 'next_level' : 'restart';
  secondary.hidden = ready;
}

function dispatch(action) {
  const previous = game.phase;
  const event = game.dispatch(action);
  if (!event) return false;
  processEvent(event, previous);
  return true;
}

function processEvent(event, previous) {
  if (event.kind === 'select' || event.kind === 'start' || event.kind === 'title') {
    renderer.clear();
    updateChecklist();
    setSceneStatus('');
    lastWarning = 0;
  }
  if (event.name) setSceneStatus(event.name + ' found');
  if (event.kind === 'miss') setSceneStatus(event.penalty ? 'Miss · −' + event.penalty + 's' : 'No clue here', true);
  renderer.react(event);
  audio.play(event);
  updateProgress();
  if (previous !== game.phase || event.kind === 'start') {
    updatePhase();
    if (game.phase === 'playing') scene.focus({ preventScroll: true });
    else primary.focus({ preventScroll: true });
  }
  return event;
}

function readLayout() {
  if (!layoutDirty) return;
  view = cabinet.getBoundingClientRect();
  const rect = scene.getBoundingClientRect();
  box = { x: rect.left - view.left, y: rect.top - view.top, width: rect.width, height: rect.height };
  layoutDirty = false;
}

function userAction(type) {
  audio.unlock();
  return dispatch({ type });
}

function pointerTap(event) {
  if (event.button !== 0 || !event.isPrimary || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  focusCursor = false;
  const rect = scene.getBoundingClientRect();
  dispatch({
    type: 'tap',
    x: (event.clientX - rect.left) * SCENE.width / rect.width,
    y: (event.clientY - rect.top) * SCENE.height / rect.height
  });
}

function updateClock() {
  const timed = game.mode === 'timed';
  const seconds = Math.ceil(game.remaining);
  const urgent = timed && seconds <= 10;
  const label = timed ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : 'Untimed';
  if (time.textContent !== label) time.textContent = label;
  timer.style.transform = 'scaleX(' + (timed ? game.remaining / game.level.seconds : 1) + ')';
  timerTrack.classList.toggle('urgent', urgent);
  if (urgent && seconds && seconds <= 5 && seconds !== lastWarning && game.phase === 'playing') {
    lastWarning = seconds;
    audio.play({ kind: 'warning' });
  }
}

function frame(timestamp) {
  const dt = previousFrame === undefined ? 0 : Math.min(.05, Math.max(0, (timestamp - previousFrame) / 1000));
  previousFrame = timestamp;
  const dx = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
  const dy = Number(held.has('ArrowDown')) - Number(held.has('ArrowUp'));
  const magnitude = dx && dy ? Math.SQRT1_2 : 1;
  const event = game.step(dt, dx * magnitude, dy * magnitude);
  if (event) processEvent(event, 'playing');
  if (statusLeft > 0 && (statusLeft -= dt) <= 0) setSceneStatus('');
  updateClock();
  readLayout();
  renderer.draw(view, box, game, dt, timestamp / 1000, focusCursor);
  requestAnimationFrame(frame);
}

levelPicker.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(levelPicker.value) }));
modePicker.addEventListener('change', () => {
  if (dispatch({ type: 'select_mode', mode: modePicker.value })) {
    byId('overlay-copy').textContent = game.mode === 'timed' ? titleCopy : 'Take your time and tap every out-of-place object.';
  }
});
primary.addEventListener('click', () => userAction(primary.dataset.action));
secondary.addEventListener('click', () => userAction('title'));
byId('pause').addEventListener('click', () => userAction('pause'));
byId('sound').addEventListener('click', event => {
  soundEnabled = !soundEnabled;
  audio.setEnabled(soundEnabled);
  event.currentTarget.textContent = soundEnabled ? 'Sound on' : 'Sound off';
  event.currentTarget.setAttribute('aria-pressed', String(soundEnabled));
});
scene.addEventListener('pointerdown', pointerTap);
scene.addEventListener('blur', () => { held.clear(); focusCursor = false; });
scene.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (arrows.has(event.key)) {
    event.preventDefault();
    held.add(event.key);
    focusCursor = true;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      focusCursor = true;
      dispatch({ type: 'tap', ...game.cursor });
    }
  }
});
window.addEventListener('keyup', event => held.delete(event.key));
window.addEventListener('blur', () => held.clear());
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') userAction('pause');
    else if (game.phase === 'paused') userAction('resume');
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && game.phase === 'playing') dispatch({ type: 'pause' });
});
new ResizeObserver(() => { layoutDirty = true; }).observe(cabinet);
new ResizeObserver(() => { layoutDirty = true; }).observe(scene);

updateChecklist();
updateProgress();
updatePhase();
requestAnimationFrame(frame);
bootstrapGameSdk('eagle-eye-spotter');
