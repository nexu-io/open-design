import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CAMPAIGNS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const title = byId('title');
const play = byId('play');
const modePicker = byId('mode');
const stagePicker = byId('stage');
const overlay = byId('overlay');
const overlayMain = byId('overlay-main');
const overlayAlt = byId('overlay-alt');
const sound = byId('sound');
const progress = byId('meter');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = createRenderer(canvas, byId('hero-art'), byId('playfield'));

function loadSave() {
  try {
    return JSON.parse(sdkStorage.getItem(RULES.storageSlot)) || {};
  } catch {
    return {};
  }
}

const saved = loadSave();
const records = { ...saved.records };
const selection = { story: 1, archive: 1, ...saved.selection };
let audioOn = saved.audioOn !== false;
const audio = createAudio(audioOn);
let activePointer = null;
let cursor = null;
let resultTimer = 0;
let lastTime = 0;
let displayedPhase;

function persist() {
  try {
    sdkStorage.setItem(RULES.storageSlot, JSON.stringify({ records, selection, mode: game.state.mode, audioOn }));
  } catch {
    // The game remains playable when browser storage is unavailable.
  }
}

function stageRecord() {
  return `${game.state.mode}:${game.state.stageIndex + 1}`;
}

const game = createGame((kind, detail) => {
  renderer.effect(kind, detail);
  audio.play(kind, detail);
  drawProgress();
  if (kind === 'win') {
    const record = stageRecord();
    records[record] = Math.max(records[record] || 0, game.state.score);
    persist();
    byId('best').textContent = `Best ${records[record]}`;
  }
  if (kind === 'win' || kind === 'loss') {
    clearGesture();
    if (motion.matches) updateView();
    else resultTimer = setTimeout(updateView, kind === 'win' ? 380 : 240);
  }
});

function drawProgress() {
  const { path, stage } = game.state;
  const count = path.length;
  const total = stage.cells.length;
  byId('coverage').value = `${count} / ${total}`;
  byId('meter-fill').style.width = `${count / total * 100}%`;
  progress.setAttribute('aria-valuenow', count);
  progress.setAttribute('aria-valuemax', total);
}

function updateOptions() {
  const { mode, stageIndex } = game.state;
  modePicker.value = mode;
  if (stagePicker.dataset.mode !== mode) {
    stagePicker.dataset.mode = mode;
    const options = CAMPAIGNS[mode].map((stage, i) => new Option(
      mode === 'story' ? `${String(i + 1).padStart(2, '0')} · ${stage.name}` : stage.name, String(i + 1),
    ));
    stagePicker.replaceChildren(...options);
  }
  stagePicker.value = String(stageIndex + 1);
}

function updateSound() {
  sound.textContent = audioOn ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-label', 'Sound');
  sound.setAttribute('aria-pressed', audioOn);
}

function updateView() {
  clearTimeout(resultTimer);
  resultTimer = 0;
  const { phase, mode, stageIndex, stage, score, reason } = game.state;
  const showDialog = phase === 'paused' || phase === 'win' || phase === 'loss';
  title.hidden = phase !== 'ready';
  play.hidden = phase === 'ready';
  overlay.hidden = !showDialog;
  play.inert = showDialog;
  if (phase === 'ready') updateOptions();
  else {
    const total = CAMPAIGNS[mode].length;
    const number = String(stageIndex + 1).padStart(String(total).length, '0');
    byId('chapter').textContent = `${mode === 'story' ? 'Journey' : 'Archive'} / ${number} of ${total}`;
    byId('stage-title').textContent = stage.name;
    byId('best').textContent = records[stageRecord()] ? `Best ${records[stageRecord()]}` : '';
    byId('tip').textContent = stageIndex === 0 && mode === 'story' ? 'Drag from the glowing tile, or use the arrow keys.' : stage.hint;
    drawProgress();
  }

  if (showDialog) {
    const last = stageIndex === CAMPAIGNS[mode].length - 1;
    const copy = {
      paused: ['Paused', 'Take a breath', 'Resume when you’re ready to trace.', 'Resume', 'resume', 'Stages', 'title'],
      loss: ['Try again', 'Line broken', reason, 'Retry stage', 'restart', 'Stages', 'title'],
      win: ['Stage cleared', 'Every tile lit', `${score} points · ${stage.cells.length} tiles in one stroke`,
        last ? 'Stage select' : 'Next stage', last ? 'title' : 'next_level', 'Replay', 'restart'],
    };
    const [label, heading, detail, mainLabel, mainAction, altLabel, altAction] = copy[phase];
    byId('overlay-label').textContent = label;
    byId('overlay-title').textContent = heading;
    byId('overlay-detail').textContent = detail;
    overlayMain.textContent = mainLabel;
    overlayMain.dataset.action = mainAction;
    overlayAlt.textContent = altLabel;
    overlayAlt.dataset.action = altAction;
  }

  renderer.layout(game.state);
  if (phase !== displayedPhase) {
    if (showDialog) overlayMain.focus({ preventScroll: true });
    else if (phase === 'ready' && displayedPhase) title.querySelector('button').focus({ preventScroll: true });
    else if (phase === 'playing') canvas.focus({ preventScroll: true });
    displayedPhase = phase;
  }
}

