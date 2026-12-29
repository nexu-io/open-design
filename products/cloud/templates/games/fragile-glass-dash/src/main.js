import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES, STORAGE_SLOT } from './config.js';
import { advance, createGame, selfTests, steer } from './game.js';
import { createGlassAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const preferences = { level: 1, muted: false, best: {} };
try {
  const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (data) {
    if (Number.isInteger(data.level) && data.level >= 0 && data.level <= STAGES.length) preferences.level = data.level;
    preferences.muted = data.muted === true;
    for (let i = 0; i <= STAGES.length; i += 1) {
      const value = data.best?.[i];
      if (Number.isFinite(value) && value >= 0) preferences.best[i] = value;
    }
  }
} catch {
  // Storage may be disabled in embedded previews.
}

let game = createGame(preferences.level);
let lastFrame, pointer = null;
let hudCache = '';
const keysDown = new Set();

window.__omGame = {
  getState() {
    const phase = publicPhase[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: game.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level, cleared: game.cleared,
      combo: game.combo, bestCombo: game.bestCombo, distance: game.distance, elapsed: game.time,
      best: Math.max(preferences.best[game.level] ?? 0, game.score),
    };
  },
  sendAction,
  runSelfTests: selfTests,
};

const renderer = createRenderer(ui.world);
const audio = createGlassAudio();
audio.setMuted(preferences.muted);

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(preferences));
  } catch {
    // Gameplay remains available without saved scores.
  }
}

function recordScore() {
  if (game.score <= (preferences.best[game.level] ?? 0)) return;
  preferences.best[game.level] = game.score;
  save();
}

function format(score) {
  return String(score).padStart(4, '0');
}

function routeName(level) {
  return level === 0 ? 'Endless' : STAGES[level - 1].name;
}

function updateHud() {
  const stats = `${game.level}/${game.score}/${game.cleared}/${game.combo}`;
  if (hudCache === stats) return;
  hudCache = stats;
  ui['flight-name'].textContent = routeName(game.level);
  ui.score.textContent = format(game.score);
  const total = game.route.gates.length;
  ui.progress.textContent = game.level ? `${game.cleared} / ${total} gates` : `${game.cleared} gates`;
  ui.combo.textContent = game.combo > 1 ? `×${game.combo} clean` : '';
  ui.meter.hidden = game.level === 0;
  ui.meter.max = total;
  ui.meter.value = game.cleared;
}

function showPhase() {
  const phase = game.phase;
  const onTitle = phase === 'title';
  const live = phase === 'playing';
  const paused = phase === 'paused';
  const victory = phase === 'victory';
  ui.menu.hidden = !onTitle;
  ui.hud.hidden = !live;
  ui.pause.hidden = !live;
  ui.result.hidden = onTitle || live;

  if (onTitle) {
    ui.stage.value = String(game.level);
    ui['stage-detail'].textContent = game.level
      ? `${game.route.gates.length} gates · Best ${preferences.best[game.level] ?? 0}`
      : `Escalating gates · Best ${preferences.best[0] ?? 0}`;
  } else if (live) {
    updateHud();
  } else {
    ui['result-kicker'].textContent = routeName(game.level);
    ui['result-title'].textContent = paused ? 'Flight paused' : victory ? 'Stage clear' : 'Shattered';
    ui.recap.hidden = paused;
    ui['final-score'].textContent = format(game.score);
    ui['best-score'].textContent = format(preferences.best[game.level] ?? 0);
    ui.again.textContent = paused ? 'RESUME' : victory && game.level < STAGES.length ? 'NEXT STAGE' : 'FLY AGAIN';
  }
}

function replaceGame(level, phase) {
  recordScore();
  game = createGame(level, phase);
  clearInput();
  renderer.reset();
  lastFrame = undefined;
  preferences.level = level;
  save();
  showPhase();
  if (phase === 'playing') {
    audio.wake();
    audio.play('start');
  }
}

