import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PrismAudio } from './audio.js';

const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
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
      tick: game.tick, score: game.score, level: game.level, lines: game.lines,
      combo: game.combo, prisms: game.prisms, elapsed: game.elapsed, goal: game.goal,
    };
  },
  sendAction,
  runSelfTests,
};

const $ = (id) => document.getElementById(id);
const renderer = new Renderer($('scene'), $('well'), $('preview'), $('insignia'));
const audio = new PrismAudio();
const ui = Object.fromEntries([
  'score', 'lines', 'goal', 'stage-label', 'phase-label', 'overlay', 'eyebrow', 'headline', 'summary',
  'setup', 'picker', 'stages', 'primary', 'menu', 'mute', 'pause', 'best',
].map((id) => [id, $(id)]));
const modes = [...document.querySelectorAll('[data-mode]')];
const controls = [...document.querySelectorAll('[data-action]')];
const held = new Map();
const STORAGE_SLOT = 'prism-drop.settings.v1';
const digits = (value, count = 2) => String(value).padStart(count, '0');
let settings = readSettings();
let priorFrame;
let showAt = 0;
let lastPhase;

audio.setMuted(Boolean(settings.muted));
syncSound();
STAGES.forEach(({ name }, index) => ui.stages.add(new Option(digits(index + 1) + ' · ' + name, index)));
syncUI();

function readSettings() {
  try {
    const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return stored && typeof stored === 'object' ? stored : {};
  } catch {
    return {};
  }
}

function saveSettings() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(settings)); } catch { /* Storage may be unavailable in a sandbox. */ }
}

function syncSound() {
  ui.mute.textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON';
  ui.mute.setAttribute('aria-pressed', String(audio.muted));
  ui.mute.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function syncScore() {
  ui.score.textContent = digits(game.score, 6);
  ui.lines.firstChild.textContent = digits(game.lines) + ' ';
  ui.best.textContent = 'BEST ' + digits(settings.best || 0, 6);
}

function syncUI() {
  const { phase, stage, mode } = game;
  const title = phase === 'title';
  const circuit = mode === 'circuit';
  syncScore();
  ui.goal.hidden = !circuit;
  ui.goal.textContent = '/ ' + digits(game.goal);
  ui['stage-label'].textContent = circuit ? digits(stage + 1) + ' / ' + STAGES[stage].name.toUpperCase() : 'ENDLESS / RANK ' + digits(game.level);
  ui['phase-label'].textContent = { title: 'STANDBY', playing: 'LIVE', paused: 'PAUSED', victory: 'CLEARED', gameover: 'TOP OUT' }[phase];
  ui.pause.disabled = phase !== 'playing' && phase !== 'paused';
  ui.pause.textContent = phase === 'paused' ? 'RESUME' : 'PAUSE';
  for (const control of controls) control.disabled = phase !== 'playing';
  ui.overlay.dataset.phase = phase;
  ui.overlay.hidden = phase === 'playing' || ((phase === 'victory' || phase === 'gameover') && performance.now() < showAt);
  ui.setup.hidden = !title;
  ui.menu.hidden = title;
  ui.picker.hidden = !circuit;
  ui.stages.value = stage;
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));

  const finalStage = stage === STAGES.length - 1;
  const content = {
    title: ['THE SPECTRUM CIRCUIT', 'PRISM', 'DROP', circuit ? 'Stack light. Clear the spectrum.' : 'Chase your best as the pace climbs.', 'PLAY', 'start'],
    paused: ['TAKE A BREATHER', 'PAUSED', '', 'Your board is right where you left it.', 'RESUME', 'resume'],
    gameover: ['RUN COMPLETE', 'STACK', 'FULL', 'Score ' + digits(game.score, 6) + ' · Lines ' + game.lines, 'RETRY', 'restart'],
    victory: ['STAGE COMPLETE', finalStage ? 'CIRCUIT' : 'STAGE', finalStage ? 'COMPLETE' : 'CLEAR',
      'Score ' + digits(game.score, 6) + ' · Lines ' + game.lines, finalStage ? 'REPLAY STAGE' : 'NEXT STAGE', finalStage ? 'restart' : 'next_level'],
  }[phase];
  if (!content) return;
  const [eyebrow, headline, accent, summary, label, action] = content;
  ui.eyebrow.textContent = eyebrow;
  ui.headline.replaceChildren(headline);
  if (accent) {
    const emphasis = document.createElement('em');
    emphasis.textContent = accent;
    ui.headline.append(document.createElement('br'), emphasis);
  }
  ui.summary.textContent = summary;
  ui.primary.firstChild.textContent = label + ' ';
  ui.primary.dataset.action = action;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const before = game.phase;
  if (['menu', 'restart', 'pause', 'next_level'].includes(type)) storeBest(true);
  if (type === 'select_level' && Number.isInteger(action.level) && before === 'title') {
    game.select(action.level, game.mode);
  } else if (type === 'menu') {
    game.phase = 'title';
    game.piece = null;
    game.events = [{ type: 'menu' }];
    game.score = game.lines = game.combo = game.prisms = game.elapsed = 0;
  } else {
    game.act(type);
  }
  if (game.phase !== before && (game.phase === 'victory' || game.phase === 'gameover')) {
    showAt = performance.now() + (renderer.reduced.matches ? 0 : 500);
    releaseAll();
  } else if (game.phase !== before || ['start', 'restart', 'next_level', 'menu', 'select_level'].includes(type)) {
    releaseAll();
    syncUI();
    if (game.phase === 'playing' && before !== 'playing') ui.pause.focus({ preventScroll: true });
    if (game.phase === 'paused') ui.primary.focus({ preventScroll: true });
  }
}

