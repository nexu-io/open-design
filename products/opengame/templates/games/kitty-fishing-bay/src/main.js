import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, STORAGE_SLOT, WIDTH, clamp, depthInMeters } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const { hook, phase } = game.state;
    const current = phaseNames[phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: hook.x, z: hook.depth } },
      phase: current,
      result: current === 'win' || current === 'loss' ? current : null
    };
  },
  getStats: game.stats,
  sendAction: input => dispatch(input),
  runSelfTests
};

const get = id => document.getElementById(id);
const canvas = get('sea');
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio();
const title = get('title-panel');
const results = get('result-panel');
const hud = get('hud');
const toolbar = get('toolbar');
const castButton = get('cast');
const reelStatus = get('reel-status');
const play = get('play');
const pause = get('pause');
const mute = get('mute');
const stageSelect = get('stage');
const resultPrimary = get('result-primary');
const resultHome = get('result-home');
const progress = get('progress');
let pointer = null;
let steerKey = null;
let lastPhase;
let lastMode;

function readRecord() {
  try {
    const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return {
      score: Number.isFinite(data?.score) ? Math.max(0, data.score) : 0,
      depth: Number.isFinite(data?.depth) ? Math.max(0, data.depth) : 0
    };
  } catch {
    return { score: 0, depth: 0 };
  }
}

const record = readRecord();

function updateRecord() {
  const stats = game.stats();
  if (stats.score <= record.score && stats.maxDepth <= record.depth) return;
  record.score = Math.max(stats.score, record.score);
  record.depth = Math.max(stats.maxDepth, record.depth);
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(record)); } catch { /* Storage can be blocked in embeds. */ }
}

function text(id, value) {
  const node = get(id);
  if (node.textContent !== String(value)) node.textContent = value;
}

function stageText() {
  const level = game.stage();
  const n = game.state.levelIndex + 1;
  stageSelect.value = n;
  text('stage-detail', `${level.goal} point goal · ${level.casts} casts · ${depthInMeters(level.depth)} m`);
  text('record', record.depth ? `Best score ${record.score} · Deepest ${record.depth} m` : '');
}

function resultText() {
  const { phase, levelIndex } = game.state;
  const stats = game.stats();
  const win = phase === 'victory';
  const paused = phase === 'paused';
  text('result-stage', game.stage().name);
  text('result-title', paused ? 'Line on hold' : win ? 'Spot cleared!' : 'Out of casts');
  text('result-copy', paused ? '' : win
    ? levelIndex === LEVELS.length - 1 ? 'You conquered the Captain’s Deep.' : 'Your next fishing spot is ready.'
    : `You needed ${stats.goal - stats.score} more points. Chain catches for a bonus.`);
  get('result-copy').hidden = paused;
  get('results').hidden = paused;
  text('final-score', stats.score);
  text('final-fish', stats.fish);
  text('final-depth', `${stats.maxDepth} m`);
  resultPrimary.textContent = paused ? 'Resume' : win
    ? levelIndex === LEVELS.length - 1 ? 'Back to fishing spots' : 'Next spot'
    : 'Try again';
  resultHome.hidden = win && levelIndex === LEVELS.length - 1;
}

