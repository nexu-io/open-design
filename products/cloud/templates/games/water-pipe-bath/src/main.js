import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES, RULES, cellId, coords } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer, hitCell } from './renderer.js';
import { WaterworksAudio } from './audio.js';

const game = new Game();

// Gameplay actions accept { type: 'dig' | 'rotate', x, y } with zero-based coordinates.
// Start and select_level accept a one-based level. Release commits the current route.
window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

const get = id => document.getElementById(id);
const canvas = get('field');
const renderer = new Renderer(canvas);
const audio = new WaterworksAudio();
const title = get('title');
const hud = get('hud');
const stage = get('stage');
const tools = document.querySelector('.tools');
const modal = get('modal');
const primary = get('status-main');
const STORAGE_SLOT = 'pipe-flow-rescue.progress.v2';
const records = Array(STAGES.length).fill(0);
const number = new Intl.NumberFormat();
let keyboard = -1;
let gesture = null;
let resultDelay = 0;
let last = null;

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) ?? 'null');
  if (Array.isArray(saved)) records.forEach((_, i) => {
    if (Number.isInteger(saved[i]) && saved[i] >= 1 && saved[i] <= 3) records[i] = saved[i];
  });
} catch {
  // Progress remains available for the current session.
}

STAGES.forEach((item, i) => stage.add(new Option('', i + 1)));
const stageNumber = i => String(i + 1).padStart(2, '0');

function labelStages() {
  [...stage.options].forEach((option, i) => {
    option.text = `${stageNumber(i)} · ${STAGES[i].name}${records[i] ? `  (${records[i]}/3)` : ''}`;
  });
}

function showResult() {
  const paused = game.phase === 'paused';
  const win = game.phase === 'victory';
  const end = win && game.index === STAGES.length - 1;
  const failure = {
    dry: ['Water stopped short', 'Join the inlet to the tub before opening the valve.'],
    drain: ['Water hit a drain', 'Leave sand in the side branch to keep the drain closed.'],
    brine: ['Water touched brine', 'Keep the purple pocket isolated from the open route.'],
  };
  const [heading, copy] = paused ? ['Paused', 'Resume when you’re ready to return to the water line.']
    : win ? [end ? 'Rescue complete' : 'Tub filled!', `${number.format(game.score)} points · ${game.moves} moves`]
      : failure[game.reason];
  get('status-tag').textContent = paused ? `Stage ${stageNumber(game.index)}` : win ? 'Clean water delivered' : 'Run interrupted';
  get('status-title').textContent = heading;
  get('status-copy').textContent = copy;
  const stars = get('stars');
  stars.hidden = !win;
  stars.replaceChildren();
  if (win) {
    for (let n = 0; n < 3; n++) {
      const star = document.createElement('i');
      if (n < game.stars) star.className = 'earned';
      stars.append(star);
    }
    get('status-tag').textContent += ` · ${game.stars}/3 stars`;
  }
  primary.textContent = paused ? 'Resume' : end ? 'Stage select' : win ? 'Next stage' : 'Try again';
  get('menu').hidden = end;
  modal.hidden = false;
  tools.inert = true;
  hud.inert = true;
  canvas.tabIndex = -1;
  primary.focus();
}

function closeResult() {
  modal.hidden = true;
  tools.inert = false;
  hud.inert = false;
  canvas.tabIndex = 0;
}

function updateMeters() {
  const fill = Math.round(game.fill * 100);
  get('moves').textContent = `${game.moves} / ${STAGES[game.index].par}`;
  get('fill').value = fill;
  get('fill-label').textContent = `${fill}%`;
}

function updateLayout() {
  const ready = game.phase === 'title';
  const playing = game.phase === 'playing';
  title.hidden = !ready;
  hud.hidden = ready;
  get('pause').hidden = ready;
  get('restart').hidden = ready;
  get('pause').disabled = !playing;
  get('restart').disabled = !playing;
  canvas.tabIndex = playing ? 0 : -1;
  stage.value = game.index + 1;
  get('stage-number').textContent = `Stage ${stageNumber(game.index)} / ${STAGES.length}`;
  get('stage-name').textContent = STAGES[game.index].name;
  get('footer-label').textContent = ready ? `${STAGES.length} handcrafted stages` : 'Swipe sand · Tap brass';
  const release = get('release');
  release.disabled = !playing || Boolean(game.network);
  get('release-label').textContent = game.network ? 'Water released' : 'Release water';
  get('tip').textContent = game.network ? 'Follow the water as it moves through the line.' : STAGES[game.index].tip;
  updateMeters();
}

