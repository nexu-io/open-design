import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame, controlGame, nearbyProp, runSelfTests, stepGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const titleScreen = byId('titleScreen');
const canvas = byId('playfield');
const select = byId('stageSelect');
const overlay = byId('overlay');
const continueButton = byId('continueButton');
const retryButton = byId('retryButton');
const touch = byId('touchControls');
const sound = byId('sound');
const hearts = [...byId('hearts').children];
const currentStageNumber = byId('stageNumber');
const currentStageName = byId('stageName');
const scoreText = byId('score');
const nutText = byId('nuts');
const actionText = byId('touchAction');
const actionHint = byId('actionHint');

const game = createGame();
const renderer = createRenderer(canvas);
const audio = createAudio();
const keyboard = new Set();
const pointers = new Map();
const bridgeHeld = new Set();
const bridgePulse = new Map();
const queued = Object.create(null);
let selected = 0;
let accumulator = 0;
let previous;
let lastPhase;
let hudCache = '';

const keys = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', KeyX: 'interact', KeyK: 'interact',
  KeyE: 'pickup', KeyF: 'throw',
};
const gameplay = new Set(Object.values(keys));

LEVELS.forEach((stage, index) => {
  select.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, index));
});

function clearInput() {
  keyboard.clear();
  for (const { button } of pointers.values()) button.classList.remove('active');
  pointers.clear();
  bridgeHeld.clear();
  bridgePulse.clear();
  for (const key of Object.keys(queued)) delete queued[key];
}

function dispatch(action, stage) {
  const before = game.phase;
  const previousStage = game.stage;
  if (action === 'start' || action === 'resume' || action === 'restart' || action === 'next_level') audio.unlock();
  const index = Number.isInteger(stage) && LEVELS[stage] ? stage
    : action === 'start' && before === 'ready' ? selected : game.index;
  if (!controlGame(game, action, index)) return false;
  if (before !== game.phase || previousStage !== game.stage || action === 'restart') {
    clearInput();
    accumulator = 0;
  }
  if (previousStage !== game.stage || ['title', 'start', 'restart'].includes(action) && game.phase !== before ||
      action === 'restart') {
    renderer.clear();
    audio.reset();
  }
  selected = game.index;
  select.value = selected;
  syncScreen();
  return true;
}

function mainAction() {
  if (game.phase === 'ready') return dispatch('start');
  if (game.phase === 'paused') return dispatch('resume');
  if (game.phase === 'loss') return dispatch('restart');
  if (game.phase === 'win') return dispatch(game.index === LEVELS.length - 1 ? 'title' : 'next_level', 0);
  return false;
}

function syncScreen() {
  const phase = game.phase;
  if (lastPhase !== phase) {
    root.className = `game phase-${phase}`;
    titleScreen.hidden = phase !== 'ready';
    byId('hud').hidden = phase === 'ready';
    byId('pause').hidden = phase !== 'playing';
    touch.hidden = phase !== 'playing';
    overlay.hidden = phase === 'ready' || phase === 'playing';
    if (phase === 'ready' && lastPhase) byId('play').focus({ preventScroll: true });
    if (!overlay.hidden) {
      const finale = game.index === LEVELS.length - 1;
      const copy = {
        paused: ['Take a breather', 'Paused', game.stage.name, 'Resume'],
        loss: ['Out of hearts', 'Took a tumble', `${game.score.toLocaleString()} points · ${game.stage.name}`, 'Try again'],
        win: [finale ? 'Final stage clear' : 'Stage clear', finale ? 'Golden Roost reached' : 'Nice Toss!',
          `${game.collected} nuts · ${game.defeated} foes · ${game.score.toLocaleString()} points`,
          finale ? 'Stage select' : 'Next stage'],
      }[phase];
      byId('overlayKicker').textContent = copy[0];
      byId('overlayTitle').textContent = copy[1];
      byId('overlayDetail').textContent = copy[2];
      continueButton.textContent = copy[3];
      retryButton.hidden = phase !== 'paused';
      byId('menuButton').hidden = phase === 'win' && finale;
      continueButton.focus({ preventScroll: true });
    }
    lastPhase = phase;
  }
  if (phase === 'ready') return;
  const player = game.player;
  const hint = phase === 'playing' && (player.held ? 'Toss' : nearbyProp(game) ? 'Pick up' : '');
  const stamp = `${phase}/${game.index}/${player.health}/${game.collected}/${game.score}/${hint}`;
  if (stamp === hudCache) return;
  hudCache = stamp;
  currentStageNumber.textContent = `STAGE ${String(game.index + 1).padStart(2, '0')}`;
  currentStageName.textContent = game.stage.name;
  hearts.forEach((heart, i) => heart.classList.toggle('empty', i >= player.health));
  byId('hearts').setAttribute('aria-label', `${player.health} ${player.health === 1 ? 'heart' : 'hearts'}`);
  nutText.textContent = `${game.collected} / ${game.stage.quota}`;
  scoreText.textContent = String(game.score).padStart(6, '0');
  actionText.textContent = player.held ? 'TOSS' : 'PICK UP';
  actionHint.hidden = !hint;
  byId('hintText').textContent = hint || '';
}

