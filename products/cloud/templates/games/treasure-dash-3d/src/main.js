import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES, deckX } from './config.js';
import { TreasureGame, clamp, runSelfTests } from './game.js';
import { TreasureRenderer } from './renderer.js';
import { VaultAudio } from './audio.js';

const element = id => document.getElementById(id);
const frame = element('game');
const canvas = element('world');
const stageSelect = element('stage-select');
const title = element('title');
const hud = element('hud');
const end = element('end');
const progress = element('progress');
const sound = element('sound');
const STORAGE_SLOT = 'treasure-dash-3d:muted';
const game = new TreasureGame();
const keys = new Set();
const number = new Intl.NumberFormat('en');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
let savedMute = false;
try { savedMute = sdkStorage.getItem(STORAGE_SLOT) === 'yes'; } catch {}
const audio = new VaultAudio(savedMute);

let renderer;
let pointer;
let shownIndex = -1;
let shownPhase;
let shownTip = '';
let overlayAt = 0;
let previous = performance.now();
let clock = 0;

function sendAction(action, data = {}) {
  if (typeof action === 'object' && action) data = action;
  const type = typeof action === 'string' ? action : data.type ?? data.action;
  if (!game.action(type, data)) return false;
  if (['start', 'restart', 'next_level', 'resume', 'jump'].includes(type)) audio.unlock();
  if (['start', 'restart', 'next_level', 'menu', 'select_stage'].includes(type)) {
    if (shownIndex === game.index) renderer?.resetView();
    overlayAt = 0;
    clearInputs();
  }
  if (type === 'pause') clearInputs();
  updateUI();
  return true;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

try {
  renderer = new TreasureRenderer(canvas, element('effects'));
} catch (error) {
  console.warn('Unable to initialize the 3D course.', error);
  element('fallback').hidden = false;
}

function updateMute() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function updateUI() {
  const { index, level, phase, player, lives } = game;
  if (shownIndex !== index) {
    renderer?.setLevel(level);
    stageSelect.value = String(index);
    element('stage-count').textContent = `Stage ${String(index + 1).padStart(2, '0')} / ${LEVELS.length}`;
    element('stage-name').textContent = level.name;
    element('run-stage').textContent = `${String(index + 1).padStart(2, '0')} · ${level.name}`;
    element('previous').disabled = index === 0;
    element('next').disabled = index === LEVELS.length - 1;
    shownIndex = index;
  }
  if (shownPhase !== phase) {
    shownPhase = phase;
    frame.dataset.phase = phase;
    title.hidden = phase !== 'title';
    hud.hidden = !['playing', 'paused'].includes(phase);
    hud.inert = phase !== 'playing';
    if (phase === 'victory' || phase === 'gameover') overlayAt = clock + (reduce ? .05 : phase === 'victory' ? .65 : .36);
    if (phase === 'gameover') audio.cue('loss');
    if (phase !== 'playing') clearInputs();
    const endAction = element('end-action');
    if (phase === 'paused') {
      element('end-label').textContent = level.name;
      element('end-title').textContent = 'Run paused';
      element('end-detail').textContent = `${number.format(game.score)} points so far`;
      endAction.textContent = 'Resume';
      endAction.dataset.action = 'resume';
    } else if (phase === 'victory' || phase === 'gameover') {
      const win = phase === 'victory';
      const final = index === LEVELS.length - 1;
      element('end-label').textContent = level.name;
      element('end-title').textContent = win ? final ? 'Vault conquered' : 'Treasure secured' : 'Run over';
      element('end-detail').textContent = `${number.format(game.score)} points · ${game.collected.size} gold coins`;
      endAction.textContent = win && !final ? 'Next stage' : 'Run again';
      endAction.dataset.action = win && !final ? 'next_level' : 'restart';
    }
  }
  end.hidden = phase !== 'paused' && (!['victory', 'gameover'].includes(phase) || clock < overlayAt);
  if (phase !== 'playing') return;
  element('run-score').textContent = number.format(game.score);
  const percent = clamp(player.z / level.finish, 0, 1);
  progress.firstElementChild.style.transform = `scaleX(${percent})`;
  progress.setAttribute('aria-valuenow', String(Math.round(percent * 100)));
  const hearts = element('hearts');
  hearts.setAttribute('aria-label', `${lives} ${lives === 1 ? 'life' : 'lives'}`);
  Array.from(hearts.children).forEach((heart, i) => heart.classList.toggle('empty', i >= lives));
  const approaching = level.decks.find(deck => deck.gap && player.z >= deck.end - 5.6 && player.z < deck.end + deck.gap);
  const tip = player.z >= level.finish - 5 ? 'Steer to the golden chest'
    : approaching ? 'Gap ahead · Jump at the gold edge'
    : player.z < 7 ? 'Drag or use ← → to steer · Space to jump' : '';
  if (tip !== shownTip) {
    shownTip = tip;
    element('tip').textContent = tip;
  }
}

function clearInputs() {
  keys.clear();
  pointer = undefined;
}

function shiftStage(amount) {
  const next = game.index + amount;
  if (LEVELS[next]) sendAction({ type: 'select_stage', level: next + 1 });
}

function movePointer(event) {
  if (pointer?.id !== event.pointerId || game.phase !== 'playing') return;
  const dx = event.clientX - pointer.x;
  if (Math.abs(event.clientX - pointer.startX) > 6) pointer.dragged = true;
  if (!pointer.jumped && event.clientY < pointer.startY - 29) {
    pointer.jumped = true;
    sendAction('jump');
  }
  if (pointer.dragged && dx) {
    sendAction({ type: 'steer', x: game.targetX + dx / canvas.clientWidth * RULES.dragScale });
  }
  pointer.x = event.clientX;
}

stageSelect.replaceChildren(...LEVELS.map(({ name }, index) => new Option(`${index + 1}. ${name}`, String(index))));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageSelect.value) + 1 }));
element('previous').addEventListener('click', () => shiftStage(-1));
element('next').addEventListener('click', () => shiftStage(1));
for (let i = 0; i < RULES.lives; i += 1) element('hearts').append(document.createElement('i'));

