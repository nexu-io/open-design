import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { MODES, STAGES, STORAGE_SLOT, TIMING } from './config.js';
import { BlockGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { CabinetAudio } from './audio.js';

const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
const controls = Array.from(ui.controls.querySelectorAll('button'));
const format = new Intl.NumberFormat('en-US');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const keys = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'rotate', ArrowDown: 'soft_drop',
  KeyX: 'rotate', Space: 'hard_drop',
};
const repeatable = new Set(['left', 'right', 'soft_drop']);
const held = new Map();
const audio = new CabinetAudio();
const renderer = new Renderer(ui.scene, ui.well, ui.preview);
const game = new BlockGame(onEvent);

let best = 0;
let resultDelay = 0;
let lastPhase;
let hudStamp;
let previousTime;
let mute = false;
let savedBest = 0;

window.__omGame = Object.freeze({
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.piece?.x ?? 0, z: game.piece?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, lines: game.lines,
      combo: game.combo, bestCombo: game.bestCombo, fourLineClears: game.quads,
      pieces: game.pieces, goal: game.stage.goal, speed: game.speedTier,
    };
  },
  sendAction,
  runSelfTests,
});

try {
  const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
  best = savedBest = Number.isSafeInteger(data.best) && data.best >= 0 ? data.best : 0;
  mute = data.mute === true;
} catch {
  // Storage can be unavailable in sandboxed previews.
}

for (const [index, stage] of MODES.entries()) {
  const label = stage.goal ? `${String(index + 1).padStart(2, '0')} · ${stage.name}` : `${stage.name} · Score attack`;
  ui.stage.add(new Option(label, String(index)));
}
ui.well.tabIndex = -1;
ui.preview.removeAttribute('aria-hidden');
ui.preview.setAttribute('role', 'img');
setMute(mute);
refresh();

function store() {
  savedBest = best;
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ best, mute }));
  } catch {
    // Play continues when storage is blocked.
  }
}

function setMute(value) {
  mute = value;
  audio.mute(value);
  ui.sound.setAttribute('aria-pressed', String(value));
  const label = value ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label;
}

function onEvent(event) {
  renderer.event(event);
  audio.play(event);
  if (event.type === 'victory' || event.type === 'gameover') {
    clearHeld();
    resultDelay = event.type === 'victory' ? 1.04 : 0.36;
    best = Math.max(best, game.score);
    if (best !== savedBest) store();
  }
}

function load(index, phase) {
  clearHeld();
  if (best !== savedBest) store();
  resultDelay = 0;
  renderer.reset();
  game.load(index, phase);
  if (phase === 'playing') {
    audio.unlock();
    audio.play({ type: 'start' });
  }
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  if (type === 'select_level') {
    if (game.phase !== 'title' || !Number.isInteger(data.level) || !MODES[data.level - 1]) return false;
    load(data.level - 1, 'title');
  } else if ((type === 'start' && game.phase === 'title') || type === 'restart') {
    load(game.index, 'playing');
  } else if (type === 'menu') {
    load(game.index, 'title');
  } else if (type === 'pause' && game.phase === 'playing') {
    clearHeld();
    game.phase = 'paused';
  } else if (type === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
    audio.unlock();
  } else if (type === 'next_level' && game.phase === 'victory' && game.index + 1 < STAGES.length) {
    load(game.index + 1, 'playing');
  } else if (!game.action(type)) {
    return false;
  }
  refresh();
  return true;
}

function primaryAction() {
  if (resultDelay > 0) return;
  const type = {
    title: 'start', paused: 'resume', gameover: 'restart',
    victory: game.index + 1 < STAGES.length ? 'next_level' : 'menu',
  }[game.phase];
  if (type) sendAction(type);
}

