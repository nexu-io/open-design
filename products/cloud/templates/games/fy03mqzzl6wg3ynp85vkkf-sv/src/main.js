import { bootstrapGameSdk } from './sdk.js';
import { RADII, STAGES, STEPS } from './config.js';
import { Orbit, cellAt, cellId, runSelfTests } from './game.js';
import { Radar } from './renderer.js';
import { OrbitAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'scope', 'heading', 'tempo', 'stage-index', 'stage-name', 'prev', 'next', 'play', 'free', 'signal',
  'mode-detail', 'play-stage', 'transport-state', 'meter-value', 'meter-label', 'prompt', 'modal',
  'result-label', 'result-title', 'result-detail', 'continue', 'back', 'pause', 'sound', 'clear',
  'visual-status', 'scene-label',
].map(id => [id, byId(id)]));
const instrument = document.querySelector('.instrument');
const orbit = new Orbit();
const radar = new Radar(ui.scope);
const audio = new OrbitAudio();
const pad = (value, width = 2) => String(value).padStart(width, '0');
let stroke;
let selection;
let keyboardActive = false;
let displayPhase = '';

function showStats() {
  const signal = orbit.mode === 'signal';
  const { score, nodes, combo } = orbit.getStats();
  const value = pad(signal ? score : nodes);
  const label = signal ? 'SCORE' : 'NOTES';
  const prompt = signal
    ? `Fill the outlined slots. Sweep them in one turn. ${combo}/${orbit.targets.length}`
    : 'Tap to toggle notes. Swipe to draw or erase.';
  if (ui['meter-value'].textContent !== value) ui['meter-value'].textContent = value;
  if (ui['meter-label'].textContent !== label) ui['meter-label'].textContent = label;
  if (ui.prompt.textContent !== prompt) ui.prompt.textContent = prompt;
}

function refresh() {
  const phase = orbit.phase;
  const focusChanged = phase !== displayPhase;
  displayPhase = phase;
  const signal = orbit.mode === 'signal';
  instrument.dataset.phase = phase;
  instrument.dataset.mode = orbit.mode;
  ui['stage-index'].textContent = `STAGE ${pad(orbit.level + 1)} / ${pad(STAGES.length)}`;
  ui['stage-name'].textContent = ui['play-stage'].textContent = orbit.stage.name;
  ui.tempo.textContent = pad(orbit.stage.bpm, 3) + ' BPM';
  ui.prev.disabled = orbit.level === 0;
  ui.next.disabled = orbit.level === STAGES.length - 1;
  ui.free.setAttribute('aria-pressed', String(!signal));
  ui.signal.setAttribute('aria-pressed', String(signal));
  ui['mode-detail'].textContent = signal
    ? 'Fill the marked slots and play them in one sweep.'
    : 'An open canvas with no score or timer.';
  ui['scene-label'].textContent = signal ? 'SIGNAL RUN' : 'FREE LOOP';
  ui['transport-state'].textContent = { playing: 'LIVE SWEEP', paused: 'SWEEP PAUSED', win: 'SWEEP COMPLETE' }[phase] || '';
  ui.pause.disabled = ui.clear.disabled = phase !== 'playing';
  ui.sound.textContent = audio.muted ? 'Unmute' : 'Mute';
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.modal.hidden = phase !== 'paused' && phase !== 'win' && phase !== 'loss';
  ui.scope.tabIndex = phase === 'playing' ? 0 : -1;
  if (!ui.modal.hidden) {
    const paused = phase === 'paused';
    const finished = phase === 'win' && orbit.level === STAGES.length - 1;
    ui['result-label'].textContent = paused ? 'TRANSPORT' : 'SIGNAL RUN';
    ui['result-title'].textContent = paused ? 'Sweep paused' : finished ? 'All stages complete' : 'Pattern received';
    ui['result-detail'].textContent = paused ? 'Your pattern is ready when you are.' :
      orbit.score.toLocaleString('en') + ' points · ' + orbit.combo + ' matched notes';
    ui.continue.textContent = paused ? 'RESUME' : finished ? 'PLAY AGAIN' : 'NEXT STAGE';
    if (focusChanged) ui.continue.focus({ preventScroll: true });
  } else if (focusChanged && phase === 'ready' && document.activeElement !== document.body) {
    ui.play.focus({ preventScroll: true });
  }
  showStats();
}

