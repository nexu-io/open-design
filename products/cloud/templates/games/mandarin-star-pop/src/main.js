import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame, dispatch, advance, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'imperial-star-pop-v2';
const PHASE_MAP = { title: 'ready', victory: 'win', gameover: 'loss' };
const get = id => document.getElementById(id);
const canvas = get('court');
const screen = get('title-screen');
const hud = get('game-hud');
const interlude = get('interlude');
const stage = get('stage');
const stageTarget = get('stage-target');
const previousStage = get('previous');
const followingStage = get('following');
const sound = get('sound');
const outcomeAction = get('outcome-action');
const backToStages = get('back-to-stages');
const play = screen.querySelector('[data-action="start"]');
const pause = hud.querySelector('[data-action="pause"]');
const modes = [...screen.querySelectorAll('[data-mode]')];
const number = new Intl.NumberFormat('en');
const format = value => number.format(value);
const stageNumber = index => String(index + 1).padStart(2, '0');

let saved = {};
try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {}; } catch {}
const unlocked = Number.isInteger(saved.unlocked) ? Math.max(0, Math.min(LEVELS.length - 1, saved.unlocked)) : 0;
const game = createGame({ unlocked });
let muted = saved.muted === true;
let cursor = null;
let pausedFocus = null;
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio(muted);

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ unlocked: game.unlocked, muted })); } catch {}
}

for (const [index, level] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = String(index + 1);
  option.textContent = stageNumber(index) + ' · ' + level.rank;
  stage.append(option);
}

function sync() {
  const { level, phase, mode, score, remaining, moves, result } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = result === 'win';
  const final = level === LEVELS.length - 1;
  const info = LEVELS[level];
  screen.hidden = !title;
  hud.hidden = title;
  interlude.hidden = title || playing;
  pause.hidden = !playing;
  canvas.tabIndex = playing ? 0 : -1;

  if (title) {
    const last = mode === 'practice' ? LEVELS.length - 1 : game.unlocked;
    stage.value = String(level + 1);
    for (const [index, option] of [...stage.options].entries()) option.disabled = index > last;
    previousStage.disabled = level <= 0;
    followingStage.disabled = level >= last;
    stageTarget.textContent = format(info.target) + ' pts';
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    return;
  }

  get('rank-stage').textContent = stageNumber(level) + ' / ' + LEVELS.length;
  get('rank-name').textContent = info.rank;
  get('score').textContent = format(score);
  get('goal').textContent = format(info.target);
  get('board-count').textContent = remaining + (remaining === 1 ? ' star left' : ' stars left');
  get('move-count').textContent = moves + (moves === 1 ? ' move' : ' moves');
  const progress = Math.round(Math.min(1, score / info.target) * 100);
  get('meter').setAttribute('aria-valuenow', String(progress));
  get('meter-fill').style.width = progress + '%';
  get('board-help').textContent = score >= info.target ? 'Target met. Keep popping until there are no matches left.'
    : 'Tap 2 or more matching neighbors. Bigger groups earn more.';

  if (playing) return;
  get('outcome-label').textContent = paused ? 'COURT IN RECESS' : won
    ? (mode === 'practice' ? 'PRACTICE CLEARED' : final ? 'HIGHEST RANK' : 'IMPERIAL DECREE')
    : 'NO MOVES LEFT';
  get('outcome-title').textContent = paused ? 'Paused' : won ? info.rank : 'Petition denied';
  get('outcome-detail').textContent = paused ? 'Your stars will be here when you return.' : won
    ? info.decree : 'You scored ' + format(score) + '. The court asked for ' + format(info.target) + '.';
  outcomeAction.dataset.action = paused ? 'resume' : won ? (final ? 'title' : 'next_level') : 'restart';
  outcomeAction.textContent = paused ? 'Resume' : won ? (final ? 'Stage select' : 'Next stage') : 'Try again';
  get('retry').hidden = !won && !paused;
  backToStages.hidden = won && final;
}

function drainEvents() {
  for (const event of game.events.splice(0)) {
    renderer.event(event, game);
    audio.play(event);
    if (event.type === 'win') save();
    if (event.type === 'win' || event.type === 'loss') {
      sync();
      outcomeAction.focus({ preventScroll: true });
    }
  }
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  const type = action.type ?? action.action;
  const publicLevel = action.level ?? action.stage;
  if (publicLevel !== undefined && !Number.isInteger(publicLevel)) return false;
  if (type === 'pause') pausedFocus = document.activeElement;
  const index = action.index ?? action.id;
  const cell = Number.isInteger(index) ? { x: index % game.board[0].length, y: Math.floor(index / game.board[0].length) } : {};
  const accepted = dispatch(game, { ...cell, ...action, type, level: publicLevel === undefined ? undefined : publicLevel - 1 });
  drainEvents();
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'select_level', 'select_mode', 'title'].includes(type)) cursor = null;
  if (['select_level', 'select_mode', 'title'].includes(type)) renderer.event({ type: 'start' }, game);
  sync();
  if (type === 'pause') outcomeAction.focus({ preventScroll: true });
  if (type === 'resume') (pausedFocus === pause ? pause : canvas).focus({ preventScroll: true });
  if (['start', 'restart', 'next_level'].includes(type)) canvas.focus({ preventScroll: true });
  if (type === 'title') play.focus({ preventScroll: true });
  return true;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: PHASE_MAP[game.phase] ?? game.phase,
    result: game.result,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves,
    remaining: game.remaining, largestGroup: game.biggest, elapsed: game.elapsed,
    target: LEVELS[game.level].target, unlocked: game.unlocked + 1,
  }),
  sendAction,
  runSelfTests,
};

function setSound() {
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
}

get('game').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  audio.unlock();
  if (button.dataset.action) sendAction(button.dataset.action);
  if (button.dataset.mode) sendAction({ type: 'select_mode', mode: button.dataset.mode });
  if (button === previousStage) sendAction({ type: 'select_level', level: game.level });
  if (button === followingStage) sendAction({ type: 'select_level', level: game.level + 2 });
});
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  audio.unlock();
  if (!muted) audio.play({ type: 'start' });
  setSound();
  save();
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  cursor = null;
  audio.unlock();
  sendAction({ type: 'tap', ...renderer.hit(game, event.clientX, event.clientY) });
});

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = directions[event.key];
  if (!direction && !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  if (!cursor) {
    const first = game.board.flat().find(Boolean);
    if (!first) return;
    cursor = { x: first.x, y: first.y };
    if (direction) return;
  }
  if (direction) {
    const x = Math.max(0, Math.min(game.board[0].length - 1, cursor.x + direction[0]));
    const y = Math.max(0, Math.min(game.board.length - 1, cursor.y + direction[1]));
    cursor = { x, y };
    return;
  }
  audio.unlock();
  sendAction({ type: 'tap', ...cursor });
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let previousTime;
function frame(now) {
  const dt = Math.min(RULES.maxFrameSeconds, Math.max(0, (now - (previousTime ?? now)) / 1000));
  previousTime = now;
  advance(game, dt);
  drainEvents();
  renderer.draw(game, dt, cursor);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', renderer.resize);
renderer.resize();
setSound();
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('mandarin-star-pop');