select.addEventListener('change', () => dispatch('title', Number(select.value)));
byId('play').addEventListener('click', mainAction);
continueButton.addEventListener('click', mainAction);
retryButton.addEventListener('click', () => dispatch('restart'));
byId('menuButton').addEventListener('click', () => dispatch('title'));
byId('pause').addEventListener('click', () => dispatch('pause'));
sound.addEventListener('click', () => {
  const muted = audio.toggle();
  const label = muted ? 'Unmute audio' : 'Mute audio';
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', label);
  sound.title = label;
});

window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const action = keys[event.code];
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (event.repeat) return;
    if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') dispatch('resume');
    return;
  }
  if (!action || game.phase !== 'playing') return;
  event.preventDefault();
  if (keyboard.has(event.code) || event.repeat) return;
  keyboard.add(event.code);
  if (action !== 'left' && action !== 'right') queued[action] = true;
});

function jumpHeld() {
  return [...keyboard].some(code => keys[code] === 'jump') ||
    [...pointers.values()].some(pointer => pointer.action === 'jump') || bridgeHeld.has('jump');
}

window.addEventListener('keyup', event => {
  const wasDown = keyboard.delete(event.code);
  if (wasDown && keys[event.code] === 'jump' && !jumpHeld()) queued.cutJump = true;
});

function loseFocus() {
  clearInput();
  if (game.phase === 'playing') dispatch('pause');
}

window.addEventListener('blur', loseFocus);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) loseFocus();
  previous = undefined;
});

touch.querySelectorAll('[data-input]').forEach(button => {
  const action = button.dataset.input;
  button.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { action, button });
    button.classList.add('active');
    if (action !== 'left' && action !== 'right') queued[action] = true;
  });
  const release = event => {
    if (!pointers.delete(event.pointerId)) return;
    if (![...pointers.values()].some(pointer => pointer.button === button)) button.classList.remove('active');
    if (action === 'jump' && !jumpHeld()) queued.cutJump = true;
  };
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
});

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type;
  if (name === 'stop' || name === 'release') {
    clearInput();
    return true;
  }
  if (!gameplay.has(name)) return dispatch(name, action?.stage);
  if (game.phase !== 'playing') return false;
  if (action?.pressed === false) {
    bridgeHeld.delete(name);
    bridgePulse.delete(name);
    if (name === 'jump' && !jumpHeld()) queued.cutJump = true;
  } else if (name === 'left' || name === 'right') {
    if (action?.pressed === true) bridgeHeld.add(name);
    else bridgePulse.set(name, game.tick + 24);
  } else {
    if (name === 'jump' && action?.pressed === true) bridgeHeld.add(name);
    queued[name] = true;
  }
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, health: game.player.health,
      nuts: game.collected, defeated: game.defeated, combo: game.combo,
    };
  },
  sendAction,
  runSelfTests,
};

function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - (previous ?? now)) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    const active = new Set([...keyboard].map(code => keys[code]));
    for (const { action } of pointers.values()) active.add(action);
    for (const action of bridgeHeld) active.add(action);
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      stepGame(game, RULES.step, {
        left: active.has('left') || bridgePulse.get('left') > game.tick,
        right: active.has('right') || bridgePulse.get('right') > game.tick,
        ...queued,
      });
      for (const key of Object.keys(queued)) delete queued[key];
      accumulator -= RULES.step;
    }
    for (const event of game.events) {
      renderer.burst(event);
      audio.play(event.type);
    }
    game.events.length = 0;
    if (game.phase !== 'playing') clearInput();
    audio.update(game);
  }
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  syncScreen();
  requestAnimationFrame(frame);
}

renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('squirrel-brawl-2d');