function clearGesture() {
  const id = activePointer;
  activePointer = null;
  cursor = null;
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function dispatch(action, options) {
  if (!game.action(action, options)) return false;
  if (['select', 'start', 'restart', 'next_level', 'title', 'pause', 'resume'].includes(action)) {
    clearGesture();
    renderer.clearEffects();
    selection[game.state.mode] = game.state.stageIndex + 1;
    persist();
    updateView();
  }
  return true;
}

canvas.tabIndex = -1;
window.__omGame = {
  getState() {
    const { phase, path, stage } = game.state;
    const point = stage.cells[path.at(-1) ?? 0];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: point.x, z: point.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, stageIndex, path, stage, elapsed, tick, combo } = game.state;
    return { score, level: stageIndex + 1, tiles: path.length, totalTiles: stage.cells.length, elapsed, tick, combo };
  },
  sendAction(action, options) {
    const command = typeof action === 'string' ? action : action?.type ?? action?.action;
    return dispatch(command, options ?? (typeof action === 'object' ? action ?? {} : {}));
  },
  runSelfTests,
};

function pick(mode, level) {
  dispatch('select', { mode, level });
}

modePicker.addEventListener('change', () => pick(modePicker.value, selection[modePicker.value]));
stagePicker.addEventListener('change', () => pick(modePicker.value, Number(stagePicker.value)));
document.addEventListener('click', event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action) return;
  audio.unlock();
  dispatch(action);
});
sound.addEventListener('click', () => {
  audioOn = !audioOn;
  audio.setEnabled(audioOn);
  updateSound();
  persist();
});

function position(event, bounds = canvas.getBoundingClientRect()) {
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

canvas.addEventListener('pointerdown', event => {
  const { phase, stage } = game.state;
  if (phase !== 'playing' || activePointer !== null || event.button !== 0) return;
  const point = position(event);
  const hit = renderer.hit(stage, point.x, point.y);
  if (hit !== 0) return;
  audio.unlock();
  if (!dispatch('begin', stage.cells[hit])) return;
  activePointer = event.pointerId;
  cursor = point;
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(activePointer);
});

function moveTo(point) {
  const start = cursor;
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  const steps = Math.ceil(Math.hypot(dx, dy) / Math.max(1, renderer.pitch * RULES.sampleStride));
  const stage = game.state.stage;
  for (let i = 1; i <= steps && game.state.drawing; i++) {
    const hit = renderer.hit(stage, start.x + dx * i / steps, start.y + dy * i / steps);
    if (hit !== undefined) dispatch('trace', stage.cells[hit]);
  }
  if (activePointer !== null) cursor = point;
}

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== activePointer) return;
  const bounds = canvas.getBoundingClientRect();
  const samples = event.getCoalescedEvents?.() ?? [];
  for (const sample of samples) {
    if (activePointer === null) break;
    moveTo(position(sample, bounds));
  }
  if (activePointer !== null) moveTo(position(event, bounds));
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== activePointer) return;
  moveTo(position(event));
  dispatch('end');
  clearGesture();
});

function cancelPointer(event) {
  if (event.pointerId !== activePointer) return;
  clearGesture();
  dispatch('end');
}

canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
window.addEventListener('keydown', event => {
  const { phase, path, stage } = game.state;
  if (event.code === 'Escape' && (phase === 'playing' || phase === 'paused')) {
    event.preventDefault();
    dispatch(phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (event.code === 'Tab' && !overlay.hidden) {
    const end = event.shiftKey ? overlayMain : overlayAlt;
    if (document.activeElement === end) {
      event.preventDefault();
      (event.shiftKey ? overlayAlt : overlayMain).focus();
    }
    return;
  }
  if (phase !== 'playing' || activePointer !== null || event.repeat || !Object.hasOwn(arrows, event.code)) return;
  event.preventDefault();
  const [dx, dy] = arrows[event.code];
  const current = stage.cells[path.at(-1) ?? 0];
  const next = { x: current.x + dx, y: current.y + dy };
  if (stage.indexAt(next.x, next.y) === undefined) return;
  audio.unlock();
  if (!path.length) dispatch('begin', current);
  dispatch('trace', next);
});

document.addEventListener('visibilitychange', () => {
  lastTime = 0;
  if (document.hidden && game.state.phase === 'playing') dispatch('pause');
});

function frame(now) {
  const dt = lastTime ? Math.min(RULES.maxDelta, Math.max(0, (now - lastTime) / 1000)) : 0;
  lastTime = now;
  game.update(dt);
  renderer.draw(game.state, cursor, dt);
  requestAnimationFrame(frame);
}

const initialMode = Object.hasOwn(CAMPAIGNS, saved.mode) ? saved.mode : 'story';
game.action('select', { mode: initialMode, level: selection[initialMode] });
updateSound();
renderer.fit();
updateView();
new ResizeObserver(() => {
  if (activePointer !== null) {
    clearGesture();
    dispatch('end');
  }
  renderer.fit();
  renderer.layout(game.state);
}).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('one-stroke-dots');
