import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, SCORING, WATER } from './config.js';
import { createGame, fillRatio } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const ui = Object.fromEntries([
  'field', 'sound', 'pause', 'retry', 'title', 'stage', 'play', 'hud', 'stage-number',
  'stage-name', 'tip', 'ink-meter', 'water-meter', 'ink-value', 'ink-bar', 'fill-value',
  'fill-bar', 'overlay', 'stars', 'result-title', 'result-detail', 'continue', 'replay', 'home',
].map(id => [id, element(id)]));
const toolbar = document.querySelector('.toolbar');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = createRenderer(ui.field, () => motion.matches);
const audio = createAudio();
const STORAGE_SLOT = 'opengame.happy-glass-draw.v2';
let preferences = { muted: false, best: [] };
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (Array.isArray(saved?.best)) preferences.best = saved.best;
  preferences.muted = saved?.muted === true;
} catch {
  // Storage can be disabled in a sandboxed preview.
}

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(preferences)); } catch {
    // The stage remains playable without persistence.
  }
}

const engine = createGame((name, data) => {
  renderer.event(name, game, data);
  audio.event(name, game);
  if (name === 'win' && (preferences.best[game.levelIndex] || 0) < game.stars) {
    preferences.best[game.levelIndex] = game.stars;
    persist();
    refreshStages();
  }
});
const { game } = engine;
let activePointer = null;
let previousPhase;
let previousLevel;
let previousHint;
let previousInk;
let previousFill;

function setSound(muted) {
  preferences.muted = muted;
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  audio.setMuted(muted);
}

function refreshStages() {
  ui.stage.replaceChildren(...LEVELS.map((level, index) => {
    const rating = preferences.best[index];
    return new Option(
      `${String(index + 1).padStart(2, '0')} · ${level.name}${rating > 0 ? ` (${rating}/3)` : ''}`,
      String(index),
    );
  }));
  ui.stage.value = String(game.levelIndex);
}

function meter(type, value) {
  ui[type === 'ink' ? 'ink-meter' : 'water-meter'].setAttribute('aria-valuenow', value);
  ui[type + '-value'].textContent = value + '%';
  ui[type + '-bar'].style.transform = `scaleX(${value / 100})`;
}

function refresh() {
  if (game.levelIndex !== previousLevel) {
    ui['stage-number'].textContent = `Stage ${String(game.levelIndex + 1).padStart(2, '0')} / ${LEVELS.length}`;
    ui['stage-name'].textContent = game.level.name;
    ui.stage.value = String(game.levelIndex);
    previousLevel = game.levelIndex;
  }

  if (game.phase !== previousPhase) {
    const isTitle = game.phase === 'ready';
    const playing = game.phase === 'playing';
    const modal = !isTitle && !playing;
    const won = game.phase === 'win';
    const paused = game.phase === 'paused';
    const last = game.levelIndex === LEVELS.length - 1;
    ui.title.hidden = !isTitle;
    ui.hud.hidden = isTitle;
    ui.pause.hidden = !playing;
    ui.retry.hidden = !playing;
    ui.overlay.hidden = !modal;
    toolbar.inert = modal;
    if (modal) {
      ui.stars.hidden = paused;
      [...ui.stars.children].forEach((star, index) => star.classList.toggle('earned', index < game.stars));
      ui['result-title'].textContent = paused ? 'Paused' : won ? (last ? 'Spillway clear!' : 'Glass full!') : 'A little short';
      ui['result-detail'].textContent = paused ? 'Resume when you’re ready.' : won
        ? `${game.stars} of 3 stars · ${game.score} points`
        : `${game.caught} of ${WATER.goal} drops caught. Try a new angle.`;
      ui.continue.textContent = paused ? 'Resume' : won ? (last ? 'Stage select' : 'Next stage') : 'Try again';
      ui.replay.hidden = !won && !paused;
      ui.home.hidden = won && last;
      ui.continue.focus({ preventScroll: true });
    } else if (previousPhase && isTitle) {
      ui.play.focus({ preventScroll: true });
    } else if (previousPhase && document.activeElement !== ui.retry) {
      ui.pause.focus({ preventScroll: true });
    }
    previousPhase = game.phase;
  }

  const ink = Math.max(0, Math.round(100 * (1 - game.length / game.level.ink)));
  const fill = Math.round(100 * fillRatio(game));
  if (ink !== previousInk) meter('ink', previousInk = ink);
  if (fill !== previousFill) meter('fill', previousFill = fill);

  const hint = game.pouring ? 'Can the water reach the dotted line?'
    : game.drawing ? 'Release to pour.' : game.level.tip;
  if (hint !== previousHint) ui.tip.textContent = previousHint = hint;
}