function readEvents() {
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event);
    if (event.type === 'win' || event.type === 'loss') {
      resultDelay = renderer.motion ? (event.type === 'win' ? .85 : .52) : 0;
      updateLayout();
      if (event.type === 'win' && game.stars > records[game.index]) {
        records[game.index] = game.stars;
        labelStages();
        try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records)); }
        catch {
          // The stage selector still shows the current session's progress.
        }
      }
      if (!resultDelay) showResult();
    }
  }
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  if (!game.dispatch(data)) return false;
  if (type === 'dig' || type === 'rotate') {
    readEvents();
    updateMeters();
    return true;
  }
  closeResult();
  endGesture();
  resultDelay = 0;
  keyboard = -1;
  if (['start', 'restart', 'next_level', 'menu', 'select_level'].includes(type)) renderer.reset();
  if (game.phase === 'playing') audio.unlock();
  audio.flow(game.phase === 'playing' && Boolean(game.network), game.fill);
  readEvents();
  updateLayout();
  if (type === 'pause') showResult();
  else if (type === 'menu') get('play').focus();
  else if (['start', 'restart', 'next_level', 'resume'].includes(type)) canvas.focus({ preventScroll: true });
  return true;
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height };
}

function edit(type, id) {
  if (id < 0) return false;
  const [x, y] = coords(id);
  return sendAction({ type, x, y });
}

function dragTo(next) {
  const { origin, last: prev } = gesture;
  if (!gesture.dragging && Math.hypot(next.x - origin.x, next.y - origin.y) >= 8) gesture.dragging = true;
  if (!gesture.dragging) return;
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (FIELD.cell / 5)));
  for (let i = 1; i <= steps; i++) edit('dig', hitCell(prev.x + dx * i / steps, prev.y + dy * i / steps));
  gesture.last = next;
}

function endGesture() {
  const id = gesture?.id;
  gesture = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

canvas.addEventListener('pointerdown', event => {
  if (gesture || game.phase !== 'playing' || game.network || event.button !== 0) return;
  const origin = point(event);
  const cell = hitCell(origin.x, origin.y);
  if (cell < 0) return;
  event.preventDefault();
  keyboard = -1;
  audio.unlock();
  gesture = { id: event.pointerId, origin, last: origin, cell, dragging: false };
  canvas.setPointerCapture(event.pointerId);
  edit('dig', cell);
});
canvas.addEventListener('pointermove', event => {
  if (gesture?.id === event.pointerId) dragTo(point(event));
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  dragTo(point(event));
  if (!gesture.dragging) edit('rotate', gesture.cell);
  endGesture();
});
canvas.addEventListener('pointercancel', endGesture);
canvas.addEventListener('lostpointercapture', endGesture);
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || game.network) return;
  const directions = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] };
  if (directions[event.key]) {
    event.preventDefault();
    const [x, y] = coords(keyboard < 0 ? game.cursor : keyboard);
    const [dx, dy] = directions[event.key];
    const next = cellId(x + dx, y + dy);
    keyboard = next < 0 ? cellId(x, y) : next;
    const [col, row] = coords(keyboard);
    get('announcement').textContent = `${game.board[keyboard].kind}, column ${col + 1}, row ${row + 1}`;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (keyboard >= 0) edit('dig', keyboard) || edit('rotate', keyboard);
  }
});
canvas.addEventListener('blur', () => { keyboard = -1; });

get('play').addEventListener('click', () => sendAction('start'));
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
get('restart').addEventListener('click', () => sendAction('restart'));
get('pause').addEventListener('click', () => sendAction('pause'));
get('release').addEventListener('click', () => {
  if (sendAction('release')) canvas.focus({ preventScroll: true });
});
get('menu').addEventListener('click', () => sendAction('menu'));
primary.addEventListener('click', () => sendAction(
  game.phase === 'paused' ? 'resume' : game.phase === 'gameover' ? 'restart'
    : game.index === STAGES.length - 1 ? 'menu' : 'next_level',
));
get('sound').addEventListener('click', event => {
  audio.mute(!audio.muted);
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    const next = (buttons.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  last = null;
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

function frame(now) {
  const dt = last === null ? 0 : Math.min(RULES.maxDt, Math.max(0, (now - last) / 1000));
  last = now;
  if (game.phase === 'playing' && dt > 0) game.step(dt);
  audio.flow(game.phase === 'playing' && Boolean(game.network), game.fill);
  readEvents();
  if (game.network && game.phase === 'playing') updateMeters();
  if (resultDelay > 0 && (resultDelay -= dt) <= 0) showResult();
  renderer.draw(dt, game, keyboard);
  requestAnimationFrame(frame);
}

labelStages();
updateLayout();
renderer.draw(0, game, -1);
requestAnimationFrame(frame);
bootstrapGameSdk('water-pipe-bath');
