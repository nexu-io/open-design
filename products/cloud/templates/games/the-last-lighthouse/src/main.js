import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { createAudio } from './audio.js';
import { advance, createGame, dodge, ignite, onIsland, nextLevel, runSelfTests, stageFor, start } from './game.js';
import { clamp, ENDLESS, FIELD, LEVELS } from './config.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const arena = byId('game');
const canvas = byId('sea');
const route = byId('route');
const game = createGame();
const keys = new Set();
const portrait = matchMedia('(orientation: portrait)');
const STORAGE_SLOT = 'the-last-lighthouse-best-v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directionKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
let touch;
let cursor;
let waypoint;
let hostAim;
let hostMove;
let mouseFire = false;
let queuedShot;
let best = readBest();
let screen;
let previousFocus;

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, best, level: game.endless ? Math.min(LEVELS.length, 1 + Math.floor(game.wave / 2)) : game.selection + 1,
      stageCount: LEVELS.length, wave: game.wave + 1, waveCount: game.endless ? 0 : stageFor(game).waves.length,
      beacon: game.beacon, health: game.player.health, kills: game.kills, combo: game.combo, flare: game.flare,
      enemies: game.enemies.length, elapsed: game.time, endless: Number(game.endless),
    };
  },
  sendAction,
  runSelfTests,
};

const audio = createAudio();
const renderer = createRenderer(canvas);
const labels = Object.fromEntries([
  'title', 'hud', 'pause', 'watch-count', 'watch-name', 'score', 'beacon', 'beacon-value', 'keeper', 'keeper-value',
  'banner', 'dash-state', 'flare-state', 'flare', 'dash', 'best', 'dialog', 'dialog-kicker', 'dialog-title', 'dialog-copy',
  'continue', 'retry', 'back', 'sound', 'play',
].map(id => [id, byId(id)]));

for (const [index, level] of LEVELS.entries()) {
  route.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, String(index)));
}
route.add(new Option('∞ · Endless Tide', String(ENDLESS)));

function readBest() {
  try {
    const value = Number(sdkStorage.getItem(STORAGE_SLOT));
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  } catch {
    return 0;
  }
}

function saveBest() {
  if (game.score <= best) return;
  best = game.score;
  try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch { /* Storage can be unavailable in an embed. */ }
}

function resetInput() {
  keys.clear();
  if (touch && canvas.hasPointerCapture(touch.id)) canvas.releasePointerCapture(touch.id);
  touch = cursor = waypoint = hostAim = hostMove = queuedShot = undefined;
  mouseFire = false;
}

function changeRun() {
  resetInput();
  renderer.clear();
  route.value = String(game.selection);
  refresh();
  canvas.focus({ preventScroll: true });
}

function selectionFor(request) {
  if (request.mode === 'endless' || request.endless === true) return ENDLESS;
  if (request.level !== undefined) return Number.isInteger(request.level) && request.level >= 1 && request.level <= LEVELS.length
    ? request.level - 1 : -1;
  return game.phase === 'title' ? Number(route.value) : game.selection;
}

function pointFrom(request) {
  const point = request.point ?? request;
  const y = point.z ?? point.y;
  if (!Number.isFinite(point.x) || !Number.isFinite(y)) return undefined;
  return { x: clamp(point.x, 0, FIELD.width), y: clamp(y, 0, FIELD.height) };
}

