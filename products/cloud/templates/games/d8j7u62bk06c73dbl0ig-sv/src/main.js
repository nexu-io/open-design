import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { STAGES, STABILITY, STORAGE_SLOT, PHASES, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Gallery } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const stage = byId('stage');
const mode = byId('mode');
const beacon = byId('beacon');
const imageInput = byId('image');
const gameButton = byId('game-button');
const process = [...document.querySelectorAll('.process li')];
const game = new Game();
const audio = createAudio();
const number = value => String(value).padStart(2, '0');

let saved;
try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); } catch {}
let best = Number.isFinite(saved?.best) ? Math.max(0, saved.best) : 0;
let muted = saved?.muted === true;
let submitted = 0;
let sending = false;
let nextSend = 0;
let view;
let noticeTimer;
let imageRequest = 0;
let lastDisplay = '';

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ best, muted })); } catch {}
}

async function submitScore() {
  const service = window.OpenDesignGameSDK?.engagement;
  if (!service?.submitScore || sending || best <= submitted || performance.now() < nextSend) return;
  const score = best;
  sending = true;
  try {
    const result = await service.submitScore(score);
    if (result?.ok === false) throw new Error('Score submission failed');
    submitted = score;
  } catch {
    nextSend = performance.now() + 5000;
  } finally {
    sending = false;
  }
}

function notice(message) {
  const node = byId('notice');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { node.hidden = true; }, 3200);
}

function feedback(event) {
  if (!event) return;
  if (!muted) audio.play(game.phase === 'victory' ? 'clear' : event.type, event.combo);
  if (event.type !== 'bend' && view) {
    view.burst(event.x, event.z, event.type === 'round');
    const point = view.project(event.x, event.z);
    const popup = document.createElement('span');
    popup.className = 'popup';
    popup.style.left = `${clamp(point.x, 18, 82)}%`;
    popup.style.top = `${clamp(point.y, 16, 90)}%`;
    popup.textContent = event.type === 'miss' ? 'Miss' : `+${event.points}`;
    if (event.type === 'round') {
      const label = document.createElement('small');
      label.textContent = event.combo > 1 ? `${event.combo}× COMBO` : event.precise ? 'PRECISION' : 'REVEALED';
      popup.append(label);
    }
    byId('popups').append(popup);
    setTimeout(() => popup.remove(), 980);
  }
  if (event.type === 'round' && game.mode === 'challenge' && game.score > best) {
    best = game.score;
    save();
    void submitScore();
  }
}

function sync() {
  const { phase, level, combo, score, stability, step } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const free = game.mode === 'free';
  const motionPhase = game.motionPhase;
  const signature = [phase, level, combo, score, stability, step, motionPhase, game.mode, best].join('/');
  if (signature === lastDisplay) return;
  lastDisplay = signature;

  document.body.dataset.phase = phase;
  byId('title-copy').hidden = byId('title-controls').hidden = !title;
  byId('game-copy').hidden = byId('game-controls').hidden = byId('menu').hidden = title;
  byId('best').textContent = `BEST ${best.toLocaleString()}`;
  byId('score').textContent = score.toLocaleString();
  byId('combo').textContent = `${combo}×`;
  byId('stability-label').textContent = free ? 'REVEALS' : 'STABILITY';
  byId('stability').textContent = free ? String(game.rounds) : `${stability} / ${STABILITY}`;
  byId('game-label').textContent = free ? 'FREE PLAY' : `STUDY ${number(level + 1)} / ${STAGES.length}`;
  byId('game-title').textContent = {
    paused: 'Study paused', victory: level === STAGES.length - 1 ? 'Exhibition complete' : 'Study complete',
    gameover: 'Mesh collapsed',
  }[phase] ?? game.stage.name;
  byId('game-hint').textContent = {
    paused: 'Resume when you’re ready to bend the mesh.',
    victory: `You revealed all ${game.stage.points.length} folds in ${game.stage.name}.`,
    gameover: 'Try again and hit inside the rings to protect your stability.',
  }[phase] ?? (PHASES[motionPhase]?.hint ?? (free ? 'Tap or swipe anywhere on the image.' : 'Tap the glowing ring or swipe through it.'));
  byId('exhibit-state').textContent = title ? 'LIVE PREVIEW' : PHASES[motionPhase]?.name.toUpperCase()
    ?? (playing && !free ? `FOLD ${step + 1} / ${game.stage.points.length}` : game.getState().phase.toUpperCase());
  byId('game-button-label').textContent = {
    playing: 'Pause', paused: 'Resume', victory: level < STAGES.length - 1 ? 'Next study' : 'Play again', gameover: 'Retry study',
  }[phase] ?? 'Pause';
  process.forEach((item, index) => item.classList.toggle('active', motionPhase === index));
  if ((phase === 'victory' || phase === 'gameover') && document.activeElement === canvas) gameButton.focus();
}

