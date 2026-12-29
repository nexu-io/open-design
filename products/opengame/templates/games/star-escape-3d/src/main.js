import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, TRACK } from './config.js';
import { Flight, clamp, runSelfTests } from './game.js';
import { FlightView } from './renderer.js';
import { FlightAudio } from './audio.js';

const STORAGE_SLOT = 'star-escape-3d.records.v2';
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const flight = new Flight();
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const format = value => number.format(Math.floor(value));
const distance = value => `${format(value)} km`;
const sectorNumber = level => String(level + 1).padStart(2, '0');
let view;
let drag;
let screenPhase;
let primaryAction;
let previousHUD = '';
const saved = load();
const audio = new FlightAudio(saved.sound !== false);

window.__omGame = {
  getState() {
    const phase = PHASE[flight.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: flight.x, z: flight.distance } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return { score: Math.floor(flight.score), level: flight.level + 1, tick: flight.tick, distance: Math.floor(flight.distance), hull: flight.hull, combo: flight.combo, charges: flight.charges, speed: flight.speed };
  },
  sendAction(action) {
    return typeof action === 'string' ? dispatch(action) : dispatch(action?.type, action?.value ?? action?.x ?? action?.level);
  },
  runSelfTests,
};

function load() {
  try {
    const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Flight also works with storage disabled. */ }
  return {};
}

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(saved)); }
  catch { /* Records remain available for the current session. */ }
}

function recordSlot() { return flight.endless ? 'endless' : `sector-${flight.level}`; }

function saveRecord() {
  const slot = recordSlot();
  const traveled = Math.floor(flight.distance);
  if (traveled <= (saved[slot] || 0)) return;
  saved[slot] = traveled;
  persist();
}

function showTitle() {
  ui.sector.value = flight.level;
  ui['mode-sector'].setAttribute('aria-pressed', String(!flight.endless));
  ui['mode-endless'].setAttribute('aria-pressed', String(flight.endless));
  ui['title-record'].textContent = saved[recordSlot()] ? distance(saved[recordSlot()]) : '—';
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  ui.sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
}

function syncScreen() {
  if (screenPhase === flight.phase) return;
  const previous = screenPhase;
  screenPhase = flight.phase;
  ui['title-screen'].hidden = flight.phase !== 'title';
  ui.hud.hidden = flight.phase === 'title';
  ui['result-screen'].hidden = flight.phase === 'title' || flight.phase === 'playing';
  ui.pause.hidden = flight.phase !== 'playing';
  if (flight.phase === 'title') {
    showTitle();
    if (previous) ui.play.focus({ preventScroll: true });
  }
  if (flight.phase === 'playing') {
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.screen')) document.activeElement.blur();
    return;
  }
  if (flight.phase === 'title') return;
  const paused = flight.phase === 'paused';
  const won = flight.phase === 'victory';
  const hasNext = won && flight.level < LEVELS.length - 1;
  ui['result-label'].textContent = flight.sector.name;
  ui['result-title'].textContent = paused ? 'Flight paused' : won ? 'Sector cleared' : 'Hull breached';
  ui['result-stats'].hidden = paused;
  ui['result-distance'].textContent = distance(flight.distance);
  ui['result-score'].textContent = format(flight.score);
  ui['result-primary'].textContent = paused ? 'Resume' : hasNext ? 'Next sector' : 'Fly again';
  ui.retry.hidden = !paused && !hasNext;
  primaryAction = paused ? 'resume' : hasNext ? 'next_level' : 'restart';
  ui['result-primary'].focus({ preventScroll: true });
}

function syncHUD() {
  const snapshot = [flight.level, Math.floor(flight.distance), Math.floor(flight.score), flight.hull, flight.boost > 0].join('/');
  if (snapshot === previousHUD) return;
  previousHUD = snapshot;
  ui['hud-sector'].textContent = flight.sector.name;
  ui['hud-distance'].textContent = distance(flight.distance);
  ui['hud-score'].textContent = `${format(flight.score)} pts`;
  ui['hud-speed'].textContent = format(flight.speed);
  ui['hud-boost'].hidden = flight.boost <= 0;
  ui.progress.value = clamp(flight.progress, 0, 1);
  ui.hull.setAttribute('aria-label', `Hull ${flight.hull} of ${TRACK.hull}`);
  [...ui.hull.children].forEach((cell, index) => cell.classList.toggle('depleted', index >= flight.hull));
}

