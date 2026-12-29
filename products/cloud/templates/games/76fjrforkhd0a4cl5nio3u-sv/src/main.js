import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PHYSICS as P } from './config.js';
import { createGame, clamp, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('course');
const shell = $('game');
const renderer = createRenderer(canvas);
const audio = createAudio();
const STORAGE_SLOT = 'golfing.v2.best';
const SOUND_SLOT = 'golfing.v2.muted';

function readPreference(slot) {
  try { return sdkStorage.getItem(slot); } catch { return null; }
}

function writePreference(slot, value) {
  try { sdkStorage.setItem(slot, String(value)); } catch { /* The game can run without storage. */ }
}

let muted = readPreference(SOUND_SLOT) === 'true';
let drag = null;
let keyboard = null;
let overlayAction;
let displayedPhase;
let displayedHole;
const storedBest = Number(readPreference(STORAGE_SLOT));
let savedBest = Number.isSafeInteger(storedBest) && storedBest > 0 ? storedBest : 0;
const game = createGame({
  best: savedBest,
  onEvent(type, data) {
    renderer.event(type, data);
    audio.play(type, data);
    if (type === 'cup' && state.best > savedBest) {
      savedBest = state.best;
      writePreference(STORAGE_SLOT, savedBest);
    }
  },
});
const { state } = game;

function clearInput() {
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  drag = keyboard = null;
}

function setText(id, value) {
  const node = $(id);
  if (node.textContent !== String(value)) node.textContent = value;
}

function statsList(entries) {
  $('cardStats').replaceChildren(...entries.map(([label, value]) => {
    const cell = document.createElement('div');
    const name = document.createElement('dt'), number = document.createElement('dd');
    name.textContent = label;
    number.textContent = value;
    cell.append(name, number);
    return cell;
  }));
}

function syncPanels() {
  const previous = displayedPhase;
  const { phase, hole } = state;
  const open = phase === 'victory' || phase === 'gameover' || phase === 'paused';
  $('title').hidden = phase !== 'title';
  $('hud').hidden = phase === 'title';
  $('controls').hidden = phase === 'title';
  $('controls').inert = open;
  $('overlay').hidden = !open;

  if (displayedHole !== hole) {
    displayedHole = hole;
    setText('holeNumber', 'HOLE ' + String(state.rotation * LEVELS.length + state.index + 1).padStart(2, '0'));
    setText('holeName', hole.name);
    setText('par', hole.par);
  }
  if (previous === phase) return;
  displayedPhase = phase;
  if (!open) {
    if (previous && phase === 'title') $('play').focus({ preventScroll: true });
    if (phase === 'playing') canvas.focus({ preventScroll: true });
    return;
  }

  $('cardSecondary').hidden = phase !== 'paused';
  const timedOut = state.reason === 'time';
  const paused = phase === 'paused';
  if (paused) {
    setText('cardLabel', 'ROUND PAUSED');
    setText('cardTitle', 'Take a breather');
    setText('cardText', hole.name + ' · Par ' + hole.par);
    overlayAction = 'resume';
  } else if (phase === 'victory') {
    setText('cardLabel', state.finished ? 'COURSE COMPLETE' : 'HOLE COMPLETE');
    setText('cardTitle', state.message);
    const relative = state.strokes - hole.par;
    setText('cardText', hole.name + ' · ' + (relative === 0 ? 'Even par' : (relative > 0 ? '+' : '') + relative + ' to par'));
    overlayAction = state.finished ? 'restart' : 'next_level';
  } else {
    setText('cardLabel', 'END OF RUN');
    setText('cardTitle', timedOut ? 'Time’s up' : 'Stroke limit');
    setText('cardText', timedOut ? 'The hole clock ran out.' : 'You used all ' + (hole.par + P.strokeAllowance) + ' strokes for this hole.');
    overlayAction = 'restart';
  }
  setText('cardPrimary', { resume: 'Resume', restart: 'Play Again', next_level: 'Next Hole' }[overlayAction]);
  statsList(paused ? [['Strokes', state.strokes], ['Total', state.total], ['Cleared', state.completed]] :
    [['Strokes', state.strokes], ['Total', state.total], ['Cleared', state.completed], ['Score', state.score]]);
  $('cardPrimary').focus({ preventScroll: true });
}

function currentAim() {
  if (state.phase !== 'playing' || state.moving) return null;
  if (drag) return drag.aim;
  if (keyboard) return { x: Math.cos(keyboard.angle) * keyboard.pull, y: Math.sin(keyboard.angle) * keyboard.pull };
  return null;
}

function syncHud(aim) {
  if (state.phase === 'title') return;
  setText('strokes', state.strokes);
  setText('total', state.total);
  setText('cleared', state.completed);
  setText('best', state.best);
  const power = aim ? Math.round(clamp(Math.hypot(aim.x, aim.y) / P.pull, 0, 1) * 100) : 0;
  if ($('power').getAttribute('aria-valuenow') !== String(power)) {
    $('power').setAttribute('aria-valuenow', String(power));
    $('powerFill').style.width = power + '%';
  }
  const hint = state.message || (state.time < 12 ? Math.ceil(state.time) + ' seconds left' :
    state.moving ? 'Ball rolling…' : aim ? (keyboard ? 'Space to putt' : 'Release to putt') : 'Drag back from the ball to putt');
  setText('hint', hint);
}

function sendAction(action) {
  const command = typeof action === 'string' ? action : action?.type ?? action?.action;
  let accepted;
  switch (command) {
    case 'start':
      accepted = state.phase === 'title' && game.start(action?.level == null ? Number($('stage').value) : Number(action.level) - 1, action?.mode ?? $('mode').value);
      break;
    case 'restart': accepted = game.start(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.next(); break;
    case 'menu':
      $('stage').value = state.startIndex;
      accepted = game.home();
      renderer.clearEffects();
      break;
    case 'shoot':
    case 'putt': {
      const aim = currentAim();
      const hasVector = action?.dx != null || action?.dy != null || action?.x != null || action?.y != null;
      accepted = game.shoot(hasVector ? Number(action.dx ?? action.x) : (aim?.x ?? 0),
        hasVector ? Number(action.dy ?? action.y) : (aim?.y ?? -58));
      break;
    }
    default: return false;
  }
  if (accepted) {
    clearInput();
    syncPanels();
    syncHud(null);
  }
  return Boolean(accepted);
}

const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const playerId = 'player-1';
window.__omGame = {
  getState() {
    const phase = phases[state.phase];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: state.ball.x, z: state.ball.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.index + 1, tick: state.tick, strokes: state.strokes,
      totalStrokes: state.total, holesCompleted: state.completed, bestStreak: state.best,
      par: state.hole.par, timeRemaining: Math.ceil(state.time), rotation: state.rotation,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  const option = new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, index);
  $('stage').add(option);
}
$('stage').addEventListener('change', () => game.preview(Number($('stage').value)));
function interact(action) {
  audio.unlock();
  sendAction(action);
}
$('play').addEventListener('click', () => interact('start'));
$('pause').addEventListener('click', () => interact('pause'));
$('cardPrimary').addEventListener('click', () => interact(overlayAction));
$('cardSecondary').addEventListener('click', () => interact('restart'));
$('menu').addEventListener('click', () => interact('menu'));

function syncSound() {
  audio.setMuted(muted);
  $('sound').setAttribute('aria-pressed', String(muted));
  const label = muted ? 'Unmute sound' : 'Mute sound';
  $('sound').setAttribute('aria-label', label);
  $('sound').title = label;
}

$('sound').addEventListener('click', () => {
  audio.unlock();
  muted = !muted;
  syncSound();
  writePreference(SOUND_SLOT, muted);
});
syncSound();

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || state.phase !== 'playing' || state.moving || drag) return;
  const point = renderer.toField(event.clientX, event.clientY);
  if (Math.hypot(point.x - state.ball.x, point.y - state.ball.y) > 32) return;
  audio.unlock();
  keyboard = null;
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, point, aim: { x: 0, y: 0 } };
});

