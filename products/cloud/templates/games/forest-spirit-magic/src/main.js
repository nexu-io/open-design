import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RUNES, SIZE } from './config.js';
import { ForestGame, column, neighbors, row, selfTests } from './game.js';
import { Renderer, goalIcon } from './renderer.js';
import { ForestAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('world');
const title = byId('title');
const hud = byId('hud');
const overlay = byId('overlay');
const select = byId('chapter');
const goalList = byId('goals');
const moves = byId('moves');
const score = byId('score');
const next = byId('continue');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const game = new ForestGame();
const audio = new ForestAudio();
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
let shownPhase;
let shownBoard;
let shownMoves;
let currentGoalNodes = {};
let gesture;
let cursor = -1;
let keyboard = false;

window.__omGame = {
  getState() {
    const phase = phases[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: cursor < 0 ? 0 : column(cursor), z: cursor < 0 ? 0 : row(cursor) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, moves: game.moves, combo: game.combo,
      remaining: Object.values(game.goals).reduce((sum, count) => sum + count, 0), tick: game.tick,
    };
  },
  sendAction: dispatch,
  runSelfTests: selfTests,
};

const renderer = new Renderer(canvas);
const format = new Intl.NumberFormat('en-US');

LEVELS.forEach((stage, index) => {
  const option = document.createElement('option');
  option.value = index + 1;
  option.textContent = String(index + 1).padStart(2, '0') + '  ·  ' + stage.name;
  select.append(option);
});

function syncHud() {
  if (shownBoard !== game.board) {
    shownBoard = game.board;
    shownMoves = undefined;
    const stage = LEVELS[game.level];
    select.value = game.level + 1;
    byId('chapterNumber').textContent = 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + String(LEVELS.length).padStart(2, '0');
    byId('chapterName').textContent = stage.name;
    byId('hint').textContent = stage.moss
      ? 'Clear runes over moss. Tap blooms to burst.'
      : game.level === 0 ? 'Tap or swipe a group of 3 matching runes.'
        : 'Clear 6 at once to grow a spell bloom.';
    goalList.replaceChildren();
    currentGoalNodes = {};
    for (const type of Object.keys(game.goals)) {
      const chip = document.createElement('span');
      const count = document.createElement('span');
      chip.className = 'goal';
      chip.append(goalIcon(type), count);
      goalList.append(chip);
      currentGoalNodes[type] = { chip, count };
    }
  }
  if (shownMoves !== game.moves) {
    shownMoves = game.moves;
    moves.textContent = game.moves;
    moves.classList.toggle('low', game.moves <= 3);
    score.textContent = format.format(game.score);
    for (const [type, value] of Object.entries(game.goals)) {
      const { chip, count } = currentGoalNodes[type];
      count.textContent = value || '✓';
      chip.classList.toggle('done', !value);
      chip.setAttribute('aria-label', (RUNES[type]?.name ?? 'Moss') + ' remaining ' + value);
    }
  }
  if (shownPhase === game.phase) return;
  const previous = shownPhase;
  shownPhase = game.phase;
  const initial = game.phase === 'title';
  const active = game.phase === 'playing';
  title.hidden = !initial;
  hud.hidden = initial;
  pause.hidden = !active;
  canvas.tabIndex = active ? 0 : -1;
  overlay.hidden = initial || active;
  if (initial || active) {
    if (previous && keyboard) (initial ? play : canvas).focus({ preventScroll: true });
    return;
  }

  const final = game.level === LEVELS.length - 1;
  const copy = {
    paused: ['TAKE A BREATH', 'A quiet moment', 'The forest will be here when you return.', 'Resume'],
    victory: ['STAGE CLEARED', final ? 'The forest is alive!' : 'Magic restored!',
      format.format(game.score) + ' spell points · ' + game.moves + ' moves left', final ? 'Stage select' : 'Next stage'],
    gameover: ['OUT OF MOVES', 'Try another spell', 'Bring the remaining runes to the forest on your next try.', 'Try again'],
  }[game.phase];
  byId('resultLabel').textContent = copy[0];
  byId('resultTitle').textContent = copy[1];
  byId('resultText').textContent = copy[2];
  next.textContent = copy[3];
  byId('menu').hidden = game.phase === 'victory' && final;
  next.focus({ preventScroll: true });
}

function dispatch(action) {
  const board = game.board;
  const accepted = game.action(action);
  if (accepted && board !== game.board) {
    renderer.reset();
    gesture = undefined;
    cursor = -1;
    if (game.phase === 'playing') audio.begin();
  }
  if (accepted && game.phase !== 'playing') gesture = undefined;
  syncHud();
  return accepted;
}

function interact(action) {
  audio.wake();
  return dispatch(action);
}

play.addEventListener('click', () => interact('start'));
select.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(select.value) }));
pause.addEventListener('click', () => dispatch('pause'));
sound.addEventListener('click', () => {
  const muted = audio.mute();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
next.addEventListener('click', () => {
  if (game.phase === 'paused') interact('resume');
  else if (game.phase === 'victory') interact(game.level < LEVELS.length - 1 ? 'next_level' : 'title');
  else interact('restart');
});
byId('menu').addEventListener('click', () => dispatch('title'));

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const index = renderer.hit(event.clientX, event.clientY);
  if (index < 0) return;
  audio.wake();
  canvas.setPointerCapture(event.pointerId);
  cursor = index;
  keyboard = false;
  gesture = { id: event.pointerId, trail: [index] };
});
canvas.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  const index = renderer.hit(event.clientX, event.clientY);
  const { trail } = gesture;
  if (!neighbors(trail.at(-1)).includes(index) || game.board[index].type !== game.board[trail[0]].type) return;
  if (index === trail.at(-2)) trail.pop();
  else if (!trail.includes(index)) trail.push(index);
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const { trail } = gesture;
  gesture = undefined;
  dispatch({ type: trail.length > 1 ? 'swipe' : 'tap', index: trail[0] });
});
canvas.addEventListener('lostpointercapture', event => {
  if (gesture?.id === event.pointerId) gesture = undefined;
});

document.addEventListener('pointerdown', () => { keyboard = false; }, { capture: true });
document.addEventListener('keydown', event => {
  if (event.key === 'Tab') keyboard = true;
  if (event.key !== 'Escape') return;
  if (game.phase === 'playing' || game.phase === 'paused') {
    event.preventDefault();
    dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  }
});

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const delta = deltas[event.key];
  if (!delta && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  keyboard = true;
  if (cursor < 0) cursor = 0;
  else if (delta) {
    const x = Math.max(0, Math.min(SIZE - 1, column(cursor) + delta[0]));
    const y = Math.max(0, Math.min(SIZE - 1, row(cursor) + delta[1]));
    cursor = y * SIZE + x;
  }
  if (!delta) interact({ type: 'cast', index: cursor });
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
syncHud();
let previous = performance.now();

function frame(time) {
  const dt = Math.max(0, Math.min(.05, (time - previous) / 1000));
  previous = time;
  game.update(dt);
  game.settle();
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    audio.event(event);
  }
  syncHud();
  const showFocus = keyboard && document.activeElement === canvas && game.phase === 'playing';
  renderer.draw(game, dt, gesture || showFocus ? cursor : -1, showFocus, gesture?.trail ?? []);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('forest-spirit-magic');
