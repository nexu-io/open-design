import { bootstrapGameSdk } from './sdk.js';
import { arena, stages } from './config.js';
import { Audio } from './audio.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'field', 'menu', 'stage', 'mode', 'play', 'hud', 'mission-label', 'score', 'wave',
  'core', 'core-value', 'shield', 'sound', 'pause', 'debrief', 'result-label',
  'result-title', 'result-copy', 'continue', 'missions', 'retry',
].map(id => [id, byId(id)]));
const audio = new Audio();
const renderer = new Renderer(ui.field);
const game = new Game((type, data) => {
  if (type === 'wave' && data.wave === 1) renderer.reset();
  renderer.effect(type, data);
  audio.play(type);
});

const keys = new Set();
const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
const movementKeys = [...arrows, 'a', 'd', 'w', 's'];
let drag = null;
let lastTime;
let displayedPhase;
let lastHud;

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type;
  if (['start', 'restart', 'resume', 'next_level'].includes(type)) audio.unlock();
  const accepted = game.action(input);
  if (accepted && ['start', 'restart', 'pause', 'resume', 'next_level', 'title'].includes(type)) {
    drag = null;
    keys.clear();
    lastTime = undefined;
    sync();
  }
  return accepted;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

stages.forEach(({ name }, index) => {
  const label = String(index + 1).padStart(2, '0') + ' / ' + name;
  ui.stage.add(new Option(label, index));
});

function sync() {
  const { phase, stage, mode, score, wave, core, shield, cooldown } = game;
  const active = phase === 'playing';
  if (displayedPhase !== phase) {
    displayedPhase = phase;
    ui.menu.hidden = phase !== 'title';
    ui.hud.hidden = phase === 'title';
    ui.hud.inert = !active;
    ui.debrief.hidden = phase === 'title' || active;
    if (phase === 'title') {
      ui.stage.value = stage;
      ui.mode.value = mode;
    }
    lastHud = null;
  }
  if (phase === 'title') return;

  const remaining = shield > 0 ? 'ACTIVE' : cooldown > 0 ? Math.ceil(cooldown) + 's' : 'READY';
  const snapshot = [stage, mode, score, wave, core, remaining, active].join('|');
  if (snapshot === lastHud) return;
  lastHud = snapshot;
  ui['mission-label'].textContent = String(stage + 1).padStart(2, '0') + ' / ' + stages[stage].name;
  ui.score.textContent = score.toLocaleString();
  ui.wave.textContent = (wave + 1) + ' / ' + stages[stage].waves.length;
  ui.core.value = core;
  ui['core-value'].textContent = core + '%';
  ui.shield.querySelector('b').textContent = remaining;
  ui.shield.disabled = !active || cooldown > 0;
  if (active) return;

  const final = stage === stages.length - 1;
  const labels = {
    paused: ['MISSION PAUSED', 'Hold Position', 'Your squad is standing by.', 'RESUME'],
    victory: [
      'MISSION COMPLETE', final ? 'City Secured' : 'Sector Secured',
      score.toLocaleString() + ' points · ' + core + '% core integrity',
      final ? 'STAGE SELECT' : 'NEXT STAGE',
    ],
    gameover: ['MISSION FAILED', 'Core Offline', score.toLocaleString() + ' points', 'RETRY STAGE'],
  };
  const [label, title, copy, button] = labels[phase];
  ui['result-label'].textContent = label;
  ui['result-title'].textContent = title;
  ui['result-copy'].textContent = copy;
  ui.continue.textContent = button;
  ui.retry.hidden = phase === 'gameover';
  ui.missions.hidden = phase === 'victory' && final;
  ui.continue.focus({ preventScroll: true });
}

function begin() {
  sendAction({ type: 'start', stage: Number(ui.stage.value), mode: ui.mode.value });
}

ui.play.addEventListener('click', begin);
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.shield.addEventListener('click', () => sendAction('shield'));
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.missions.addEventListener('click', () => {
  sendAction('title');
  ui.stage.focus({ preventScroll: true });
});
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  if (game.phase === 'gameover') sendAction('restart');
  if (game.phase === 'victory') {
    if (!sendAction('next_level')) {
      sendAction('title');
      ui.stage.focus({ preventScroll: true });
    }
  }
});

function pointerPoint(event) {
  const rect = ui.field.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * arena.width / rect.width,
    z: (event.clientY - rect.top) * arena.height / rect.height,
  };
}

ui.field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || drag !== null) return;
  audio.unlock();
  const point = pointerPoint(event);
  if (sendAction({ type: 'tap', ...point })) return;
  if (point.z < arena.movement.top - 28) return;
  drag = event.pointerId;
  ui.field.setPointerCapture(drag);
  sendAction({ type: 'move', ...point });
});

ui.field.addEventListener('pointermove', event => {
  if (drag === event.pointerId) sendAction({ type: 'move', ...pointerPoint(event) });
});

for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.field.addEventListener(eventName, event => {
    if (drag === event.pointerId) drag = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === 'Escape' || key === 'p') {
    if (game.phase === 'playing' || game.phase === 'paused') event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (game.phase !== 'playing') return;
  if (movementKeys.includes(key)) {
    event.preventDefault();
    keys.add(key);
  }
  if (key === 'Shift' || (key === ' ' && !(event.target instanceof HTMLButtonElement))) {
    event.preventDefault();
    if (!event.repeat) sendAction('shield');
  }
  if (key === 'f' && !event.repeat) sendAction('fire');
});
window.addEventListener('keyup', event => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', () => { keys.clear(); drag = null; });
document.addEventListener('visibilitychange', () => { lastTime = undefined; });

function keyboardMove(dt) {
  if (!keys.size) return;
  const dx = Number(keys.has('ArrowRight') || keys.has('d')) - Number(keys.has('ArrowLeft') || keys.has('a'));
  const dz = Number(keys.has('ArrowDown') || keys.has('s')) - Number(keys.has('ArrowUp') || keys.has('w'));
  if (dx || dz) {
    const step = 345 * dt / Math.hypot(dx, dz);
    game.move(game.player.x + dx * step, game.player.z + dz * step);
  }
}

function frame(timestamp) {
  const dt = lastTime === undefined ? 0 : Math.min(1 / 30, Math.max(0, (timestamp - lastTime) / 1000));
  lastTime = timestamp;
  if (game.phase === 'playing') {
    keyboardMove(dt);
    game.step(dt);
  }
  audio.pulse(game.phase === 'playing');
  renderer.draw(game, dt);
  sync();
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(ui.field);
renderer.resize();
renderer.draw(game, 0);
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('cyber-squad-defense');
