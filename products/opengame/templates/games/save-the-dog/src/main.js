import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RULES, STAGES } from './config.js';
import { advance, clamp, createGame, drawAction, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const el = id => document.getElementById(id);
const canvas = el('field');
const title = el('title-screen');
const masthead = el('masthead');
const hud = el('hud');
const tools = el('play-tools');
const select = el('stage-select');
const overlay = el('overlay');
const resultButton = el('result-action');
const soundButton = el('sound');
const clock = el('clock');
const seconds = el('seconds');
const timeFill = el('time-fill');
const inkFill = el('ink-fill');
const inkMeter = el('ink-meter');
const score = el('score');
const hint = el('hint');
const audio = createAudio();
const storageSlot = 'save-the-pup-v2';
const progress = readProgress();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

let game = createGame();
let renderer;
let pointer = null;
let cursor = null;
let resultAction = 'resume';
let previousFocus;
let last = null;

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.pup.x, z: game.pup.y } },
      phase: phaseNames[game.phase],
      result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, stageCount: STAGES.length,
      hits: game.hits, combo: game.combo, bestCombo: game.bestCombo, stars: game.stars,
      ink: Math.max(0, game.stage.ink - game.ink), elapsed: game.elapsed,
      remaining: RULES.survival - game.elapsed, bees: game.bees.length,
      bestScore: progress.stages[game.level]?.score || 0,
    };
  },
  sendAction,
  runSelfTests,
};

function readProgress() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(storageSlot));
    if (saved && Array.isArray(saved.stages)) {
      const stages = STAGES.map((_, index) => {
        const entry = saved.stages[index];
        return entry && Number.isFinite(entry.score) && Number.isInteger(entry.stars)
          ? { stars: clamp(entry.stars, 0, 3), score: Math.max(0, entry.score) } : null;
      });
      return { muted: saved.muted === true, stages };
    }
  } catch {
    // Embedded previews may prohibit storage.
  }
  return { muted: false, stages: Array(STAGES.length).fill(null) };
}

function saveProgress() {
  try { sdkStorage.setItem(storageSlot, JSON.stringify(progress)); }
  catch { /* The current session still retains progress. */ }
}

function updateOptions() {
  STAGES.forEach((stage, index) => {
    const stars = progress.stages[index]?.stars;
    select.options[index].textContent = `${String(index + 1).padStart(2, '0')} · ${stage.name}${stars ? ' ✓' : ''}`;
  });
}

function releasePointer() {
  const id = pointer;
  pointer = null;
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function load(level, phase) {
  if (!Number.isInteger(level) || !STAGES[level]) return false;
  releasePointer();
  cursor = null;
  last = null;
  game = createGame(level, phase);
  audio.buzz(0, 0);
  renderer?.reset();
  select.value = String(level);
  el('stage-number').textContent = String(level + 1).padStart(2, '0');
  el('stage-name').textContent = game.stage.name;
  updatePhase();
  updateHud();
  renderer?.render(game, 0, null);
  if (phase === 'playing') canvas.focus({ preventScroll: true });
  return true;
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
      audio.unlock();
      return load(request.level === undefined ? game.level : request.level - 1, 'playing');
    case 'restart':
      audio.unlock();
      return load(game.level, 'playing');
    case 'stage_select':
    case 'title':
      return load(request.level === undefined ? game.level : request.level - 1, 'title');
    case 'next_level':
      audio.unlock();
      return load(game.level + 1, 'playing');
    case 'pause':
      if (game.phase !== 'playing') return false;
      if (game.drawing) drawAction(game, { type: 'draw_cancel' });
      releasePointer();
      game.phase = 'paused';
      audio.buzz(0, 0);
      updatePhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      last = null;
      audio.unlock();
      updatePhase();
      canvas.focus({ preventScroll: true });
      return true;
    case 'draw_start':
    case 'draw_move':
    case 'draw_end':
    case 'draw_cancel': {
      const accepted = drawAction(game, request);
      flushEvents();
      updateHud();
      return accepted;
    }
    default:
      return false;
  }
}

function updateHud() {
  if (game.phase === 'title') return;
  const remaining = Math.max(0, RULES.survival - game.elapsed);
  const ink = clamp(1 - game.ink / game.stage.ink, 0, 1);
  const scoreLabel = game.score.toLocaleString('en-US') + ' pts';
  if (score.textContent !== scoreLabel) score.textContent = scoreLabel;
  clock.hidden = game.mode !== 'defend';
  const timeLabel = (Math.ceil(remaining * 10) / 10).toFixed(1);
  if (seconds.textContent !== timeLabel) seconds.textContent = timeLabel;
  timeFill.style.transform = `scaleX(${remaining / RULES.survival})`;
  clock.classList.toggle('urgent', remaining <= 3);
  inkFill.style.transform = `scaleX(${ink})`;
  const inkValue = String(Math.round(ink * 100));
  if (inkMeter.getAttribute('aria-valuenow') !== inkValue) inkMeter.setAttribute('aria-valuenow', inkValue);
  const text = game.mode === 'defend' ? 'Shield set · Keep the pup safe' :
    game.drawing ? (ink <= .001 ? 'Out of ink · Release to seal' : 'Release to seal your shield') : game.stage.hint;
  if (hint.textContent !== text) hint.textContent = text;
}

