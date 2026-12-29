import { bootstrapGameSdk } from './sdk.js';
import { CRITTERS, LEVELS, SIZE } from './config.js';
import { MatchGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { MeadowAudio } from './audio.js';

const game = new MatchGame();
const byId = id => document.getElementById(id);
const canvas = byId('scene');
const home = byId('home');
const playfield = byId('playfield');
const modal = byId('modal');
const board = byId('board');
const mascots = byId('mascots');
const stages = byId('stage');
const sound = byId('sound');
const tip = byId('tip');
const modalPrimary = byId('modal-primary');
const renderer = new Renderer(canvas, mascots, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = new MeadowAudio();
const goalIcons = Object.fromEntries([...CRITTERS.map((_, i) => String(i)), 'clover'].map(goal => [goal, renderer.icon(goal)]));
const goalTray = byId('goals');
const goalCounts = new Map();
const guidance = [
  'Swipe or tap two neighbors to swap.',
  'Match four in a line to make a striped critter.',
  'Match over clover to collect it.',
  'Match five in a line to make a rainbow bomb.',
  'Match a striped critter to clear its whole line.',
  'Swap a rainbow bomb with a critter to clear its color.',
];
let selection = -1;
let cursor = -1;
let gesture = null;
let tipUntil = 0;

LEVELS.forEach(({ name }, i) => {
  const option = document.createElement('option');
  option.value = i;
  option.textContent = `${String(i + 1).padStart(2, '0')} · ${name}`;
  stages.append(option);
});

function resize() {
  renderer.resize(board.getBoundingClientRect());
}

function updateHud() {
  byId('moves').textContent = game.moves;
  byId('score').textContent = game.score.toLocaleString('en-US');
  for (const [goal, number] of goalCounts) {
    const count = game.goals[goal];
    number.textContent = count > 0 ? count : '✓';
    const name = goal === 'clover' ? 'Clover patches' : CRITTERS[goal].name;
    number.parentElement.setAttribute('aria-label', `${name}, ${count} left`);
  }
}

function prepareHud() {
  byId('stage-name').textContent = `${String(game.index + 1).padStart(2, '0')} · ${LEVELS[game.index].name}`;
  goalCounts.clear();
  goalTray.replaceChildren();
  for (const goal of Object.keys(game.goals)) {
    const item = document.createElement('span');
    item.className = 'goal';
    const icon = document.createElement('img');
    icon.src = goalIcons[goal];
    icon.alt = '';
    const number = document.createElement('span');
    item.append(icon, number);
    goalTray.append(item);
    goalCounts.set(goal, number);
  }
  updateHud();
}

function clearInput() {
  selection = -1;
  cursor = -1;
  gesture = null;
}

function defaultTip() {
  tip.textContent = guidance[game.index] || guidance[0];
  tipUntil = 0;
}

function setTip(text) {
  tip.textContent = text;
  tipUntil = performance.now() + 2600;
}

function showPhase() {
  const { phase } = game;
  home.hidden = phase !== 'ready';
  playfield.hidden = phase === 'ready';
  modal.hidden = phase === 'ready' || phase === 'playing';
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  playfield.inert = !modal.hidden;
  resize();
  if (phase === 'ready') {
    byId('play').focus({ preventScroll: true });
    return;
  }
  if (phase === 'playing') {
    canvas.focus({ preventScroll: true });
    return;
  }
  const finalLevel = game.index === LEVELS.length - 1;
  const stage = LEVELS[game.index].name;
  const result = {
    paused: [stage, 'Taking a breather?', 'Your critters will be here when you’re ready.', 'Resume'],
    win: [finalLevel ? 'TRAIL COMPLETE' : 'STAGE COMPLETE', finalLevel ? 'Meadow champion!' : 'Lovely work!', `${game.score.toLocaleString('en-US')} points · ${game.moves} moves left`, finalLevel ? 'Choose a stage' : 'Next stage'],
    loss: [stage, 'Out of moves', 'Give it another go to finish collecting your goals.', 'Try again'],
  };
  const [tag, title, copy, action] = result[phase];
  byId('modal-tag').textContent = tag;
  byId('modal-title').textContent = title;
  byId('modal-copy').textContent = copy;
  modalPrimary.textContent = action;
  byId('retry').hidden = phase === 'loss';
  modalPrimary.focus({ preventScroll: true });
}

function begin(index) {
  if (!game.start(index)) return false;
  audio.unlock();
  stages.value = game.index;
  clearInput();
  renderer.particles.length = renderer.labels.length = renderer.beams.length = 0;
  renderer.shake = 0;
  defaultTip();
  prepareHud();
  showPhase();
  return true;
}

function changePhase(next) {
  game.phase = next;
  clearInput();
  showPhase();
  return true;
}

function coordinates(value) {
  if (Number.isInteger(value)) return value;
  const { row, col } = value || {};
  return Number.isInteger(row) && Number.isInteger(col)
    && row >= 0 && row < SIZE && col >= 0 && col < SIZE ? row * SIZE + col : -1;
}

function tap(index) {
  if (game.phase !== 'playing' || game.step || index < 0 || index >= SIZE ** 2) return false;
  if (selection === index) selection = -1;
  else if (selection >= 0 && game.swap(selection, index)) selection = -1;
  else selection = index;
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': return begin(Number(action?.level ?? (Number(stages.value) + 1)) - 1);
    case 'restart': return begin(game.index);
    case 'pause': return game.phase === 'playing' && changePhase('paused');
    case 'resume': return game.phase === 'paused' && changePhase('playing');
    case 'next_level': return game.phase === 'win' && begin(game.index + 1);
    case 'select_stage':
      if (game.phase !== 'ready' || !game.selectStage(Number(action.level) - 1)) return false;
      stages.value = game.index;
      return true;
    case 'swap': {
      const swapped = game.swap(coordinates(action.from), coordinates(action.to));
      if (swapped) selection = -1;
      return swapped;
    }
    case 'tap': return tap(coordinates(action.index ?? action.cell));
    default: return false;
  }
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, moves: game.moves, combo: game.combo, tick: game.tick,
    remaining: Object.values(game.goals).reduce((sum, goal) => sum + goal, 0),
  }),
  sendAction,
  runSelfTests,
};

