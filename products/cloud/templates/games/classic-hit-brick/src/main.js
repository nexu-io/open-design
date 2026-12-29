import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, RULES, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ArcadeAudio } from './audio.js';

const game = new Game();
const node = id => document.getElementById(id);
const canvas = node('court');
const audio = new ArcadeAudio();
const keys = new Set();
const score = node('score');
const round = node('round');
const lives = node('lives');
const progress = node('progress');
const menu = node('menu');
const dialog = node('dialog');
const serve = node('serve');
const pause = node('pause');
const picker = node('stage-select');
const continueButton = node('continue');
const pad = (value, digits = 2) => String(value).padStart(digits, '0');

let renderer;
let accumulator = 0;
let lastFrame = null;
let visualClock = 0;
let activePointer = null;
let hudSignature = '';
let shownPhase;

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.x, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.index + 1, tick: game.tick, lives: game.lives,
    balls: game.balls.length, bricksRemaining: game.remaining, combo: game.combo,
  };
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  let changed;
  switch (type) {
    case 'move':
    case 'drag':
    case 'move_paddle':
      return game.move(action.normalized === true ? action.x * FIELD.width : action.x);
    case 'left':
    case 'right':
      return game.move(game.target + (type === 'left' ? -42 : 42));
    case 'launch':
    case 'serve':
      changed = game.launch();
      break;
    case 'start':
      changed = game.start();
      break;
    case 'restart':
      changed = game.restart();
      break;
    case 'pause':
      changed = game.pause();
      break;
    case 'resume':
      changed = game.resume();
      break;
    case 'next_level':
      changed = game.nextLevel();
      break;
    case 'select_stage':
      changed = game.select(action.index);
      break;
    case 'title':
      game.load('ready', game.index);
      changed = true;
      break;
    default:
      return false;
  }

  if (changed) {
    if (['start', 'restart', 'next_level', 'select_stage', 'title'].includes(type)) renderer.reset();
    if (type !== 'launch' && type !== 'serve' && type !== 'select_stage') {
      accumulator = 0;
      keys.clear();
      releasePointer();
    }
    if (['start', 'restart', 'resume', 'next_level', 'launch', 'serve'].includes(type)) audio.unlock();
    syncUI();
  }
  return changed;
}

// The bridge is available as soon as this entry module runs.
window.__omGame = { getState, getStats, sendAction, runSelfTests };

renderer = new Renderer(canvas);
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);

for (const [i, level] of LEVELS.entries()) picker.add(new Option(`${pad(i + 1)}. ${level.name}`, i));
for (let i = 0; i < RULES.lives; i += 1) {
  const diamond = document.createElement('i');
  diamond.setAttribute('aria-hidden', 'true');
  lives.append(diamond);
}

