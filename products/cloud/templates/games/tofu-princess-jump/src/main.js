import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const STORAGE_SLOT = 'tofu-princess.sound';
const canvas = $('game');
const stage = $('stage');
const overlay = $('overlay');
const sound = $('sound');
const progress = $('progress');
const renderer = createRenderer(canvas);
let muted = false;
try {
  muted = sdkStorage.getItem(STORAGE_SLOT) === 'muted';
} catch {
  // Storage can be restricted for embedded games.
}
const audio = createAudio(muted);
let lossReason = '';
let focusPending = null;

const game = createGame((event, data) => {
  if (event === 'loss') lossReason = data.reason;
  renderer.onEvent(event, data);
  audio.play(event, data);
});

function dispatch(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (!game.action(name)) return false;
  if (name === 'title') renderer.onEvent('title');
  sync();
  return true;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests,
};

LEVELS.forEach((level, index) => stage.add(new Option(level.name, index)));
let lastScene;
let lastLayers;

function syncStage() {
  const index = game.state.levelIndex;
  const level = LEVELS[index];
  stage.value = index;
  $('stage-index').textContent = Number.isFinite(level.goal) ? String(index + 1).padStart(2, '0') : '∞';
  $('course-detail').textContent = Number.isFinite(level.goal) ?
    `${level.goal} layers to clear · Tap to jump` : 'Stack as high as you can';
}

function sync() {
  const { scene, score, layers, bestCombo, levelIndex } = game.state;
  const level = LEVELS[levelIndex];
  if (scene === lastScene && layers === lastLayers) return;
  const changedScene = scene !== lastScene;
  const previousScene = lastScene;
  lastScene = scene;
  lastLayers = layers;

  const inPlay = scene === 'playing';
  const title = scene === 'title';
  const paused = scene === 'paused';
  const victory = scene === 'victory';
  const modal = !inPlay && !title;
  $('title').hidden = !title;
  $('hud').hidden = title;
  $('pause').hidden = !inPlay;
  overlay.hidden = !modal;
  sound.hidden = modal;

  if (title) {
    syncStage();
    if (previousScene) $('play').focus({ preventScroll: true });
    return;
  }
  if (inPlay && changedScene && document.activeElement instanceof HTMLElement) document.activeElement.blur();

  $('score').textContent = score.toLocaleString();
  $('objective').textContent = Number.isFinite(level.goal) ?
    `${layers} / ${level.goal} layers` : `${layers} ${layers === 1 ? 'layer' : 'layers'}`;
  progress.hidden = !Number.isFinite(level.goal);
  progress.style.setProperty('--progress', `${layers / level.goal * 100}%`);
  $('hint').textContent = inPlay && layers < 2 ? 'Tap when the tofu’s star reaches the ring' : '';

  if (modal && changedScene) {
    $('message-kicker').textContent = level.name;
    $('message-title').textContent = paused ? 'On a break' : victory ? 'Course clear!' : 'Tower tumble';
    $('message-detail').textContent = paused ? 'Your tower can wait.' : victory ?
      `${layers} layers stacked. Beautiful work!` :
      ({ early: 'A little early. Wait for the star to reach the ring.',
        late: 'A little late. Jump as the star reaches the ring.',
        miss: 'Watch the ring to line up your next landing.' })[lossReason];
    $('result-stats').hidden = paused;
    $('final-score').textContent = score.toLocaleString();
    $('final-combo').textContent = `×${bestCombo}`;
    $('continue').textContent = paused ? 'Resume' : victory ?
      (LEVELS[levelIndex + 1]?.goal === Infinity ? 'Play endless' : 'Next course') : 'Try again';
    $('retry').hidden = !victory;
    focusPending = scene;
  }
}

function select(index) {
  if (game.select((index + LEVELS.length) % LEVELS.length)) syncStage();
}

function updateSound() {
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  sound.setAttribute('aria-pressed', String(muted));
}

function activate(action) {
  audio.unlock();
  dispatch(action);
}

$('play').addEventListener('click', () => activate('start'));
$('previous').addEventListener('click', () => select(game.state.levelIndex - 1));
$('following').addEventListener('click', () => select(game.state.levelIndex + 1));
stage.addEventListener('change', () => select(Number(stage.value)));
$('pause').addEventListener('click', () => dispatch('pause'));
$('continue').addEventListener('click', () => activate(
  ({ paused: 'resume', victory: 'next_level', gameover: 'restart' })[game.state.scene]
));
$('retry').addEventListener('click', () => activate('restart'));
$('courses').addEventListener('click', () => dispatch('title'));

sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  updateSound();
  try {
    sdkStorage.setItem(STORAGE_SLOT, muted ? 'muted' : 'on');
  } catch {
    // The sound choice still applies for this session.
  }
});

canvas.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0 && game.state.scene === 'playing') activate('jump');
});

window.addEventListener('keydown', event => {
  if (event.repeat) return;
  const { scene } = game.state;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (scene === 'playing' || scene === 'paused') {
      event.preventDefault();
      activate(scene === 'paused' ? 'resume' : 'pause');
    }
    return;
  }
  if (event.code === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const current = buttons.indexOf(document.activeElement);
    if (current < 0 || (event.shiftKey && current === 0) || (!event.shiftKey && current === buttons.length - 1)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
    return;
  }
  if (event.target instanceof Element && event.target.closest('button, select')) return;
  if (scene === 'playing' && ['Space', 'ArrowUp', 'Enter'].includes(event.code)) {
    event.preventDefault();
    activate('jump');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

updateSound();
sync();
let previous = performance.now();
function frame(now) {
  const dt = Math.min(Math.max(0, (now - previous) / 1000), .05);
  previous = now;
  game.advance(dt);
  sync();
  renderer.render(game.state, dt);
  if (focusPending) {
    if (game.state.scene === focusPending) $('continue').focus({ preventScroll: true });
    focusPending = null;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('tofu-princess-jump');