function sync() {
  const { phase, mode, cargo, levelIndex } = game.state;
  const inGame = phase === 'playing';
  if (phase !== lastPhase) {
    title.hidden = phase !== 'title';
    hud.hidden = !inGame;
    toolbar.hidden = !inGame;
    canvas.tabIndex = inGame ? 0 : -1;
    results.hidden = inGame || phase === 'title';
    if (!results.hidden) {
      resultText();
      resultPrimary.focus({ preventScroll: true });
    } else if (lastPhase) {
      (inGame ? canvas : play).focus({ preventScroll: true });
    }
    lastPhase = phase;
    lastMode = undefined;
    if (phase !== 'playing') {
      pointer = null;
      steerKey = null;
    }
  }
  if (!inGame) return;

  const stats = game.stats();
  text('stage-number', String(levelIndex + 1).padStart(2, '0'));
  text('stage-name', game.stage().name);
  text('score', stats.score);
  text('goal', ` / ${stats.goal}`);
  text('casts', stats.casts);
  text('depth', stats.depth);
  if (progress.max !== stats.goal) progress.max = stats.goal;
  if (progress.value !== Math.min(stats.score, stats.goal)) progress.value = Math.min(stats.score, stats.goal);

  if (mode !== lastMode) {
    const wasFocused = document.activeElement === castButton;
    castButton.hidden = mode !== 'idle';
    reelStatus.hidden = mode === 'idle';
    if (wasFocused && castButton.hidden) canvas.focus({ preventScroll: true });
    lastMode = mode;
  }
  if (mode === 'dropping') text('reel-status', 'Hook descending');
  if (mode === 'reeling') text('reel-status', cargo.length >= game.stage().capacity
    ? 'Line full' : cargo.length ? `Drag to steer · ${cargo.length} on the line` : 'Drag to steer');
  if (mode === 'landing') text('reel-status', 'Back aboard');
}

function flush() {
  for (const event of game.drain()) {
    renderer.react(event);
    audio.play(event);
    if (event.type === 'reel' || event.type === 'land') updateRecord();
  }
}

function dispatch(input) {
  if (!game.action(input)) return false;
  flush();
  if (game.state.phase === 'title') stageText();
  sync();
  return true;
}

LEVELS.forEach((level, i) => stageSelect.add(new Option(`${i + 1}. ${level.name}`, i + 1)));
stageSelect.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageSelect.value) }));
play.addEventListener('click', () => { audio.unlock(); dispatch('start'); });
pause.addEventListener('click', () => dispatch('pause'));
mute.addEventListener('click', () => mute.setAttribute('aria-pressed', String(audio.toggle())));
castButton.addEventListener('click', () => { audio.unlock(); dispatch('cast'); });
resultHome.addEventListener('click', () => dispatch('title'));
resultPrimary.addEventListener('click', () => {
  audio.unlock();
  const { phase, levelIndex } = game.state;
  if (phase === 'paused') dispatch('resume');
  if (phase === 'gameover') dispatch('restart');
  if (phase === 'victory') dispatch(levelIndex === LEVELS.length - 1 ? 'title' : 'next_level');
});

function worldX(event) {
  const bounds = canvas.getBoundingClientRect();
  return clamp((event.clientX - bounds.left) * WIDTH / bounds.width, 0, WIDTH);
}

canvas.addEventListener('pointerdown', event => {
  if (game.state.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  canvas.focus({ preventScroll: true });
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  if (!dispatch('cast')) game.action({ type: 'steer', x: worldX(event) });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) game.action({ type: 'steer', x: worldX(event) });
});
function clearPointer(event) { if (pointer === event.pointerId) pointer = null; }
canvas.addEventListener('pointerup', clearPointer);
canvas.addEventListener('pointercancel', clearPointer);
canvas.addEventListener('lostpointercapture', clearPointer);

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const { phase, hook } = game.state;
  if (event.code === 'Escape' && (phase === 'playing' || phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) dispatch(phase === 'playing' ? 'pause' : 'resume');
  }
  if (phase !== 'playing') return;
  if (event.code === 'Space' && document.activeElement === canvas) {
    event.preventDefault();
    if (!event.repeat) { audio.unlock(); dispatch('cast'); }
  }
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    event.preventDefault();
    steerKey = event.code;
    game.action({ type: 'steer', x: steerKey === 'ArrowLeft' ? 20 : WIDTH - 20 });
  }
});
window.addEventListener('keyup', event => {
  if (event.code !== steerKey) return;
  steerKey = null;
  game.action({ type: 'steer', x: game.state.hook.x });
});
window.addEventListener('blur', () => {
  if (steerKey) game.action({ type: 'steer', x: game.state.hook.x });
  steerKey = null;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
stageText();
sync();
let previous = performance.now();
function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, 1 / 30);
  previous = now;
  game.step(dt);
  flush();
  sync();
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('kitty-fishing-bay');