byId('play').addEventListener('click', () => sendAction('start'));
stages.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stages.value) + 1 }));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('stages').addEventListener('click', () => changePhase('ready'));
sound.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  if (audio.enabled) audio.unlock();
  if (audio.output) audio.output.gain.value = audio.enabled ? .56 : 0;
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(audio.enabled));
});
modalPrimary.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (!sendAction('next_level')) changePhase('ready');
});

function localPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

canvas.addEventListener('pointerdown', event => {
  if (gesture || game.phase !== 'playing' || game.step || event.button !== 0) return;
  const { x, y } = localPoint(event);
  const index = renderer.hit(x, y);
  if (index < 0) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  cursor = -1;
  gesture = { index, x, y, id: event.pointerId, swiped: false };
});

function swipe(event) {
  if (gesture?.id !== event.pointerId || gesture.swiped) return;
  const { x, y } = localPoint(event);
  const dx = x - gesture.x;
  const dy = y - gesture.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < renderer.grid.cell * .27) return;
  const row = Math.floor(gesture.index / SIZE);
  const col = gesture.index % SIZE;
  const to = Math.abs(dx) > Math.abs(dy)
    ? { row, col: col + Math.sign(dx) } : { row: row + Math.sign(dy), col };
  gesture.swiped = true;
  sendAction({ type: 'swap', from: gesture.index, to });
}

canvas.addEventListener('pointermove', swipe);
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  swipe(event);
  if (!gesture.swiped) tap(gesture.index);
  gesture = null;
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, e => { if (gesture?.id === e.pointerId) gesture = null; });
}

const arrow = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    audio.unlock();
    tap(cursor < 0 ? (cursor = 0) : cursor);
  } else if (Object.hasOwn(arrow, event.key)) {
    event.preventDefault();
    const [dr, dc] = arrow[event.key];
    const current = Math.max(0, cursor);
    const r = Math.min(SIZE - 1, Math.max(0, Math.floor(current / SIZE) + dr));
    const c = Math.min(SIZE - 1, Math.max(0, current % SIZE + dc));
    cursor = r * SIZE + c;
    if (event.shiftKey) sendAction({ type: 'swap', from: current, to: cursor });
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(canvas);
resize();

let previous = 0;
function frame(time) {
  const dt = previous ? Math.min(.043, Math.max(0, (time - previous) / 1000)) : 0;
  previous = time;
  game.advance(dt);
  if (tipUntil && time >= tipUntil && game.phase === 'playing') defaultTip();
  for (const event of game.events.splice(0)) {
    audio.play(event);
    if (event.type === 'match') {
      renderer.burst(event);
      updateHud();
      if (event.blasts.some(blast => blast.special === 'rainbow')) setTip('Rainbow blast!');
      else if (event.blasts.length) setTip('Stripe blast!');
      else if (event.cells.some(cell => cell.upgrade)) setTip('Booster made! Keep it for a bigger match.');
    } else if (event.type === 'shuffle') setTip('Fresh critters! The board was shuffled.');
    else if (event.type === 'invalid') setTip('Line up three of the same critter.');
    else if (event.type === 'win' || event.type === 'loss') showPhase();
  }
  renderer.render(game, dt, selection, cursor);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('cute-critter-match3');
