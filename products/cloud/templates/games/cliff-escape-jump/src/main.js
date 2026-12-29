import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { PHYSICS, STAGES, STORAGE_SLOT } from './config.js';
import { createGame, currentEdge, score, selfTests, stepGame, tap, timing } from './game.js';
import { createRenderer } from './renderer.js';
import { createCanyonAudio } from './audio.js';

const element = id => document.getElementById(id);
const ui = {
  canvas: element('world'), masthead: element('masthead'), hero: element('hero'), menu: element('menu'),
  route: element('route'), play: element('play'), hud: element('hud'), score: element('score'),
  stage: element('stage-name'), progress: element('progress'), cue: element('cue'), cueLabel: element('cue-label'),
  pause: element('pause'), sound: element('sound'), result: element('result'), kicker: element('result-kicker'),
  resultTitle: element('result-title'), resultCopy: element('result-copy'), resultAction: element('result-action'),
  retry: element('retry'), routes: element('routes'),
};
const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let preferences = { route: 1, muted: false, best: {} };
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved && typeof saved === 'object') {
    if (Number.isInteger(saved.route) && saved.route >= 0 && saved.route <= STAGES.length) preferences.route = saved.route;
    preferences.muted = saved.muted === true;
    if (saved.best && typeof saved.best === 'object') preferences.best = saved.best;
  }
} catch {
  // The game also works when the browser blocks local storage.
}

let game = createGame(preferences.route);
let lastFrame, accumulator = 0, lastFootstep = 0, cachedCue = '', cachedScore = -1, cachedProgress = -1;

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
      tick: game.tick, score: score(game), level: game.stage + 1, distance: game.distance,
      combo: game.combo, bestCombo: game.bestCombo, cleared: game.cleared, elapsed: game.elapsed,
      best: Number(preferences.best[game.selection]) || 0,
    };
  },
  sendAction,
  runSelfTests: selfTests,
};

const renderer = createRenderer(ui.canvas);
const audio = createCanyonAudio();
if (preferences.muted) audio.setMuted(true);

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(preferences));
  } catch {
    // Storage is optional in embedded previews.
  }
}

function replaceGame(selection, phase) {
  game = createGame(selection, phase);
  renderer.reset();
  accumulator = 0;
  lastFootstep = 0;
  cachedScore = cachedProgress = -1;
  preferences.route = selection;
  ui.route.value = String(selection);
  save();
  showPhase();
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (name) {
    case 'start':
    case 'restart':
      replaceGame(game.selection, 'playing');
      audio.play('start');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      accumulator = 0;
      showPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      showPhase();
      return true;
    case 'next_level':
      if (!game.selection || game.selection >= STAGES.length) return false;
      replaceGame(game.selection + 1, 'playing');
      audio.play('start');
      return true;
    case 'select_level': {
      const selection = action?.level;
      if (!Number.isInteger(selection) || selection < 0 || selection > STAGES.length) return false;
      replaceGame(selection, 'title');
      return true;
    }
    case 'tap':
    case 'jump':
    case 'turn':
    case 'primary':
      return tap(game);
    default:
      return false;
  }
}

function showPhase() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  ui.masthead.hidden = ui.hero.hidden = ui.menu.hidden = !title;
  ui.hud.hidden = title;
  ui.pause.hidden = !playing;
  ui.cue.hidden = !playing;
  ui.result.hidden = title || playing;
  if (title || playing) {
    updateHud();
    return;
  }
  const paused = game.phase === 'paused';
  const win = game.phase === 'victory';
  const next = win && game.selection < STAGES.length;
  ui.kicker.textContent = STAGES[game.stage].name.toUpperCase();
  ui.resultTitle.textContent = paused ? 'Run paused' : win ? 'Route cleared' : 'Off the edge';
  ui.resultCopy.textContent = paused ? 'Ready when you are.' :
    score(game).toLocaleString() + ' pts  ·  Best ' + (preferences.best[game.selection] || 0).toLocaleString();
  ui.resultAction.textContent = paused ? 'RESUME' : next ? 'NEXT ROUTE' : 'RUN AGAIN';
  ui.resultAction.dataset.action = paused ? 'resume' : next ? 'next_level' : 'restart';
  ui.retry.hidden = !next;
}

