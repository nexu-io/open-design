import { bootstrapGameSdk } from './sdk.js';
import { BOARD, DIRECTIONS, LEVELS, RULES } from './config.js';
import { boardPosition, cellSize, createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('pasture');
const audio = createAudio();
const renderer = createRenderer(canvas);
const ui = Object.fromEntries([
  'title', 'hud', 'level', 'mode', 'play', 'stage-number', 'stage-name', 'message', 'progress',
  'herd', 'score', 'chances', 'result', 'result-tag', 'result-title', 'result-copy',
  'continue', 'retry', 'menu', 'hint', 'pause', 'sound', 'announcer',
].map(id => [id, byId(id)]));

LEVELS.forEach(({ name }, index) => {
  ui.level.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index + 1));
});
const chanceMarkers = Array.from({ length: RULES.chances }, () => {
  const dot = document.createElement('span');
  dot.className = 'chance';
  dot.setAttribute('aria-hidden', 'true');
  return dot;
});

const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const number = new Intl.NumberFormat('en');
let keyboard = false;
let status = '';
let statusUntil = 0;
let lastHud = '';

const game = createGame((kind, payload) => {
  renderer.event(kind, payload, game.state);
  audio.play(kind, payload?.combo);
  const messages = {
    blocked: 'Lane blocked. Try another pig.',
    release: payload?.combo > 1 ? `Herd streak ×${payload.combo}` : 'One pig closer to home!',
    hint: 'Try the pig on the golden tile.',
  };
  if (messages[kind]) {
    status = messages[kind];
    statusUntil = game.state.elapsed + (kind === 'hint' ? 1.8 : 1.25);
    ui.announcer.textContent = status;
  }
});
const { state } = game;

function refreshHud() {
  const { elapsed, total, escaped, misses, score, mode, level } = state;
  const message = elapsed < statusUntil ? status :
    state.herd.length ? 'Tap a pig with a clear lane' : 'The last piggies are on their way!';
  const signature = [level, mode, message, total, escaped, misses, score].join('|');
  if (signature === lastHud) return;
  lastHud = signature;
  ui['stage-number'].textContent = `Stage ${String(level + 1).padStart(2, '0')}`;
  ui['stage-name'].textContent = LEVELS[level].name;
  ui.message.textContent = message;
  ui.progress.max = total;
  ui.progress.value = escaped;
  ui.herd.textContent = `${escaped} / ${total}`;
  ui.score.textContent = number.format(score);
  if (mode === 'relaxed') {
    ui.chances.textContent = 'Unlimited';
    ui.chances.removeAttribute('aria-label');
  } else {
    const left = Math.max(0, RULES.chances - misses);
    chanceMarkers.forEach((dot, index) => dot.classList.toggle('used', index >= left));
    if (!ui.chances.contains(chanceMarkers[0])) ui.chances.replaceChildren(...chanceMarkers);
    ui.chances.setAttribute('aria-label', `${left} remaining`);
  }
}

