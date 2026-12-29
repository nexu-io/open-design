import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD as F, FRUIT, LEVELS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { OrchardAudio } from './audio.js';

const game = new Game();
const bridgePhases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const phase = bridgePhases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: F.launchX, z: F.launchY } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({ ...game.getStats(), best }),
  sendAction,
  runSelfTests,
};

const find = id => document.getElementById(id);
const canvas = find('playfield');
const picker = find('stage-picker');
const swap = find('swap');
const preview = document.createElement('canvas');
preview.width = preview.height = 96;
swap.querySelector('.swap-art').append(preview);

const renderer = new Renderer(canvas, preview);
const audio = new OrchardAudio();
const STORAGE_SLOT = 'fruit-bubble-pop.best';
let best = readBest();
let pointer = null;
let lastFrame = null;
let resultDelay = 0;
let displayedPhase = null;
let goToCanvas = false;

for (const [index, level] of LEVELS.entries()) {
  picker.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, String(index + 1)));
}
const pips = find('pressure-pips');
pips.setAttribute('role', 'img');
for (let i = 0; i < Math.max(...LEVELS.map(level => level.misses)); i += 1) {
  const pip = document.createElement('span');
  pip.setAttribute('aria-hidden', 'true');
  pips.append(pip);
}

function readBest() {
  try {
    const number = Number(sdkStorage.getItem(STORAGE_SLOT));
    return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
  } catch { return 0; }
}

function updateBest() {
  if (game.score <= best) return;
  best = game.score;
  try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch { /* Storage is optional. */ }
}

function show(id, visible) {
  find(id).hidden = !visible;
}

