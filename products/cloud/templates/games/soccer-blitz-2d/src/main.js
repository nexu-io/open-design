import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RULES, STAGES } from './config.js';
import { createGame, selfTests, stepGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const arena = byId('arena'), canvas = byId('pitch'), stageSelect = byId('stage-select');
const title = byId('title-screen'), hud = byId('match-hud'), outcome = byId('outcome');
const controls = byId('touch-controls'), pause = byId('pause'), actionButton = byId('outcome-action');
const soundButton = byId('sound'), announcement = byId('announcement');
const fields = Object.fromEntries([
  'stage-note', 'stage-time', 'stage-target', 'score', 'rival-score', 'clock', 'clock-label',
  'venue', 'match-target', 'outcome-stage', 'outcome-title', 'outcome-detail',
].map(id => [id, byId(id)]));

const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const storageSlot = 'soccer-blitz-2d.sound';
const keyboard = new Map();
const pointers = new Map();
const heldBridge = new Set();
const pulses = new Map();
const moves = ['left', 'right', 'jump', 'kick'];
const bindings = new Map([
  ['ArrowLeft', 'left'], ['KeyA', 'left'], ['ArrowRight', 'right'], ['KeyD', 'right'],
  ['ArrowUp', 'jump'], ['KeyW', 'jump'], ['Space', 'kick'], ['KeyX', 'kick'], ['KeyZ', 'kick'],
]);

let game = createGame();
let muted = false, lastFrame, bank = 0;
try { muted = sdkStorage.getItem(storageSlot) === 'muted'; } catch { /* Storage is optional. */ }

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, rivalScore: game.conceded,
      time: game.time, volleys: game.volleys, combo: game.streak, bestCombo: game.bestStreak,
    };
  },
  sendAction,
  runSelfTests: selfTests,
};

const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio();
const controlButtons = [...controls.querySelectorAll('button')];
canvas.tabIndex = -1;

function write(id, value) {
  const text = String(value);
  if (fields[id].textContent !== text) fields[id].textContent = text;
}

