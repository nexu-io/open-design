import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RULES, STAGES } from './config.js';
import { CandyGame, runSelfTests } from './game.js';
import { CandyRenderer } from './renderer.js';
import { CandyAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('game');
const stage = byId('stage');
const select = byId('stage-select');
const controls = byId('controls');
const guide = byId('guide');
const outcome = byId('outcome');
const outcomeMain = byId('outcome-main');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const progress = byId('progress');
const timer = byId('timer-fill');
const dropHud = byId('drop-hud');
const dropTime = byId('drop-time');
const scoreLabel = byId('score');
const announcement = byId('announcement');
const STORAGE_SLOT = 'candy-blocks.sound';
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const outcomes = {
  paused: ['On a break', 'Paused', 'The next drop will wait for you.', 'Resume', 'resume'],
  victory: ['Target reached', 'Sweet success!', 'You made room for the next batch.', 'Next stage', 'next_level'],
  gameover: ['No room to drop', 'All filled up', 'Clear a tall stack before the next drop lands.', 'Try again', 'restart'],
  finale: ['All stages cleared', 'Sweet finale!', 'You cleared the final stage.', 'Stage menu', 'title'],
};

const game = new CandyGame();
let muted = false;
try { muted = sdkStorage.getItem(STORAGE_SLOT) === 'off'; } catch { /* Storage is optional. */ }
const audio = new CandyAudio(muted);
let renderer;
let pointer = null;
let hover = null;
let cursor = null;
let lastCell = null;
let lastFrame;
let backdropTime = 0;
let guideOverride = '';
let guideUntil = 0;
let primaryOutcome = 'resume';

window.__omGame = {
  getState() {
    const phase = PHASE[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: lastCell?.col ?? 0, z: lastCell?.row ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.stage + 1, tick: game.tick,
      cleared: game.cleared, waves: game.waves, bestStreak: game.bestStreak,
      streak: game.elapsed - game.lastClear <= RULES.streakWindow ? game.streak : 0,
      target: game.level.goal, timeToDrop: Math.max(0, game.timeToDrop),
    };
  },
  sendAction,
  runSelfTests,
};

renderer = new CandyRenderer(canvas, stage, byId('hero'));

for (const [index, level] of STAGES.entries()) {
  select.add(new Option(`Stage ${index + 1} · ${level.name}`, index));
}

function syncSound() {
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(audio.muted));
}

function syncScores() {
  scoreLabel.textContent = game.score.toLocaleString();
  byId('target').textContent = game.level.goal.toLocaleString();
  progress.firstElementChild.style.transform = `scaleX(${Math.min(1, game.score / game.level.goal)})`;
  progress.setAttribute('aria-valuemax', game.level.goal);
  progress.setAttribute('aria-valuenow', Math.min(game.level.goal, game.score));
}

function syncView({ focus = false } = {}) {
  const ready = game.phase === 'title';
  const playing = game.phase === 'playing';
  byId('title-screen').hidden = !ready;
  byId('hud').hidden = ready;
  byId('stage-tag').hidden = ready;
  byId('stage-tag').textContent = `Stage ${game.stage + 1} / ${STAGES.length}`;
  controls.hidden = !playing;
  outcome.hidden = ready || playing;
  canvas.tabIndex = playing ? 0 : -1;
  syncScores();

  if (!outcome.hidden) {
    const finale = game.phase === 'victory' && game.stage === STAGES.length - 1;
    const [label, title, description, button, action] = outcomes[finale ? 'finale' : game.phase];
    byId('outcome-label').textContent = label;
    byId('outcome-title').textContent = title;
    byId('outcome-description').textContent = description;
    outcomeMain.textContent = button;
    primaryOutcome = action;
    byId('outcome-menu').hidden = finale;
    const result = byId('result-score');
    result.hidden = game.phase === 'paused';
    result.firstElementChild.textContent = game.score.toLocaleString();
  }

  if (focus) {
    const target = ready ? play : playing ? canvas : outcomeMain;
    target.focus({ preventScroll: true });
  }
}

function begin(index, phase = 'playing', focus = true) {
  game.reset(index, phase);
  select.value = String(index);
  renderer.reset();
  hover = null;
  pointer = null;
  cursor = null;
  lastCell = null;
  guideOverride = '';
  guideUntil = 0;
  announcement.textContent = '';
  lastFrame = undefined;
  if (phase === 'playing') {
    audio.unlock();
    audio.play('start');
  }
  syncView({ focus });
}

function applyEvents() {
  for (const event of game.takeEvents()) {
    renderer.react(event);
    audio.play(event.type, event.pieces?.length, event.streak);
    if (event.type === 'match') {
      guideOverride = event.streak > 1 ? `${event.streak}× streak · +${event.points} points` : `+${event.points} points`;
      guideUntil = game.elapsed + 1.35;
      announcement.textContent = `${event.pieces.length} cleared. ${game.score} of ${game.level.goal} points.`;
      syncScores();
    } else if (event.type === 'miss') {
      guideOverride = 'Find two matching candies that share an edge.';
      guideUntil = game.elapsed + 1.6;
    } else if (event.type === 'victory' || event.type === 'gameover') {
      pointer = null;
      hover = null;
      cursor = null;
      syncView({ focus: true });
    }
  }
}