function clearInput() {
  const activePointer = pointer;
  pointer = null;
  if (activePointer !== null && ui.world.hasPointerCapture(activePointer)) ui.world.releasePointerCapture(activePointer);
  keysDown.clear();
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (name) {
    case 'start':
    case 'restart':
      replaceGame(game.level, 'playing');
      return true;
    case 'next_level':
      if (game.level === 0 || game.level >= STAGES.length) return false;
      replaceGame(game.level + 1, 'playing');
      return true;
    case 'select_level': {
      const level = action?.level;
      if (!Number.isInteger(level) || level < 0 || level > STAGES.length) return false;
      replaceGame(level, 'title');
      return true;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      clearInput();
      showPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      lastFrame = undefined;
      audio.wake();
      showPhase();
      return true;
    case 'steer':
    case 'drag':
    case 'tap':
    case 'primary':
      return steer(game, action?.x ?? (Number.isFinite(action?.normalizedX) ? action.normalizedX * FIELD.width : FIELD.width / 2));
    case 'left':
    case 'right':
      return steer(game, game.target + (name === 'left' ? -58 : 58));
    default:
      return false;
  }
}

function pointerTarget(event) {
  const area = ui.world.getBoundingClientRect();
  sendAction({ type: 'steer', normalizedX: (event.clientX - area.left) / area.width });
}

ui.world.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  pointer = event.pointerId;
  ui.world.setPointerCapture(pointer);
  audio.wake();
  pointerTarget(event);
});
ui.world.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) pointerTarget(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.world.addEventListener(type, event => {
    if (event.pointerId === pointer) pointer = null;
  });
}

const direction = new Map([['ArrowLeft', -1], ['a', -1], ['ArrowRight', 1], ['d', 1]]);
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === 'Escape' || key === 'p') {
    if (!event.repeat && sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
  } else if (direction.has(key) && game.phase === 'playing') {
    event.preventDefault();
    keysDown.add(key);
  } else if (key === ' ' && !event.repeat && !(event.target instanceof HTMLButtonElement)) {
    if (game.phase === 'title' || game.phase === 'gameover') {
      event.preventDefault();
      sendAction('start');
    }
  }
});
window.addEventListener('keyup', event => keysDown.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', clearInput);
window.addEventListener('pagehide', recordScore);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

STAGES.forEach((stage, i) => {
  ui.stage.add(new Option(`${String(i + 1).padStart(2, '0')} · ${stage.name}`, String(i + 1)));
});
ui.stage.add(new Option('Endless · High score', '0'));
ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => {
  sendAction('pause');
  ui.again.focus();
});
ui.routes.addEventListener('click', () => {
  replaceGame(game.level, 'title');
  ui.stage.focus();
});
ui.again.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.level < STAGES.length) sendAction('next_level');
  else sendAction('restart');
});

function showSound() {
  ui.sound.setAttribute('aria-pressed', String(preferences.muted));
  ui.sound.setAttribute('aria-label', preferences.muted ? 'Unmute sound' : 'Mute sound');
}
ui.sound.addEventListener('click', () => {
  preferences.muted = !preferences.muted;
  audio.setMuted(preferences.muted);
  if (!preferences.muted) audio.wake();
  showSound();
  save();
});

function frame(now) {
  const dt = Math.min(FIELD.maxFrame, (now - (lastFrame ?? now)) / 1000);
  lastFrame = now;
  const before = game.phase;
  if (before === 'playing') {
    let movement = 0;
    for (const key of keysDown) movement += direction.get(key);
    if (movement) steer(game, game.target + Math.sign(movement) * 610 * dt);
    advance(game, dt);
    for (const event of game.events) {
      renderer.burst(event);
      audio.play(event.type, event.combo);
    }
    game.events.length = 0;
    if (game.phase !== before) {
      recordScore();
      showPhase();
      ui.again.focus({ preventScroll: true });
    } else {
      updateHud();
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(renderer.resize).observe(ui.world);
renderer.resize();
showSound();
showPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('fragile-glass-dash');
