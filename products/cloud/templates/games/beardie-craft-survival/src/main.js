import { bootstrapGameSdk } from './sdk.js';
import { GRID, LEVELS, RULES, formatStage } from './config.js';
import { advance, command, createGame, runSelfTests, tileAt } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const scene = byId('scene');
const canvas = byId('world');
const selector = byId('stage');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const scrim = byId('scrim');
const continueButton = byId('continue');
const back = byId('back');
const intro = scene.querySelector('.intro');
const hud = scene.querySelector('.hud');
const footer = scene.querySelector('.footer');
const guide = byId('guide');
const fieldLabel = byId('field-label');
const audio = createAudio();
const renderer = createRenderer(canvas, byId('field'));
const standardGuide = 'Click a tile or swipe to move. Berries restore daylight.';
const keys = {
  ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left',
  w: 'up', d: 'right', s: 'down', a: 'left',
};

let game = createGame();
let hover = null;
let gesture = null;
let audioEnabled = false;
let resultAction = 'restart';
let shownPhase;
let lastFrame;
let artClock = 0;

LEVELS.forEach((level, index) => {
  selector.add(new Option(formatStage(index) + ' / ' + level.name, index));
});

function updateHud() {
  const { index, level, phase, steps, wood, stone, score } = game;
  const modal = phase === 'paused' || phase === 'win' || phase === 'loss';
  scene.dataset.phase = phase;
  intro.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  pause.hidden = phase !== 'playing';
  fieldLabel.firstElementChild.textContent = phase === 'ready' ? level.name : 'Gather • Build • Survive';
  fieldLabel.lastElementChild.textContent = formatStage(index) + ' / ' + LEVELS.length;
  byId('stage-count').textContent = 'Stage ' + formatStage(index) + ' / ' + LEVELS.length;
  byId('stage-title').textContent = level.name;
  byId('steps').textContent = steps + ' steps';
  const meter = byId('daylight');
  const dayMax = Math.max(level.steps, steps);
  meter.dataset.low = steps <= 4;
  meter.setAttribute('aria-valuemin', 0);
  meter.setAttribute('aria-valuemax', dayMax);
  meter.setAttribute('aria-valuenow', steps);
  byId('day-fill').style.width = (steps / dayMax * 100) + '%';
  byId('wood').textContent = wood + ' / ' + level.wood;
  byId('stone').textContent = stone + ' / ' + level.stone;
  byId('wood').parentElement.dataset.met = wood >= level.wood;
  byId('stone').parentElement.dataset.met = stone >= level.stone;
  byId('score').textContent = 'SCORE  ' + score.toLocaleString('en-US');
  guide.textContent = phase === 'ready' ? standardGuide :
    wood >= level.wood && stone >= level.stone ? 'Supplies ready. Head to the shelter frame.' : 'Gather supplies, then reach the shelter frame.';
  scrim.hidden = !modal;
  footer.inert = modal;
  if (modal && shownPhase !== phase) {
    const won = phase === 'win';
    const paused = phase === 'paused';
    const finalStage = index === LEVELS.length - 1;
    byId('result-tag').textContent = 'Stage ' + formatStage(index) + ' / ' + level.name;
    byId('result-title').textContent = paused ? 'Taking a breather' : won ? finalStage ? 'Trail complete' : 'Shelter secured' : 'Nightfall';
    byId('result-copy').textContent = paused ? 'Your supplies and daylight are safe here.' :
      won ? score.toLocaleString('en-US') + ' points · Best combo ×' + game.bestCombo :
        'You ran out of daylight. Try a shorter route or pick up berries for four extra steps.';
    continueButton.textContent = paused ? 'Resume' : won ? finalStage ? 'Play again' : 'Next stage' : 'Try again';
    resultAction = paused ? 'resume' : won && !finalStage ? 'next_level' : 'restart';
    continueButton.focus({ preventScroll: true });
  } else if (!modal && (shownPhase === 'paused' || shownPhase === 'win' || shownPhase === 'loss')) {
    (phase === 'ready' ? play : pause).focus({ preventScroll: true });
  }
  shownPhase = phase;
}

function loadStage(index, phase) {
  if (!Number.isInteger(index) || !LEVELS[index]) return false;
  game = createGame(index, phase);
  selector.value = index;
  renderer.clearEffects();
  hover = null;
  gesture = null;
  byId('announcement').textContent = '';
  updateHud();
  if (phase === 'playing') audio.sound('start');
  return true;
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request !== 'object') return false;
  const type = request.type ?? request.action;
  switch (type) {
    case 'start':
      return loadStage(request.level === undefined ? game.index : request.level - 1, 'playing');
    case 'restart':
      return loadStage(game.index, 'playing');
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      game.route = [];
      gesture = null;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      return loadStage(game.index + 1, 'playing');
    case 'stage_select':
      return loadStage(game.index, 'ready');
    case 'left':
    case 'right':
    case 'up':
    case 'down':
      return command(game, { type: 'move', direction: type });
    default:
      return command(game, { ...request, type });
  }
  updateHud();
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: game.y } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, moves: game.moves,
      daylight: game.steps, wood: game.wood, stone: game.stone, combo: game.combo,
    };
  },
  sendAction,
  runSelfTests,
};

selector.addEventListener('change', () => loadStage(Number(selector.value), 'ready'));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
continueButton.addEventListener('click', () => sendAction(resultAction));
back.addEventListener('click', () => sendAction('stage_select'));
sound.addEventListener('click', () => {
  audioEnabled = audio.setEnabled(!audioEnabled);
  sound.setAttribute('aria-pressed', audioEnabled);
  sound.textContent = audioEnabled ? 'Sound on' : 'Sound off';
  if (audioEnabled) audio.sound('berry');
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, swiped: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') hover = renderer.cellAt(event.clientX, event.clientY);
  if (!gesture || gesture.id !== event.pointerId || gesture.swiped) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
  gesture.swiped = true;
  sendAction(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
});
canvas.addEventListener('pointerup', event => {
  if (!gesture || gesture.id !== event.pointerId) return;
  if (!gesture.swiped) {
    const cell = renderer.cellAt(event.clientX, event.clientY);
    if (cell) sendAction({ type: 'tile', ...cell });
  }
  gesture = null;
});
canvas.addEventListener('pointercancel', () => { gesture = null; hover = null; });
canvas.addEventListener('lostpointercapture', () => { gesture = null; });
canvas.addEventListener('pointerleave', () => { hover = null; });

window.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !scrim.hidden) {
    event.preventDefault();
    (document.activeElement === continueButton ? back : continueButton).focus();
    return;
  }
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  const direction = keys[event.key] || keys[event.key.toLowerCase()];
  if (direction && game.phase === 'playing' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    sendAction(direction);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = undefined;
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, (now - lastFrame) / 1000);
  lastFrame = now;
  if (game.phase !== 'paused') artClock += dt;
  const previousMoves = game.moves;
  advance(game, dt);
  for (const event of game.events) {
    renderer.event(event);
    audio.sound(event.kind);
    byId('announcement').textContent = event.label;
  }
  game.events.length = 0;
  if (game.moves !== previousMoves) updateHud();
  const highlight = hover && tileAt(game, hover.x, hover.y) !== '~' ? hover : null;
  renderer.draw(game, artClock, game.phase === 'paused' ? 0 : dt, highlight);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(scene);
renderer.resize();
updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('beardie-craft-survival');