function label(id, value) {
  const node = find(id);
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function points(value) {
  return value.toLocaleString('en-US');
}

function syncAudio() {
  const button = find('audio');
  const title = audio.muted ? 'Unmute sound' : 'Mute sound';
  button.setAttribute('aria-label', title);
  button.title = title;
  show('sound-waves', !audio.muted);
  show('sound-off', audio.muted);
}

function announce(message) {
  label('announcement', message);
}

function syncInterface() {
  const { phase, level, rules, score, dropped, misses } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const ended = won || phase === 'gameover';
  const resultVisible = ended && resultDelay <= 0;
  const modal = paused || resultVisible;
  show('title-screen', title);
  show('hud', !title);
  show('dock', playing);
  show('swap', playing);
  show('overlay', modal);
  canvas.tabIndex = playing ? 0 : -1;
  picker.value = String(level + 1);

  if (!title) {
    label('score', points(score));
    label('best', points(best));
    label('stage-number', 'Stage ' + String(level + 1).padStart(2, '0'));
    label('stage-name', rules.name);
  }

  if (playing) {
    const remaining = rules.misses - misses;
    for (const [i, pip] of [...pips.children].entries()) {
      pip.hidden = i >= rules.misses;
      pip.classList.toggle('spent', i >= remaining);
    }
    pips.setAttribute('aria-label', remaining + ' misses until the canopy drops');
    renderer.drawPreview(game.next);
    swap.disabled = Boolean(game.flight || game.swapped || game.current === game.next);
    swap.setAttribute('aria-label', 'Swap with ' + FRUIT[game.next].name);
  }

  if (modal) {
    const lastStage = level === LEVELS.length - 1;
    const kicker = 'Stage ' + String(level + 1).padStart(2, '0') + ' · ' + rules.name;
    label('overlay-kicker', kicker);
    label('overlay-title', paused ? 'On a break' : won ? (lastStage ? 'Orchard cleared!' : 'Freshly squeezed!') : 'Out of room');
    label('overlay-description', paused ? 'Your shot will be here when you’re ready.'
      : won ? 'Every bubble cleared.' : 'The fruit reached the danger line.');
    label('continue', paused ? 'Resume' : won ? (lastStage ? 'Stage select' : 'Next stage') : 'Try again');
    show('result-score', !paused);
    show('retry', paused || (won && !lastStage));
    show('stages', !won || !lastStage);
    label('final-score', points(score));
    label('final-drops', points(dropped));
  }

  const shown = modal ? phase : title ? 'title' : 'field';
  if (shown !== displayedPhase) {
    if (modal) find('overlay-title').focus({ preventScroll: true });
    if (title && displayedPhase) find('play').focus({ preventScroll: true });
    displayedPhase = shown;
  }
  if (playing && goToCanvas) {
    canvas.focus({ preventScroll: true });
    goToCanvas = false;
  }
}

function flushEvents() {
  if (game.events.length === 0) return;
  for (const event of game.events.splice(0)) {
    if (event.type === 'start') resultDelay = 0;
    if (event.type === 'victory' || event.type === 'gameover') resultDelay = .64;
    if (event.type === 'clear') {
      announce('Scored ' + points(event.points) + ' points. ' + event.popped.length + ' popped, ' + event.dropped.length + ' dropped.');
    }
    if (event.type === 'pressure') announce('Canopy dropped.');
    renderer.event(event);
    audio.play(event);
  }
  updateBest();
  syncInterface();
}

function cancelPointer() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  game.aiming = false;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const stage = action?.level ?? action?.stage;
  const angle = action?.angle;
  let accepted;
  switch (type) {
    case 'start': accepted = game.start(stage === undefined ? game.level : stage - 1); break;
    case 'restart': accepted = game.start(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.nextLevel(); break;
    case 'select_level': accepted = game.select(stage - 1); break;
    case 'title': accepted = game.showTitle(); break;
    case 'aim': return game.aimAt(angle);
    case 'shoot': case 'fire': accepted = game.shoot(angle); break;
    case 'swap': accepted = game.swap(); break;
    default: return false;
  }
  if (!accepted) return false;
  if (type !== 'swap') cancelPointer();
  if (type === 'title') renderer.reset();
  if (type === 'start' || type === 'restart' || type === 'resume' || type === 'next_level') goToCanvas = true;
  if (game.events.length) flushEvents();
  else syncInterface();
  return true;
}

function fromUI(type) {
  audio.unlock();
  sendAction(type);
}

picker.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(picker.value) }));
find('play').addEventListener('click', () => fromUI('start'));
find('pause').addEventListener('click', () => fromUI('pause'));
find('audio').addEventListener('click', () => { audio.toggle(); syncAudio(); });
find('retry').addEventListener('click', () => fromUI('restart'));
find('stages').addEventListener('click', () => fromUI('title'));
find('continue').addEventListener('click', () => {
  if (game.phase === 'paused') fromUI('resume');
  else if (game.phase === 'victory') fromUI(game.level === LEVELS.length - 1 ? 'title' : 'next_level');
  else fromUI('restart');
});
swap.addEventListener('click', () => {
  fromUI('swap');
  canvas.focus({ preventScroll: true });
});

function pointerAngle(event) {
  const { x, y } = renderer.point(event.clientX, event.clientY);
  return y < F.launchY - 12 ? Math.atan2(x - F.launchX, F.launchY - y) : null;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || game.flight || pointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  const angle = pointerAngle(event);
  if (angle !== null) game.aimAt(angle);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const angle = pointerAngle(event);
  if (angle === null) game.aiming = false;
  else game.aimAt(angle);
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  const angle = pointerAngle(event);
  cancelPointer();
  if (angle !== null) sendAction({ type: 'shoot', angle });
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === pointer) cancelPointer();
  });
}

document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) fromUI(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || document.activeElement !== canvas) return;
  switch (event.code) {
    case 'ArrowLeft': case 'ArrowRight':
      event.preventDefault();
      game.aimAt(game.aim + (event.code === 'ArrowLeft' ? -.048 : .048));
      break;
    case 'Space':
      event.preventDefault();
      if (!event.repeat) fromUI('shoot');
      break;
    case 'KeyX':
      if (!event.repeat) fromUI('swap');
      break;
  }
});

document.addEventListener('visibilitychange', () => {
  lastFrame = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(time) {
  const dt = lastFrame === null ? 0 : Math.min(.035, Math.max(0, (time - lastFrame) / 1000));
  lastFrame = time;
  game.update(dt);
  flushEvents();
  if (resultDelay > 0) {
    resultDelay = Math.max(0, resultDelay - dt);
    if (!resultDelay) syncInterface();
  }
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
syncAudio();
syncInterface();
renderer.render(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('fruit-bubble-pop');