function showPhase(moveFocus = true) {
  const { phase, level, mode, escaped, total, score } = state;
  const active = phase === 'playing';
  const title = phase === 'title';
  const won = phase === 'victory';
  const final = level === LEVELS.length - 1;
  ui.title.hidden = !title;
  ui.hud.hidden = !active;
  ui.result.hidden = title || active;
  canvas.tabIndex = active ? 0 : -1;
  if (title) {
    ui.level.value = String(level + 1);
    ui.mode.value = mode;
    if (moveFocus) ui.play.focus({ preventScroll: true });
  } else if (active) {
    refreshHud();
    if (moveFocus) canvas.focus({ preventScroll: true });
  } else {
    ui['result-tag'].textContent = won && final ? 'Clover County cleared' : LEVELS[level].name;
    ui['result-title'].textContent = won ? 'Herd home!' : phase === 'paused' ? 'Pasture break' : 'All jammed up';
    ui['result-copy'].textContent = won ? `${escaped} piggies safe · ${number.format(score)} points`
      : phase === 'paused' ? `${escaped} of ${total} piggies home.` : 'Look where each snout points and try a different order.';
    ui.continue.textContent = won ? final ? 'Stage select' : 'Next stage'
      : phase === 'paused' ? 'Resume' : 'Try again';
    ui.retry.hidden = phase === 'gameover';
    ui.menu.hidden = won && final;
    if (moveFocus) ui.continue.focus({ preventScroll: true });
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const command = action === 'start' && state.phase === 'title'
    ? { type, level: Number(ui.level.value), mode: ui.mode.value } : action;
  const before = state.phase;
  const accepted = game.send(command);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    renderer.clear();
    statusUntil = 0;
    ui.announcer.textContent = '';
    if (type !== 'title') audio.play('start');
  }
  if (before !== state.phase || type === 'start' || type === 'restart') showPhase();
  else if (state.phase === 'playing') refreshHud();
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.cursor?.x ?? 0, z: state.cursor?.z ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.level + 1, tick: state.tick, escaped: state.escaped,
      total: state.total, remaining: state.total - state.escaped, combo: state.combo, bestCombo: state.bestCombo,
      misses: state.misses, elapsed: state.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

function play(action) {
  audio.arm();
  return sendAction(action);
}

ui.play.addEventListener('click', () => play('start'));
ui.pause.addEventListener('click', () => play('pause'));
ui.hint.addEventListener('click', () => {
  play('hint');
  canvas.focus({ preventScroll: true });
});
ui.retry.addEventListener('click', () => play('restart'));
ui.menu.addEventListener('click', () => play('title'));
ui.continue.addEventListener('click', () => {
  if (state.phase === 'paused') play('resume');
  else if (state.phase === 'gameover') play('restart');
  else play(state.level + 1 === LEVELS.length ? 'title' : 'next_level');
});
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('click', event => {
  if (event.button !== 0 || state.phase !== 'playing') return;
  keyboard = false;
  canvas.focus({ preventScroll: true });
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width * BOARD.width;
  const y = (event.clientY - rect.top) / rect.height * BOARD.height;
  const origin = boardPosition(state.level, 0, 0);
  const cell = cellSize(state.level);
  play({ type: 'tap', x: Math.round((x - origin.x) / cell), z: Math.round((y - origin.y) / cell) });
});

const arrowNames = { ArrowUp: 'U', ArrowRight: 'R', ArrowDown: 'D', ArrowLeft: 'L' };
function selectPig(direction) {
  if (!state.herd.length) return;
  const origin = state.cursor;
  const { dx, dz } = direction;
  const candidates = origin ? state.herd.filter(pig => (pig.x - origin.x) * dx + (pig.z - origin.z) * dz > 0) : [];
  function distance(pig) {
    const x = pig.x - origin.x;
    const z = pig.z - origin.z;
    return x * dx + z * dz + 2 * Math.abs(x * dz - z * dx);
  }
  state.cursor = candidates.reduce((best, pig) => !best || distance(pig) < distance(best) ? pig : best, null)
    ?? (state.herd.includes(origin) ? origin : state.herd[0]);
  const { x, z, facing } = state.cursor;
  const directionName = { U: 'up', R: 'right', D: 'down', L: 'left' }[facing];
  ui.announcer.textContent = `Row ${z + 1}, column ${x + 1}, facing ${directionName}.`;
}

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(state.phase)) {
    event.preventDefault();
    play(state.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (state.phase !== 'playing' || event.target !== canvas) return;
  if (arrowNames[event.key]) {
    event.preventDefault();
    keyboard = true;
    selectPig(DIRECTIONS[arrowNames[event.key]]);
  } else if (['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    if (state.herd.includes(state.cursor)) {
      play({ type: 'tap', x: state.cursor.x, z: state.cursor.z });
      if (!state.herd.includes(state.cursor)) selectPig(DIRECTIONS.R);
    } else {
      keyboard = true;
      selectPig(DIRECTIONS.R);
    }
  } else if (event.key.toLowerCase() === 'h') {
    play('hint');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});
new ResizeObserver(renderer.resize).observe(canvas);
showPhase(false);
renderer.draw(state, 0, keyboard);
let last = null;
function animate(now) {
  const dt = last === null ? 0 : Math.min(Math.max((now - last) / 1000, 0), .05);
  last = now;
  const before = state.phase;
  game.step(dt);
  if (before !== state.phase) showPhase();
  else if (state.phase === 'playing') refreshHud();
  renderer.draw(state, dt, keyboard);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
bootstrapGameSdk('piggy-escape-jam');
