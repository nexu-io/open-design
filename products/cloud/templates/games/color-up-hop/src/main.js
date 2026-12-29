import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, FIELD, PALETTE } from './config.js';
import { advance, createGame, hop, PHASES, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'color-up-bounce.best';
const byId = id => document.getElementById(id);
const shell = byId('game');
const canvas = byId('field');
const title = byId('title');
const select = byId('level');
const veil = byId('veil');
const primary = byId('continue');
const pause = byId('pause');
const sound = byId('sound');
const stats = byId('run-stats');
const progress = byId('progress');
const guide = byId('guide');
const hue = byId('hue');
const score = byId('score');
const hint = byId('hint');
const audio = createAudio();
const renderer = createRenderer(canvas);
let game = createGame();
let best = readBest();
let muted = false;
let lastFrame;
let presentedPhase;
let progressDots = [];

function readBest() {
  try {
    const value = Number(sdkStorage.getItem(STORAGE_SLOT));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

function recordBest() {
  if (game.score <= best) return;
  best = game.score;
  try {
    sdkStorage.setItem(STORAGE_SLOT, String(best));
  } catch {
    // The in-memory score survives when storage is disabled.
  }
}

function actionForPanel() {
  if (game.phase === 'paused') return 'resume';
  if (game.phase === 'victory') return LEVELS[game.level + 1] ? 'next_level' : 'menu';
  return 'restart';
}

function syncPhase(focus = true) {
  const phase = game.phase;
  if (presentedPhase === phase) return;
  presentedPhase = phase;
  shell.dataset.phase = phase;
  title.hidden = phase !== 'title';
  stats.hidden = phase === 'title';
  guide.hidden = phase !== 'playing';
  pause.hidden = phase !== 'playing';
  veil.hidden = phase === 'title' || phase === 'playing';
  sound.tabIndex = veil.hidden ? 0 : -1;
  if (phase === 'playing') {
    if (focus) canvas.focus({ preventScroll: true });
    return;
  }
  if (phase === 'title') {
    if (focus) byId('play').focus({ preventScroll: true });
    return;
  }
  const lastStage = game.level === LEVELS.length - 1;
  const stageName = LEVELS[game.level].name;
  const copy = {
    paused: ['Paused', stageName, 'Resume'],
    victory: [lastStage ? 'Circuit complete' : 'Stage clear', stageName, lastStage ? 'Play again' : 'Next stage'],
    gameover: ['Color clash', 'You hit ' + PALETTE[game.lastImpact]?.name + ' while ' + PALETTE[game.player.color].name + '.', 'Retry'],
  }[phase];
  byId('result-title').textContent = copy[0];
  byId('result-detail').textContent = copy[1];
  primary.textContent = copy[2];
  byId('summary').hidden = phase === 'paused';
  byId('stages').hidden = phase === 'victory' && lastStage;
  byId('final-score').textContent = game.score;
  byId('final-stars').textContent = game.stars + '/' + game.rings.length;
  byId('best').textContent = best;
  if (focus) primary.focus({ preventScroll: true });
}

function syncHud() {
  score.textContent = game.score;
  const activeHue = game.player.color;
  hue.style.setProperty('--hue', PALETTE[activeHue].light);
  hue.dataset.hue = activeHue;
  byId('hue-name').textContent = PALETTE[activeHue].name;
  hint.textContent = game.bounces === 0 ? 'Tap or press Space to hop' :
    game.index === 0 && game.level === 0 ? 'Follow the matching arc' : LEVELS[game.level].name;
  progressDots.forEach((dot, i) => dot.classList.toggle('complete', i < game.index));
  progress.setAttribute('aria-label', game.index + ' of ' + game.rings.length + ' rings cleared');
}

function replace(level, phase, focus = true) {
  game = createGame(level, phase);
  lastFrame = undefined;
  select.value = String(level);
  progressDots = game.rings.map(() => document.createElement('i'));
  progress.replaceChildren(...progressDots);
  presentedPhase = undefined;
  syncHud();
  syncPhase(focus);
  renderer.draw(game, 0);
  if (phase === 'playing') audio.play('start');
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart':
      replace(game.level, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      syncPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      lastFrame = undefined;
      syncPhase();
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || !LEVELS[game.level + 1]) return false;
      replace(game.level + 1, 'playing');
      return true;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(action.level) || !LEVELS[action.level - 1]) return false;
      replace(action.level - 1, 'title', false);
      return true;
    case 'menu':
      replace(game.level, 'title');
      return true;
    case 'tap':
    case 'hop':
    case 'jump':
      return hop(game);
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = PHASES[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, stars, combo, tick, level, bounces, high } = game;
    return { score, stars, combo, tick, level: level + 1, bounces, height: Math.floor(high - FIELD.start), best };
  },
  sendAction,
  runSelfTests,
};

LEVELS.forEach(({ name }, i) => select.add(new Option(String(i + 1).padStart(2, '0') + ' · ' + name, i)));
select.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(select.value) + 1 }));
byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
pause.addEventListener('click', () => sendAction('pause'));
primary.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'victory' && game.level === LEVELS.length - 1) replace(0, 'title');
  else sendAction(actionForPanel());
});
byId('stages').addEventListener('click', () => sendAction('menu'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  if (!muted) audio.unlock();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  sendAction('tap');
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Tab' && !veil.hidden) {
    event.preventDefault();
    (byId('stages').hidden || document.activeElement === byId('stages') ? primary : byId('stages')).focus();
    return;
  }
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || event.target.closest('button, select') ||
      !['Space', 'ArrowUp', 'KeyW'].includes(event.code)) return;
  event.preventDefault();
  audio.unlock();
  sendAction('hop');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game, 0);
}).observe(shell);
renderer.resize();
replace(0, 'title', false);

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.max(0, Math.min((now - lastFrame) / 1000, .045));
  lastFrame = now;
  advance(game, dt);
  const events = game.events.splice(0);
  if (events.length) {
    renderer.handle(events);
    for (const event of events) audio.play(event.type, event.color, event.combo);
    if (events.some(event => event.points)) recordBest();
    syncHud();
  }
  syncPhase();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('color-up-hop');
