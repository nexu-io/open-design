import { bootstrapGameSdk } from './sdk.js';
import { FIELD as F, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BubbleAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('game');
const menu = byId('menu');
const menuTitle = byId('menu-title');
const message = byId('message');
const picker = byId('picker');
const primary = byId('primary');
const secondary = byId('secondary');
const instructions = byId('instructions');
const hud = document.querySelector('.hud');
const stageValue = byId('stage');
const scoreValue = byId('score');
const pressureValue = byId('pressure');
const soundButton = byId('sound');
const swapButton = byId('swap');
const pauseButton = byId('pause');
const announcement = byId('announcement');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new BubbleAudio();
const held = new Set();
let pointer = null;
let time = null;
let revealIn = 0;
let primaryAction = 'start';

canvas.tabIndex = -1;

const stageButtons = STAGES.map((stage, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = String(index + 1).padStart(2, '0');
  button.setAttribute('aria-label', 'Stage ' + (index + 1) + ', ' + stage.name);
  button.addEventListener('click', () => load(index, 'ready', 0, false));
  byId('stages').append(button);
  return button;
});

function clearInput() {
  held.clear();
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
}

function load(index, phase = 'playing', score = 0, focus = true) {
  game.load(index, phase, score);
  renderer.reset();
  revealIn = 0;
  clearInput();
  syncScreen(focus);
}

function setStat(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function syncStats() {
  setStat(stageValue, String(game.index + 1).padStart(2, '0'));
  setStat(scoreValue, game.score.toLocaleString('en-US'));
  setStat(pressureValue, game.misses);
  pressureValue.dataset.low = String(game.misses <= 2);
  swapButton.disabled = Boolean(game.projectile) || game.current === game.next;
}

function syncScreen(focus = false) {
  const { phase, index, score } = game;
  const playing = phase === 'playing';
  const ready = phase === 'ready';
  const paused = phase === 'paused';
  const won = phase === 'win';
  const final = index === STAGES.length - 1;
  const showResult = revealIn <= 0;
  hud.hidden = ready;
  swapButton.hidden = !playing;
  pauseButton.hidden = !playing;
  menu.hidden = playing || !showResult;
  picker.hidden = !ready;
  secondary.hidden = ready || playing;
  instructions.hidden = !ready;
  syncStats();

  if (playing) {
    if (focus) canvas.focus({ preventScroll: true });
    return;
  }

  if (ready) {
    menuTitle.replaceChildren(...['Retro Bubble', 'Cannon'].map(text => {
      const line = document.createElement('span');
      line.textContent = text;
      return line;
    }));
    message.textContent = 'Match three before the rack drops.';
    primaryAction = 'start';
    primary.textContent = 'Play';
    for (const [i, button] of stageButtons.entries()) button.setAttribute('aria-pressed', String(i === index));
    byId('stage-name').textContent = STAGES[index].name;
  } else {
    menuTitle.textContent = paused ? 'Paused' : won ? final ? 'Reef cleared!' : 'Stage cleared!' : 'Rack reached the line';
    message.textContent = paused
      ? STAGES[index].name
      : 'Stage ' + (index + 1) + ' · ' + score.toLocaleString('en-US') + ' points';
    primaryAction = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
    primary.textContent = paused ? 'Resume' : won && !final ? 'Next stage' : 'Play again';
  }
  if (focus && showResult) primary.focus({ preventScroll: true });
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  switch (type) {
    case 'start':
      if (game.phase !== 'ready') return false;
      load(game.index);
      return true;
    case 'restart':
      load(game.index);
      return true;
    case 'select_level':
      if (game.phase !== 'ready' || !Number.isInteger(input.level) || input.level < 1 || input.level > STAGES.length) return false;
      load(input.level - 1, 'ready', 0, false);
      return true;
    case 'next_level':
      if (game.phase !== 'win' || game.index >= STAGES.length - 1) return false;
      load(game.index + 1, 'playing', game.score);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      clearInput();
      syncScreen(true);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncScreen(true);
      return true;
    case 'aim':
      if (game.phase !== 'playing') return false;
      if (Number.isFinite(input.angle)) game.setAngle(input.angle);
      else if (Number.isFinite(input.x) && Number.isFinite(input.y)) game.aimAt(input.x, input.y);
      else return false;
      return true;
    case 'left':
    case 'right':
      if (game.phase !== 'playing') return false;
      game.setAngle(game.angle + (type === 'left' ? -.12 : .12));
      return true;
    case 'fire':
    case 'shoot':
      if (input.x !== undefined && input.y !== undefined) game.aimAt(input.x, input.y);
      return game.fire();
    case 'swap':
      return game.swap();
    default:
      return false;
  }
}

window.__omGame = Object.freeze({
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: F.cannonX, z: F.cannonY } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, tick: game.tick, shots: game.shots,
    popped: game.popped, dropped: game.dropped, combo: game.combo,
    missesLeft: game.misses, bubbles: game.board.size, lowerings: game.lowerings,
    angle: game.angle, inFlight: Number(Boolean(game.projectile)),
  }),
  sendAction,
  runSelfTests,
});

