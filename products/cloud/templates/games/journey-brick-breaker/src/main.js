import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { Audio } from './audio.js';

const find = id => document.getElementById(id);
const setText = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};
const field = find('field');
const game = new Game();
const renderer = new Renderer(field);
const audio = new Audio();
const select = find('stage-select');
const sound = find('sound');
const pause = find('pause');
const overlay = find('overlay');
const proceed = find('continue');
const playerId = 'player-1';
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const byPhase = {
  paused: { label: 'Pilgrimage paused', title: 'Rest a while', detail: 'Your cloud will be here when you return.', button: 'Resume', action: 'resume' },
  gameover: { label: 'Out of orbs', title: 'Clouds disperse', button: 'Try Again', action: 'restart' },
};
const digits = (number, width = 2) => String(number).padStart(width, '0');
const held = { left: false, right: false };
let pointer = null;
let previousPhase = '';
let previousFrame;
let accumulator = 0;

for (const [index, level] of LEVELS.entries()) {
  select.add(new Option(digits(index + 1) + '  ·  ' + level.name, index));
}
const status = find('message');
const score = find('score');
const stage = find('stage');
const lives = find('lives');
const pips = Array.from(lives.children);
const power = find('power');
const title = find('title-screen');
const hud = find('hud');
const overlayLabel = find('overlay-label');
const overlayTitle = find('overlay-title');
const overlayDetail = find('overlay-detail');
const fieldMessage = find('field-message');
const fieldHint = find('field-hint');

function dialogContent() {
  if (game.phase !== 'victory') return byPhase[game.phase];
  const final = game.level === LEVELS.length - 1;
  return {
    label: final ? 'Pilgrimage complete' : 'Formation shattered',
    title: final ? 'Western Heaven' : 'Stage Clear',
    button: final ? 'Stage Select' : 'Next Stage',
    action: final ? 'title' : 'next_level',
  };
}

function syncUI() {
  const playing = game.phase === 'playing';
  const ready = game.phase === 'title';
  if (game.phase !== previousPhase) {
    title.hidden = !ready;
    hud.hidden = ready;
    pause.hidden = !playing;
    overlay.hidden = ready || playing;
    const dialog = dialogContent();
    if (dialog) {
      overlayLabel.textContent = dialog.label;
      overlayTitle.textContent = dialog.title;
      overlayDetail.textContent = dialog.detail ?? ('Score ' + game.score.toLocaleString() + '  ·  Best combo ×' + game.bestCombo);
      proceed.textContent = dialog.button;
      find('stages').hidden = dialog.action === 'title';
      proceed.focus({ preventScroll: true });
    } else if (previousPhase) {
      (ready ? find('play') : field).focus({ preventScroll: true });
    }
    previousPhase = game.phase;
  }
  if (ready) return;
  setText(score, digits(game.score, 6));
  setText(stage, digits(game.level + 1));
  const livesLabel = game.lives + (game.lives === 1 ? ' life' : ' lives');
  if (lives.getAttribute('aria-label') !== livesLabel) {
    lives.setAttribute('aria-label', livesLabel);
    pips.forEach((pip, index) => pip.toggleAttribute('data-empty', index >= game.lives));
  }
  const serving = playing && !game.balls[0]?.served;
  status.hidden = !serving;
  if (serving) {
    setText(fieldMessage, game.lives === RULES.lives ? LEVELS[game.level].name : 'Ready again?');
    setText(fieldHint, 'Tap the field or press Space to launch');
  }
  const active = [
    game.cloudTime > 0 ? 'Cloud ' + Math.ceil(game.cloudTime) + 's' : '',
    game.ward ? 'Jade Ward' : '',
    game.balls.length > 1 ? game.balls.length + ' orbs' : '',
  ].filter(Boolean);
  power.hidden = !playing || active.length === 0;
  if (!power.hidden) setText(power, active.join('  ·  '));
}