function sendAction(input) {
  const options = typeof input === 'string' ? { type: input } : input;
  const type = options?.type ?? options?.action;
  const primary = ['tap', 'click', 'swipe', 'bend', 'primary', 'hit'].includes(type);
  const selection = game.phase === 'title' ? { level: Number(stage.value), mode: mode.value } : {};
  const result = game.action(primary ? 'hit' : type, { ...selection, ...options });
  if (!result) return false;
  if (typeof result === 'object') feedback(result);
  if (!primary && type !== 'pause' && type !== 'resume') {
    byId('popups').replaceChildren();
    stage.value = game.level;
    mode.value = game.mode;
  }
  sync();
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

for (const [index, entry] of STAGES.entries()) stage.add(new Option(`${number(index + 1)} · ${entry.name}`, index));
stage.addEventListener('change', () => { if (game.phase === 'title') game.level = Number(stage.value); });
try {
  view = new Gallery(canvas);
  new ResizeObserver(() => view.resize()).observe(canvas);
} catch {
  notice('3D preview needs WebGL in this browser.');
}
canvas.tabIndex = 0;
byId('play').addEventListener('click', () => {
  if (!view) { notice('3D preview needs WebGL in this browser.'); return; }
  if (!muted) audio.unlock();
  if (sendAction('start')) canvas.focus({ preventScroll: true });
});
byId('menu').addEventListener('click', () => {
  sendAction('menu');
  byId('play').focus();
});
gameButton.addEventListener('click', () => {
  if (!muted) audio.unlock();
  const action = { playing: 'pause', paused: 'resume', gameover: 'restart',
    victory: game.level === STAGES.length - 1 ? 'restart' : 'next_level' }[game.phase];
  const options = action === 'restart' && game.phase === 'victory' ? { level: 0 } : {};
  if (sendAction({ type: action, ...options }) && game.phase === 'playing') canvas.focus({ preventScroll: true });
});

const sound = byId('sound');
function showSound() {
  sound.textContent = muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(muted));
}
sound.addEventListener('click', () => {
  muted = !muted;
  if (!muted) audio.unlock();
  showSound();
  save();
});
showSound();

byId('upload').addEventListener('click', () => imageInput.click());
imageInput.addEventListener('change', async () => {
  const file = imageInput.files[0];
  imageInput.value = '';
  if (!file || !view) return;
  const request = ++imageRequest;
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (request !== imageRequest) return;
    view.setImage(image);
    byId('specimen-name').textContent = 'CUSTOM IMAGE';
    notice('Image ready');
  } catch {
    if (request === imageRequest) notice('This image couldn’t be opened.');
  } finally {
    URL.revokeObjectURL(url);
  }
});

let pointer;
function sample(event) {
  const point = view.pick(event.clientX, event.clientY);
  if (!point) return;
  if (!pointer.target) { pointer.point = point; return; }
  const distance = Math.hypot(point.x - pointer.target[0], point.z - pointer.target[1]);
  if (distance < pointer.distance) {
    pointer.distance = distance;
    pointer.point = point;
  }
}
canvas.addEventListener('pointerdown', event => {
  if (!view || !event.isPrimary || event.button !== 0 || game.phase !== 'playing' || game.motion) return;
  if (!muted) audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  const target = game.mode === 'free' ? null : game.target;
  pointer = { id: event.pointerId, target, step: game.step, distance: Infinity };
  sample(event);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id === event.pointerId) sample(event);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  sample(event);
  const { point, step } = pointer;
  pointer = null;
  if (point && game.step === step) sendAction({ type: 'hit', ...point });
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, input => { if (pointer?.id === input.pointerId) pointer = null; });
}
canvas.addEventListener('keydown', event => {
  if (![' ', 'Enter'].includes(event.key) || event.repeat) return;
  event.preventDefault();
  if (!muted) audio.unlock();
  sendAction('hit');
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

sync();
let previous;
let checkedService = 0;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min((now - previous) / 1000, .05);
  previous = now;
  feedback(game.update(dt));
  sync();
  view?.draw(game, game.phase === 'paused' ? 0 : dt);
  const target = game.phase === 'playing' && !game.motion && game.mode === 'challenge' && game.target;
  beacon.hidden = !target || !view;
  if (target && view) {
    const point = view.project(...target);
    beacon.style.left = `${point.x}%`;
    beacon.style.top = `${point.y}%`;
    beacon.style.setProperty('--target', `${canvas.clientWidth * game.stage.radius / 1.37}px`);
  }
  if (now - checkedService > 1000) {
    checkedService = now;
    void submitScore();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('d8j7u62bk06c73dbl0ig-sv');
