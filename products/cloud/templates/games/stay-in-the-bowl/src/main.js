import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PHYSICS, PIECES, stageNumber } from './config.js';
import { BowlGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BowlAudio } from './audio.js';

const game = new BowlGame();
let fps = 0;

// The host can call this bridge as soon as the entry module executes.
window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.aimX, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    tick: game.tick, score: game.score, level: game.level + 1, caught: game.caught,
    dropped: game.dropped, remaining: game.stage.order.length - game.caught,
    combo: game.combo, timeLeft: game.time, entities: game.pieces.length, fps,
  }),
  sendAction,
  runSelfTests,
};

const element = (id) => document.getElementById(id);
const canvas = element('board');
const renderer = new Renderer(canvas);
const audio = new BowlAudio();
const ui = {
  title: element('title-screen'), play: element('play-screen'), stage: element('stage'),
  start: element('start'), sound: element('sound'), pause: element('pause'),
  index: element('stage-index'), name: element('stage-name'), score: element('score'),
  label: element('timer-label'), time: element('seconds'), bar: element('time-bar'),
  caught: element('count'), hint: element('hint'), queue: element('queue'),
  veil: element('veil'), dialog: element('dialog'), kicker: element('dialog-kicker'),
  heading: element('dialog-title'), copy: element('dialog-copy'), primary: element('primary-action'),
  replay: element('replay'), stages: element('stages'),
};

for (const [index, stage] of LEVELS.entries()) {
  ui.stage.add(new Option(`${stageNumber(index)} · ${stage.name}`, index));
}

let pointer = null;
let primaryAction = 'resume';
let queueMarkers = [];
let accumulator = 0;
let lastFrame = null;
let sceneTime = 0;
let clockSecond = 0;
const held = new Set();
const movement = new Map([['ArrowLeft', -1], ['KeyA', -1], ['ArrowRight', 1], ['KeyD', 1]]);

function resize() {
  renderer.resize();
  document.documentElement.style.setProperty('--scene-scale', renderer.scale);
}

function syncedText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function updateHud() {
  if (game.phase === 'ready') return;
  const { stage, holding } = game;
  syncedText(ui.score, String(game.score));
  syncedText(ui.caught, `${game.caught} / ${stage.order.length}`);
  syncedText(ui.label, holding ? 'Hold time' : 'Drop time');
  syncedText(ui.time, (Math.ceil(game.time * 10) / 10).toFixed(1));
  ui.bar.style.transform = `scaleX(${game.time / (holding ? stage.hold : stage.fill)})`;
  ui.time.parentElement.classList.toggle('is-urgent', game.time <= 3 && !holding);
  syncedText(ui.hint, holding ? 'Hold steady until the timer ends'
    : game.nextPiece ? 'Drag to aim · Release to drop' : 'Wait for the last piece to land');
  queueMarkers.forEach((node, i) => {
    node.classList.toggle('is-dropped', i < game.dropped);
    node.classList.toggle('is-next', i === game.dropped);
  });
}

function refreshQueue() {
  ui.stage.value = String(game.level);
  ui.index.textContent = `STAGE ${stageNumber(game.level)}`;
  ui.name.textContent = game.stage.name;
  queueMarkers = game.stage.order.map((kind) => {
    const spec = PIECES[kind];
    const node = document.createElement('li');
    node.dataset.shape = spec.shape;
    node.style.setProperty('--piece', spec.colors[1]);
    node.setAttribute('aria-label', `${kind} ${spec.shape}`);
    return node;
  });
  ui.queue.replaceChildren(...queueMarkers);
}

function focus(node) {
  node.focus({ preventScroll: true });
}

function refreshPhase(setFocus) {
  const { phase, level, stage, score, reason } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const modal = !ready && !playing;
  ui.title.hidden = !ready;
  ui.play.hidden = ready;
  ui.pause.hidden = !playing;
  ui.veil.hidden = !modal;
  ui.sound.disabled = modal;
  canvas.inert = modal;
  if (modal) {
    const paused = phase === 'paused';
    const won = phase === 'win';
    const complete = won && level === LEVELS.length - 1;
    ui.kicker.textContent = `Stage ${stageNumber(level)} · ${stage.name}`;
    ui.heading.textContent = paused ? 'Paused' : complete ? 'Grand bowl complete' : won ? 'All tucked in' : 'Out of the bowl';
    ui.copy.textContent = paused ? 'Your bowl will be right here.' : won ? `${score.toLocaleString()} points · ${stage.order.length} pieces safe` : reason;
    primaryAction = paused ? 'resume' : complete ? 'title' : won ? 'next_level' : 'restart';
    ui.primary.textContent = paused ? 'Resume' : complete ? 'Choose stage' : won ? 'Next stage' : 'Try again';
    ui.replay.hidden = phase === 'loss';
    ui.stages.hidden = complete;
    if (setFocus) focus(ui.primary);
  } else if (setFocus) {
    focus(ready ? ui.start : canvas);
  }
  updateHud();
}