function dispatch(action, value) {
  const input = typeof action === 'object' && action ? action : { type: action, value };
  let type = input.type ?? input.action;
  if (type === 'serve' || type === 'fire') type = 'launch';
  let payload = input.value;
  if (type === 'start') payload = Number(input.level ?? input.stage ?? payload ?? (game.phase === 'title' ? Number(select.value) + 1 : game.level + 1)) - 1;
  if (type === 'move' || type === 'move_to') {
    type = 'move';
    payload = input.x ?? payload;
  }
  const wasLevel = game.level;
  const wasPhase = game.phase;
  if (!game.action(type, payload)) return false;
  if (type === 'start' || type === 'restart' || game.level !== wasLevel || type === 'title') {
    renderer.resetEffects();
    select.value = String(game.level);
    if (type !== 'title') audio.play({ type: 'start' });
  }
  if (game.phase !== wasPhase) {
    accumulator = 0;
    held.left = held.right = false;
    pointer = null;
  }
  syncUI();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: game.x, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, lives: game.lives, tick: game.tick,
      combo: game.combo, bestCombo: game.bestCombo, bricks: game.bricks.filter(brick => brick.hp > 0).length,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

find('previous').addEventListener('click', () => {
  select.selectedIndex = (select.selectedIndex + LEVELS.length - 1) % LEVELS.length;
});
find('next').addEventListener('click', () => {
  select.selectedIndex = (select.selectedIndex + 1) % LEVELS.length;
});
find('play').addEventListener('click', () => {
  audio.unlock();
  dispatch('start', Number(select.value) + 1);
});
pause.addEventListener('click', () => dispatch('pause'));
proceed.addEventListener('click', () => {
  audio.unlock();
  dispatch(dialogContent()?.action);
});
find('stages').addEventListener('click', () => dispatch('title'));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

function aimAtPointer(event) {
  const bounds = field.getBoundingClientRect();
  game.aim((event.clientX - bounds.left) / bounds.width * FIELD.width);
}

field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  field.setPointerCapture(pointer);
  aimAtPointer(event);
});
field.addEventListener('pointermove', event => {
  if (game.phase === 'playing' && (event.pointerId === pointer || (pointer === null && event.pointerType === 'mouse'))) aimAtPointer(event);
});
field.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  aimAtPointer(event);
  pointer = null;
  game.launch();
});
field.addEventListener('lostpointercapture', event => {
  if (pointer === event.pointerId) pointer = null;
});

const movement = new Map([['ArrowLeft', 'left'], ['KeyA', 'left'], ['ArrowRight', 'right'], ['KeyD', 'right']]);
window.addEventListener('keydown', event => {
  const direction = movement.get(event.code);
  if (direction && game.phase === 'playing') {
    event.preventDefault();
    held[direction] = true;
  } else if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) {
    if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') dispatch('resume');
  } else if (event.code === 'Space' && game.phase === 'playing' && !event.target.closest?.('button, select')) {
    event.preventDefault();
    audio.unlock();
    game.launch();
  }
});
window.addEventListener('keyup', event => {
  const direction = movement.get(event.code);
  if (direction) held[direction] = false;
});
window.addEventListener('blur', () => {
  held.left = held.right = false;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
  previousFrame = undefined;
});
new ResizeObserver(() => renderer.resize()).observe(field);

function frame(timestamp) {
  const dt = Math.min(.05, Math.max(0, (timestamp - (previousFrame ?? timestamp)) / 1000));
  previousFrame = timestamp;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      const direction = Number(held.right) - Number(held.left);
      if (direction) game.aim(game.target + direction * RULES.paddleSpeed * RULES.step);
      game.step(RULES.step);
      accumulator -= RULES.step;
    }
  }
  for (const event of game.events) {
    renderer.react(event);
    audio.play(event);
  }
  game.events.length = 0;
  renderer.draw(game, dt);
  syncUI();
  requestAnimationFrame(frame);
}

syncUI();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('journey-brick-breaker');