function updateDrag(event) {
  const point = renderer.toField(event.clientX, event.clientY);
  drag.aim = { x: drag.point.x - point.x, y: drag.point.y - point.y };
}

canvas.addEventListener('pointermove', (event) => {
  if (drag?.id === event.pointerId) updateDrag(event);
});
canvas.addEventListener('pointerup', (event) => {
  if (drag?.id !== event.pointerId) return;
  updateDrag(event);
  const { aim } = drag;
  clearInput();
  interact({ type: 'shoot', dx: aim.x, dy: aim.y });
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, (event) => {
    if (drag?.id === event.pointerId) drag = null;
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !$('overlay').hidden) {
    const buttons = [$('cardPrimary'), $('cardSecondary'), $('menu')].filter((button) => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    const next = index < 0 ? (event.shiftKey ? buttons.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();
    return;
  }
  if (event.key === 'Escape' && ['playing', 'paused'].includes(state.phase)) {
    event.preventDefault();
    interact(state.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (state.phase !== 'playing' || state.moving || drag || event.target.closest('select, button, input')) return;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(event.code)) return;
  event.preventDefault();
  keyboard ??= { angle: Math.atan2(state.hole.cup.y - state.ball.y, state.hole.cup.x - state.ball.x), pull: 58 };
  if (event.code === 'Space') interact('shoot');
  if (event.code === 'ArrowLeft') keyboard.angle -= .09;
  if (event.code === 'ArrowRight') keyboard.angle += .09;
  if (event.code === 'ArrowUp') keyboard.pull = Math.min(P.pull, keyboard.pull + 5);
  if (event.code === 'ArrowDown') keyboard.pull = Math.max(P.minPull, keyboard.pull - 5);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});
function resize() {
  clearInput();
  renderer.resize(shell);
}
window.addEventListener('resize', resize);
resize();

const ready = () => { $('loading').hidden = true; };
const loadingTimeout = setTimeout(ready, 1600);
function finishLoading() {
  clearTimeout(loadingTimeout);
  ready();
}
renderer.sky.addEventListener('load', finishLoading, { once: true });
renderer.sky.addEventListener('error', finishLoading, { once: true });
renderer.sky.src = new URL('../assets/bg.jpg', import.meta.url);

let previousTime = null;
function frame(time) {
  const dt = previousTime === null ? 0 : clamp((time - previousTime) / 1000, 0, .05);
  previousTime = time;
  game.update(dt);
  syncPanels();
  const aim = currentAim();
  syncHud(aim);
  renderer.render(state, aim, dt);
  requestAnimationFrame(frame);
}
syncPanels();
requestAnimationFrame(frame);
bootstrapGameSdk('76fjrforkhd0a4cl5nio3u-sv');
