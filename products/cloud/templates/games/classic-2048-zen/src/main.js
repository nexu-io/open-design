import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CELL_COUNT, MAX_DELTA, STAGES, STORAGE_SLOT } from './config.js';
import { DIRECTIONS, Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ZenAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const board = byId('board');
const menu = byId('menu');
const primary = byId('primary');
const secondary = byId('secondary');
const tertiary = byId('tertiary');
const select = byId('stage');
const sound = byId('sound');
const numbers = new Intl.NumberFormat('en-US');

function readSave() {
  try {
    return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
  } catch {
    return {};
  }
}

const saved = readSave();
const bestScores = STAGES.map((_, index) => {
  const value = saved.bestScores?.[index];
  return Number.isFinite(value) && value > 0 ? value : 0;
});
const game = new Game();
const audio = new ZenAudio(saved.muted === true);
const renderer = new Renderer(canvas, board);
let selected = 0;
let queued = null;
let endDelay = 0;
let lastFrame = null;
let gesture = null;

function store() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ bestScores, muted: audio.muted }));
  } catch {
    // Embedded previews can deny persistent storage.
  }
}

STAGES.forEach((stage, index) => {
  select.add(new Option(index === 0 ? 'Classic · Endless' : index + ' · ' + stage.name, index));
});

function updateSound() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function updateStageDetail() {
  const { goal, hint } = STAGES[selected];
  byId('stage-detail').textContent = 'Reach ' + numbers.format(goal) + ' · ' + hint;
}

function updateHud() {
  const { name, goal } = STAGES[game.level];
  byId('stage-name').textContent = name;
  byId('objective').textContent = game.endless ? 'Endless run' : 'Reach ' + numbers.format(goal);
  byId('score').textContent = numbers.format(game.score);
  byId('best').textContent = numbers.format(bestScores[game.level]);
  byId('highest').textContent = numbers.format(game.highest);
  const rows = [];
  for (let index = 0; index < game.board.length; index += CELL_COUNT) {
    rows.push(game.board.slice(index, index + CELL_COUNT).map(value => value || 'empty').join(', '));
  }
  byId('board-status').textContent = game.phase === 'ready' ? '' :
    'Score ' + numbers.format(game.score) + '. Rows: ' + rows.join(' / ');
}

function updateMenu(focus = false) {
  const phase = game.phase;
  const playing = phase === 'playing';
  const ready = phase === 'ready';
  const win = phase === 'win';
  const loss = phase === 'loss';
  const paused = phase === 'paused';
  const hasNext = game.level > 0 && game.level < STAGES.length - 1;
  menu.hidden = playing;
  menu.dataset.phase = phase;
  byId('hud').classList.toggle('concealed', ready);
  byId('hud').inert = !ready && !playing;
  if (playing) {
    if (focus) canvas.focus({ preventScroll: true });
    return;
  }

  byId('stage-picker').hidden = !ready;
  const heading = byId('menu-title');
  if (ready) {
    const numeral = document.createElement('span');
    numeral.textContent = '2048';
    heading.replaceChildren(numeral);
  } else {
    heading.textContent = paused ? 'Paused' : win ? 'Goal reached' : 'Board full';
  }
  byId('menu-copy').textContent = ready ? 'Slide, merge, and make 2048.' : paused ?
    'Take your time. Your board is here.' : win ?
      'You made ' + numbers.format(STAGES[game.level].goal) + ' with ' + numbers.format(game.score) + ' points.' :
      'You scored ' + numbers.format(game.score) + ' points.';
  byId('primary-text').textContent = ready ? 'Play' : paused ? 'Resume' :
    loss ? 'Try again' : hasNext ? 'Next stage' : 'Keep going';
  primary.dataset.action = ready ? 'start' : paused ? 'resume' :
    loss ? 'restart' : hasNext ? 'next_level' : 'continue';
  secondary.hidden = ready || loss || (win && !hasNext);
  secondary.textContent = paused ? 'Restart' : 'Keep going';
  secondary.dataset.action = paused ? 'restart' : 'continue';
  tertiary.hidden = ready;
  if (focus) primary.focus({ preventScroll: true });
}