function refreshHud() {
  const seconds = Math.ceil(game.time);
  write('score', game.score);
  write('rival-score', game.conceded);
  write('clock', Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
  write('clock-label', game.overtime ? 'GOLDEN GOAL' : 'TIME');
  fields.clock.parentElement.toggleAttribute('data-low', seconds <= 9 || game.overtime);
}

function showPhase(focus = false) {
  const ready = game.phase === 'title', playing = game.phase === 'playing';
  const paused = game.phase === 'paused', won = game.phase === 'victory';
  const canAdvance = won && game.level < STAGES.length - 1;
  arena.dataset.phase = game.phase;
  title.hidden = !ready;
  hud.hidden = ready;
  pause.hidden = controls.hidden = !playing;
  outcome.hidden = ready || playing;
  stageSelect.value = String(game.level + 1);
  write('stage-note', game.stage.note);
  write('stage-time', game.stage.time + ' sec');
  write('stage-target', 'First to ' + game.stage.target);
  write('venue', game.stage.name + ' · ' + game.stage.rival);
  write('match-target', 'First to ' + game.stage.target);
  refreshHud();
  if (!outcome.hidden) {
    write('outcome-stage', game.stage.name);
    write('outcome-title', paused ? 'Match paused' : canAdvance ? 'Stage won' : won ? 'Cup champion' : 'Full time');
    write('outcome-detail', paused ? 'Pick up where you left off.' :
      'You ' + game.score + ' – ' + game.conceded + ' ' + game.stage.rival + (game.volleys ? ' · ' + game.volleys + ' volleys' : ''));
    actionButton.dataset.action = paused ? 'resume' : canAdvance ? 'next_level' : 'restart';
    actionButton.textContent = paused ? 'RESUME' : canAdvance ? 'NEXT STAGE' : 'PLAY AGAIN';
  }
  if (focus) {
    const target = ready ? title.querySelector('button') : playing ? canvas : actionButton;
    target.focus({ preventScroll: true });
  }
}

function clearInputs() {
  keyboard.clear();
  pointers.clear();
  heldBridge.clear();
  pulses.clear();
  for (const button of controlButtons) button.removeAttribute('data-active');
}

function reset(level, phase) {
  game = createGame(level, phase);
  clearInputs();
  renderer.reset();
  bank = 0;
  announcement.textContent = '';
  showPhase(true);
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (name) {
    case 'start':
    case 'restart':
      reset(game.level, 'playing');
      audio.play('start');
      return true;
    case 'title':
      reset(game.level, 'title');
      return true;
    case 'select_level': {
      const level = action?.level;
      if (!Number.isInteger(level) || level < 1 || level > STAGES.length) return false;
      reset(level - 1, 'title');
      return true;
    }
    case 'next_level':
      if (game.level === STAGES.length - 1) return false;
      reset(game.level + 1, 'playing');
      audio.play('start');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      bank = 0;
      clearInputs();
      showPhase(true);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      showPhase(true);
      return true;
    default: {
      const input = name === 'primary' ? 'kick' : name;
      if (!moves.includes(input) || game.phase !== 'playing') return false;
      if (action?.pressed === false) {
        heldBridge.delete(input);
        pulses.delete(input);
      } else if (action?.pressed === true) {
        heldBridge.add(input);
      } else {
        queue(input);
      }
      return true;
    }
  }
}

function queue(input, moveDuration = 0.19) {
  const movement = input === 'left' || input === 'right';
  if (movement) pulses.delete(input === 'left' ? 'right' : 'left');
  pulses.set(input, game.elapsed + (movement ? moveDuration : 0.13));
}

function pressed(name) {
  return heldBridge.has(name) || pulses.get(name) > game.elapsed ||
    [...keyboard.values(), ...pointers.values()].includes(name);
}

function sampleInput() {
  return {
    move: Number(pressed('right')) - Number(pressed('left')),
    jump: pressed('jump'),
    kick: pressed('kick'),
  };
}

STAGES.forEach((stage, index) => {
  const number = String(index + 1).padStart(2, '0');
  stageSelect.add(new Option(number + ' / ' + stage.name, String(index + 1)));
});
stageSelect.addEventListener('change', () => {
  const level = Number(stageSelect.value);
  sendAction({ type: 'select_level', level });
  stageSelect.focus({ preventScroll: true });
});

function updateSound() {
  audio.setMuted(muted);
  soundButton.setAttribute('aria-pressed', String(!muted));
  byId('sound-label').textContent = muted ? 'Sound off' : 'Sound on';
}
updateSound();

soundButton.addEventListener('click', () => {
  muted = !muted;
  updateSound();
  if (!muted) audio.unlock();
  try { sdkStorage.setItem(storageSlot, muted ? 'muted' : 'on'); } catch { /* Storage is optional. */ }
});

arena.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.action) {
    audio.unlock();
    sendAction(button.dataset.action);
  } else if (event.detail === 0 && button.dataset.hold && game.phase === 'playing') {
    queue(button.dataset.hold);
  }
});

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || !bindings.has(event.code) ||
      (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  event.preventDefault();
  const input = bindings.get(event.code);
  if (!event.repeat) {
    audio.unlock();
    if (input === 'jump' || input === 'kick') queue(input);
  }
  keyboard.set(event.code, input);
});
window.addEventListener('keyup', event => keyboard.delete(event.code));
window.addEventListener('blur', clearInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

for (const button of controlButtons) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    audio.unlock();
    const input = button.dataset.hold;
    pointers.set(event.pointerId, input);
    queue(input, 0.06);
    button.setPointerCapture(event.pointerId);
    button.setAttribute('data-active', '');
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => {
      pointers.delete(event.pointerId);
      if (type === 'pointercancel') pulses.delete(button.dataset.hold);
      button.toggleAttribute('data-active', [...pointers.values()].includes(button.dataset.hold));
    });
  }
}

function resize() {
  const pixelRatio = Math.min(devicePixelRatio || 1, 2);
  const { width, height } = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(width * pixelRatio)), h = Math.max(1, Math.round(height * pixelRatio));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    renderer.render(game, 0);
  }
}
new ResizeObserver(resize).observe(canvas);

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase === 'playing') {
    bank += dt;
    while (bank >= RULES.step && game.phase === 'playing') {
      stepGame(game, sampleInput(), RULES.step);
      bank -= RULES.step;
    }
    for (const event of game.events) {
      renderer.burst(event);
      audio.play(event.kind, event);
      if (event.kind === 'goal') announcement.textContent = (event.playerScored ? 'You scored. ' : 'Rival scored. ') + game.score + ' to ' + game.conceded;
      if (event.kind === 'overtime') announcement.textContent = 'Golden goal. Score first to win.';
    }
    game.events.length = 0;
    if (game.phase !== 'playing') {
      clearInputs();
      showPhase(true);
    } else {
      refreshHud();
    }
  }
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}

showPhase();
resize();
requestAnimationFrame(frame);
bootstrapGameSdk('soccer-blitz-2d');
