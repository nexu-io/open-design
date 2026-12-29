import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ICONS, LEVELS, MODES, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const find = id => document.getElementById(id);
const game = createGame();
const canvas = find('game');
const stage = find('stage');
const renderer = createRenderer(canvas);
const audio = createAudio();
const STORAGE_SLOT = 'joy-tile-connect.progress.v2';
const PHASES = { title: 'ready', victory: 'win', gameover: 'loss' };
const START_ACTIONS = ['start', 'restart', 'next_level'];
const modeButtons = [...document.querySelectorAll('[data-mode]')];

let saved = {};
try {
  saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
} catch {
  // Storage is optional in embedded browsers.
}
let muted = saved.muted === true;
let wins = saved.wins && typeof saved.wins === 'object' ? saved.wins : {};
audio.mute(muted);

let cursor = -1;
let note = '';
let noteLife = 0;
let dirty = true;
let focusTarget;
let focusBeforePause;

function store() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ muted, wins }));
  } catch {
    // Play and progress still work for the current session.
  }
}

function populateStages() {
  stage.replaceChildren(...LEVELS.map(({ name }, i) =>
    new Option(`${String(i + 1).padStart(2, '0')} · ${name}${wins[`cozy:${i}`] || wins[`rush:${i}`] ? ' ✓' : ''}`, i)));
  stage.value = game.level;
}

function label(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function sync() {
  const title = game.phase === 'title';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const over = game.phase === 'gameover';
  const modal = paused || won || over;
  const rush = game.mode === 'rush';
  find('title').hidden = !title;
  find('play-hud').hidden = title;
  find('play-hud').inert = modal;
  find('overlay').hidden = !modal;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  canvas.inert = game.phase !== 'playing';
  if (title) {
    stage.value = game.level;
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
    label(find('mode-note'), MODES[game.mode].description);
  } else {
    label(find('stage-kicker'), `Stage ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length} · ${MODES[game.mode].label}`);
    label(find('stage-name'), game.stage.name);
    label(find('score'), game.score.toLocaleString());
    label(find('counter-label'), rush ? 'Time left' : 'Tiles left');
    label(find('counter'), rush ? `${Math.ceil(game.remainingSeconds)}s` : game.remaining);
    find('counter').classList.toggle('urgent', rush && game.remainingSeconds <= 10);
    find('progress').value = 1 - game.remaining / game.total;
    const first = game.top(game.selected[0]);
    label(find('board-note'), game.blocked ? 'No links left. Tap Mix to keep playing.' : note ||
      (first?.size === 3 ? `Trio · ${game.selected.length} of 3 selected` :
        first ? 'Find its matching tile.' : game.stage.trios ?
          'Tiles marked 3 need three matching icons.' : 'Link matching tiles with up to two turns.'));
    find('hint').disabled = game.blocked;
    find('mix').classList.toggle('highlight', game.blocked);
    label(find('sound'), muted ? 'Unmute' : 'Mute');
    find('sound').setAttribute('aria-pressed', String(muted));
  }
  if (modal) {
    const finale = game.level === LEVELS.length - 1;
    label(find('dialog-eyebrow'), paused ? 'TAKE YOUR TIME' : won ? 'STAGE CLEAR' : 'RUSH MODE');
    label(find('dialog-title'), paused ? 'Paused' : won ? finale ? 'Garden in bloom!' : 'Lovely work!' : 'Time’s up');
    label(find('dialog-copy'), paused ? 'Your tiles will be right here.' :
      won ? `${game.score.toLocaleString()} points · Best combo ×${game.bestCombo}` : `${game.remaining} tiles left in ${game.stage.name}.`);
    const primary = find('continue');
    label(primary, paused ? 'Resume' : won ? finale ? 'Play again' : 'Next stage' : 'Try again');
    primary.dataset.action = paused ? 'resume' : won && !finale ? 'next_level' : 'restart';
  }
  if (focusTarget) {
    focusTarget.focus({ preventScroll: true });
    focusTarget = undefined;
  }
  dirty = false;
}

function flash(message) {
  note = message;
  noteLife = 1.9;
}

function processEvents() {
  for (const event of game.events.splice(0)) {
    renderer.event(event, game);
    audio.play(event);
    if (event.type === 'select') note = '';
    if (event.type === 'miss') flash(event.blocked ? 'That route is blocked.' : 'Look for the same icon and badge.');
    if (event.type === 'hint') flash('Follow the glowing tiles.');
    if (event.type === 'mix') flash('Fresh links are ready.');
    if (event.type === 'match') {
      flash(event.combo > 1 ? `Combo ×${event.combo}` : event.tile.size === 3 ? 'Trio cleared!' : 'Pair cleared!');
      if (!game.top(cursor)) cursor = -1;
    }
    if (event.type === 'win') {
      const record = `${game.mode}:${game.level}`;
      wins[record] = Math.max(game.score, Number(wins[record]) || 0);
      store();
      populateStages();
    }
    if (event.type === 'win' || event.type === 'loss') focusTarget = find('continue');
    dirty = true;
  }
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  const type = action?.type ?? action?.action;
  if (!type) return false;
  // The bridge numbers stages from 1, just like the stage picker.
  const stageNumber = action.level ?? action.stage;
  if (stageNumber !== undefined && !Number.isInteger(stageNumber)) return false;
  const level = stageNumber === undefined ? undefined : stageNumber - 1;
  if (type === 'pause') focusBeforePause = document.activeElement;
  if (!game.action({ ...action, type, level })) return false;
  if (START_ACTIONS.includes(type) || type === 'title') {
    renderer.reset();
    cursor = -1;
    note = '';
    noteLife = 0;
    focusTarget = type === 'title' ? find('start') : canvas;
    if (type !== 'title') audio.play({ type: 'start' });
  }
  if (type === 'pause') focusTarget = find('continue');
  if (type === 'resume') focusTarget = focusBeforePause === canvas ? canvas : find('play-hud').querySelector('[data-action="pause"]');
  processEvents();
  sync();
  return true;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: PHASES[game.phase] || game.phase,
    result: game.result,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, tilesLeft: game.remaining,
    combo: game.combo, bestCombo: game.bestCombo, moves: game.moves, hints: game.hints,
    mixes: game.mixes, elapsed: game.elapsed, timeLeft: game.mode === 'rush' ? game.remainingSeconds : 0,
  }),
  sendAction,
  runSelfTests,
};

stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) + 1 }));
for (const button of modeButtons) {
  button.addEventListener('click', () => sendAction({ type: 'select_mode', mode: button.dataset.mode }));
}
find('frame').addEventListener('click', event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action) return;
  audio.unlock();
  sendAction(action);
});
find('sound').addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  if (!muted) {
    audio.unlock();
    audio.play({ type: 'select', size: 1 });
  }
  store();
  sync();
});
// Resolve the tap on click so its release cannot activate a newly opened result dialog.
canvas.addEventListener('click', event => {
  if (game.phase !== 'playing') return;
  const id = renderer.hitTest(game, event.clientX, event.clientY);
  if (!game.top(id)) return;
  audio.unlock();
  cursor = -1;
  sendAction({ type: 'tap', id });
});

const directions = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = directions[event.key];
  if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  audio.unlock();
  if (cursor === -1) cursor = game.stacks.findIndex(stack => stack.length);
  else if (direction) {
    let x = cursor % game.width + direction[0];
    let y = Math.floor(cursor / game.width) + direction[1];
    while (x >= 0 && y >= 0 && x < game.width && y < game.height) {
      const id = y * game.width + x;
      if (game.top(id)) {
        cursor = id;
        break;
      }
      x += direction[0];
      y += direction[1];
    }
  }
  if (!direction && cursor >= 0) sendAction({ type: 'tap', id: cursor });
  if (cursor >= 0) {
    const tile = game.top(cursor);
    label(find('board-note'), `${ICONS[tile.kind].id} · ${tile.size === 3 ? 'trio' : 'pair'} · row ${Math.floor(cursor / game.width) + 1}, column ${cursor % game.width + 1}`);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !find('overlay').hidden) {
    event.preventDefault();
    (document.activeElement === find('continue') ? find('back') : find('continue')).focus();
  }
});

populateStages();
sync();
renderer.resize();
renderer.render(game, 0);
new ResizeObserver(() => {
  renderer.resize();
  renderer.render(game, 0, cursor);
}).observe(canvas);

let previous;
document.addEventListener('visibilitychange', () => {
  previous = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxStep, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (!document.hidden) {
    if (game.phase === 'playing') {
      const seconds = Math.ceil(game.remainingSeconds);
      game.step(dt);
      if (noteLife > 0 && (noteLife -= dt) <= 0) {
        note = '';
        dirty = true;
      }
      if (game.mode === 'rush' && Math.ceil(game.remainingSeconds) !== seconds) dirty = true;
    }
    processEvents();
    if (dirty) sync();
    renderer.render(game, dt, cursor);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('joy-tile-connect');
