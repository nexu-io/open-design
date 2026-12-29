import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ENDLESS, SKINS, STAGES, WORLD } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, loadArt } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'parkour-best-v1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const keyboard = { ArrowUp: 'jump', Space: 'jump', KeyW: 'jump', ArrowDown: 'slide', KeyS: 'slide' };
const aliases = { up: 'jump', down: 'slide', swipe_up: 'jump', swipe_down: 'slide', dodge: 'slide' };
const format = new Intl.NumberFormat('en');
const elements = Object.fromEntries([
  'cabinet', 'track', 'sound', 'pause', 'title-screen', 'skins', 'skin-name', 'stage', 'play', 'best', 'hud',
  'score', 'run-best', 'route-name', 'progress', 'touch-controls', 'result', 'result-route', 'result-title',
  'result-hint', 'result-score', 'result-best', 'result-primary', 'replay',
].map(name => [name, document.getElementById(name)]));

const audio = createAudio();
const art = SKINS.map(() => ({ ready: false, failed: true }));
const renderer = createRenderer(elements.track, art);
let saved = 0;
try {
  const value = Number(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(value) && value > 0) saved = Math.floor(value);
} catch {
  // Storage may be blocked inside an embedded game.
}
let best = saved;
let renderedPhase;
let renderedSkin;
let muted = false;
let gesture;

const game = createGame((event, state, points) => {
  renderer.feedback(event, state, points);
  audio.play(event, state);
});

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type;
  if (typeof name !== 'string') return false;
  const canonical = Object.hasOwn(aliases, name) ? aliases[name] : name;
  if (['start', 'restart', 'resume', 'next_level', 'select_skin', 'jump', 'slide', 'double_jump'].includes(canonical)) {
    audio.unlock();
  }
  const changed = game.action(canonical, action?.value);
  if (changed && !['jump', 'double_jump', 'slide'].includes(canonical)) renderUI();
  return changed;
}

window.__omGame = {
  getState() {
    const { phase: internal, distance } = game.state;
    const phase = phases[internal];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: phase === 'ready' ? 0 : WORLD.runnerX,
        z: phase === 'ready' ? 0 : distance } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, stage, tick, distance, speed, combo, cleared, height, slide } = game.state;
    return { score, level: stage + 1, tick, distance, speed, combo, cleared, height, slide, best };
  },
  sendAction,
  runSelfTests,
};

const skinButtons = SKINS.map((skin, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'skin';
  button.title = skin.name;
  button.setAttribute('aria-label', skin.name);
  const swatch = document.createElement('span');
  swatch.className = 'skin-fallback';
  swatch.style.setProperty('--skin-color', skin.color);
  swatch.setAttribute('aria-hidden', 'true');
  button.append(swatch);
  button.addEventListener('click', () => sendAction({ type: 'select_skin', value: index }));
  elements.skins.append(button);
  return button;
});

[...STAGES, ENDLESS].forEach((stage, index) => {
  const label = stage === ENDLESS ? stage.name : String(index + 1).padStart(2, '0') + ' / ' + stage.name;
  elements.stage.add(new Option(label, index));
});
elements.stage.addEventListener('change', () => sendAction({ type: 'select_stage', value: Number(elements.stage.value) }));