function syncUI() {
  const { phase, index } = game;
  const awaitingServe = phase === 'playing' && game.docked && game.serveIn === 0;
  const finalStage = index === LEVELS.length - 1;
  const signature = [phase, index, game.score, game.lives, game.remaining, awaitingServe].join('/');
  if (signature === hudSignature) return;
  hudSignature = signature;

  score.textContent = pad(game.score, 6);
  round.firstChild.nodeValue = pad(index + 1);
  round.lastChild.textContent = ` / ${LEVELS.length}`;
  lives.setAttribute('aria-label', `${game.lives} ${game.lives === 1 ? 'life' : 'lives'}`);
  for (const [i, diamond] of Array.from(lives.children).entries()) diamond.classList.toggle('spent', i >= game.lives);
  const completion = Math.round(100 * (1 - game.remaining / game.total));
  progress.setAttribute('aria-valuenow', completion);
  progress.firstElementChild.style.width = `${completion}%`;

  menu.hidden = phase !== 'ready';
  pause.hidden = phase !== 'playing';
  serve.hidden = !awaitingServe;
  dialog.hidden = phase === 'ready' || phase === 'playing';

  if (phase === 'ready') {
    node('stage-number').textContent = `STAGE ${pad(index + 1)}`;
    node('stage-name').textContent = game.level.name;
    picker.value = index;
    node('previous').disabled = index === 0;
    node('next').disabled = finalStage;
  }

  if (!dialog.hidden) {
    const title = phase === 'paused' ? 'Paused' : phase === 'loss' ? 'Game Over' : finalStage ? 'Run Complete' : 'Stage Clear';
    node('result-stage').textContent = `STAGE ${pad(index + 1)} · ${game.level.name}`;
    node('result-title').textContent = title;
    node('result-copy').hidden = phase === 'paused';
    node('result-copy').textContent = `${game.score.toLocaleString()} points`;
    continueButton.textContent = phase === 'paused' ? 'Resume' : phase === 'win' && !finalStage ? 'Next stage' : 'Play again';
  }

  if (phase !== shownPhase) {
    const hadPhase = shownPhase !== undefined;
    shownPhase = phase;
    const announcement = phase === 'playing' ? `Stage ${index + 1}. ${game.level.name}.` : phase === 'ready' ? '' : node('result-title').textContent;
    node('announcement').textContent = announcement;
    if (hadPhase && !document.hidden) {
      (phase === 'ready' ? node('play') : phase === 'playing' ? canvas : continueButton).focus({ preventScroll: true });
    }
  } else if (!awaitingServe && document.activeElement === serve) {
    canvas.focus({ preventScroll: true });
  }
}

node('play').onclick = () => sendAction('start');
node('previous').onclick = () => sendAction({ type: 'select_stage', index: game.index - 1 });
node('next').onclick = () => sendAction({ type: 'select_stage', index: game.index + 1 });
picker.onchange = () => sendAction({ type: 'select_stage', index: Number(picker.value) });
node('home').onclick = () => sendAction('title');
serve.onclick = () => {
  sendAction('launch');
  canvas.focus({ preventScroll: true });
};
pause.onclick = () => sendAction('pause');
continueButton.onclick = () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
};
node('audio').onclick = event => {
  audio.setMuted(!audio.muted);
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  event.currentTarget.setAttribute('aria-pressed', audio.muted);
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
};

const direction = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
window.addEventListener('keydown', event => {
  const { code, repeat, target } = event;
  if (code === 'Escape' && !repeat) {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (target instanceof HTMLSelectElement || event.altKey || event.ctrlKey || event.metaKey) return;
  if (Object.hasOwn(direction, code) && game.phase === 'playing') {
    event.preventDefault();
    keys.add(code);
  }
  if (code === 'Space' && !repeat && !(target instanceof HTMLButtonElement)) {
    if (sendAction(game.phase === 'ready' ? 'start' : 'launch')) event.preventDefault();
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => {
  keys.clear();
  releasePointer();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = null;
});

function trackPointer(event) {
  const rect = canvas.getBoundingClientRect();
  game.move((event.clientX - rect.left) * FIELD.width / rect.width);
}

function releasePointer() {
  const id = activePointer;
  activePointer = null;
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || activePointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  activePointer = event.pointerId;
  canvas.setPointerCapture(activePointer);
  trackPointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === activePointer) trackPointer(event);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId === activePointer) releasePointer();
  });
}

function frame(now) {
  const dt = lastFrame === null ? 0 : clamp((now - lastFrame) / 1000, 0, RULES.maxFrame);
  lastFrame = now;
  visualClock += dt;
  if (game.phase === 'playing') {
    const keyboard = Number(keys.has('ArrowRight') || keys.has('KeyD')) - Number(keys.has('ArrowLeft') || keys.has('KeyA'));
    if (keyboard) game.move(game.target + keyboard * RULES.keyboardSpeed * dt);
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      game.step(RULES.step);
      accumulator -= RULES.step;
    }
  } else {
    accumulator = 0;
  }

  if (game.events.length) {
    renderer.consume(game.events);
    for (const event of game.events) audio.play(event);
    game.events.length = 0;
  }
  syncUI();
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, visualClock);
  requestAnimationFrame(frame);
}

syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('classic-hit-brick');