function start(level) {
  selected = level;
  select.value = String(level);
  updateStageDetail();
  queued = null;
  gesture = null;
  endDelay = 0;
  game.start(level);
  renderer.clear();
  audio.start();
  updateHud();
  updateMenu(true);
}

function move(direction) {
  const turn = game.move(direction);
  if (!turn) return false;
  if (game.score > bestScores[game.level]) {
    bestScores[game.level] = game.score;
    store();
  }
  renderer.begin(turn, game.combo);
  audio.move(direction, turn.merges, game.combo);
  if (game.result) {
    queued = null;
    endDelay = renderer.motion.matches ? 0 : 0.46;
    audio.finish(game.result);
    if (!endDelay) updateMenu(true);
  }
  updateHud();
  return true;
}

function sendAction(action) {
  const command = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (typeof command !== 'string') return false;
  const name = command.toLowerCase();
  const input = name === 'move' || name === 'swipe' ? action?.direction : name;
  const direction = typeof input === 'string' ? input.toLowerCase().replace(/^(move_|swipe_|arrow)/, '') : '';
  if (DIRECTIONS.includes(direction)) return move(direction);

  if (name === 'start') {
    const level = action?.level ?? selected;
    if (!Number.isInteger(level) || level < 0 || level >= STAGES.length) return false;
    start(level);
    return true;
  }
  if (name === 'restart') {
    start(game.phase === 'ready' ? selected : game.level);
    return true;
  }
  if (name === 'next_level') {
    if (game.phase === 'ready' || game.level === STAGES.length - 1) return false;
    start(game.level + 1);
    return true;
  }
  if (name === 'title') {
    game.title();
    queued = null;
    gesture = null;
    endDelay = 0;
    renderer.clear();
    updateHud();
    updateMenu(true);
    return true;
  }

  const changed = name === 'pause' ? game.pause() : name === 'resume' ? game.resume() :
    name === 'continue' && game.continueRun();
  if (changed) {
    queued = null;
    gesture = null;
    endDelay = 0;
    updateHud();
    updateMenu(true);
  }
  return Boolean(changed);
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.result,
  }),
  getStats: () => ({
    score: game.score, level: (game.phase === 'ready' ? selected : game.level) + 1,
    tick: game.tick, moves: game.moves, best: bestScores[game.phase === 'ready' ? selected : game.level],
    highest: game.phase === 'ready' ? 0 : game.highest, combo: game.combo,
  }),
  sendAction,
  runSelfTests,
};

function onDirection(direction) {
  if (game.phase !== 'playing') return;
  audio.unlock();
  if (renderer.sliding) queued = direction;
  else move(direction);
}

function onButton(event) {
  audio.unlock();
  sendAction(event.currentTarget.dataset.action);
}

canvas.tabIndex = -1;
primary.addEventListener('click', onButton);
secondary.addEventListener('click', onButton);
tertiary.addEventListener('click', () => sendAction('title'));
byId('pause').addEventListener('click', () => sendAction('pause'));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) {
    audio.unlock();
    audio.pluck(67, 0, 0.06);
  }
  updateSound();
  store();
});
select.addEventListener('change', () => {
  selected = Number(select.value);
  updateStageDetail();
});

const arrows = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down' };
window.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.target === select) return;
  if (Object.hasOwn(arrows, event.key) && game.phase === 'playing') {
    event.preventDefault();
    onDirection(arrows[event.key]);
  } else if (event.key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  gesture = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
  onDirection(Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

window.addEventListener('resize', () => renderer.resize());
new ResizeObserver(() => renderer.measure()).observe(byId('hud'));

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min(MAX_DELTA, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase === 'playing') game.tick++;
  renderer.advance(dt);
  if (queued && !renderer.sliding) {
    const direction = queued;
    queued = null;
    move(direction);
  }
  if (endDelay > 0) {
    endDelay = Math.max(0, endDelay - dt);
    if (!endDelay) updateMenu(true);
  }
  renderer.draw(game);
  requestAnimationFrame(frame);
}

updateStageDetail();
updateSound();
updateHud();
updateMenu();
requestAnimationFrame(frame);
bootstrapGameSdk('classic-2048-zen');