function updateHud() {
  if (game.phase === 'title') return;
  const edge = currentEdge(game);
  const points = score(game);
  if (cachedScore !== points) {
    ui.score.textContent = String(points).padStart(4, '0');
    cachedScore = points;
  }
  const label = game.selection ? String(game.selection).padStart(2, '0') + ' / ' + STAGES[game.stage].name : 'Endless / Ridge ' + (edge.section + 1);
  if (ui.stage.textContent !== label.toUpperCase()) ui.stage.textContent = label.toUpperCase();
  ui.progress.hidden = !game.selection;
  if (game.selection) {
    const progress = Math.min(100, Math.floor(game.distance / game.total * 100 + 1e-6));
    if (cachedProgress !== progress) {
      ui.progress.setAttribute('aria-valuenow', String(progress));
      ui.progress.firstElementChild.style.transform = 'scaleX(' + progress / 100 + ')';
      cachedProgress = progress;
    }
  }
  if (game.phase !== 'playing') return;
  const turn = edge.kind === 'turn', jump = edge.kind === 'jump';
  const hot = (turn || jump) && !game.armed && timing(game) <= PHYSICS.tapWindow;
  const prompt = game.air ? 'IN THE AIR' : game.armed ? 'LOCKED IN' : turn ? (hot ? 'TAP TO TURN' : 'TURN AHEAD') :
    jump ? (hot ? 'TAP TO JUMP' : 'GAP AHEAD') : edge.kind === 'finish' ? 'FINISH AHEAD' : 'RIDGE AHEAD';
  if (cachedCue !== prompt) {
    ui.cueLabel.textContent = prompt;
    ui.cue.dataset.hot = String(hot);
    cachedCue = prompt;
  }
}

function toggleSound() {
  preferences.muted = !preferences.muted;
  audio.setMuted(preferences.muted);
  syncSoundButton();
  save();
}

function syncSoundButton() {
  const label = preferences.muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-pressed', String(preferences.muted));
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label;
}

ui.route.add(new Option('Endless Ridge', '0'));
STAGES.forEach((stage, index) => {
  const level = String(index + 1).padStart(2, '0');
  ui.route.add(new Option(level + ' / ' + stage.name, String(index + 1)));
});
ui.route.value = String(game.selection);
ui.route.addEventListener('change', () => replaceGame(Number(ui.route.value), 'title'));

function onAction(action) {
  audio.unlock();
  sendAction(action);
}

ui.play.addEventListener('click', () => onAction('start'));
ui.pause.addEventListener('click', () => onAction('pause'));
ui.resultAction.addEventListener('click', () => onAction(ui.resultAction.dataset.action));
ui.retry.addEventListener('click', () => onAction('restart'));
ui.routes.addEventListener('click', () => replaceGame(game.selection, 'title'));
ui.sound.addEventListener('click', toggleSound);
ui.canvas.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0 && game.phase === 'playing') onAction('tap');
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      onAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
  } else if ((event.code === 'Space' || event.code === 'ArrowUp') && !(event.target instanceof HTMLButtonElement)) {
    if (game.phase === 'playing' || game.phase === 'title') {
      event.preventDefault();
      onAction(game.phase === 'title' ? 'start' : 'tap');
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', renderer.resize);

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(PHYSICS.maxFrame, (now - lastFrame) / 1000);
  lastFrame = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    if (accumulator >= PHYSICS.step) game.tick++;
    while (accumulator >= PHYSICS.step && game.phase === 'playing') {
      stepGame(game, PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
    if (!game.air && game.elapsed - lastFootstep >= .25) {
      audio.play('step');
      lastFootstep = game.elapsed;
    }
    for (const event of game.events) audio.play(event.type, event.precise);
    if (game.phase !== 'playing') {
      const best = Number(preferences.best[game.selection]) || 0;
      preferences.best[game.selection] = Math.max(best, score(game));
      save();
      showPhase();
    }
    updateHud();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

syncSoundButton();
showPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('cliff-escape-jump');
