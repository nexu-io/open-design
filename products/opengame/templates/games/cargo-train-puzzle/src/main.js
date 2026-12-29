import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, LEVELS, PALETTE, RULES, WIDTH } from './config.js';
import { createGame, routePreview, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('railway');
const stage = byId('stage');
const title = byId('title');
const dispatch = byId('dispatch');
const hud = byId('hud');
const manifest = byId('manifest');
const queue = byId('queue');
const modal = byId('modal');
const modalMain = byId('modal-main');
const announcement = byId('announcement');
const sound = byId('sound');
const game = createGame();
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = createRenderer(canvas, motion.matches);
const audio = createAudio();
let preview = createGame();
let previewRest = 0;
let presentationDelay = 0;
let closeoutAction;
let previous;
let time = 0;
let lastQueue = -1;

for (const [i, level] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = i + 1;
  option.textContent = `${String(i + 1).padStart(2, '0')} · ${level.name}`;
  stage.append(option);
}

function rebuildPreview() {
  preview = createGame(game.index);
  preview.action('start');
  // Open on a train already rolling out of the depot.
  for (let frame = 0; frame < 90; frame++) {
    routePreview(preview);
    preview.advance(1 / 60);
  }
  preview.events.length = 0;
  previewRest = 0;
}

function updateLedger() {
  const { score, delivered, total } = game.getStats();
  byId('score').textContent = score.toLocaleString('en-US');
  byId('delivered').textContent = `${delivered} / ${total}`;
  [...byId('progress').children].forEach((segment, i) => segment.classList.toggle('done', i < delivered));
}

function updateQueue() {
  if (lastQueue === game.departed) return;
  lastQueue = game.departed;
  const upcoming = game.level.manifest.slice(game.departed);
  byId('remaining').textContent = `${upcoming.length} waiting`;
  const entries = upcoming.slice(0, 4).map((color) => {
    const li = document.createElement('li');
    li.dataset.color = color;
    li.style.setProperty('--mark', PALETTE[color].light);
    const mark = document.createElement('i');
    mark.setAttribute('aria-hidden', 'true');
    li.append(mark, PALETTE[color].name);
    return li;
  });
  if (!entries.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = 'All trains dispatched';
    entries.push(empty);
  }
  queue.replaceChildren(...entries);
}

function updateRoute() {
  const number = String(game.index + 1).padStart(2, '0');
  byId('route-number').textContent = `Route ${number} / ${LEVELS.length}`;
  byId('route-name').textContent = game.level.name;
  byId('hint').textContent = game.level.hint;
  byId('progress').replaceChildren(...game.level.manifest.map(() => document.createElement('i')));
  lastQueue = -1;
  updateLedger();
  updateQueue();
}

function updatePhase() {
  const ready = game.phase === 'ready';
  const over = game.phase === 'win' || game.phase === 'loss';
  const paused = game.phase === 'paused';
  const showModal = paused || (over && presentationDelay <= 0);
  const modalWasHidden = modal.hidden;
  title.hidden = !ready;
  dispatch.hidden = !ready;
  hud.hidden = ready;
  manifest.hidden = ready;
  modal.hidden = !showModal;
  canvas.inert = game.phase !== 'playing';
  hud.inert = over || paused;

  if (ready) {
    stage.value = game.index + 1;
    return;
  }
  if (!showModal) return;

  const last = game.index === LEVELS.length - 1;
  const won = game.phase === 'win';
  byId('modal-kicker').textContent = paused ? 'Dispatch paused' : won ? 'Delivery complete' : 'Route interrupted';
  byId('modal-title').textContent = paused ? game.level.name : won ? (last ? 'Summit reached' : 'Right on track') : game.reason;
  byId('modal-detail').textContent = paused ? 'Your trains are holding position.'
    : won ? `${game.delivered} deliveries · ${game.score.toLocaleString('en-US')} points`
      : `${game.delivered} of ${game.level.manifest.length} trains delivered.`;
  modalMain.textContent = paused ? 'Resume' : won ? (last ? 'Choose a route' : 'Next route') : 'Try again';
  byId('modal-restart').hidden = !paused;
  byId('routes').hidden = won && last;
  closeoutAction = paused ? 'resume' : won ? (last ? 'menu' : 'next_level') : 'restart';
  if (modalWasHidden) modalMain.focus({ preventScroll: true });
}

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type;
  const accepted = game.action(input);
  if (!accepted) return false;

  if (['start', 'restart', 'next_level', 'select_level', 'menu'].includes(type)) {
    renderer.clear();
    presentationDelay = 0;
    announcement.textContent = '';
    if (game.phase === 'ready') rebuildPreview();
    else updateRoute();
  }
  updatePhase();
  if (['start', 'restart', 'next_level', 'resume'].includes(type)) canvas.focus({ preventScroll: true });
  if (type === 'menu') byId('play').focus({ preventScroll: true });
  return true;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
byId('pause').addEventListener('click', () => sendAction('pause'));
modalMain.addEventListener('click', () => {
  audio.unlock();
  sendAction(closeoutAction);
});
byId('modal-restart').addEventListener('click', () => sendAction('restart'));
byId('routes').addEventListener('click', () => sendAction('menu'));
sound.addEventListener('click', () => {
  const muted = sound.getAttribute('aria-pressed') !== 'true';
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  audio.setMuted(muted);
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || game.phase !== 'playing') return;
  const bounds = canvas.getBoundingClientRect();
  audio.unlock();
  sendAction({
    type: 'tap',
    x: (event.clientX - bounds.left) * WIDTH / bounds.width,
    y: (event.clientY - bounds.top) * HEIGHT / bounds.height,
  });
});

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === stage) return;
  if (event.key === 'Escape') {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  const node = game.board.switches[Number(event.key) - 1];
  if (node && sendAction({ type: 'switch', id: node.id })) {
    audio.unlock();
    event.preventDefault();
  }
});

function frame(now) {
  const dt = previous === undefined ? 0 : Math.max(0, Math.min((now - previous) / 1000, RULES.maxStep));
  previous = now;
  time += dt;
  if (game.phase === 'ready') {
    if (preview.phase === 'playing') {
      routePreview(preview);
      preview.advance(dt);
    } else {
      previewRest += dt;
      if (previewRest > 1.35) rebuildPreview();
    }
    renderer.draw(preview, time, dt, preview.events.splice(0), { preview: true });
  } else {
    if (presentationDelay > 0) {
      presentationDelay -= dt;
      if (presentationDelay <= 0) updatePhase();
    }
    const priorPhase = game.phase;
    if (priorPhase === 'playing') game.advance(dt);
    const events = game.events.splice(0);
    for (const event of events) {
      audio.play(event);
      if (event.type === 'arrival') {
        updateLedger();
        announcement.textContent = `${PALETTE[event.color].name} delivery. ${game.delivered} of ${game.level.manifest.length} complete.`;
      }
    }
    updateQueue();
    if (priorPhase !== game.phase) {
      presentationDelay = motion.matches ? 0 : 0.75;
      if (game.phase === 'win') audio.play({ type: 'win' });
      updatePhase();
    }
    const tutorial = game.index === 0 && game.elapsed < 2.7 && game.switches.a === 0 && !motion.matches;
    renderer.draw(game, time, game.phase === 'paused' ? 0 : dt, events, { tutorial });
  }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', renderer.resize);
document.addEventListener('visibilitychange', () => {
  previous = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

rebuildPreview();
updatePhase();
requestAnimationFrame(frame);
bootstrapGameSdk('cargo-train-puzzle');
