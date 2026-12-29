import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, LEVELS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PinballAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const title = byId('title');
const status = byId('status');
const hud = byId('hud');
const footer = byId('play-footer');
const statusAction = byId('status-action');
const soundButtons = [byId('title-sound'), byId('play-sound')];
const STORAGE_SLOT = 'thumb-pinball-pop.v2';
const selfId = 'player-1';
const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const number = new Intl.NumberFormat('en');
const pad = value => String(value).padStart(2, '0');

function readSave() {
  try {
    const save = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return {
      best: Number.isFinite(save?.best) ? Math.max(0, save.best) : 0,
      muted: save?.muted === true,
    };
  } catch {
    return { best: 0, muted: false };
  }
}

const save = readSave();
function writeSave() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(save));
  } catch {
    // Progress remains available in memory when storage is disabled.
  }
}

const game = new Game();
const renderer = new Renderer(canvas);
const audio = new PinballAudio(save.muted);
let selected = 0;
let previousPhase;
let gesture = null;
let checkpoint = { score: 0, combo: 0 };
let hudState = '';

function updateSoundButtons() {
  for (const button of soundButtons) {
    const label = save.muted ? 'Unmute sound' : 'Mute sound';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(save.muted));
    button.title = label;
  }
}

function toggleSound() {
  save.muted = !save.muted;
  audio.setMuted(save.muted);
  updateSoundButtons();
  writeSave();
}

function loadBoard(index, phase = 'playing', score = 0, combo = 0) {
  gesture = null;
  checkpoint = { score, combo };
  game.load(index, phase, score, combo);
  renderer.reset();
}

function selectStage(index) {
  selected = (index + LEVELS.length) % LEVELS.length;
  loadBoard(selected, 'title');
  byId('stage-count').textContent = `STAGE ${pad(selected + 1)} / ${LEVELS.length}`;
  byId('stage-name').textContent = game.level.name;
}

function syncUI() {
  const phase = game.phase;
  if (previousPhase !== phase) {
    const initial = previousPhase === undefined;
    previousPhase = phase;
    title.hidden = phase !== 'title';
    status.hidden = phase === 'title' || phase === 'playing';
    hud.hidden = phase === 'title';
    footer.hidden = phase !== 'playing';
    if (!status.hidden) {
      const paused = phase === 'paused';
      const win = phase === 'victory';
      const circuit = game.lap ? ` · CIRCUIT ${game.lap + 1}` : '';
      byId('status-stage').textContent = `STAGE ${pad(game.index + 1)}${circuit}`;
      byId('status-title').textContent = paused ? 'Paused' : win ? 'Stage cleared' : 'Out of balls';
      byId('status-detail').textContent = paused ? game.level.name :
        `${number.format(game.score)} points · Best combo ×${game.bestCombo}`;
      statusAction.textContent = paused ? 'Resume' : win ? 'Next stage' : 'Retry stage';
      if (!paused) gesture = null;
      statusAction.focus({ preventScroll: true });
    } else if (phase === 'title' && !initial) {
      byId('play').focus({ preventScroll: true });
    }
  }

  if (game.score > save.best) {
    save.best = game.score;
    writeSave();
  }
  const nextHud = [game.score, game.index, game.balls, game.remaining, game.combo, Boolean(game.ball), save.best].join('/');
  if (hudState === nextHud) return;
  hudState = nextHud;
  byId('best').textContent = number.format(save.best);
  byId('score').textContent = number.format(game.score);
  byId('stage').textContent = pad(game.index + 1);
  byId('balls').textContent = game.balls;
  byId('hint').textContent = game.combo > 1 && game.ball ? `×${game.combo} COMBO` :
    game.ball ? `${game.remaining} bumpers left` : 'Pull back & release';
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input) return false;
  const type = input.type ?? input.action;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      audio.unlock();
      loadBoard(selected);
      break;
    case 'restart':
      audio.unlock();
      loadBoard(game.index, 'playing', checkpoint.score, checkpoint.combo);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      gesture = null;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      audio.unlock();
      loadBoard(game.index + 1, 'playing', game.score, game.bestCombo);
      break;
    case 'select_stage':
      if (game.phase !== 'title' || !Number.isInteger(input.level) || input.level < 1 || input.level > LEVELS.length) return false;
      selectStage(input.level - 1);
      break;
    case 'aim':
      return game.aim(input.angle);
    case 'launch':
    case 'shoot':
    case 'primary':
      audio.unlock();
      if (!game.launch(input.angle)) return false;
      gesture = null;
      break;
    default:
      return false;
  }
  syncUI();
  return true;
}

window.__omGame = {
  getState() {
    const phase = publicPhase[game.phase];
    return {
      selfId,
      players: { [selfId]: { connected: true, x: game.ball?.x ?? FIELD.launchX, z: game.ball?.y ?? FIELD.launchY } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score,
      level: game.index + 1,
      balls: game.balls,
      remaining: game.remaining,
      combo: game.combo,
      bestCombo: game.bestCombo,
      tick: game.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (gesture || game.phase !== 'playing' || game.ball || event.button !== 0) return;
  const { x, y } = pointerPosition(event);
  gesture = { id: event.pointerId, x, y, dragged: false };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  game.aim(Math.atan2(x - FIELD.launchX, Math.max(42, FIELD.launchY - y)));
});

function drag(event) {
  if (gesture?.id !== event.pointerId) return;
  const { x, y } = pointerPosition(event);
  const dx = gesture.x - x;
  const dy = y - gesture.y;
  if (Math.hypot(dx, dy) > 9) gesture.dragged = true;
  if (gesture.dragged) game.aim(Math.atan2(dx, Math.max(22, dy)));
}

canvas.addEventListener('pointermove', drag);
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  drag(event);
  sendAction('launch');
  gesture = null;
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

byId('previous').addEventListener('click', () => selectStage(selected - 1));
byId('next').addEventListener('click', () => selectStage(selected + 1));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
statusAction.addEventListener('click', () =>
  sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'restart'));
byId('menu').addEventListener('click', () => {
  selectStage(game.index % LEVELS.length);
  syncUI();
});
for (const button of soundButtons) button.addEventListener('click', toggleSound);

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const button = event.target instanceof HTMLButtonElement;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (event.repeat) return;
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  } else if (game.phase === 'playing' && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) {
    event.preventDefault();
    game.aim(game.angle + (event.code === 'ArrowLeft' ? -.07 : .07));
  } else if (!button && !event.repeat && (event.code === 'Space' || event.code === 'Enter')) {
    event.preventDefault();
    if (game.phase === 'title') sendAction('start');
    else if (game.phase === 'playing') sendAction('launch');
    else statusAction.click();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

renderer.resize();
renderer.bg.addEventListener('load', () => renderer.resize());
if (renderer.bg.complete && renderer.bg.naturalWidth) renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
updateSoundButtons();
selectStage(0);
syncUI();

let lastTime = null;
let clock = 0;
function frame(timestamp) {
  const dt = lastTime === null ? 0 : Math.min(.05, Math.max(0, (timestamp - lastTime) / 1000));
  lastTime = timestamp;
  if (game.phase === 'playing') game.update(dt);
  if (game.phase !== 'paused') clock += dt;
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event);
  }
  syncUI();
  renderer.draw(game, dt, clock);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('thumb-pinball-pop');