function cancelInput() {
  held.clear();
  const captured = pointer;
  pointer = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const value = type === 'select' ? action?.index : action?.x;
  const previous = game.phase;
  if (!game.act(type, value)) return false;
  const reset = ['title', 'start', 'restart', 'next_level', 'select'].includes(type);
  if (reset) {
    renderer.clear();
    refreshQueue();
    clockSecond = Math.ceil(game.time);
  }
  if (reset || previous !== game.phase) {
    cancelInput();
    accumulator = 0;
    refreshPhase(type !== 'select');
  }
  return true;
}

function activate(action) {
  audio.unlock();
  return sendAction(action);
}

ui.start.addEventListener('click', () => activate('start'));
ui.stage.addEventListener('change', () => activate({ type: 'select', index: Number(ui.stage.value) }));
ui.pause.addEventListener('click', () => activate('pause'));
ui.primary.addEventListener('click', () => activate(primaryAction));
ui.replay.addEventListener('click', () => activate('restart'));
ui.stages.addEventListener('click', () => activate('title'));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  const label = muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label;
});

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0 || !game.nextPiece) return;
  event.preventDefault();
  audio.unlock();
  focus(canvas);
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  game.aim(renderer.clientToBoardX(event.clientX));
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId === pointer) game.aim(renderer.clientToBoardX(event.clientX));
});
canvas.addEventListener('pointerup', (event) => {
  if (event.pointerId !== pointer) return;
  const x = renderer.clientToBoardX(event.clientX);
  game.aim(x);
  game.drop();
  cancelInput();
});
canvas.addEventListener('pointercancel', (event) => {
  if (event.pointerId === pointer) cancelInput();
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (event.pointerId === pointer) pointer = null;
});

document.addEventListener('keydown', (event) => {
  if (event.code === 'Tab' && !ui.veil.hidden) {
    const choices = [...ui.dialog.querySelectorAll('button:not([hidden])')];
    const index = choices.indexOf(document.activeElement);
    event.preventDefault();
    focus(choices[(index + (event.shiftKey ? choices.length - 1 : 1)) % choices.length]);
    return;
  }
  if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) {
    if (activate(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing' || event.target.closest('button, select')) return;
  if (movement.has(event.code)) {
    event.preventDefault();
    if (!held.has(event.code)) game.aim(game.aimX + 12 * movement.get(event.code));
    held.add(event.code);
  } else if (event.code === 'Space' && !event.repeat) {
    event.preventDefault();
    activate('drop');
  }
});
document.addEventListener('keyup', (event) => held.delete(event.code));
window.addEventListener('blur', cancelInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = null;
});
window.addEventListener('resize', resize);

function frame(now) {
  const frameTime = lastFrame === null ? 0 : (now - lastFrame) / 1000;
  const dt = Math.min(0.05, Math.max(0, frameTime));
  lastFrame = now;
  if (frameTime > 0) fps += (Math.min(240, 1 / frameTime) - fps) * 0.08;
  sceneTime += dt;
  if (game.phase === 'playing') {
    let direction = 0;
    for (const key of held) direction += movement.get(key);
    if (direction) game.aim(game.aimX + Math.sign(direction) * 195 * dt);
    accumulator += dt;
    while (accumulator >= PHYSICS.step && game.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
    if (game.phase !== 'playing') {
      cancelInput();
      refreshPhase(true);
    } else {
      const second = Math.ceil(game.time);
      if (clockSecond !== second && second <= 3) audio.play({ type: 'clock', holding: game.holding });
      clockSecond = second;
      updateHud();
    }
  }
  const events = game.takeEvents();
  for (const event of events) audio.play(event);
  renderer.addEvents(events);
  renderer.draw(game, sceneTime, dt, pointer !== null || held.size > 0);
  requestAnimationFrame(frame);
}

resize();
refreshQueue();
refreshPhase(false);
renderer.draw(game, 0, 0, false);
requestAnimationFrame(frame);
bootstrapGameSdk('stay-in-the-bowl');
