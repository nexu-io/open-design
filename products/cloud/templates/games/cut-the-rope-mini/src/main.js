import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD, LEVELS, PHYSICS } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { WorkshopAudio } from './audio.js';

const STORAGE_SLOT = 'sugar-rig-progress-v1';
const get = (id) => document.getElementById(id);
const canvas = get('board');
const stages = get('stages');
const title = get('title-card');
const results = get('result-card');
const next = get('continue');
const soundButton = get('sound');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new WorkshopAudio();

function readProgress() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    if (Array.isArray(saved)) {
      return LEVELS.map((_, index) => Number.isInteger(saved[index]) && saved[index] >= 0 && saved[index] <= 3 ? saved[index] : null);
    }
  } catch {
    // Private or embedded sessions can disable storage.
  }
  return LEVELS.map(() => null);
}

const best = readProgress();
let selected = 0;
let pointer = null;
let shownPhase;
let shownScore;
let useKeyboard = false;

function updatePicker() {
  stages.replaceChildren(...LEVELS.map((level, index) => {
    const suffix = best[index] === null ? '' : ` · ${best[index]}/3 stars`;
    return new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}${suffix}`, String(index));
  }));
  stages.value = String(selected);
}

function drawStars(id, count) {
  const element = get(id);
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', `${count} of 3 stars`);
  element.replaceChildren(...Array.from({ length: 3 }, (_, i) => {
    const star = document.createElement('i');
    star.setAttribute('aria-hidden', 'true');
    if (i < count) star.className = 'earned';
    return star;
  }));
}

function syncHud(force = false) {
  const phase = game.phase;
  if (force || shownScore !== game.score) {
    shownScore = game.score;
    get('score').value = String(game.score);
    drawStars('hud-stars', game.collected);
  }
  if (!force && phase === shownPhase) return;
  shownPhase = phase;
  const ready = phase === 'title';
  const playing = phase === 'playing';
  title.hidden = !ready;
  get('hud').hidden = ready;
  get('play-controls').hidden = !playing;
  results.hidden = ready || playing;
  get('stage-label').textContent = `${String(game.levelIndex + 1).padStart(2, '0')} · ${game.level.name}`;
  get('hint').textContent = useKeyboard ? 'Press 1, 2 or 3 to cut ropes from left to right.' : game.level.tip;
  if (results.hidden) return;

  const paused = phase === 'paused';
  const won = phase === 'victory';
  const last = game.levelIndex === LEVELS.length - 1;
  get('result-stage').textContent = game.level.name;
  get('result-title').textContent = paused ? 'Taking a break?' : won ? (last ? 'Last bite!' : 'Sweet delivery!') : 'Missed a bite';
  get('result-stars').hidden = paused;
  drawStars('result-stars', game.collected);
  get('result-copy').textContent = paused ? 'Your candy is right where you left it.' : won ? `${game.score} points` : 'Try a different moment to cut the last rope.';
  next.textContent = paused ? 'Resume' : won ? (last ? 'Stage select' : 'Next stage') : 'Try again';
  get('result-retry').hidden = phase === 'gameover';
  get('select-stage').hidden = won && last;
  get('result-title').focus({ preventScroll: true });
}

function load(index, phase = 'playing') {
  if (!game.load(index, phase)) return false;
  selected = index;
  pointer = null;
  renderer.reset();
  updatePicker();
  syncHud(true);
  if (phase === 'playing') {
    canvas.focus({ preventScroll: true });
    audio.play('start');
  } else get('play').focus({ preventScroll: true });
  return true;
}

function action(input) {
  const data = typeof input === 'string' ? { type: input } : input;
  switch (data?.type) {
    case 'start': return load(data.level == null ? selected : data.level - 1);
    case 'restart': return load(game.levelIndex);
    case 'next_level': return load(game.levelIndex + 1);
    case 'stage_select': return load(game.levelIndex, 'title');
    case 'select_level': return game.phase === 'title' && load(data.level - 1, 'title');
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pointer = null;
      syncHud();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncHud();
      canvas.focus({ preventScroll: true });
      return true;
    case 'cut':
      return game.cut(data.index ?? game.ropes.findIndex((rope) => !rope.cut));
    case 'swipe':
      return game.swipe(data.x1, data.y1, data.x2, data.y2);
    default: return false;
  }
}

function stateOf(sim) {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[sim.phase] ?? sim.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: sim.candy.x, z: sim.candy.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function runSelfTests() {
  const sim = new Game();
  const ready = stateOf(sim).phase === 'ready' && stateOf(sim).result === null;
  sim.advance(.05);
  const readyTick = sim.tick;
  sim.load(0);
  const startTick = sim.tick;
  sim.advance(.025);
  const playingTick = sim.tick;
  sim.phase = 'paused';
  sim.advance(.05);
  const stableTick = sim.tick;
  const blocked = !sim.cut(0);
  sim.phase = 'playing';
  const missed = !sim.swipe(60, 110, 100, 115);
  const crossing = sim.swipe(140, 149, 217, 148);
  const duplicate = sim.cut(0);
  for (let i = 0; i < 300 && sim.phase === 'playing'; i++) sim.advance(PHYSICS.step);
  const win = stateOf(sim);
  const scoring = sim.collected === 3 && sim.score === 1100 && win.result === 'win';

  sim.load(0);
  sim.cut(0);
  sim.candy.vx = 600;
  for (let i = 0; i < 300 && sim.phase === 'playing'; i++) sim.advance(PHYSICS.step);
  const loss = stateOf(sim);
  const failed = loss.phase === 'loss' && loss.result === 'loss';
  const reset = sim.load(0) && sim.score === 0 && sim.cuts === 0 && sim.phase === 'playing';

  // A reference release for each board ensures level edits keep a route to all three stars.
  const routes = [[0, 0], [0, 34], [1, 36], [0, 38], [1, 35], [1, 35], [0, 109], [1, 98], [1, 40], [1, 41]];
  const cleared = LEVELS.filter((_, index) => {
    if (!routes[index]) return false;
    const [pivot, release] = routes[index];
    sim.load(index);
    sim.ropes.forEach((_, i) => { if (i !== pivot) sim.cut(i); });
    for (let frame = 0; frame < 480 && sim.phase === 'playing'; frame++) {
      if (frame === release) sim.cut(pivot);
      sim.advance(PHYSICS.step);
    }
    return sim.phase === 'victory' && sim.collected === 3;
  }).length;
  return {
    readyState: { pass: ready, detail: 'The title exposes ready with no result.' },
    liveTicks: { pass: readyTick === startTick && playingTick > startTick && playingTick === stableTick, detail: 'Ticks advance only during active simulation.' },
    swipeCut: { pass: missed && crossing && !duplicate && blocked, detail: 'A crossing cuts once and misses and paused input leave ropes intact.' },
    starScoring: { pass: scoring, detail: 'Three stars and a delivery award 1,100 points.' },
    missedDelivery: { pass: failed && reset, detail: 'Missing the mouth produces a loss and restarting resets the stage.' },
    stageBounds: { pass: !sim.load(-1) && !sim.load(LEVELS.length), detail: 'Invalid stages leave the current board intact.' },
    stageRoutes: { pass: cleared === LEVELS.length, detail: `${cleared} of ${LEVELS.length} stages support a three-star delivery.` },
  };
}

window.__omGame = {
  getState: () => stateOf(game),
  getStats: () => ({
    tick: game.tick, level: game.levelIndex + 1, score: game.score, stars: game.collected,
    cuts: game.cuts, ropes: game.ropes.length - game.cuts, elapsedMs: Math.round(game.elapsed * 1000),
    motionMs: Math.round(game.time * 1000), levels: LEVELS.length,
  }),
  sendAction: action,
  runSelfTests,
};

function bind(id, handler) {
  get(id).addEventListener('click', () => {
    audio.unlock();
    handler();
  });
}

stages.addEventListener('change', () => { selected = Number(stages.value); });
bind('play', () => action('start'));
bind('pause', () => action('pause'));
bind('retry', () => action('restart'));
bind('result-retry', () => action('restart'));
bind('select-stage', () => action('stage_select'));
bind('continue', () => {
  if (game.phase === 'paused') action('resume');
  else if (game.phase === 'gameover') action('restart');
  else if (game.levelIndex === LEVELS.length - 1) action('stage_select');
  else action('next_level');
});
bind('sound', () => {
  audio.mute(!audio.muted);
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  soundButton.setAttribute('aria-label', label);
  soundButton.setAttribute('aria-pressed', String(audio.muted));
  soundButton.title = label;
});

function boardPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * BOARD.width / rect.width,
    y: (event.clientY - rect.top) * BOARD.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', (event) => {
  if (pointer || game.phase !== 'playing' || event.button !== 0) return;
  useKeyboard = false;
  get('hint').textContent = game.level.tip;
  audio.unlock();
  pointer = { id: event.pointerId, ...boardPoint(event) };
  canvas.setPointerCapture(event.pointerId);
});

function move(event) {
  if (pointer?.id !== event.pointerId || game.phase !== 'playing') return;
  const { x, y } = boardPoint(event);
  if (Math.hypot(x - pointer.x, y - pointer.y) < 3) return;
  game.swipe(pointer.x, pointer.y, x, y);
  renderer.trail(pointer.x, pointer.y, x, y);
  pointer = { id: event.pointerId, x, y };
}

canvas.addEventListener('pointermove', move);
canvas.addEventListener('pointerup', (event) => {
  move(event);
  if (pointer?.id === event.pointerId) pointer = null;
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, (e) => { if (pointer?.id === e.pointerId) pointer = null; });
}

document.addEventListener('keydown', (event) => {
  if (event.repeat || event.target === stages) return;
  if (event.key === 'Escape') {
    action(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (/^[123]$/.test(event.key) && game.phase === 'playing') {
    audio.unlock();
    useKeyboard = true;
    get('hint').textContent = 'Press 1, 2 or 3 to cut ropes from left to right.';
    action({ type: 'cut', index: Number(event.key) - 1 });
  }
});

document.addEventListener('visibilitychange', () => { if (document.hidden) action('pause'); });

function handleEvents() {
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event.type, event.combo);
    if (event.type !== 'victory' || game.collected <= (best[game.levelIndex] ?? -1)) continue;
    best[game.levelIndex] = game.collected;
    try {
      sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(best));
    } catch {
      // Keep the in-memory result if storage is unavailable.
    }
  }
}

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  game.advance(dt);
  handleEvents();
  renderer.advance(dt);
  renderer.draw(game);
  syncHud();
  requestAnimationFrame(frame);
}

new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game);
}).observe(canvas);
renderer.resize();
renderer.draw(game);
updatePicker();
syncHud(true);
requestAnimationFrame(frame);
bootstrapGameSdk('cut-the-rope-mini');