// Host levels are one-based. Coordinates are in the 1280 × 720 playfield, with z as the vertical axis.
function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
    case 'restart': {
      const selection = request.type === 'restart' && request.level === undefined && request.mode === undefined && request.endless === undefined
        ? game.selection : selectionFor(request);
      if (!start(game, selection)) return false;
      changeRun();
      return true;
    }
    case 'next_level':
      if (!nextLevel(game)) return false;
      changeRun();
      return true;
    case 'select_stage':
    case 'stage_select': {
      if (game.phase !== 'title') return false;
      const selection = selectionFor(request);
      if (selection < 0) return false;
      route.value = String(selection);
      game.selection = selection;
      game.endless = selection === ENDLESS;
      return true;
    }
    case 'title': {
      saveBest();
      const selection = game.selection;
      start(game, selection);
      game.phase = 'title';
      resetInput();
      renderer.clear();
      refresh();
      return true;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      previousFocus = document.activeElement;
      game.phase = 'paused';
      resetInput();
      saveBest();
      refresh();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      refresh();
      const focus = previousFocus && previousFocus !== document.body && !previousFocus.closest('[hidden]') ? previousFocus : canvas;
      focus.focus({ preventScroll: true });
      previousFocus = null;
      return true;
  }

  if (game.phase !== 'playing') return false;
  switch (request?.type) {
    case 'move': {
      if (Number.isFinite(request.dx) && Number.isFinite(request.dy)) {
        hostMove = { dx: clamp(request.dx, -1, 1), dy: clamp(request.dy, -1, 1) };
        waypoint = undefined;
        return true;
      }
      const point = pointFrom(request);
      if (!point) return false;
      waypoint = point;
      hostMove = undefined;
      return true;
    }
    case 'aim': {
      const point = pointFrom(request);
      if (!point) return false;
      hostAim = point;
      return true;
    }
    case 'fire':
    case 'shoot':
      queuedShot = { aim: pointFrom(request) ?? hostAim ?? cursor };
      return true;
    case 'dash':
    case 'dodge': {
      const { dx, dy } = movement();
      return dodge(game, Number.isFinite(request.dx) ? request.dx : dx, Number.isFinite(request.dy) ? request.dy : dy);
    }
    case 'flare':
    case 'skill':
      return ignite(game);
    default:
      return false;
  }
}

function watchName() {
  const watch = LEVELS[game.selection];
  return game.endless ? 'Endless Tide' : watch.name;
}

function write(label, value) {
  if (labels[label].textContent !== value) labels[label].textContent = value;
}

function updateHud() {
  const stage = stageFor(game);
  const wave = game.wave + 1;
  write('watch-count', game.endless ? `ENDLESS / WAVE ${wave}` : `WATCH ${game.selection + 1} / ${LEVELS.length}`);
  write('watch-name', watchName());
  write('score', game.score.toLocaleString('en'));
  write('banner', game.bannerTime > 0 ? `WAVE ${wave}${game.endless ? '' : ` / ${stage.waves.length}`}` : '');
  labels.beacon.value = game.beacon;
  labels.keeper.value = game.player.health;
  write('beacon-value', `${game.beacon}%`);
  write('keeper-value', `${game.player.health}%`);
  write('flare-state', game.flare === 100 ? 'READY / F' : `${game.flare}%`);
  labels.flare.disabled = game.flare < 100;
  labels.dash.disabled = game.player.dashCooldown > 0;
  write('dash-state', game.player.dashCooldown > 0 ? `${game.player.dashCooldown.toFixed(1)}s` : 'READY / SPACE');
  write('best', Math.max(best, game.score).toLocaleString('en'));
}

function refresh() {
  const phase = game.phase;
  if (screen === phase) {
    if (phase === 'playing') updateHud();
    return;
  }
  screen = phase;
  arena.dataset.phase = phase;
  const modal = ['paused', 'victory', 'gameover'].includes(phase);
  labels.title.hidden = phase !== 'title';
  labels.hud.hidden = phase === 'title';
  labels.pause.hidden = phase !== 'playing';
  labels.dialog.hidden = !modal;
  labels.sound.inert = modal;
  labels.hud.inert = modal;
  audio.mood(phase === 'playing');
  if (phase === 'title') {
    write('best', best.toLocaleString('en'));
    labels.play.focus({ preventScroll: true, focusVisible: false });
  } else {
    updateHud();
  }
  if (!modal) return;
  const won = phase === 'victory';
  const paused = phase === 'paused';
  const last = game.selection === LEVELS.length - 1;
  write('dialog-kicker', paused ? 'OFF WATCH' : won ? 'WATCH COMPLETE' : 'DISTRESS SIGNAL');
  write('dialog-title', paused ? 'Taking a breath' : won ? 'The light holds' : 'Lost to the tide');
  const score = game.score.toLocaleString('en');
  write('dialog-copy', paused ? 'The tide will wait here until you’re ready.' : won
    ? `You kept the beacon lit through ${watchName()}. Score ${score}.`
    : `${game.beacon > 0 ? 'The keeper has fallen.' : 'The beacon went dark.'} You reached wave ${game.wave + 1} and scored ${score}.`);
  labels.continue.hidden = !paused && (!won || last);
  labels.retry.hidden = paused;
  write('continue', paused ? 'Resume' : 'Next watch');
  (labels.continue.hidden ? labels.retry : labels.continue).focus();
}