frame.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) sendAction(button.dataset.action);
});
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  audio.unlock();
  updateMute();
  try { sdkStorage.setItem(STORAGE_SLOT, audio.muted ? 'yes' : 'no'); } catch {}
});
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  pointer = { id: event.pointerId, x: event.clientX, startX: event.clientX, startY: event.clientY, dragged: false, jumped: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', movePointer);
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  movePointer(event);
  if (!pointer.dragged && !pointer.jumped && Math.abs(event.clientY - pointer.startY) < 18) sendAction('jump');
  pointer = undefined;
});
canvas.addEventListener('lostpointercapture', event => { if (pointer?.id === event.pointerId) pointer = undefined; });
canvas.addEventListener('pointercancel', event => { if (pointer?.id === event.pointerId) pointer = undefined; });

const left = ['ArrowLeft', 'KeyA'];
const right = ['ArrowRight', 'KeyD'];
const jump = ['Space', 'ArrowUp', 'KeyW'];
window.addEventListener('keydown', event => {
  const { code } = event;
  if (event.target instanceof HTMLSelectElement) return;
  if (code === 'Escape' || code === 'KeyP') {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase === 'title' && (code === 'ArrowLeft' || code === 'ArrowRight')) {
    event.preventDefault();
    if (!event.repeat) shiftStage(code === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (game.phase !== 'playing') return;
  if (jump.includes(code) || left.includes(code) || right.includes(code)) {
    event.preventDefault();
    keys.add(code);
    if (!event.repeat && jump.includes(code)) sendAction('jump');
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function animate(now) {
  const dt = clamp((now - previous) / 1000, 0, .04);
  previous = now;
  clock += dt;
  if (game.phase === 'playing' && dt > 0) {
    const direction = Number(right.some(code => keys.has(code))) - Number(left.some(code => keys.has(code)));
    game.step(dt, direction);
  }
  for (const event of game.events.splice(0)) {
    audio.cue(event.type, game.combo);
    renderer?.event(event);
  }
  audio.update(game.phase === 'playing', game.level.speed);
  renderer?.render(game, dt, clock);
  updateUI();
  requestAnimationFrame(animate);
}

updateMute();
updateUI();
requestAnimationFrame(animate);
bootstrapGameSdk('treasure-dash-3d');