function edit(ring, step, intent) {
  const event = orbit.edit(ring, step, intent);
  if (!event) return false;
  radar.flash(event, true);
  if (event.adding) audio.note(ring, step, orbit.stage, true);
  showStats();
  return true;
}

function begin() {
  audio.unlock();
  audio.transport(true);
  orbit.start();
  radar.reset();
  selection = stroke = undefined;
  keyboardActive = false;
  refresh();
  ui.scope.focus({ preventScroll: true });
  return true;
}

function sendAction(action) {
  const { type, ring, step, level, mode, x, y, intent } = typeof action === 'string'
    ? { type: action } : action || {};
  switch (type) {
    case 'start': return orbit.phase === 'ready' && begin();
    case 'restart': return begin();
    case 'pause':
      if (orbit.phase !== 'playing') return false;
      orbit.phase = 'paused';
      audio.transport(false);
      stroke = undefined;
      break;
    case 'resume':
      if (orbit.phase !== 'paused') return false;
      orbit.phase = 'playing';
      audio.unlock();
      audio.transport(true);
      refresh();
      ui.scope.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (orbit.level >= STAGES.length - 1) return false;
      orbit.level++;
      return orbit.phase === 'ready' ? (refresh(), true) : begin();
    case 'select_stage':
      if (!orbit.select(level - 1, mode)) return false;
      break;
    case 'select_mode':
      if (!orbit.select(orbit.level, mode)) return false;
      break;
    case 'clear':
      if (!orbit.clear()) return false;
      radar.reset();
      stroke = undefined;
      break;
    case 'mute':
      audio.setMuted(!audio.muted);
      break;
    case 'title':
      audio.transport(false);
      orbit.title();
      radar.reset();
      stroke = selection = undefined;
      break;
    case 'tap':
    case 'toggle_note':
    case 'place_note':
    case 'remove_note':
    case 'swipe': {
      const cell = Number.isFinite(x) && Number.isFinite(y) ? cellAt(x, y) : { ring, step };
      const operation = type === 'place_note' ? 'add' : type === 'remove_note' ? 'erase' : intent;
      return Boolean(cell && edit(cell.ring, cell.step, operation));
    }
    default: return false;
  }
  refresh();
  return true;
}

// Actions accept strings or objects with a type. Note coordinates are normalized
// around the radar center, or passed as zero-based ring and step indices.
window.__omGame = {
  getState: () => orbit.getState(),
  getStats: () => orbit.getStats(),
  sendAction,
  runSelfTests,
};