function refresh() {
  best = Math.max(best, game.score);
  const stamp = [game.index, game.score, best, game.lines, game.combo, game.quads, game.speedTier].join('/');
  if (game.phase === 'title' && (stamp !== hudStamp || lastPhase !== 'title')) {
    ui.message.textContent = game.stage.hint ??
      (game.stage.goal ? `Clear ${game.stage.goal} lines to advance.` : 'The blocks fall faster every six lines.');
  }
  if (stamp !== hudStamp) {
    hudStamp = stamp;
    const goal = game.stage.goal;
    ui['stage-number'].textContent = goal ? `STAGE ${String(game.index + 1).padStart(2, '0')}` : `ENDLESS · SPEED ${game.speedTier}`;
    ui.score.textContent = format.format(game.score);
    ui.best.textContent = format.format(best);
    ui.lines.textContent = goal ? `${game.lines} / ${goal}` : String(game.lines);
    ui.combo.textContent = String(game.combo);
    ui.quads.textContent = String(game.quads);
    ui.meter.hidden = !goal;
    ui.meter.setAttribute('aria-valuenow', String(Math.min(game.lines, goal)));
    ui.meter.setAttribute('aria-valuemax', String(goal || 1));
    ui.progress.style.width = goal ? `${Math.min(100, game.lines / goal * 100)}%` : '0%';
    ui.stage.value = String(game.index);
  }
  const shown = resultDelay > 0 ? 'playing' : game.phase;
  const disabled = game.phase !== 'playing';
  if (ui.pause.disabled !== disabled) {
    ui.pause.disabled = disabled;
    controls.forEach(button => { button.disabled = disabled; });
  }
  if (lastPhase === shown) return;
  const previous = lastPhase;
  const focusWasInOverlay = ui.overlay.contains(document.activeElement);
  lastPhase = shown;
  ui.cabinet.dataset.phase = shown;
  ui.overlay.hidden = shown === 'playing';
  ui['stage-picker'].hidden = shown !== 'title';
  ui['menu-emblem'].hidden = shown !== 'title' && shown !== 'victory';
  ui['secondary-actions'].hidden = shown === 'title' || shown === 'playing';
  ui.retry.hidden = shown !== 'paused';
  if (shown === 'playing') {
    if (focusWasInOverlay) ui.well.focus({ preventScroll: true });
    return;
  }
  if (shown === 'title') {
    const label = document.createElement('span');
    label.textContent = 'ARCADE';
    ui.headline.replaceChildren(label, 'BLOCK DROP');
    ui['primary-label'].textContent = 'PLAY';
  } else {
    const messages = {
      paused: ['Paused', game.stage.name, 'RESUME'],
      victory: [game.index + 1 === STAGES.length ? 'Circuit clear' : 'Stage clear',
        `${game.lines} lines cleared · ${format.format(game.score)} points`,
        game.index + 1 === STAGES.length ? 'STAGE SELECT' : 'NEXT STAGE'],
      gameover: ['Stack overflow', `${format.format(game.score)} points · ${game.lines} lines cleared`, 'TRY AGAIN'],
    };
    const [title, message, button] = messages[shown];
    ui.headline.textContent = title;
    ui.message.textContent = message;
    ui['primary-label'].textContent = button;
  }
  if (previous) ui.primary.focus({ preventScroll: true });
}

function showHeld() {
  for (const button of controls) {
    button.toggleAttribute('data-held', Array.from(held.values()).some(input => input.action === button.dataset.action));
  }
}

function release(id) {
  if (held.delete(id)) showHeld();
}

function clearHeld() {
  held.clear();
  controls.forEach(button => button.removeAttribute('data-held'));
}

function press(id, action) {
  if (game.phase !== 'playing') return;
  held.set(id, { action, delay: action === 'soft_drop' ? TIMING.softRepeat : TIMING.repeatDelay });
  showHeld();
  sendAction(action);
}

function repeat(dt) {
  for (const input of held.values()) {
    if (!repeatable.has(input.action)) continue;
    input.delay -= dt;
    if (input.delay <= 0) {
      input.delay += input.action === 'soft_drop' ? TIMING.softRepeat : TIMING.repeatRate;
      game.action(input.action);
    }
  }
}

ui.primary.addEventListener('click', primaryAction);
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  setMute(!mute);
  if (!mute) audio.unlock();
  store();
});
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.menu.addEventListener('click', () => sendAction('menu'));
ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) + 1 }));

for (const button of controls) {
  button.disabled = true;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    press(event.pointerId, button.dataset.action);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => release(event.pointerId));
  }
  button.addEventListener('click', event => {
    if (event.detail === 0) sendAction(button.dataset.action);
  });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target === ui.stage) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat && (game.phase === 'playing' || game.phase === 'paused')) {
      event.preventDefault();
      sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  const action = keys[event.code];
  if (game.phase === 'playing' && action && !(event.code === 'Space' && event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (!event.repeat) press(event.code, action);
    return;
  }
  const interactive = event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement;
  if (event.code === 'Enter' && !interactive && !event.repeat && game.phase !== 'playing') {
    event.preventDefault();
    primaryAction();
  }
});
window.addEventListener('keyup', event => release(event.code));
window.addEventListener('blur', clearHeld);
window.addEventListener('pagehide', store);
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden) sendAction('pause');
});

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(0.04, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase === 'playing') {
    repeat(dt);
    game.update(dt);
  }
  resultDelay = Math.max(0, resultDelay - dt);
  refresh();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('tetris-desktop-pro');
