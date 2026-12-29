import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ENDLESS, RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'ladder-climb-pro.v2';
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = createGame();
const audio = createAudio();
const byId = id => document.getElementById(id);

function snapshot() {
  const phase = PHASES[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.x, z: game.height } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function stats() {
  return {
    score: game.score, level: game.level + 1, stairs: game.height, combo: game.combo,
    bestCombo: game.bestCombo, tick: game.tick, seconds: game.elapsed, stamina: game.air,
  };
}

window.__omGame = { getState: snapshot, getStats: stats, sendAction: dispatch, runSelfTests };

const canvas = byId('playfield');
const renderer = createRenderer(canvas);
const title = byId('title-screen');
const hud = byId('hud');
const controls = byId('controls');
const overlay = byId('overlay');
const stageSelect = byId('stage-select');
const meter = byId('stamina');
const meterFill = meter.firstElementChild;
const continueButton = byId('continue');
const scoreDisplay = byId('score');
const progressDisplay = byId('progress');
const comboDisplay = byId('combo');
const courseDisplay = byId('course-name');
const hint = byId('hint');
const format = new Intl.NumberFormat();
let records = {};
let muted = false;
let screenPhase;
let previousTime;
let lastMeter = -1;

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved?.records && typeof saved.records === 'object') records = saved.records;
  muted = saved?.muted === true;
} catch {
  // Storage can be unavailable inside a private or embedded session.
}

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ records, muted }));
  } catch {
    // The session can still track scores in memory.
  }
}

function showSound() {
  const button = byId('sound');
  button.textContent = muted ? 'Unmute' : 'Mute';
  button.setAttribute('aria-pressed', String(muted));
}

function showStage() {
  stageSelect.value = String(game.level);
  const best = records[game.level];
  byId('stage-best').textContent = Number.isFinite(best) ? format.format(best) : '—';
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function updateHud() {
  setText(scoreDisplay, format.format(game.score));
  setText(courseDisplay, game.stage.name);
  setText(progressDisplay, game.target ? `${game.height} / ${game.target}` : `${format.format(game.height)} stairs`);
  setText(comboDisplay, `×${game.combo}`);
  setText(hint, game.height < 5 ? 'Step in the same direction. Turn at a bend.' : '');
  const ratio = game.air / game.stage.air;
  meterFill.style.transform = `scaleX(${ratio})`;
  const value = Math.round(ratio * 100);
  if (lastMeter !== value) {
    meter.setAttribute('aria-valuenow', value);
    meter.toggleAttribute('data-low', value <= 25);
    lastMeter = value;
  }
}

function showScreen() {
  if (screenPhase === game.phase) return;
  const previous = screenPhase;
  screenPhase = game.phase;
  const playing = screenPhase === 'playing';
  const ready = screenPhase === 'title';
  const paused = screenPhase === 'paused';
  const victory = screenPhase === 'victory';
  title.hidden = !ready;
  hud.hidden = ready;
  controls.hidden = !playing;
  overlay.hidden = playing || ready;
  overlay.dataset.phase = screenPhase;
  if (ready) {
    showStage();
    if (previous) byId('play').focus({ preventScroll: true });
    return;
  }
  if (playing) {
    if (previous) controls.querySelector('[data-action="step"]').focus({ preventScroll: true });
    return;
  }
  byId('overlay-course').textContent = game.stage.name;
  byId('overlay-title').textContent = paused ? 'Taking a breath?' : victory ? 'Summit reached!' : 'Climb over';
  byId('overlay-detail').textContent = paused ? 'Your stamina is on hold.' : victory ? 'Every stair conquered.' :
    game.failure === 'time' ? 'You ran out of stamina.' : 'That step missed the staircase.';
  continueButton.textContent = paused ? 'Resume' : victory ? (game.level === STAGES.length - 1 ? 'Play Endless' : 'Next climb') : 'Try again';
  continueButton.dataset.action = paused ? 'resume' : victory ? 'next_level' : 'restart';
  byId('retry').hidden = !victory;
  byId('summary').hidden = paused;
  byId('final-score').textContent = format.format(game.score);
  byId('final-height').textContent = format.format(game.height);
  byId('final-combo').textContent = `×${game.bestCombo}`;
  byId('overlay-title').focus({ preventScroll: true });
}

function flushEvents() {
  for (const event of game.events) {
    renderer.emit(event);
    audio.play(event.type, event.combo);
    if ((event.type === 'win' || event.type === 'loss') && game.score > (records[game.level] || 0)) {
      records[game.level] = game.score;
      save();
    }
  }
  game.events.length = 0;
}

function dispatch(action) {
  const name = typeof action === 'string' ? action : action?.type;
  if (!game.action(name)) return false;
  if (name === 'start' || name === 'restart' || name === 'next_level' || name === 'title') {
    renderer.reset();
    if (name !== 'title') audio.play('start');
  }
  flushEvents();
  if (game.phase !== 'title') updateHud();
  showScreen();
  return true;
}

for (const [index, stage] of [...STAGES, ENDLESS].entries()) {
  const label = index === STAGES.length ? stage.name : `${String(index + 1).padStart(2, '0')} · ${stage.name}`;
  stageSelect.add(new Option(label, index));
}
stageSelect.addEventListener('change', () => {
  if (!game.select(Number(stageSelect.value))) return;
  renderer.reset();
  showStage();
});

byId('play').addEventListener('click', () => {
  audio.unlock();
  dispatch('start');
});
document.querySelector('.game-shell').addEventListener('click', event => {
  const action = event.target.closest('button[data-action]')?.dataset.action;
  if (action) {
    audio.unlock();
    dispatch(action);
  }
});
byId('sound').addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  showSound();
  save();
});

document.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target === stageSelect) return;
  const playing = game.phase === 'playing';
  const action = event.code === 'Escape' || event.code === 'KeyP'
    ? (playing ? 'pause' : game.phase === 'paused' ? 'resume' : null)
    : playing && ['KeyA', 'ArrowLeft'].includes(event.code) ? 'turn'
    : playing && ['KeyD', 'ArrowRight', 'ArrowUp'].includes(event.code) ? 'step'
    : null;
  if (!action) return;
  event.preventDefault();
  audio.unlock();
  dispatch(action);
});
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden) dispatch('pause');
});

if (muted) audio.setMuted(true);
showSound();
showScreen();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);

function frame(time) {
  const dt = previousTime === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (time - previousTime) / 1000));
  previousTime = time;
  if (game.phase === 'playing') {
    game.update(dt);
    flushEvents();
    updateHud();
    showScreen();
  }
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('ladder-climb-pro');
