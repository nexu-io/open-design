import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PHYSICS as P } from './config.js';
import { Game, clamp, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { DuckAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = {
  game: byId('game'), canvas: byId('stage'), title: byId('title-panel'),
  stage: byId('stage-select'), mode: byId('mode-select'), play: byId('play'), hud: byId('hud'),
  stageIndex: byId('stage-index'), stageName: byId('stage-name'), hearts: byId('hearts'),
  score: byId('score'), progress: byId('progress'), note: byId('stage-note'),
  result: byId('result-panel'), resultLabel: byId('result-label'), resultTitle: byId('result-title'),
  resultCopy: byId('result-copy'), primary: byId('result-primary'), menu: byId('stage-menu'),
  touch: byId('touch-controls'), utilities: byId('utilities'), footerLabel: byId('footer-label'),
  pause: byId('pause'), sound: byId('sound'), soundLabel: byId('sound-label'),
};
const playerId = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const bindings = new Map([
  ['ArrowLeft', 'left'], ['KeyA', 'left'], ['ArrowRight', 'right'], ['KeyD', 'right'],
  ['ArrowUp', 'jump'], ['Space', 'jump'], ['KeyW', 'jump'],
  ['ShiftLeft', 'dash'], ['ShiftRight', 'dash'], ['KeyX', 'dash'],
]);
const game = new Game();
const audio = new DuckAudio();
const keys = new Set();
const touches = new Map();
const pending = new Set();
const remote = { left: 0, right: 0 };
let quiet = false;
let tick = 0;
let accumulator = 0;
let renderedPhase;

function resetInput() {
  keys.clear();
  pending.clear();
  remote.left = remote.right = 0;
  for (const { button } of touches.values()) delete button.dataset.held;
  touches.clear();
}

function takeInput() {
  const held = [...keys].map(code => bindings.get(code));
  for (const touch of touches.values()) held.push(touch.action);
  const input = {
    left: held.includes('left') || remote.left > 0,
    right: held.includes('right') || remote.right > 0,
    jump: pending.delete('jump'),
    dash: pending.delete('dash'),
  };
  remote.left = Math.max(0, remote.left - P.step);
  remote.right = Math.max(0, remote.right - P.step);
  return input;
}

function syncHud() {
  const hearts = game.mode === 'practice' ? 'Practice' : `${game.hearts} lives`;
  if (ui.hearts.getAttribute('aria-label') !== hearts) {
    ui.hearts.setAttribute('aria-label', hearts);
    ui.hearts.replaceChildren();
    if (game.mode === 'practice') {
      ui.hearts.textContent = 'Practice';
    } else {
      for (let i = 0; i < P.hearts; i++) {
        const heart = document.createElement('i');
        heart.className = i < game.hearts ? 'heart' : 'heart empty';
        heart.setAttribute('aria-hidden', 'true');
        ui.hearts.append(heart);
      }
    }
  }
  const score = String(game.score);
  if (ui.score.textContent !== score) ui.score.textContent = score;
  const percent = Math.round(clamp((game.player.x - 82) / (game.chest.x - 82), 0, 1) * 100);
  if (ui.progress.getAttribute('aria-valuenow') !== String(percent)) {
    ui.progress.setAttribute('aria-valuenow', String(percent));
    ui.progress.firstElementChild.style.transform = `scaleX(${percent / 100})`;
  }
  ui.note.hidden = game.phase !== 'playing' || game.elapsed > 4.5;
}

function syncPhase() {
  const phase = game.phase;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const dialog = !title && !playing;
  const previous = renderedPhase;
  renderedPhase = phase;
  ui.game.dataset.phase = phase;
  ui.title.hidden = !title;
  ui.hud.hidden = title;
  ui.touch.hidden = !playing;
  ui.result.hidden = !dialog;
  ui.utilities.hidden = dialog;
  ui.pause.hidden = !playing;
  ui.footerLabel.hidden = !title;
  ui.stage.value = String(game.stage);
  ui.mode.value = game.mode;
  ui.stageIndex.textContent = String(game.stage + 1).padStart(2, '0');
  ui.stageName.textContent = game.level.name;
  ui.note.textContent = game.level.hint;
  syncHud();

  if (dialog) {
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const last = game.stage === LEVELS.length - 1;
    ui.resultLabel.textContent = paused ? game.level.name : won ? 'Treasure found' : 'Out of hearts';
    ui.resultTitle.textContent = paused ? 'Paused' : won ? (last ? 'Cloverlands cleared!' : 'Stage cleared!') : 'Give it another go';
    ui.resultCopy.textContent = paused ? 'Your run is right where you left it.' : `Score ${game.score.toLocaleString()} · ${game.collected} coins this stage`;
    ui.primary.textContent = paused ? 'Resume' : won && !last ? 'Next stage' : 'Play again';
    ui.primary.dataset.action = paused ? 'resume' : won && !last ? 'next_level' : 'restart';
    if (previous !== phase) ui.primary.focus({ preventScroll: true });
  } else if (previous && previous !== phase) {
    (title ? ui.play : ui.canvas).focus({ preventScroll: true });
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      game.start();
      break;
    case 'restart':
      game.restart();
      renderer.clear();
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (!game.nextLevel()) return false;
      renderer.clear();
      break;
    case 'stage_select':
      game.load(game.stage);
      renderer.clear();
      break;
    case 'left':
    case 'right':
    case 'move': {
      if (game.phase !== 'playing') return false;
      const axis = type === 'move' ? action?.direction ?? action?.x ?? 0 : type;
      const direction = axis === 'left' || Number(axis) < 0 ? 'left' :
        axis === 'right' || Number(axis) > 0 ? 'right' : null;
      if (type === 'move') remote.left = remote.right = 0;
      if (direction) remote[direction] = action?.pressed === true ? Infinity : action?.pressed === false ? 0 : 0.18;
      return true;
    }
    case 'jump':
    case 'dash':
      if (game.phase !== 'playing') return false;
      if (action?.pressed !== false) pending.add(type);
      return true;
    default:
      return false;
  }
  resetInput();
  accumulator = 0;
  syncPhase();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: phase === 'ready' ? 0 : game.player.x, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick, score: game.score, level: game.stage + 1, lives: game.hearts,
      coins: game.collected, totalCoins: game.coins.length, stomps: game.stomps,
      combo: game.combo, bestCombo: game.bestCombo, seconds: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

const renderer = new Renderer(ui.canvas);
ui.canvas.tabIndex = -1;
new ResizeObserver(() => renderer.resize()).observe(ui.canvas);
renderer.resize();

for (const [index, level] of LEVELS.entries()) {
  ui.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, String(index)));
}
function selectStage() {
  game.load(Number(ui.stage.value), ui.mode.value);
  renderer.clear();
  syncPhase();
}
ui.stage.addEventListener('change', selectStage);
ui.mode.addEventListener('change', selectStage);

function activate(action) {
  audio.unlock();
  sendAction(action);
}
ui.play.addEventListener('click', () => activate('start'));
ui.primary.addEventListener('click', () => activate(ui.primary.dataset.action));
ui.pause.addEventListener('click', () => activate('pause'));
ui.menu.addEventListener('click', () => sendAction('stage_select'));
ui.sound.addEventListener('click', () => {
  quiet = !quiet;
  audio.unlock();
  audio.mute(quiet);
  ui.sound.setAttribute('aria-pressed', String(quiet));
  ui.sound.setAttribute('aria-label', quiet ? 'Unmute sound' : 'Mute sound');
  ui.soundLabel.textContent = quiet ? 'Sound off' : 'Sound on';
});

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      if (!event.repeat) activate(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (event.target instanceof Element && event.target.closest('select, button')) return;
  const action = bindings.get(event.code);
  if (!action || game.phase !== 'playing') return;
  event.preventDefault();
  if (!event.repeat) {
    audio.unlock();
    keys.add(event.code);
    if (action === 'jump' || action === 'dash') pending.add(action);
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
ui.result.addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  event.preventDefault();
  (document.activeElement === ui.primary ? ui.menu : ui.primary).focus();
});

for (const button of ui.touch.querySelectorAll('button')) {
  const { input: action } = button.dataset;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    event.preventDefault();
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    touches.set(event.pointerId, { button, action });
    button.dataset.held = '';
    if (action === 'jump' || action === 'dash') pending.add(action);
  });
  const endTouch = event => {
    touches.delete(event.pointerId);
    if (![...touches.values()].some(touch => touch.button === button)) delete button.dataset.held;
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(event, endTouch);
  button.addEventListener('click', event => {
    if (event.detail === 0) activate(action);
  });
}

syncPhase();
let previousTime = performance.now();
let animationTime = 0;
function frame(now) {
  const dt = clamp((now - previousTime) / 1000, 0, 0.05);
  previousTime = now;
  if (game.phase !== 'paused') animationTime += dt;

  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= P.step && game.phase === 'playing') {
      tick++;
      game.update(P.step, takeInput());
      accumulator -= P.step;
    }
    syncHud();
  }
  if (game.phase !== renderedPhase) {
    resetInput();
    syncPhase();
  }
  if (game.events.length) {
    renderer.effects(game.events, game.combo);
    audio.play(game.events);
    game.events.length = 0;
  }
  audio.music(game.phase === 'playing', game.stage);
  renderer.frame(game, animationTime, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('duke-duck-quest');
