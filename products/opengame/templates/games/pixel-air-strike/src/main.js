import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Flight, runSelfTests } from './game.js';
import { FlightRenderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const game = new Flight();
const sound = new FlightAudio();
const STORAGE_SLOT = 'pixel-air-strike.record.v2';
const directions = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};
const inputKeys = new Set();
const ui = Object.fromEntries([
  'identity', 'hud', 'score', 'flight-stage', 'hull', 'power', 'progress', 'title-screen',
  'campaign', 'endless', 'stage-number', 'stage-name', 'stage-prev', 'stage-next', 'play', 'pause',
  'result-screen', 'result-kicker', 'result-title', 'result-copy', 'result-primary', 'retry', 'menu', 'mute', 'best',
].map(id => [id, byId(id)]));
let renderer;
let drag = null;
let best = 0;
let storedBest = 0;
let resultAction = 'resume';
let shownPhase;
try {
  const saved = Number(sdkStorage.getItem(STORAGE_SLOT));
  best = Number.isSafeInteger(saved) && saved >= 0 ? saved : 0;
  storedBest = best;
} catch {}

const pad = (value, width = 2) => String(value).padStart(width, '0');

function stopInput() {
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  drag = null;
  inputKeys.clear();
}

function saveScore() {
  if (best <= storedBest) return;
  try {
    sdkStorage.setItem(STORAGE_SLOT, String(best));
    storedBest = best;
  } catch {}
}

function syncUI() {
  const title = game.phase === 'title';
  const flight = game.phase === 'playing';
  const endless = game.mode === 'endless';
  const stage = pad(game.index + 1) + ' / ' + pad(STAGES.length);
  const finalStage = game.index === STAGES.length - 1;
  ui.identity.hidden = !title;
  ui['title-screen'].hidden = !title;
  ui.hud.hidden = title;
  ui.pause.hidden = !flight;
  ui['result-screen'].hidden = title || flight;
  ui['stage-number'].textContent = endless ? 'HIGH SCORE MODE' : 'STAGE ' + stage;
  ui['stage-name'].textContent = endless ? 'Endless Sortie' : game.stage.name;
  ui['stage-prev'].disabled = endless;
  ui['stage-next'].disabled = endless;
  ui.campaign.setAttribute('aria-pressed', !endless);
  ui.endless.setAttribute('aria-pressed', endless);
  ui.mute.setAttribute('aria-pressed', sound.muted);
  ui.mute.setAttribute('aria-label', sound.muted ? 'Unmute audio' : 'Mute audio');
  ui.retry.textContent = endless ? 'Restart sortie' : 'Retry stage';
  ui['result-copy'].hidden = game.phase === 'paused';
  if (game.phase === 'paused') {
    ui['result-kicker'].textContent = game.stage.name;
    ui['result-title'].textContent = 'Flight paused';
    ui['result-primary'].textContent = 'RESUME';
    ui.retry.hidden = false;
    ui.menu.hidden = false;
    resultAction = 'resume';
  } else if (game.phase === 'victory') {
    ui['result-kicker'].textContent = game.stage.name;
    ui['result-title'].textContent = finalStage ? 'Campaign complete' : 'Stage clear';
    ui['result-copy'].textContent = 'Score ' + pad(game.score, 6);
    ui['result-primary'].textContent = finalStage ? 'FLIGHT MENU' : 'NEXT STAGE';
    ui.retry.hidden = false;
    ui.menu.hidden = finalStage;
    resultAction = finalStage ? 'title' : 'next_level';
  } else if (game.phase === 'gameover') {
    ui['result-kicker'].textContent = endless ? 'Endless Sortie' : game.stage.name;
    ui['result-title'].textContent = 'Fighter down';
    ui['result-copy'].textContent = 'Score ' + pad(game.score, 6) + '  /  Best ' + pad(best, 6);
    ui['result-primary'].textContent = 'TRY AGAIN';
    ui.retry.hidden = true;
    ui.menu.hidden = false;
    resultAction = 'restart';
  }
  if (shownPhase && shownPhase !== game.phase) {
    if (title) ui.play.focus({ preventScroll: true });
    else if (!flight) ui['result-primary'].focus({ preventScroll: true });
    else if (document.activeElement?.closest('#title-screen, #result-screen')) document.activeElement.blur();
  }
  shownPhase = game.phase;
  updateHUD();
}

const hudCache = {};
function hudText(id, value) {
  if (hudCache[id] === value) return;
  hudCache[id] = value;
  ui[id].textContent = value;
}