function releasePointer() {
  const pointer = activePointer;
  activePointer = null;
  if (pointer !== null && ui.field.hasPointerCapture(pointer)) ui.field.releasePointerCapture(pointer);
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  const { x, y } = action || {};
  const index = action?.level === undefined ? game.levelIndex : action.level - 1;
  let changed;
  switch (name) {
    case 'start':
      if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
      releasePointer();
      audio.unlock();
      engine.start(index);
      changed = true;
      break;
    case 'restart':
      releasePointer();
      audio.unlock();
      engine.start();
      changed = true;
      break;
    case 'pause':
      releasePointer();
      changed = engine.pause();
      break;
    case 'resume':
      audio.unlock();
      changed = engine.resume();
      break;
    case 'next_level':
      if (game.levelIndex === LEVELS.length - 1) return false;
      releasePointer();
      engine.start(game.levelIndex + 1);
      changed = true;
      break;
    case 'select_level':
      if (game.phase !== 'ready' || !Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
      engine.select(index);
      changed = true;
      break;
    case 'title':
      releasePointer();
      engine.title();
      changed = true;
      break;
    case 'draw_start':
      changed = engine.begin(x, y);
      break;
    case 'draw_move':
      changed = engine.move(x, y);
      break;
    case 'draw_end':
      engine.move(x, y);
      changed = engine.end();
      break;
    case 'draw_cancel':
      changed = engine.cancel();
      break;
    default:
      return false;
  }
  refresh();
  return changed;
}

function runSelfTests() {
  const sample = createGame();
  const state = sample.game;
  const results = {};
  function check(name, pass, detail) {
    results[name] = { pass: Boolean(pass), detail };
  }

  sample.update(1 / 60);
  check('ready_clock', state.phase === 'ready' && state.tick === 0, 'The title does not advance the simulation clock.');
  sample.start(1);
  sample.update(1 / 60);
  sample.pause();
  sample.update(1 / 60);
  const paused = state.phase === 'paused' && state.tick === 1;
  sample.resume();
  sample.update(1 / 60);
  check('pause_resume', paused && state.phase === 'playing' && state.tick === 2, 'The live clock stops while paused and continues on resume.');

  sample.begin(45, 160);
  sample.move(380, 600);
  sample.end();
  check('single_stroke_budget', state.length <= state.level.ink + .001 && !sample.begin(60, 250),
    'The stroke is capped by the ink budget and locks when the water starts.');
  sample.start();
  sample.begin(70, 300);
  sample.move(72, 301);
  check('short_stroke', !sample.end() && state.length === 0 && !state.pouring, 'A tap or tiny stroke returns the pencil without pouring.');
  sample.begin(330, 280);
  sample.move(357, 330);
  sample.end();
  for (let frame = 0; frame < 600 && state.phase === 'playing'; frame++) sample.update(1 / 60);
  const missed = state.phase === 'loss' && state.spilled > WATER.supply - WATER.goal;
  sample.start();
  check('miss_and_restart', missed && state.phase === 'playing' && state.caught === 0 && state.points.length === 0,
    'A missed pour ends the attempt, and restart resets the stage.');

  const cleared = LEVELS.filter((level, i) => {
    sample.start(i);
    const [from, ...rest] = level.reference;
    sample.begin(...from);
    rest.forEach(point => sample.move(...point));
    sample.end();
    for (let frame = 0; frame < 600 && state.phase === 'playing'; frame++) sample.update(1 / 60);
    return state.phase === 'win' && state.stars === 3 && state.score === WATER.goal * SCORING.drop + 3 * SCORING.star;
  }).length;
  check('course_solutions', cleared === LEVELS.length, `${cleared} of ${LEVELS.length} editable stages have a deterministic three-star solution.`);

  sample.start();
  sample.begin(100, 280);
  sample.move(150, 350);
  sample.pause();
  check('interrupt_drawing', !state.drawing && state.points.length === 0 && state.length === 0,
    'Pausing during a gesture clears the unfinished stroke.');
  return results;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.levelIndex + 1, stars: game.stars,
      caught: game.caught, spilled: game.spilled, emitted: game.emitted,
      ink: Math.max(0, game.level.ink - game.length), fill: fillRatio(game),
    };
  },
  sendAction,
  runSelfTests,
};

ui.field.addEventListener('pointerdown', event => {
  if (activePointer !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
  if (!sendAction({ type: 'draw_start', ...renderer.position(event) })) return;
  audio.unlock();
  activePointer = event.pointerId;
  ui.field.setPointerCapture(event.pointerId);
});
ui.field.addEventListener('pointermove', event => {
  if (event.pointerId !== activePointer) return;
  const points = event.getCoalescedEvents?.();
  for (const point of points?.length ? points : [event]) {
    const { x, y } = renderer.position(point);
    engine.move(x, y);
  }
  refresh();
});
ui.field.addEventListener('pointerup', event => {
  if (event.pointerId !== activePointer) return;
  releasePointer();
  sendAction({ type: 'draw_end', ...renderer.position(event) });
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  ui.field.addEventListener(name, event => {
    if (event.pointerId === activePointer) {
      releasePointer();
      sendAction('draw_cancel');
    }
  });
}

ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) + 1 }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.replay.addEventListener('click', () => sendAction('restart'));
ui.home.addEventListener('click', () => sendAction('title'));
ui.sound.addEventListener('click', () => {
  setSound(!preferences.muted);
  audio.unlock();
  persist();
});
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (!sendAction('next_level')) sendAction('title');
});

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && game.phase === 'playing') sendAction('pause');
  else if (event.key === 'Escape' && game.phase === 'paused') sendAction('resume');
  if (event.key !== 'Tab' || ui.overlay.hidden) return;
  const buttons = [...ui.overlay.querySelectorAll('button:not([hidden])')];
  const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
  if (document.activeElement === edge) {
    event.preventDefault();
    (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

new ResizeObserver(renderer.resize).observe(ui.field);
renderer.resize();
setSound(preferences.muted);
refreshStages();
refresh();

let previousFrame;
let animationTime = 0;
function loop(now) {
  const dt = previousFrame === undefined ? 0 : Math.min(.05, (now - previousFrame) / 1000);
  previousFrame = now;
  engine.update(dt);
  if (game.phase !== 'paused') animationTime += dt;
  renderer.frame(game, dt, animationTime);
  refresh();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
bootstrapGameSdk('happy-glass-draw');
