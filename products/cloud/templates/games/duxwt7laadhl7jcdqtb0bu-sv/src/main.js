import { bootstrapGameSdk } from './sdk.js';
import { CORE, PALETTES, STAGES, clamp } from './config.js';
import { CoreAudio } from './audio.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'orbit', 'game-tools', 'sound', 'pause', 'title-screen', 'stage', 'play', 'hud',
  'stage-index', 'stage-name', 'time', 'pulses', 'score', 'signal', 'speed', 'energy',
  'count', 'gauge', 'band', 'needle', 'hint', 'overlay', 'overlay-label', 'overlay-title',
  'overlay-detail', 'continue', 'continue-label', 'restart', 'menu', 'boot'
].map(id => [id, byId(id)]));
const game = new Game();
const audio = new CoreAudio();
let pointer = null;
let keyboardCharge = false;
let pendingTap = null;
let currentPhase;
let feedback = '';
let feedbackUntil = 0;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests
};

const renderer = new Renderer(ui.orbit);
const formatScore = new Intl.NumberFormat('en-US');
audio.enabled = true;
ui.stage.replaceChildren(...STAGES.map(({ name }, index) => {
  const number = String(index + 1).padStart(2, '0');
  return new Option(number + '  /  ' + name, String(index));
}));

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data.type !== 'string') return false;
  const before = game.phase;
  const accepted = game.action(data.type, data);
  if (accepted && ['start', 'restart', 'next_level', 'menu'].includes(data.type)) {
    renderer.clearEffects();
    clearControls();
    feedback = '';
    ui.stage.value = String(game.level);
    if (game.phase === 'playing') audio.play({ type: 'start' }, game.stage.pitch);
  }
  if (before !== game.phase) clearControls();
  present();
  return accepted;
}

function setText(element, text) {
  const next = String(text);
  if (element.textContent !== next) element.textContent = next;
}

function renderPhase() {
  if (currentPhase === game.phase) return;
  const last = currentPhase;
  const phase = game.phase;
  currentPhase = phase;
  ui['title-screen'].hidden = phase !== 'title';
  ui.hud.hidden = phase === 'title';
  ui.pause.hidden = phase !== 'playing';
  ui.overlay.hidden = phase === 'title' || phase === 'playing';
  ui['game-tools'].inert = !ui.overlay.hidden;
  ui.orbit.inert = ui.hud.inert = !ui.overlay.hidden;
  if (phase === 'playing') {
    if (last && document.activeElement !== document.body) ui.orbit.focus({ preventScroll: true });
    return;
  }
  if (phase === 'title') {
    if (last) ui.play.focus({ preventScroll: true });
    return;
  }

  const paused = phase === 'paused';
  const won = phase === 'victory';
  const finished = won && game.level === STAGES.length - 1;
  setText(ui['overlay-label'], paused ? 'Stage paused' : won ? 'Stage clear' : 'Stage failed');
  setText(ui['overlay-title'], paused ? 'Take a breath' : finished ? 'All stages clear' : won ? 'Core stabilized' : 'Time expired');
  setText(ui['overlay-detail'], paused ? 'Resume when you’re ready to charge the core.' :
    formatScore.format(game.score) + ' points · ' + game.pulses + ' of ' + game.stage.goal + ' pulses synchronized');
  setText(ui['continue-label'], paused ? 'RESUME' : finished ? 'PLAY AGAIN' : won ? 'NEXT STAGE' : 'TRY AGAIN');
  ui.restart.hidden = !paused;
  ui.continue.focus({ preventScroll: true });
}