primary.addEventListener('click', () => {
  audio.unlock();
  sendAction(primaryAction);
});
secondary.addEventListener('click', () => load(game.index, 'ready'));
soundButton.addEventListener('click', () => {
  audio.toggle();
  soundButton.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  soundButton.setAttribute('aria-pressed', String(audio.enabled));
});
pauseButton.addEventListener('click', () => sendAction('pause'));
swapButton.addEventListener('click', () => {
  audio.unlock();
  sendAction('swap');
  canvas.focus({ preventScroll: true });
});

window.addEventListener('keydown', event => {
  const code = event.code;
  if (code === 'Escape' || code === 'KeyP') {
    if (event.repeat) return;
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || event.metaKey || event.ctrlKey || event.altKey) return;
  if (code === 'ArrowLeft' || code === 'ArrowRight') {
    event.preventDefault();
    held.add(code);
  } else if (!event.repeat && ((code === 'Space' && !(event.target instanceof HTMLButtonElement)) || code === 'ArrowUp')) {
    event.preventDefault();
    audio.unlock();
    sendAction('fire');
  } else if (code === 'KeyX' && !event.repeat) {
    audio.unlock();
    sendAction('swap');
  }
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  time = null;
  if (document.hidden) sendAction('pause');
});

function aimAtPointer(event) {
  const rect = canvas.getBoundingClientRect();
  game.aimAt((event.clientX - rect.left) * F.width / rect.width, (event.clientY - rect.top) * F.height / rect.height);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || pointer !== null) return;
  const bounds = canvas.getBoundingClientRect();
  if (event.clientX > bounds.right - 104 && event.clientY < bounds.top + 48) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  canvas.focus({ preventScroll: true });
  aimAtPointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer || (pointer === null && event.pointerType === 'mouse')) aimAtPointer(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  aimAtPointer(event);
  pointer = null;
  sendAction('fire');
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointer === event.pointerId) pointer = null;
});

new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game);
}).observe(canvas);
renderer.resize();
syncScreen();

function frame(now) {
  const dt = time === null ? 0 : Math.min(.034, Math.max(0, (now - time) / 1000));
  time = now;
  const wasPlaying = game.phase === 'playing';
  if (wasPlaying) {
    const turn = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    game.advance(dt, turn);
  }
  for (const event of game.takeEvents()) {
    renderer.effect(event);
    audio.play(event);
    if (event.type === 'lower') announcement.textContent = 'Rack lowered.';
  }
  if (wasPlaying && game.phase !== 'playing') {
    revealIn = .49;
    clearInput();
    syncScreen();
  }
  if (revealIn > 0) {
    revealIn = Math.max(0, revealIn - dt);
    if (revealIn === 0) syncScreen(true);
  }
  if (game.phase !== 'paused') renderer.animate(dt);
  if (wasPlaying) syncStats();
  renderer.draw(game);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('bubble-key-shooter');