function updatePhase() {
  const atTitle = game.phase === 'title';
  const playing = game.phase === 'playing';
  const showDialog = !atTitle && !playing;
  if (showDialog) previousFocus = document.activeElement;
  title.hidden = masthead.hidden = !atTitle;
  hud.hidden = tools.hidden = atTitle;
  canvas.tabIndex = playing ? 0 : -1;
  canvas.inert = tools.inert = showDialog;
  overlay.hidden = !showDialog;
  if (!showDialog) return;

  const heading = el('result-heading');
  const text = el('result-text');
  const stars = el('result-stars');
  const retry = el('result-retry');
  stars.replaceChildren();
  retry.hidden = game.phase === 'gameover';
  if (game.phase === 'paused') {
    heading.textContent = 'Taking a breather';
    text.textContent = game.mode === 'draw' ? 'Your pup is waiting for its shield.' : 'The swarm can wait.';
    resultButton.textContent = 'Resume';
    resultAction = 'resume';
  } else if (game.phase === 'victory') {
    const old = progress.stages[game.level];
    progress.stages[game.level] = { stars: Math.max(game.stars, old?.stars || 0), score: Math.max(game.score, old?.score || 0) };
    saveProgress();
    updateOptions();
    for (let index = 0; index < 3; index++) {
      const star = document.createElement('i');
      if (index < game.stars) star.className = 'earned';
      stars.append(star);
    }
    heading.textContent = 'Pup rescued!';
    text.textContent = `${game.score.toLocaleString('en-US')} pts · ${game.stars} of 3 stars · ${game.hits} blocks`;
    const final = game.level === STAGES.length - 1;
    resultAction = final ? 'title' : 'next_level';
    resultButton.textContent = final ? 'Stage select' : 'Next stage';
  } else {
    heading.textContent = 'The bees got through';
    text.textContent = `Your pup held out for ${game.elapsed.toFixed(1)} seconds.`;
    resultButton.textContent = 'Try again';
    resultAction = 'restart';
  }
  el('result-title').hidden = resultAction === 'title';
  resultButton.focus({ preventScroll: true });
}

function flushEvents() {
  for (const event of game.events) {
    renderer?.effect(event);
    audio.effect(event);
  }
  game.events.length = 0;
}

function setSound() {
  audio.setMuted(progress.muted);
  soundButton.setAttribute('aria-pressed', String(progress.muted));
  soundButton.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
}

function pointerPosition(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) / bounds.width * FIELD.width,
    y: (event.clientY - bounds.top) / bounds.height * FIELD.height };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer !== null || !event.isPrimary) return;
  audio.unlock();
  if (!sendAction({ type: 'draw_start', ...pointerPosition(event) })) return;
  event.preventDefault();
  cursor = null;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const samples = event.getCoalescedEvents?.();
  for (const sample of samples?.length ? samples : [event]) {
    drawAction(game, { type: 'draw_move', ...pointerPosition(sample) });
  }
  updateHud();
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  releasePointer();
  sendAction({ type: 'draw_end', ...pointerPosition(event) });
});

function cancelPointer(event) {
  if (event.pointerId !== pointer) return;
  releasePointer();
  sendAction('draw_cancel');
}

canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

const directions = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || game.mode !== 'draw' || pointer !== null) return;
  const direction = directions[event.key];
  if (!direction && event.code !== 'Space') return;
  event.preventDefault();
  cursor ??= { x: game.pup.x - 52, y: game.pup.y + 22 };
  if (direction) {
    const step = event.shiftKey ? 16 : 5;
    cursor.x = clamp(cursor.x + direction[0] * step, 0, FIELD.width);
    cursor.y = clamp(cursor.y + direction[1] * step, FIELD.ceiling, FIELD.floor);
    if (game.drawing) sendAction({ type: 'draw_move', ...cursor });
  } else if (!event.repeat) {
    audio.unlock();
    sendAction({ type: game.drawing ? 'draw_end' : 'draw_start', ...cursor });
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused') sendAction('resume');
    else if (game.drawing && pointer === null) sendAction('draw_cancel');
    else sendAction('pause');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const buttons = [...overlay.querySelectorAll('button')].filter(button => !button.hidden);
  const first = buttons[0];
  const lastButton = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    lastButton.focus();
  } else if (!event.shiftKey && document.activeElement === lastButton) {
    event.preventDefault();
    first.focus();
  }
});

function frame(now) {
  const dt = last === null ? 0 : clamp((now - last) / 1000, 0, RULES.maxFrame);
  last = now;
  const phase = game.phase;
  if (phase === 'playing') {
    advance(game, dt);
    flushEvents();
    updateHud();
    if (game.phase !== phase) updatePhase();
  }
  audio.buzz(game.phase === 'playing' ? game.bees.length : 0, game.elapsed / RULES.survival);
  renderer.render(game, game.phase === 'paused' ? 0 : dt, cursor);
  requestAnimationFrame(frame);
}

renderer = createRenderer(canvas);
new ResizeObserver(renderer.resize).observe(canvas);
for (const index of STAGES.keys()) select.add(new Option('', String(index)));
updateOptions();
select.addEventListener('change', () => load(Number(select.value), 'title'));
el('play').addEventListener('click', () => sendAction('start'));
el('pause').addEventListener('click', () => sendAction('pause'));
soundButton.addEventListener('click', () => {
  progress.muted = !progress.muted;
  audio.unlock();
  setSound();
  saveProgress();
});
resultButton.addEventListener('click', () => {
  sendAction(resultAction);
  if (game.phase === 'title') select.focus({ preventScroll: true });
  else if (resultAction === 'resume' && previousFocus === el('pause')) previousFocus.focus({ preventScroll: true });
});
el('result-retry').addEventListener('click', () => sendAction('restart'));
el('result-title').addEventListener('click', () => {
  sendAction('title');
  select.focus({ preventScroll: true });
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  last = null;
});
setSound();
load(0, 'title');
requestAnimationFrame(frame);
bootstrapGameSdk('save-the-dog');