function present() {
  renderPhase();
  if (game.phase === 'title') return;
  const [lo, hi] = game.band;
  const seconds = Math.ceil(game.remaining);
  const energy = Math.round(game.energy * 100);
  const hot = game.tripped || (game.holding && game.energy > hi);
  setText(ui['stage-index'], 'Stage ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length);
  setText(ui['stage-name'], game.stage.name);
  setText(ui.time, Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
  ui.time.parentElement.dataset.low = String(seconds <= 7);
  setText(ui.pulses, game.pulses + ' / ' + game.stage.goal + ' pulses');
  setText(ui.score, formatScore.format(game.score) + ' pts');
  setText(ui.speed, (game.speed / (Math.PI * 2)).toFixed(2) + '×');
  setText(ui.energy, energy + '%');
  setText(ui.count, game.particles + '/' + CORE.maxParticles);
  ui.band.style.left = lo * 100 + '%';
  ui.band.style.width = (hi - lo) * 100 + '%';
  ui.needle.style.left = energy + '%';
  ui.gauge.setAttribute('aria-valuenow', energy);
  setText(ui.signal, game.holding ?
    game.tripped ? 'Overheat · let go to reset' : hot ? 'Past the band' : game.inBand ? 'Release now' : 'Charging' :
    game.age < feedbackUntil && feedback ? feedback : 'Hold to charge');
  ui.signal.dataset.tone = hot ? 'hot' : 'normal';
  setText(ui.hint, 'Hold & release in the bright band · Tap to recolor · Double tap to add');
}

function clearControls() {
  if (pendingTap) clearTimeout(pendingTap.timer);
  pendingTap = null;
  if (pointer && ui.orbit.hasPointerCapture(pointer.id)) ui.orbit.releasePointerCapture(pointer.id);
  pointer = null;
  keyboardCharge = false;
}

function clearPointer(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = null;
  game.cancelCharge();
}

function tap(x, y) {
  const now = performance.now();
  if (pendingTap && now - pendingTap.time <= CORE.doubleTapMs && Math.hypot(x - pendingTap.x, y - pendingTap.y) <= 40) {
    clearTimeout(pendingTap.timer);
    pendingTap = null;
    sendAction('double_tap');
    return;
  }
  if (pendingTap) {
    clearTimeout(pendingTap.timer);
    sendAction('tap');
  }
  pendingTap = {
    x, y, time: now,
    timer: setTimeout(() => {
      pendingTap = null;
      sendAction('tap');
    }, CORE.doubleTapMs)
  };
}

ui.orbit.tabIndex = -1;
ui.orbit.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || pointer || keyboardCharge || !['title', 'playing'].includes(game.phase)) return;
  event.preventDefault();
  audio.unlock();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), moved: false };
  ui.orbit.setPointerCapture(event.pointerId);
  game.charge();
});
ui.orbit.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer.moved ||= Math.hypot(dx, dy) > CORE.swipePixels;
  if (pointer.moved) game.action('swipe', { direction: clamp((dx - dy * .32) / 95, -1, 1) });
});
ui.orbit.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const quick = !pointer.moved && performance.now() - pointer.time < CORE.tapSeconds * 1000;
  pointer = null;
  sendAction('release');
  if (quick && ['title', 'playing'].includes(game.phase)) tap(event.clientX, event.clientY);
});
ui.orbit.addEventListener('pointercancel', clearPointer);
ui.orbit.addEventListener('lostpointercapture', clearPointer);
ui.orbit.addEventListener('contextmenu', event => event.preventDefault());

ui.stage.addEventListener('change', () => game.select(Number(ui.stage.value)));
ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.sound.addEventListener('click', () => {
  const active = audio.toggle();
  setText(ui.sound, active ? 'Sound on' : 'Sound off');
  ui.sound.setAttribute('aria-pressed', String(active));
});
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.restart.addEventListener('click', () => sendAction('restart'));
ui.menu.addEventListener('click', () => sendAction('menu'));
ui.continue.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.level < STAGES.length - 1) sendAction('next_level');
  else sendAction('restart');
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (!['title', 'playing'].includes(game.phase) || event.target.closest?.('input, select, button')) return;
  if (event.code === 'Space' && game.phase === 'playing' && !pointer) {
    event.preventDefault();
    audio.unlock();
    keyboardCharge = game.charge();
  }
  if (event.code === 'KeyC') { audio.unlock(); sendAction('tap'); }
  if (event.code === 'KeyV') { audio.unlock(); sendAction('double_tap'); }
});
window.addEventListener('keyup', event => {
  if (event.code !== 'Space' || !keyboardCharge) return;
  event.preventDefault();
  keyboardCharge = false;
  sendAction('release');
});

function autoPause() {
  if (game.phase === 'playing') sendAction('pause');
  audio.update(0, false, game.stage.pitch);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) autoPause(); });
window.addEventListener('blur', autoPause);
window.addEventListener('resize', () => renderer.resize());

ui.sound.textContent = 'Sound on';
ui.sound.setAttribute('aria-pressed', 'true');
present();
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(CORE.maxFrame, (now - previous) / 1000);
  previous = now;
  if (dt) game.update(dt);
  for (const event of game.events) {
    renderer.effect(event, game);
    audio.play(event, game.stage.pitch);
    if (event.type === 'pulse') feedback = event.perfect ? 'Perfect resonance' : 'Pulse synchronized';
    if (event.type === 'miss') feedback = event.high ? 'Release a little earlier' : 'Hold a little longer';
    if (event.type === 'style') feedback = PALETTES[game.palette].name + ' palette';
    if (event.type === 'particle') feedback = 'Particle added';
    if (event.type === 'limit') feedback = 'Orbit full';
    if (event.type === 'overheat') feedback = 'Core cooling';
    feedbackUntil = game.age + 1.25;
  }
  game.events.length = 0;
  audio.update(game.energy, game.phase === 'playing' && game.holding && !game.tripped, game.stage.pitch);
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  present();
  if (!ui.boot.hidden) ui.boot.hidden = true;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('duxwt7laadhl7jcdqtb0bu-sv');
