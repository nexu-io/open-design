import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, PALETTES, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const root = element('game');
const canvas = element('field');
const stageSelect = element('stage');
const continueButton = element('continue');
const pauseButton = element('pause');
const soundButton = element('sound');
const stability = element('stability');
const droplets = element('droplets');
const time = element('time');
const score = element('score');
const hint = element('hint');
const pips = Array.from({ length: RULES.health }, () => stability.appendChild(document.createElement('i')));
const number = new Intl.NumberFormat('en');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = new Game();
const audio = createAudio();
const keys = new Set();
const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1] };
let pointerId = null;
let renderer;
let wasPhase;
let wasIndex;
let muted = false;
let previousFrame = 0;

function resetInput() {
  if (pointerId !== null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  pointerId = null;
  keys.clear();
  game.target = game.direction = null;
  game.player.vx = game.player.vz = 0;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart':
    case 'next_level': {
      let index = game.index;
      if (type === 'start' && action?.level !== undefined) {
        if (!Number.isInteger(action.level) || action.level < 1 || action.level > LEVELS.length) return false;
        index = action.level - 1;
      } else if (type === 'next_level') {
        if (index === LEVELS.length - 1) return false;
        index++;
      }
      resetInput();
      game.load(index);
      renderer.reset();
      previousFrame = 0;
      audio.unlock();
      audio.cue('start');
      break;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      resetInput();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      previousFrame = 0;
      audio.unlock();
      break;
    case 'title':
      resetInput();
      game.load(game.index, 'title');
      renderer.reset();
      break;
    case 'tap':
    case 'swipe':
    case 'aim':
      return game.aim(action?.x, action?.z ?? action?.y);
    case 'move':
      return game.steer(action?.x, action?.z ?? action?.y);
    default:
      return false;
  }
  sync();
  return true;
}

window.__omGame = Object.freeze({
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase: phases[game.phase],
      result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, health: game.health,
      collected: game.collected, target: game.level.quota, combo: game.combo,
      bestCombo: game.bestCombo, time: game.remaining,
    };
  },
  sendAction,
  runSelfTests,
});

renderer = createRenderer(canvas);
for (const [index, level] of LEVELS.entries()) {
  stageSelect.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, index));
}

function format(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function sync() {
  if (wasIndex !== game.index) {
    wasIndex = game.index;
    stageSelect.value = String(wasIndex);
    root.style.setProperty('--accent', PALETTES[game.level.theme].mid);
  }

  if (wasPhase !== game.phase) {
    const isTitle = game.phase === 'title';
    const playing = game.phase === 'playing';
    const paused = game.phase === 'paused';
    const won = game.result === 'win';
    const previous = wasPhase;
    wasPhase = game.phase;
    root.dataset.phase = game.phase;
    element('title').hidden = !isTitle;
    element('hud').hidden = !playing;
    hint.hidden = !playing;
    element('dialog').hidden = isTitle || playing;
    if (!isTitle && !playing) {
      const last = game.index === LEVELS.length - 1;
      element('result-stage').textContent = 'Stage ' + (game.index + 1) + ' · ' + game.level.name;
      element('message').textContent = paused ? 'Paused' : won ? (last ? 'Confluence complete' : 'Stage cleared') : 'Swarm dispersed';
      element('summary').textContent = paused ? 'Your swarm is waiting.'
        : won ? number.format(game.score) + ' points · Best combo ×' + game.bestCombo
        : (game.reason === 'time' ? 'Time ran out.' : 'The swarm lost its stability.') + ' Score ' + number.format(game.score);
      continueButton.textContent = paused ? 'Resume' : won && !last ? 'Next stage' : 'Play again';
      continueButton.dataset.action = paused ? 'resume' : won && !last ? 'next_level' : 'restart';
      continueButton.focus({ preventScroll: true });
    } else if (isTitle && previous) {
      element('play').focus({ preventScroll: true });
    }
  }

  if (game.phase !== 'playing') return;
  format(droplets, game.collected + ' / ' + game.level.quota);
  format(time, String(Math.ceil(game.remaining)).padStart(2, '0') + 's');
  format(score, number.format(game.score));
  droplets.toggleAttribute('data-open', game.gateOpen);
  time.toggleAttribute('data-urgent', game.remaining < 8);
  const stabilityText = game.health + ' stability remaining';
  if (stability.getAttribute('aria-label') !== stabilityText) {
    stability.setAttribute('aria-label', stabilityText);
    pips.forEach((pip, i) => pip.classList.toggle('spent', i >= game.health));
  }
  format(hint, game.gateOpen ? 'Gate open · Guide the swarm into the ring'
    : game.elapsed < 6 ? 'Tap or drag to steer · Arrow keys also work'
    : game.level.patrols.length ? 'Gather droplets · Avoid the charged cells' : 'Gather droplets to open the gate');
}

stageSelect.addEventListener('change', () => {
  game.load(Number(stageSelect.value), 'title');
  sync();
});
element('play').addEventListener('click', () => sendAction('start'));
continueButton.addEventListener('click', () => sendAction(continueButton.dataset.action));
element('stages').addEventListener('click', () => sendAction('title'));
pauseButton.addEventListener('click', () => sendAction('pause'));
soundButton.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  soundButton.setAttribute('aria-pressed', String(muted));
  soundButton.title = muted ? 'Unmute sound' : 'Mute sound';
});

function aimAt(event) {
  const rect = canvas.getBoundingClientRect();
  sendAction({
    type: event.type === 'pointerdown' ? 'tap' : 'swipe',
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    z: (event.clientY - rect.top) * FIELD.height / rect.height,
  });
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointerId !== null || event.button !== 0) return;
  keys.clear();
  audio.unlock();
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  aimAt(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointerId) aimAt(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId === pointerId) aimAt(event);
});
canvas.addEventListener('lostpointercapture', event => {
  if (event.pointerId === pointerId) pointerId = null;
});

function keyboardDirection() {
  let x = 0;
  let z = 0;
  for (const key of keys) {
    x += moves[key][0];
    z += moves[key][1];
  }
  sendAction({ type: 'move', x, z });
}

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (game.phase !== 'playing' || !Object.hasOwn(moves, key) || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  keys.add(key);
  keyboardDirection();
});
window.addEventListener('keyup', event => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (keys.delete(key)) keyboardDirection();
});
document.addEventListener('visibilitychange', () => {
  previousFrame = 0;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousFrame ? Math.min(RULES.maxStep, Math.max(0, (now - previousFrame) / 1000)) : 0;
  previousFrame = now;
  if (game.phase === 'playing') {
    game.update(dt);
    for (const event of game.events) {
      renderer.burst(event, game.level.theme);
      audio.cue(event.type, event.combo);
    }
    game.events.length = 0;
    sync();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

sync();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('liquid-swarm');