for (const [id, action] of Object.entries({ play: 'start', pause: 'pause', clear: 'clear', sound: 'mute', back: 'title' })) {
  ui[id].addEventListener('click', () => sendAction(action));
}
for (const mode of ['free', 'signal']) {
  ui[mode].addEventListener('click', () => sendAction({ type: 'select_mode', mode }));
}
ui.prev.addEventListener('click', () => sendAction({ type: 'select_stage', level: orbit.level }));
ui.next.addEventListener('click', () => sendAction('next_level'));
ui.continue.addEventListener('click', () => {
  if (orbit.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});

ui.scope.addEventListener('pointerdown', event => {
  if (stroke || event.button !== 0 || orbit.phase !== 'playing') return;
  const x = event.clientX;
  const y = event.clientY;
  const box = ui.scope.getBoundingClientRect();
  const cell = cellAt(...radar.normalized(x, y, box));
  keyboardActive = false;
  audio.unlock();
  const paint = cell ? (orbit.nodes.has(cellId(cell.ring, cell.step)) ? 'erase' : 'add') : null;
  stroke = { id: event.pointerId, x, y, box, paint };
  ui.scope.setPointerCapture(event.pointerId);
  if (cell) edit(cell.ring, cell.step, paint);
});

ui.scope.addEventListener('pointermove', event => {
  if (event.pointerId !== stroke?.id) return;
  const x = event.clientX;
  const y = event.clientY;
  const distance = Math.hypot(x - stroke.x, y - stroke.y);
  const samples = Math.min(160, Math.ceil(distance / Math.max(2, radar.radius / 34)));
  for (let i = 1; i <= samples; i++) {
    const ratio = i / samples;
    const cell = cellAt(...radar.normalized(stroke.x + (x - stroke.x) * ratio, stroke.y + (y - stroke.y) * ratio, stroke.box));
    if (!cell) continue;
    stroke.paint ||= orbit.nodes.has(cellId(cell.ring, cell.step)) ? 'erase' : 'add';
    edit(cell.ring, cell.step, stroke.paint);
  }
  stroke.x = x;
  stroke.y = y;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.scope.addEventListener(type, event => { if (event.pointerId === stroke?.id) stroke = undefined; });
}

ui.scope.addEventListener('keydown', event => {
  if (orbit.phase !== 'playing' ||
      !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  keyboardActive = true;
  selection ||= { ring: 0, step: 0 };
  if (event.key === 'ArrowUp') selection.ring = Math.min(RADII.length - 1, selection.ring + 1);
  if (event.key === 'ArrowDown') selection.ring = Math.max(0, selection.ring - 1);
  if (event.key === 'ArrowLeft') selection.step = (selection.step + STEPS - 1) % STEPS;
  if (event.key === 'ArrowRight') selection.step = (selection.step + 1) % STEPS;
  if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
    audio.unlock();
    edit(selection.ring, selection.step);
  }
});
ui.scope.addEventListener('blur', () => { keyboardActive = false; });
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') sendAction(orbit.phase === 'paused' ? 'resume' : 'pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

let heading = -1;
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.max(0, Math.min(0.05, (now - previous) / 1000));
  previous = now;
  const playing = orbit.phase === 'playing';
  for (const event of orbit.advance(dt)) {
    radar.flash(event, false, !playing);
    if (playing) audio.note(event.ring, event.step, orbit.stage);
  }
  if (orbit.phase === 'playing' || orbit.phase === 'ready' || playing) {
    const headingNow = Math.floor((orbit.cursor % STEPS + STEPS) % STEPS * 360 / STEPS);
    if (headingNow !== heading) {
      heading = headingNow;
      ui.heading.textContent = 'AZ ' + pad(heading, 3) + '°';
      if (playing && orbit.mode === 'signal') showStats();
    }
  }
  if (playing && orbit.phase !== 'playing') refresh();
  radar.draw(orbit, dt, keyboardActive && selection);
  requestAnimationFrame(frame);
}

refresh();
requestAnimationFrame(frame);

const background = new Image();
const visualStatus = ui['visual-status'];
let dismissStatus;
function status(message, duration) {
  clearTimeout(dismissStatus);
  visualStatus.textContent = message;
  visualStatus.hidden = !message;
  if (duration) dismissStatus = setTimeout(() => status(''), duration);
}
const loading = setTimeout(() => status('Loading background…'), 180);
const fallback = setTimeout(() => status('Background timed out', 1400), 1500);
background.onload = () => {
  clearTimeout(loading);
  clearTimeout(fallback);
  instrument.classList.add('has-image');
  status('');
};
background.onerror = () => {
  clearTimeout(loading);
  clearTimeout(fallback);
  status('Background unavailable', 1400);
};
background.src = './assets/bg.jpg';
bootstrapGameSdk('fy03mqzzl6wg3ynp85vkkf-sv');
