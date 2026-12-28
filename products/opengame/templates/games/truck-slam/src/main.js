import { bootstrapGameSdk } from './sdk.js';
import { STAGES, TRUCK } from './config.js';
import { Game, clamp, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TruckAudio } from './audio.js';

const game = new Game();
window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const renderer = new Renderer(ui.track);
const audio = new TruckAudio();
const number = new Intl.NumberFormat('en');
let previous = 0;
let visualTime = 0;
let shownPhase;

function sendAction(action) {
  if (typeof action !== 'string') return false;
  const phase = game.phase;
  if (!game.act(action)) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(action)) renderer.reset();
  if (phase !== game.phase) audio.update(game);
  updateHud();
  return true;
}

function act(action) {
  audio.unlock();
  return sendAction(action);
}

function label(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function bar(element, amount) {
  element.style.transform = 'scaleX(' + clamp(amount, 0, 1) + ')';
}

function updateHud() {
  const { phase, level, stage } = game;
  const title = phase === 'ready';
  const overlay = phase === 'paused' || phase === 'win' || phase === 'loss';
  const stageNumber = String(level + 1).padStart(2, '0');
  const final = level === STAGES.length - 1;

  if (shownPhase !== phase) {
    ui.cabinet.dataset.phase = phase;
    ui.title.hidden = ui.legend.hidden = ui.route.hidden = !title;
    ui.hud.hidden = title;
    ui.hud.inert = overlay;
    ui.overlay.hidden = !overlay;
    if (overlay) {
      const paused = phase === 'paused';
      const won = phase === 'win';
      ui['overlay-label'].textContent = 'STAGE ' + stageNumber + ' / ' + stage.name.toUpperCase();
      ui['overlay-heading'].textContent = paused ? 'Pit stop' : won ? final ? 'Circuit complete' : 'Stage clear' : 'Run ended';
      ui['overlay-copy'].textContent = paused ? 'Your truck is waiting.' : won
        ? number.format(game.score) + ' points · ' + game.hits + ' objects smashed.'
        : game.hull ? 'You smashed ' + game.hits + ' of ' + stage.goal + ' targets. Line up more hits.'
          : 'Truck wrecked. Use Slam to break barricades and rivals safely.';
      ui.continue.textContent = paused ? 'RESUME' : won ? final ? 'STAGE SELECT' : 'NEXT STAGE' : 'TRY AGAIN';
      ui['stage-select'].hidden = won && final;
      ui.continue.focus({ preventScroll: true });
    } else if (shownPhase !== undefined) {
      if (title) ui.play.focus({ preventScroll: true });
      else if (shownPhase === 'paused') ui.pause.focus({ preventScroll: true });
    }
    shownPhase = phase;
  }

  if (title) {
    ui['stage-count'].textContent = 'STAGE ' + stageNumber + ' / ' + STAGES.length;
    ui['stage-name'].textContent = stage.name;
    ui.prev.disabled = level === 0;
    ui.next.disabled = final;
    return;
  }

  label(ui['run-stage'], stageNumber + ' / ' + stage.name.toUpperCase());
  label(ui.score, number.format(game.score));
  label(ui.distance, Math.ceil(stage.length - game.z) + ' M TO FINISH');
  label(ui.quota, Math.min(game.hits, stage.goal) + ' / ' + stage.goal + ' SMASHED');
  label(ui.charge, Math.floor(game.charge) + '%');
  const charged = String(game.charge >= TRUCK.boostCost && game.boostTime <= 0);
  if (ui.boost.dataset.charged !== charged) {
    ui.boost.dataset.charged = charged;
    ui.boost.setAttribute('aria-disabled', String(charged === 'false'));
  }
  label(ui.tip, game.z < 75 ? 'Tap a lane, swipe, or use arrows. Break crates to score.'
    : game.z < 225 ? 'Slam through rivals and barricades. Dodge them while recharging.'
      : game.hits >= stage.goal ? 'Target met. Reach the finish.' : 'Keep smashing to meet the target.');
  bar(ui.progress, game.z / stage.length);
  bar(ui.hull, game.hull / TRUCK.hull);
  bar(ui.energy, game.charge / 100);
}

function continueRun() {
  act(game.phase === 'paused' ? 'resume' : game.phase === 'win'
    ? game.level === STAGES.length - 1 ? 'title' : 'next_level' : 'restart');
}

ui.play.onclick = () => act('start');
ui.prev.onclick = () => sendAction('select_previous');
ui.next.onclick = () => sendAction('select_next');
ui.pause.onclick = () => act('pause');
ui.boost.onclick = () => act('slam');
ui.continue.onclick = continueRun;
ui['stage-select'].onclick = () => sendAction('title');
ui.sound.onclick = () => {
  audio.unlock();
  const muted = audio.mute();
  ui.sound.textContent = muted ? 'SOUND OFF' : 'SOUND ON';
  ui.sound.setAttribute('aria-pressed', String(muted));
};

const controls = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'slam', ArrowDown: 'brake', ' ': 'slam' };
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const { key } = event;
  const button = event.target instanceof HTMLButtonElement;
  const toggle = key === 'Escape' || key.toLowerCase() === 'p';
  if (toggle && !event.repeat && ['paused', 'playing'].includes(game.phase)) {
    event.preventDefault();
    act(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (game.phase === 'ready' && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    event.preventDefault();
    if (!event.repeat) sendAction(key === 'ArrowLeft' ? 'select_previous' : 'select_next');
  } else if (game.phase === 'playing' && controls[key] && !(key === ' ' && button)) {
    event.preventDefault();
    if (!event.repeat) act(controls[key]);
  } else if (!button && key === 'Enter' && !event.repeat) {
    if (game.phase === 'ready') act('start');
    else if (game.phase !== 'playing') continueRun();
  }
});

let gesture;
ui.track.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
  ui.track.setPointerCapture(event.pointerId);
  audio.unlock();
});
ui.track.addEventListener('pointercancel', () => { gesture = undefined; });
ui.track.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  gesture = undefined;
  if (Math.max(Math.abs(dx), Math.abs(dy)) > 19) {
    act(Math.abs(dx) > Math.abs(dy) ? dx < 0 ? 'left' : 'right' : dy < 0 ? 'slam' : 'brake');
  } else {
    const bounds = ui.track.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left) / bounds.width;
    const target = fraction < .35 ? -1 : fraction > .65 ? 1 : 0;
    if (target === 0) act('center');
    else if (target !== game.lane) {
      if (game.lane === -target) act('center');
      act(target < 0 ? 'left' : 'right');
    }
  }
});

document.addEventListener('visibilitychange', () => {
  previous = 0;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previous ? clamp((now - previous) / 1000, 0, .05) : 0;
  previous = now;
  if (game.phase !== 'paused') visualTime += dt;
  if (game.phase === 'playing') game.step(dt);
  renderer.draw(game, visualTime, game.phase === 'paused' ? 0 : dt);
  for (const event of game.events) {
    renderer.impact(event);
    audio.play(event);
  }
  game.events.length = 0;
  audio.update(game);
  if (game.phase === 'playing' || game.phase !== shownPhase) updateHud();
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(ui.cabinet);
renderer.resize();
updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('truck-slam');