function dispatch(type, value) {
  if (type === 'select_level') {
    if (flight.phase !== 'title' || !flight.select(value - 1, flight.endless)) return false;
    showTitle();
    return true;
  }
  const wasRacing = flight.phase === 'playing' || flight.phase === 'paused';
  if ((type === 'title' || type === 'restart') && wasRacing) saveRecord();
  if (!flight.action(type, value)) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    ui.effects.replaceChildren();
    view?.resetEffects();
    previousHUD = '';
  }
  if (['start', 'restart', 'next_level', 'resume'].includes(type)) {
    audio.wake();
    if (type !== 'resume') audio.event('launch');
  }
  if (flight.phase !== 'playing') drag = undefined;
  syncScreen();
  syncHUD();
  return true;
}

function popup(event) {
  const label = document.createElement('div');
  label.className = event.type === 'impact' ? 'popup impact' : 'popup';
  label.style.left = `${clamp(50 + event.x * 4.4, 24, 76)}%`;
  if (event.type === 'impact') label.textContent = 'Hull hit';
  if (event.type === 'charge') label.textContent = `+${event.points}${event.combo > 1 ? ` · ×${event.combo} combo` : ''}`;
  if (event.type === 'sector') label.textContent = flight.sector.name;
  label.addEventListener('animationend', () => label.remove(), { once: true });
  ui.effects.append(label);
}

for (const [index, level] of LEVELS.entries()) ui.sector.add(new Option(`${sectorNumber(index)} / ${level.name}`, index));
ui.sector.addEventListener('change', () => dispatch('select_level', Number(ui.sector.value) + 1));
for (const [element, endless] of [[ui['mode-sector'], false], [ui['mode-endless'], true]]) {
  element.addEventListener('click', () => { flight.select(flight.level, endless); showTitle(); });
}
ui.sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  saved.sound = audio.enabled;
  persist();
  showTitle();
});
for (const [element, type] of [[ui.play, 'start'], [ui.pause, 'pause'], [ui.retry, 'restart'], [ui.hangar, 'title']]) {
  element.addEventListener('click', () => dispatch(type));
}
ui['result-primary'].addEventListener('click', () => dispatch(primaryAction));

ui.space.addEventListener('pointerdown', event => {
  if (flight.phase !== 'playing' || drag || event.button !== 0) return;
  drag = { id: event.pointerId, origin: event.clientX, target: flight.target };
  ui.space.setPointerCapture(event.pointerId);
});
ui.space.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const span = Math.min(ui.space.clientWidth, 520) * 0.69;
  dispatch('steer', drag.target + (event.clientX - drag.origin) * TRACK.limit * 2 / span);
  if (flight.target <= -TRACK.limit || flight.target >= TRACK.limit) {
    drag.origin = event.clientX;
    drag.target = flight.target;
  }
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.space.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = undefined; });
}
window.addEventListener('keydown', event => {
  if (event.target instanceof Element && event.target.closest('select') && event.key !== 'Escape') return;
  const key = event.key.toLowerCase();
  const type = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right' }[key];
  if (type && dispatch(type)) event.preventDefault();
  if (event.repeat) return;
  if (key === 'escape' || key === 'p') dispatch(flight.phase === 'paused' ? 'resume' : 'pause');
  if ((key === 'enter' || key === ' ') && document.activeElement === document.body && flight.phase === 'title') {
    event.preventDefault();
    dispatch('start');
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) dispatch('pause'); });

try {
  view = new FlightView(ui.space);
  window.addEventListener('resize', () => view.resize());
} catch (error) {
  ui['render-error'].hidden = false;
  ui.play.disabled = true;
  console.error(error);
}

syncScreen();
let lastTime;
function animate(now) {
  const dt = lastTime === undefined ? 0 : clamp((now - lastTime) / 1000, 0, 0.05);
  lastTime = now;
  if (flight.phase === 'playing') {
    flight.step(dt);
    for (const event of flight.drainEvents()) {
      audio.event(event.type, event.combo);
      if (event.type === 'victory') continue;
      if (event.type !== 'sector') view?.burst(event);
      popup(event);
    }
    if (flight.phase === 'victory' || flight.phase === 'gameover') saveRecord();
    syncHUD();
    syncScreen();
  }
  audio.update(flight);
  view?.draw(flight, dt);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
bootstrapGameSdk('star-escape-3d');