function updateHUD() {
  hudText('best', pad(best, 6));
  if (!game.player || game.phase === 'title') return;
  const p = game.player;
  hudText('score', pad(game.score, 6));
  hudText('power', p.power);
  hudText('flight-stage', (game.mode === 'endless' ? 'LAP ' + (game.lap + 1) + '  /  ' : 'STAGE ') + pad(game.index + 1) + ' / ' + pad(STAGES.length));
  if (hudCache.hull !== p.hull) {
    hudCache.hull = p.hull;
    [...ui.hull.children].forEach((pip, i) => pip.classList.toggle('spent', i >= p.hull));
    ui.hull.setAttribute('aria-label', p.hull + ' hull remaining');
  }
  const waveProgress = Math.round(100 * (game.wave - (game.enemies.length && game.wave > 0 ? .4 : 0)) / game.stage.waves.length);
  if (hudCache.progress !== waveProgress) {
    hudCache.progress = waveProgress;
    ui.progress.style.transform = 'scaleX(' + waveProgress / 100 + ')';
  }
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  let changed;
  switch (type) {
    case 'start': {
      if (game.phase !== 'title') return false;
      const mode = input.mode ?? game.mode;
      const index = input.level === undefined ? (mode === 'endless' ? 0 : game.index) : Number(input.level) - 1;
      if (!Number.isInteger(index) || !STAGES[index] || !game.setMode(mode)) return false;
      game.select(index);
      sound.unlock();
      changed = game.start();
      break;
    }
    case 'restart': {
      sound.unlock();
      if (game.mode === 'endless') game.index = 0;
      changed = game.start();
      break;
    }
    case 'pause': changed = game.pause(); break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      sound.unlock();
      changed = game.resume();
      break;
    case 'next_level': changed = game.nextLevel(); break;
    case 'title':
      saveScore();
      changed = game.toTitle();
      break;
    case 'select_stage': changed = game.select(Number(input.level) - 1); break;
    case 'select_mode': changed = game.setMode(input.mode); break;
    case 'fire':
    case 'shoot': return game.fire();
    case 'move':
    case 'steer':
    case 'drag': {
      if (game.phase !== 'playing') return false;
      const p = game.player;
      return game.steer(input.x ?? p.targetX + (input.dx ?? 0), input.z ?? input.y ?? p.targetY + (input.dy ?? 0));
    }
    case 'left':
    case 'right':
    case 'up':
    case 'down': {
      if (game.phase !== 'playing') return false;
      const p = game.player;
      const [x, y] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[type];
      return game.steer(p.targetX + x * 32, p.targetY + y * 32);
    }
    case 'mute':
      sound.setMuted(!sound.muted);
      if (!sound.muted) sound.unlock();
      changed = true;
      break;
    default: return false;
  }
  if (!changed) return false;
  if (['start', 'restart', 'pause', 'title', 'next_level'].includes(type)) stopInput();
  if (type === 'pause') saveScore();
  syncUI();
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => ({ ...game.getStats(), best }),
  sendAction,
  runSelfTests,
};

renderer = new FlightRenderer(canvas);
renderer.resize();
window.addEventListener('resize', () => renderer.resize());
new ResizeObserver(() => renderer.resize()).observe(canvas);
window.addEventListener('pagehide', saveScore);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

ui.play.addEventListener('click', () => sendAction('start'));
ui.campaign.addEventListener('click', () => sendAction({ type: 'select_mode', mode: 'campaign' }));
ui.endless.addEventListener('click', () => sendAction({ type: 'select_mode', mode: 'endless' }));
for (const [id, step] of [['stage-prev', -1], ['stage-next', 1]]) {
  ui[id].addEventListener('click', () => sendAction({ type: 'select_stage', level: (game.index + step + STAGES.length) % STAGES.length + 1 }));
}
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.menu.addEventListener('click', () => sendAction('title'));
ui.mute.addEventListener('click', () => sendAction('mute'));
ui['result-primary'].addEventListener('click', () => sendAction(resultAction));

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  drag = {
    id: event.pointerId, x: event.clientX, y: event.clientY, px: game.player.x, py: game.player.y,
    scaleX: FIELD.width / rect.width, scaleY: FIELD.height / rect.height,
  };
  canvas.setPointerCapture(event.pointerId);
  game.steer(drag.px, drag.py);
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  game.steer(drag.px + (event.clientX - drag.x) * drag.scaleX, drag.py + (event.clientY - drag.y) * drag.scaleY);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (drag?.id === event.pointerId) drag = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.repeat && ['Escape', 'Enter'].includes(event.code)) return;
  if (event.code === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (event.code === 'Enter' && game.phase === 'title' && !event.target.closest?.('button')) {
    event.preventDefault();
    sendAction('start');
  } else if (game.phase === 'playing' && directions[event.code]) {
    event.preventDefault();
    inputKeys.add(event.code);
  } else if (game.phase === 'playing' && event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    sendAction('fire');
  }
});
window.addEventListener('keyup', event => {
  if (inputKeys.delete(event.code) && !inputKeys.size && !drag && game.phase === 'playing') game.steer(game.player.x, game.player.y);
});
window.addEventListener('blur', () => {
  if (game.phase === 'playing') sendAction('pause');
});

let last = performance.now();
let time = 0;
let lastSave = 0;
function frame(now) {
  const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
  last = now;
  if (game.phase !== 'paused') time += dt;
  if (game.phase === 'playing') {
    if (inputKeys.size && !drag) {
      let x = 0;
      let y = 0;
      for (const code of inputKeys) {
        x += directions[code][0];
        y += directions[code][1];
      }
      game.steer(game.player.x + Math.sign(x) * 84, game.player.y + Math.sign(y) * 84);
    }
    game.update(dt);
    best = Math.max(best, game.score);
    if (now - lastSave > 1000 || game.phase !== 'playing') {
      saveScore();
      lastSave = now;
    }
  }
  if (game.events.length) {
    for (const event of game.events) sound.play(event);
    renderer.effects(game.events);
    game.events.length = 0;
  }
  if (game.phase !== 'paused') renderer.advance(dt);
  if (shownPhase !== game.phase) {
    stopInput();
    syncUI();
  } else updateHUD();
  sound.update(game.phase === 'playing', game.pressure);
  renderer.draw(game, time);
  requestAnimationFrame(frame);
}

syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('pixel-air-strike');