function saveBest() {
  if (best <= saved) return;
  try {
    sdkStorage.setItem(STORAGE_SLOT, String(best));
    saved = best;
  } catch {
    // Keep the record for this session when persistent storage is unavailable.
  }
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function renderUI() {
  const state = game.state;
  const { phase, stage, skin, score, distance, finish } = state;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const course = STAGES[stage] ?? ENDLESS;
  best = Math.max(best, score);
  if (playing) {
    setText(elements.score, format.format(score));
    setText(elements['run-best'], format.format(best));
    elements.progress.value = Math.min(1, distance / finish);
  }
  if (title) {
    if (elements.stage.selectedIndex !== stage) elements.stage.selectedIndex = stage;
    setText(elements['skin-name'], SKINS[skin].name);
    setText(elements.best, 'Best ' + format.format(best));
    if (renderedSkin !== skin) {
      renderedSkin = skin;
      skinButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === skin)));
    }
  }
  if (renderedPhase === phase) return;
  const previousPhase = renderedPhase;
  renderedPhase = phase;
  elements['title-screen'].hidden = !title;
  elements.hud.hidden = !playing;
  elements['touch-controls'].hidden = !playing;
  elements.pause.hidden = !playing;
  elements.result.hidden = title || playing;
  elements.progress.hidden = course === ENDLESS;
  elements['route-name'].textContent = course.name;
  if (!playing) saveBest();
  if (title || playing) {
    if (previousPhase && title) elements.play.focus({ preventScroll: true });
    if (playing) elements.track.focus({ preventScroll: true });
    return;
  }

  const lastRoute = stage === STAGES.length - 1;
  elements['result-route'].textContent = course.name;
  elements['result-title'].textContent = paused ? 'Paused' : won ? 'Route cleared' : 'Run over';
  const tip = state.lastChoice === 'S' ? 'Slide under the low gate.'
    : state.lastChoice === 'V' ? 'Jump again in the air to clear the tall vault.'
      : state.lastChoice === 'H' ? 'Jump over the hurdle.' : '';
  elements['result-hint'].textContent = paused ? 'Your run will pick up here.'
    : won ? (lastRoute ? 'The full circuit is yours.' : 'Finish bonus +500') : tip;
  elements['result-score'].textContent = format.format(score);
  elements['result-best'].textContent = format.format(best);
  elements['result-primary'].dataset.action = paused ? 'resume' : won ? 'next_level' : 'restart';
  elements['result-primary'].textContent = paused ? 'RESUME' : won ? (lastRoute ? 'PLAY ENDLESS' : 'NEXT ROUTE') : 'RUN AGAIN';
  elements.replay.hidden = !won;
  elements['result-title'].focus({ preventScroll: true });
}

elements.cabinet.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) sendAction(button.dataset.action);
});
elements.sound.addEventListener('click', () => {
  muted = !muted;
  elements.sound.setAttribute('aria-pressed', String(muted));
  elements.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  audio.setMuted(muted);
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (sendAction(game.state.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (game.state.phase !== 'playing') return;
  const action = Object.hasOwn(keyboard, event.code) ? keyboard[event.code] : null;
  if (!action || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  sendAction(action);
  event.preventDefault();
});

elements.track.addEventListener('pointerdown', event => {
  if (game.state.phase !== 'playing' || gesture || event.button !== 0) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, handled: false };
  elements.track.setPointerCapture(event.pointerId);
});
elements.track.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId || gesture.handled) return;
  const dy = event.clientY - gesture.y;
  if (Math.abs(dy) < 23 || Math.abs(dy) < Math.abs(event.clientX - gesture.x) * .76) return;
  gesture.handled = true;
  sendAction(dy < 0 ? 'jump' : 'slide');
});
elements.track.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.handled && Math.abs(dx) < 25) sendAction(dy > 21 ? 'slide' : 'jump');
  gesture = null;
});
elements.track.addEventListener('lostpointercapture', () => { gesture = null; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    gesture = null;
    sendAction('pause');
    saveBest();
  }
});
window.addEventListener('pagehide', saveBest);

let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.max(0, Math.min(.04, (now - lastTime) / 1000));
  lastTime = now;
  game.step(dt);
  if (game.state.phase === 'playing') audio.pulse(game.state.speed);
  renderUI();
  renderer.draw(game.state, dt);
  requestAnimationFrame(frame);
}
new ResizeObserver(() => renderer.resize()).observe(elements.track);
renderer.resize();
renderUI();
requestAnimationFrame(frame);
bootstrapGameSdk('d8amh2qjv5nc73bhhs7g-sv');