function sendAction(action, details = {}) {
  const options = typeof action === 'string' ? details : action;
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': {
      if (game.phase !== 'title') return false;
      const index = options?.level === undefined ? game.stage : options.level - 1;
      if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
      begin(index);
      return true;
    }
    case 'restart':
      begin(game.stage);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pointer = null;
      hover = null;
      syncView({ focus: true });
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      lastFrame = undefined;
      syncView({ focus: true });
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.stage >= STAGES.length - 1) return false;
      begin(game.stage + 1);
      return true;
    case 'title':
      begin(game.stage, 'title');
      return true;
    case 'match':
    case 'tap':
    case 'click':
    case 'swipe':
    case 'primary': {
      if (game.phase !== 'playing') return false;
      const hasCell = options?.row !== undefined || options?.col !== undefined;
      const cell = hasCell ? options : game.bestGroup()[0];
      if (!Number.isInteger(cell?.row) || !Number.isInteger(cell?.col)) return false;
      audio.unlock();
      const changed = game.match(cell.row, cell.col);
      if (changed) lastCell = { row: cell.row, col: cell.col };
      applyEvents();
      return changed;
    }
    default:
      return false;
  }
}

function isGroup(cell) {
  return cell && game.groupAt(cell.row, cell.col).length >= RULES.minGroup;
}

function chooseAlong(event) {
  const distance = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y);
  const steps = Math.max(1, Math.ceil(distance / Math.max(4, renderer.scale * FIELD.cell * .45)));
  for (let i = 1; !pointer.pick && i <= steps; i++) {
    const cell = renderer.cellAt(
      pointer.x + (event.clientX - pointer.x) * i / steps,
      pointer.y + (event.clientY - pointer.y) * i / steps,
    );
    if (isGroup(cell)) pointer.pick = cell;
  }
  pointer.x = event.clientX;
  pointer.y = event.clientY;
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const cell = renderer.cellAt(event.clientX, event.clientY);
  if (!cell) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  cursor = null;
  pointer = {
    id: event.pointerId, start: cell, pick: isGroup(cell) ? cell : null,
    x: event.clientX, y: event.clientY,
  };
});

canvas.addEventListener('pointermove', (event) => {
  if (game.phase !== 'playing') return;
  if (pointer?.id === event.pointerId) chooseAlong(event);
  if (event.pointerType === 'mouse') hover = renderer.cellAt(event.clientX, event.clientY);
});

canvas.addEventListener('pointerup', (event) => {
  if (pointer?.id !== event.pointerId) return;
  chooseAlong(event);
  const cell = pointer.pick ?? pointer.start;
  pointer = null;
  sendAction({ type: 'match', ...cell });
});

canvas.addEventListener('pointerleave', () => { hover = null; });
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

canvas.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  const move = moves[event.key];
  if (move) {
    event.preventDefault();
    cursor ??= lastCell ?? game.bestGroup()[0] ?? { row: FIELD.rows - 1, col: 3 };
    cursor = {
      row: Math.max(0, Math.min(FIELD.rows - 1, cursor.row + move[0])),
      col: Math.max(0, Math.min(FIELD.cols - 1, cursor.col + move[1])),
    };
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (!event.repeat) sendAction('match', cursor ?? {});
  }
});
canvas.addEventListener('blur', () => { cursor = null; });

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});

select.addEventListener('change', () => begin(Number(select.value), 'title', false));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
outcomeMain.addEventListener('click', () => sendAction(primaryOutcome));
byId('outcome-menu').addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  syncSound();
  try { sdkStorage.setItem(STORAGE_SLOT, audio.muted ? 'off' : 'on'); } catch { /* Storage is optional. */ }
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.stepLimit, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  backdropTime += dt;
  game.step(dt);
  applyEvents();

  const target = pointer?.pick ?? cursor ?? hover;
  const group = game.phase === 'playing' && target ? game.groupAt(target.row, target.col) : [];
  renderer.draw(game, group.length >= RULES.minGroup ? group : [], cursor, dt, backdropTime);
  if (game.phase === 'playing') {
    const fraction = Math.max(0, game.timeToDrop / game.level.interval);
    timer.style.transform = `scaleX(${fraction})`;
    dropHud.classList.toggle('urgent', game.timeToDrop < 1.4);
    const seconds = `${Math.ceil(game.timeToDrop)}s`;
    if (dropTime.textContent !== seconds) dropTime.textContent = seconds;
    const danger = game.incoming.some(({ col }) => game.board[0][col]);
    guide.classList.toggle('danger', danger);
    const hint = danger ? 'Clear the marked column before the drop!' : game.elapsed < guideUntil
      ? guideOverride : 'Tap or swipe onto a group of 2+ matching candies.';
    if (guide.textContent !== hint) guide.textContent = hint;
  }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => renderer.resize());
document.addEventListener('visibilitychange', () => { lastFrame = undefined; });
syncSound();
syncView();
requestAnimationFrame(frame);
bootstrapGameSdk('candy-blocks');
