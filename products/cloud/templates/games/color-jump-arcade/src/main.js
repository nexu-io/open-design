import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTE, PHYSICS } from './config.js';
import { ColorJump, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PrismAudio } from './audio.js';

const element = id => document.getElementById(id);
const cabinet = element('cabinet');
const canvas = element('field');
const title = element('title-screen');
const hud = element('hud');
const overlay = element('overlay');
const stage = element('stage');
const stageNumber = element('stage-number');
const runNumber = element('run-number');
const runName = element('run-name');
const score = element('score');
const progress = element('progress');
const hint = element('hint');
const hintLabel = element('hint-label');
const continueButton = element('continue');
const sound = element('sound');
const game = new ColorJump();
const audio = new PrismAudio();
const renderer = new Renderer(canvas);
const number = value => String(value).padStart(2, '0');
let accumulator = 0;
let previousTime = 0;
let resultDelay = 0;
let screen = '';

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: action => sendAction(typeof action === 'string' ? action : action?.type ?? action?.action),
  runSelfTests,
};

LEVELS.forEach((level, index) => stage.add(new Option(level.name, String(index))));

function put(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function updateHud() {
  put(score, String(game.score).padStart(3, '0'));
  put(progress, game.active + ' / ' + game.wheels.length + ' rings');
  const palette = PALETTE[game.player.color];
  if (hint.style.getPropertyValue('--hue') !== palette.face) hint.style.setProperty('--hue', palette.face);
  put(hintLabel, game.player.grounded ? 'Match ' + palette.name.toLowerCase() + ' · Tap to hop' : palette.name + ' · Tap again to climb');
}

function showScreen() {
  const phase = game.phase;
  const showOverlay = phase === 'paused' || ((phase === 'victory' || phase === 'gameover') && resultDelay <= 0);
  cabinet.dataset.phase = phase;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  overlay.hidden = !showOverlay;
  hud.inert = phase !== 'playing';
  canvas.tabIndex = phase === 'playing' ? 0 : -1;

  if (screen === phase && !showOverlay) return;
  screen = phase;
  if (phase === 'title') {
    stage.value = String(game.level);
    put(stageNumber, number(game.level + 1) + ' / ' + number(LEVELS.length));
    return;
  }

  put(runNumber, 'STAGE ' + number(game.level + 1));
  put(runName, LEVELS[game.level].name);
  updateHud();
  if (!showOverlay) return;
  const lastStage = game.level === LEVELS.length - 1;
  const labels = {
    paused: ['TAKE A BREATHER', 'Paused', 'Pick up from the same spot.', 'Resume'],
    gameover: ['SIGNAL LOST', 'Shattered', game.score + ' points · ' + game.stars + ' stars', 'Try again'],
    victory: [lastStage ? 'SPECTRUM COMPLETE' : 'STAGE CLEAR', 'Brilliant!', game.score + ' points · ' + game.stars + ' stars', lastStage ? 'Stage select' : 'Next stage'],
  };
  const [kicker, heading, description, action] = labels[phase];
  put(element('result-kicker'), kicker);
  put(element('result-title'), heading);
  put(element('result-description'), description);
  put(continueButton, action);
  element('back').hidden = phase === 'victory' && lastStage;
}

function resetView() {
  renderer.reset();
  accumulator = 0;
  resultDelay = 0;
  screen = '';
}

function selectStage(index, focus = false) {
  game.load(index);
  resetView();
  showScreen();
  if (focus) element('play').focus({ preventScroll: true });
}

function sendAction(action) {
  if (!game.action(action)) return false;
  if (action === 'start' || action === 'restart' || action === 'next_level') {
    resetView();
    if (game.phase === 'playing') audio.play('start', game.player.color);
  }
  if (game.phase !== screen) showScreen();
  return true;
}

function playAction(action) {
  audio.unlock();
  const accepted = sendAction(action);
  if (!accepted) return;
  if (game.phase === 'playing' && action !== 'hop') canvas.focus({ preventScroll: true });
  if (game.phase === 'paused') continueButton.focus({ preventScroll: true });
}

element('previous').addEventListener('click', () => selectStage(game.level - 1));
element('next').addEventListener('click', () => selectStage(game.level + 1));
stage.addEventListener('change', () => selectStage(Number(stage.value)));
element('play').addEventListener('click', () => playAction('start'));
element('pause').addEventListener('click', () => playAction('pause'));
element('back').addEventListener('click', () => selectStage(game.level, true));
continueButton.addEventListener('click', () => {
  if (game.phase === 'paused') playAction('resume');
  else if (game.phase === 'gameover') playAction('restart');
  else if (game.level === LEVELS.length - 1) selectStage(game.level, true);
  else playAction('next_level');
});
sound.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  sound.setAttribute('aria-pressed', String(audio.enabled));
  put(element('sound-label'), audio.enabled ? 'Sound on' : 'Sound off');
  audio.unlock();
  if (audio.enabled) audio.play('start');
});
canvas.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0 && game.phase === 'playing') {
    event.preventDefault();
    playAction('hop');
  }
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      playAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
  } else if ((event.code === 'Space' || event.code === 'ArrowUp') && game.phase === 'playing'
    && !event.target.closest('button, select')) {
    event.preventDefault();
    playAction('hop');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game, 0);
}).observe(cabinet);

function frame(timestamp) {
  const dt = previousTime ? Math.min((timestamp - previousTime) / 1000, .045) : 0;
  previousTime = timestamp;
  const before = game.phase;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && game.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
  } else {
    accumulator = 0;
  }

  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event.type, event.color, event.combo);
  }
  if (game.phase !== before) {
    resultDelay = game.phase === 'gameover' ? .48 : .38;
    showScreen();
  } else if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) {
      showScreen();
      continueButton.focus({ preventScroll: true });
    }
  }
  if (game.phase === 'playing') updateHud();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

showScreen();
renderer.resize();
requestAnimationFrame(frame);
bootstrapGameSdk('color-jump-arcade');
