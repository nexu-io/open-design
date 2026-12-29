import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, SHIP } from './config.js';
import { Game, clamp, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { Audio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const stage = byId('stage-select');
const title = byId('title-screen');
const panel = byId('panel');
const panelAction = byId('panel-action');
const upgrades = byId('upgrades');
const hud = byId('hud');
const pause = byId('pause');
const sound = byId('sound');
const score = byId('score');
const hull = byId('hull');
const wave = byId('wave');
const progress = byId('progress');

const game = new Game();
window.__omGame = {
  getState: () => game.snapshot(),
  getStats: () => game.stats(),
  sendAction: dispatch,
  runSelfTests
};

const renderer = new Renderer(canvas);
const audio = new Audio();
const numbers = new Intl.NumberFormat('en-US');
const keys = new Set();
const keyDirections = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1]
};
let pointer = null;
let displayMode;
let displayLevel;
let displayScore;
let displayHull;
let displayProgress;

const stageNumber = index => String(index + 1).padStart(2, '0');
for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(stageNumber(index) + '  /  ' + level.name, String(index)));
}
for (let i = 0; i < SHIP.hull; i++) hull.append(document.createElement('i'));

function dispatch(input) {
  const type = typeof input === 'string' ? input : input?.type;
  if (!game.action(input)) return false;
  if (type === 'start' || type === 'restart' || type === 'title' || type === 'next_level') renderer.reset();
  if (type === 'restart') releaseSteering();
  updateUI();
  return true;
}

function releaseSteering() {
  keys.clear();
  const id = pointer?.id;
  pointer = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function updateUI() {
  const { mode, level, player } = game;
  if (mode !== displayMode) {
    const previousMode = displayMode;
    displayMode = mode;
    if (mode !== 'playing') releaseSteering();
    title.hidden = mode !== 'title';
    hud.hidden = mode === 'title';
    pause.hidden = mode !== 'playing';
    panel.hidden = mode === 'title' || mode === 'playing';
    upgrades.hidden = mode !== 'refit';

    if (!panel.hidden) {
      const upcoming = LEVELS[level + 1];
      const content = {
        paused: ['FLIGHT HOLD', 'Paused', 'Your run is on hold.', 'RESUME', 'resume'],
        refit: ['STAGE ' + stageNumber(level) + ' COMPLETE', 'Refit your ship', 'Next stage · ' + upcoming?.name, 'NEXT WAVE', 'next_level'],
        victory: ['FINAL STAGE COMPLETE', 'Outbreak contained', numbers.format(game.score) + ' points · ' + game.kills + ' microbes cleared', 'PLAY AGAIN', 'restart'],
        gameover: ['CONTAINMENT BREACH', 'Ship lost', 'Stage ' + stageNumber(level) + ' · ' + numbers.format(game.score) + ' points', 'TRY AGAIN', 'restart']
      }[mode];
      byId('panel-label').textContent = content[0];
      byId('panel-title').textContent = content[1];
      byId('panel-copy').textContent = content[2];
      panelAction.textContent = content[3];
      panelAction.dataset.action = content[4];
      if (previousMode === 'playing') panelAction.focus({ preventScroll: true });
    } else if (mode === 'title') {
      stage.value = String(game.entry);
      if (previousMode && document.activeElement !== sound) byId('play').focus({ preventScroll: true });
    }
  }

  if (level !== displayLevel) {
    displayLevel = level;
    wave.textContent = 'STAGE ' + stageNumber(level) + ' / ' + LEVELS.length;
  }
  if (game.score !== displayScore) {
    displayScore = game.score;
    score.textContent = numbers.format(game.score);
  }
  if (player.hull !== displayHull) {
    displayHull = player.hull;
    hull.setAttribute('aria-label', 'Hull ' + displayHull + ' out of ' + SHIP.hull);
    Array.from(hull.children).forEach((segment, index) => segment.classList.toggle('filled', index < displayHull));
  }
  const percent = Math.round(100 * game.row / LEVELS[level].formations.length);
  if (percent !== displayProgress) {
    displayProgress = percent;
    progress.firstElementChild.style.transform = 'scaleX(' + percent / 100 + ')';
    progress.setAttribute('aria-valuenow', String(percent));
  }
  if (mode === 'refit') {
    for (const choice of upgrades.children) {
      choice.setAttribute('aria-pressed', String(choice.dataset.upgrade === game.upgrade));
    }
  }
}

byId('play').addEventListener('click', () => {
  audio.unlock();
  dispatch({ type: 'start', level: Number(stage.value) + 1 });
});
pause.addEventListener('click', () => dispatch('pause'));
panelAction.addEventListener('click', () => {
  audio.unlock();
  dispatch(panelAction.dataset.action);
});
byId('hangar').addEventListener('click', () => dispatch('title'));
upgrades.addEventListener('click', event => {
  const choice = event.target.closest('[data-upgrade]');
  if (choice) dispatch({ type: 'upgrade', weapon: choice.dataset.upgrade });
});
sound.addEventListener('click', () => {
  const muted = !audio.muted;
  audio.mute(muted);
  if (!muted) audio.unlock();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', event => {
  if (game.mode !== 'playing' || pointer || event.button !== 0) return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const rect = canvas.getBoundingClientRect();
  game.aim(game.target.x + (event.clientX - pointer.x) * FIELD.width / rect.width,
    game.target.y + (event.clientY - pointer.y) * FIELD.height / rect.height);
  pointer.x = event.clientX;
  pointer.y = event.clientY;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

window.addEventListener('keydown', event => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === 'Escape' && !event.repeat) {
    if (game.mode === 'playing') dispatch('pause');
    else if (game.mode === 'paused') dispatch('resume');
  }
  if (game.mode === 'playing' && Object.hasOwn(keyDirections, key)) {
    event.preventDefault();
    keys.add(key);
  }
});
window.addEventListener('keyup', event => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'playing') dispatch('pause');
});

let previous = performance.now();
let visualTime = 0;
function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, 1 / 30);
  previous = now;
  visualTime += dt;
  if (game.mode === 'playing') {
    if (keys.size && !pointer) {
      let x = 0;
      let y = 0;
      for (const key of keys) {
        x += keyDirections[key][0];
        y += keyDirections[key][1];
      }
      const step = SHIP.keyboardSpeed * dt / (Math.hypot(x, y) || 1);
      game.aim(game.target.x + x * step, game.target.y + y * step);
    }
    game.step(dt);
  }

  for (const event of game.events) {
    renderer.react(event);
    audio.play(event);
  }
  game.events.length = 0;
  updateUI();
  renderer.draw(game, visualTime, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
updateUI();
renderer.draw(game, 0, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('virus-buster-blast');