function movement() {
  const has = (...names) => names.some(name => keys.has(name));
  const dx = Number(has('KeyD', 'ArrowRight')) - Number(has('KeyA', 'ArrowLeft'));
  const dy = Number(has('KeyS', 'ArrowDown')) - Number(has('KeyW', 'ArrowUp'));
  if (dx || dy) return { dx, dy };
  if (touch?.moved) return {
    dx: clamp((touch.point.x - touch.from.x) / 85, -1, 1),
    dy: clamp((touch.point.y - touch.from.y) / 85, -1, 1),
  };
  if (hostMove) return hostMove;
  if (waypoint) return { dx: 0, dy: 0, target: waypoint };
  return { dx: 0, dy: 0 };
}

function pointAt(event) {
  const box = canvas.getBoundingClientRect();
  return { x: clamp((event.clientX - box.left) * FIELD.width / box.width, 0, FIELD.width),
    y: clamp((event.clientY - box.top) * FIELD.height / box.height, 0, FIELD.height) };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || !event.isPrimary) return;
  audio.unlock();
  const point = pointAt(event);
  canvas.setPointerCapture(event.pointerId);
  if (event.pointerType === 'mouse') {
    cursor = point;
    mouseFire = true;
    queuedShot = { aim: point };
  } else {
    waypoint = hostMove = undefined;
    touch = { id: event.pointerId, from: point, point, moved: false };
  }
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing') return;
  const point = pointAt(event);
  if (event.pointerType === 'mouse') cursor = point;
  if (touch?.id !== event.pointerId) return;
  touch.point = point;
  if (Math.hypot(point.x - touch.from.x, point.y - touch.from.y) > 19) touch.moved = true;
});

function releasePointer(event) {
  if (event.pointerType === 'mouse') mouseFire = false;
  if (touch?.id !== event.pointerId) return;
  if (event.type === 'pointerup' && !touch.moved) {
    const point = pointAt(event);
    if (onIsland(point.x, point.y)) {
      waypoint = point;
      queuedShot = {};
    } else queuedShot = { aim: point };
  }
  touch = undefined;
}

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, releasePointer);

window.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !labels.dialog.hidden) {
    const buttons = [...labels.dialog.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (game.phase !== 'playing' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (directionKeys.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
    waypoint = hostMove = undefined;
  } else if (event.code === 'Space' || event.code === 'KeyF' || event.code === 'KeyJ') {
    if (event.code === 'Space' && document.activeElement?.matches('button')) return;
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      sendAction(event.code === 'Space' ? 'dodge' : event.code === 'KeyF' ? 'flare' : 'fire');
    }
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => {
  if (game.phase === 'playing') sendAction('pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

route.addEventListener('change', () => {
  game.selection = Number(route.value);
  game.endless = game.selection === ENDLESS;
});

for (const [control, action] of Object.entries({ play: 'start', pause: 'pause', dash: 'dodge', flare: 'flare', retry: 'restart', back: 'title' })) {
  labels[control].addEventListener('click', () => {
    audio.unlock();
    sendAction(action);
  });
}
labels.continue.addEventListener('click', () => {
  audio.unlock();
  sendAction(game.phase === 'paused' ? 'resume' : 'next_level');
});
labels.sound.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  labels.sound.setAttribute('aria-pressed', String(muted));
  labels.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

let lastFrame = performance.now();
let sceneryTime = 0;
let lastHud = 0;
function frame(now) {
  const dt = clamp((now - lastFrame) / 1000, 0, 1 / 30);
  lastFrame = now;
  sceneryTime += dt;
  if (game.phase === 'playing') {
    const fire = mouseFire || Boolean(touch?.moved) || Boolean(queuedShot);
    const aim = mouseFire ? cursor : touch?.moved ? undefined : queuedShot ? queuedShot.aim : hostAim ?? cursor;
    if (fire && queuedShot && game.player.cooldown <= dt) queuedShot = undefined;
    advance(game, dt, { ...movement(), aim, fire });
    if (game.phase !== 'playing') {
      resetInput();
      saveBest();
    }
  }
  if (game.events.length) {
    const events = game.events.splice(0);
    renderer.react(events);
    audio.react(events);
  }
  if (game.phase !== screen || game.phase === 'playing' && now - lastHud > 70) {
    lastHud = now;
    refresh();
  }
  renderer.render(game, sceneryTime, dt, portrait.matches);
  requestAnimationFrame(frame);
}

refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('the-last-lighthouse');