function storeBest(persist = false) {
  if (game.score > (settings.best || 0)) settings.best = game.score;
  if (persist) saveSettings();
}

function repeat(action, dt) {
  const move = held.get(action);
  if (!move) return;
  move.time -= dt;
  if (move.time <= 0) {
    game.act(action);
    move.time += 0.059;
  }
}

function hold(action, source) {
  if (held.has(action)) return;
  if (action !== 'soft_drop') held.delete(action === 'left' ? 'right' : 'left');
  held.set(action, { source, time: 0.15 });
  paintHeld();
}

function release(source) {
  for (const [action, item] of held) if (item.source === source) held.delete(action);
  paintHeld();
}

function releaseAll() {
  held.clear();
  paintHeld();
}

function paintHeld() {
  for (const button of controls) button.classList.toggle('pressed', held.has(button.dataset.action));
}

function frame(now) {
  const dt = Math.min(0.045, Math.max(0, (now - (priorFrame ?? now)) / 1000));
  priorFrame = now;
  if (game.phase === 'playing') {
    repeat('left', dt);
    repeat('right', dt);
    game.update(dt, held.has('soft_drop'));
  }

  const events = game.events.splice(0);
  renderer.addEffects(events);
  audio.play(events);
  const ended = events.some(({ type }) => type === 'victory' || type === 'gameover');
  storeBest(ended);
  if (ended) {
    releaseAll();
    showAt = now + (renderer.reduced.matches ? 0 : 500);
  }
  if ((game.phase === 'victory' || game.phase === 'gameover') && now >= showAt && ui.overlay.hidden) {
    syncUI();
    ui.primary.focus({ preventScroll: true });
  } else if (game.phase !== lastPhase || ended || events.some(({ type }) => type === 'clear')) {
    syncUI();
  } else if (ui.score.textContent !== digits(game.score, 6)) {
    syncScore();
  }
  lastPhase = game.phase;

  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

ui.primary.addEventListener('click', () => {
  audio.unlock();
  sendAction(ui.primary.dataset.action);
});
ui.menu.addEventListener('click', () => {
  sendAction('menu');
  ui.primary.focus({ preventScroll: true });
});
ui.pause.addEventListener('click', () => sendAction(game.phase === 'paused' ? 'resume' : 'pause'));
ui.mute.addEventListener('click', () => {
  settings.muted = !audio.muted;
  audio.setMuted(settings.muted);
  if (!audio.muted) audio.unlock();
  syncSound();
  saveSettings();
});
ui.stages.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stages.value) }));
for (const button of modes) button.addEventListener('click', () => {
  game.select(game.stage, button.dataset.mode);
  syncUI();
});

for (const button of controls) {
  const { action } = button.dataset;
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    sendAction(action);
    if (action === 'left' || action === 'right') hold(action, event.pointerId);
  });
  button.addEventListener('click', (event) => {
    if (event.detail === 0) sendAction(action);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, (event) => release(event.pointerId));
  }
}

const shortcuts = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'rotate', ArrowDown: 'soft_drop',
  Space: 'drop', KeyZ: 'rotate_ccw', KeyX: 'rotate',
};
window.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const action = shortcuts[event.code];
  if (!action || game.phase !== 'playing') return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  sendAction(action);
  if (action === 'left' || action === 'right' || action === 'soft_drop') hold(action, event.code);
});
window.addEventListener('keyup', (event) => release(event.code));
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('blur', releaseAll);
window.addEventListener('pagehide', () => storeBest(true));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    sendAction('pause');
  }
});
requestAnimationFrame(frame);
bootstrapGameSdk('tetris-classic-pro');
