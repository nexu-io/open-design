import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, FLIGHT, STAGES, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('flight');
const stageSelect = byId('stage');
const continueButton = byId('continue');
const number = new Intl.NumberFormat('en');
const STORAGE_SLOT = 'sky-rocket-flyball.best.v2';
const game = new Game();
const audio = new FlightAudio();
const renderer = new Renderer(canvas);
const held = new Set();
let pointer = null;
let viewPhase;
let displayed = '';
let previousTime;
let sceneTime = 0;
let best = loadBest();

function loadBest() {
  try {
    const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return STAGES.map((_, index) => {
      const score = stored?.[index];
      return Number.isFinite(score) && score > 0 ? score : 0;
    });
  } catch {
    return STAGES.map(() => 0);
  }
}

function updateBest() {
  if (game.score <= best[game.index]) return;
  best[game.index] = game.score;
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(best));
  } catch {
    // The current session still keeps its scores.
  }
}

function meters(z) {
  return `${Math.round(z * FLIGHT.altitudeScale)} m`;
}

function syncView(force = false) {
  const { phase, stage, index } = game;
  const changed = phase !== viewPhase;
  if (changed || force) {
    viewPhase = phase;
    const ready = phase === 'ready';
    const playing = phase === 'playing';
    const paused = phase === 'paused';
    const over = phase === 'win' || phase === 'loss';
    byId('title').hidden = !ready;
    byId('hud').hidden = ready;
    byId('flight-controls').hidden = !playing;
    byId('overlay').hidden = !(paused || over);
    byId('summary').hidden = !over;
    stageSelect.value = String(index + 1);
    byId('route-best').textContent = best[index] ? `ROUTE BEST  ${number.format(best[index])}` : 'NO FLIGHT RECORD';
    byId('goal').textContent = meters(stage.goal);
    if (paused || over) {
      if (over) updateBest();
      byId('overlay-stage').textContent = `FLIGHT ${String(index + 1).padStart(2, '0')} · ${stage.name}`;
      byId('overlay-title').textContent = paused ? 'Flight paused' : phase === 'win' ? 'Orbit reached' : 'Flight ended';
      byId('overlay-copy').textContent = paused ? 'Your route is waiting.' : phase === 'win'
        ? `${game.collected} star rings collected · ${meters(game.peak)} climbed`
        : game.reason === 'rings' ? `You collected ${game.collected} of the ${stage.target} star rings needed for orbit.`
          : `You reached ${meters(game.peak)}. Hit a blue bumper or use Boost to regain lift.`;
      byId('result-score').textContent = number.format(game.score);
      byId('best').textContent = number.format(best[index]);
      continueButton.textContent = paused ? 'RESUME' : phase === 'loss' ? 'RETRY' : STAGES[index + 1] ? 'NEXT FLIGHT' : 'FLIGHT ROUTES';
      if (changed) continueButton.focus({ preventScroll: true });
    } else if (changed && playing) {
      canvas.focus({ preventScroll: true });
    } else if (changed && ready && force) {
      byId('play').focus({ preventScroll: true });
    }
  }

  const current = [phase, game.score, game.collected, game.charges, game.launched, Math.floor(game.peak * FLIGHT.altitudeScale)].join('/');
  if (current === displayed && !force) return;
  displayed = current;
  byId('score').textContent = number.format(game.score);
  byId('rings').textContent = `${game.collected} / ${stage.target}`;
  byId('altitude').textContent = meters(game.peak);
  byId('progress').style.transform = `scaleX(${clamp(game.peak / stage.goal, 0, 1)})`;
  byId('charges').textContent = game.charges;
  byId('thrust').disabled = !game.launched || game.charges === 0;
  byId('prompt').hidden = phase !== 'playing' || game.launched;
}

function clearInput() {
  held.clear();
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
}

function sendAction(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  if (!payload || typeof payload.type !== 'string') return false;
  const { type } = payload;
  if (!game.action(type, payload)) return false;
  if (['select', 'title', 'start', 'restart', 'next_level'].includes(type)) {
    renderer.reset();
    clearInput();
    syncView(true);
  } else if (type === 'pause' || type === 'resume') {
    clearInput();
    syncView();
  }
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.ball.x, z: game.ball.z } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, altitude: Math.round(game.peak * FLIGHT.altitudeScale),
      rings: game.collected, target: game.stage.target, combo: game.combo, boosts: game.charges,
    };
  },
  sendAction,
  runSelfTests,
};

STAGES.forEach((stage, index) => {
  stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')}  /  ${stage.name}`, String(index + 1)));
});
stageSelect.addEventListener('change', () => sendAction({ type: 'select', level: Number(stageSelect.value) }));
byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('mute').addEventListener('click', event => {
  audio.setMuted(!audio.muted);
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute audio' : 'Mute audio');
});
byId('thrust').addEventListener('click', () => {
  audio.unlock();
  sendAction('boost');
  canvas.focus({ preventScroll: true });
});
byId('routes').addEventListener('click', () => sendAction('title'));
continueButton.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else sendAction(STAGES[game.index + 1] ? 'next_level' : 'title');
});

function aimAt(event) {
  const rect = canvas.getBoundingClientRect();
  sendAction({ type: 'aim', x: (event.clientX - rect.left) * FIELD.width / rect.width });
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimAt(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) aimAt(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  aimAt(event);
  pointer = null;
  sendAction('launch');
});
canvas.addEventListener('lostpointercapture', event => {
  if (event.pointerId === pointer) pointer = null;
});

const directions = ['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD'];
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing') return;
  if (directions.includes(event.code)) {
    event.preventDefault();
    held.add(event.code);
  }
  if (event.code === 'Space' && !event.repeat && !event.target.closest?.('button, select')) {
    event.preventDefault();
    audio.unlock();
    sendAction(game.launched ? 'boost' : 'launch');
  }
});
window.addEventListener('keyup', event => {
  if (held.delete(event.code) && !held.size && game.launched) sendAction({ type: 'aim', x: game.ball.x });
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function resize() {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(rect.width * scale));
  canvas.height = Math.max(1, Math.round(rect.height * scale));
  renderer.draw(game, sceneTime, 0);
}

function frame(now) {
  const dt = previousTime === undefined ? 0 : clamp((now - previousTime) / 1000, 0, .05);
  previousTime = now;
  if (game.phase !== 'paused') sceneTime += dt;
  if (game.phase === 'playing' && held.size) {
    const left = held.has('ArrowLeft') || held.has('KeyA');
    const right = held.has('ArrowRight') || held.has('KeyD');
    const direction = Number(right) - Number(left);
    if (direction) {
      const x = game.launched ? game.ball.x + 105 * direction : game.aim + 175 * dt * direction;
      sendAction({ type: 'aim', x });
    }
  }
  game.step(dt);
  for (const event of game.events) {
    renderer.burst(event);
    audio.play(event);
  }
  game.events.length = 0;
  renderer.draw(game, sceneTime, dt);
  syncView();
  requestAnimationFrame(frame);
}

syncView();
resize();
new ResizeObserver(resize).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('sky-rocket-flyball');
