import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const get = (id) => document.getElementById(id);
const canvas = get('field');
const game = createGame();
const { state } = game;
const audio = createAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const stagePicker = get('stages');
const titleScreen = get('title-screen');
const roundScreen = get('round-screen');
const roundMain = get('round-main');
const roundAlt = get('round-alt');
const hud = get('hud');
const hint = get('game-hint');

let renderer;
let selected = 0;
let focused = -1;
let displayedPhase;
let previousFrame;
let lastClockStep = 0;
let lastCountdown = 0;

function showStage(index) {
  if (!Number.isInteger(index) || !LEVELS[index]) return false;
  selected = index;
  stagePicker.value = String(index);
  get('previous').disabled = index === 0;
  get('following').disabled = index === LEVELS.length - 1;
  return true;
}

function announce(message) {
  get('announcement').textContent = message;
}

function setText(id, value) {
  const element = get(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function refreshHud() {
  const level = LEVELS[state.level];
  setText('score', state.score);
  setText('streak', state.streak);
  const clockStep = Math.ceil(state.time * 10);
  if (clockStep !== lastClockStep) {
    setText('clock', (clockStep / 10).toFixed(1));
    lastClockStep = clockStep;
  }
  hud.dataset.urgent = String(state.time <= 3);
  get('time-bar').style.transform = `scaleX(${state.time / level.time})`;
}

function refreshPhase() {
  if (displayedPhase === state.phase) return;
  const priorPhase = displayedPhase;
  displayedPhase = state.phase;
  const title = state.phase === 'title';
  const playing = state.phase === 'playing';
  const paused = state.phase === 'paused';
  const won = state.phase === 'victory';
  const final = won && state.level === LEVELS.length - 1;

  canvas.parentElement.dataset.phase = state.phase;
  canvas.tabIndex = playing ? 0 : -1;
  titleScreen.hidden = !title;
  hud.hidden = title;
  hint.hidden = !playing;
  roundScreen.hidden = playing || title;
  get('pause').disabled = !playing;

  if (title) {
    if (priorPhase) get('play').focus({ preventScroll: true });
    return;
  }
  if (playing) {
    canvas.focus({ preventScroll: true });
    return;
  }

  setText('round-label', paused ? 'Round paused' : `Stage ${state.level + 1} of ${LEVELS.length}`);
  setText('round-title', paused ? 'Take a breather' : final ? 'Eagle eyes!' : won ? 'Impostor found' : 'Time’s up');
  setText('round-detail', paused ? 'The timer is stopped.' : won
    ? `+${state.earned} points  ·  ${state.score} total`
    : `The odd character was ${LEVELS[state.level].odd}.`);
  roundMain.textContent = paused ? 'Resume' : final ? 'Play again' : won ? 'Next stage' : 'Try again';
  roundAlt.hidden = !paused && !won;
  roundAlt.textContent = 'Retry stage';
  if (state.phase === 'gameover') audio.play('loss');
  if (final) audio.play('finale');
  roundMain.focus({ preventScroll: true });
}

function chooseTile(index) {
  const cue = game.select(index);
  if (!cue) return false;
  renderer?.impact(index, cue, state, RULES.wrongPenalty);
  audio.play(cue, state.streak);
  announce(cue === 'hit' ? `Found it. ${state.earned} points.` : `Wrong tile. ${RULES.wrongPenalty} seconds lost.`);
  refreshHud();
  refreshPhase();
  return true;
}

function sendAction(action) {
  if (typeof action === 'string') action = { type: action };
  const type = action?.type ?? action?.action;
  let changed;
  switch (type) {
    case 'start': changed = game.start(action.level === undefined ? selected : action.level - 1); break;
    case 'restart': changed = state.phase === 'title' ? game.start(selected) : game.restart(); break;
    case 'next_level': changed = game.advance(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'title':
      game.title();
      renderer?.reset();
      refreshPhase();
      return true;
    case 'select_stage':
    case 'select_level': return state.phase === 'title' && showStage(action.level - 1);
    // Tile coordinates and indices are zero-based; stage numbers are one-based.
    case 'tap':
    case 'select_tile': {
      const { rows, cols } = LEVELS[state.level];
      if (Number.isInteger(action.index)) return chooseTile(action.index);
      if (Number.isInteger(action.row) && action.row >= 0 && action.row < rows
        && Number.isInteger(action.col) && action.col >= 0 && action.col < cols) {
        return chooseTile(action.row * cols + action.col);
      }
      return chooseTile(focused);
    }
    default: return false;
  }
  if (!changed) return false;
  previousFrame = undefined;
  if (type === 'start' || type === 'restart' || type === 'next_level') {
    renderer?.reset();
    focused = -1;
    lastCountdown = 0;
    showStage(state.level);
    const { name, rows, cols } = LEVELS[state.level];
    setText('progress', `Stage ${state.level + 1} / ${LEVELS.length}  ·  ${name}`);
    announce(`Stage ${state.level + 1}. ${rows} rows, ${cols} columns. Find the odd character.`);
    audio.play('start');
  }
  refreshHud();
  refreshPhase();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      level: (state.phase === 'title' ? selected : state.level) + 1,
      tick: state.tick,
      score: state.score,
      streak: state.streak,
      remaining: state.time,
    };
  },
  sendAction,
  runSelfTests,
};

renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));
for (const [index, { name }] of LEVELS.entries()) {
  stagePicker.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index));
}
showStage(0);
stagePicker.addEventListener('change', () => showStage(Number(stagePicker.value)));
get('previous').addEventListener('click', () => showStage(selected - 1));
get('following').addEventListener('click', () => showStage(selected + 1));
get('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
get('pause').addEventListener('click', () => sendAction('pause'));
get('menu').addEventListener('click', () => sendAction('title'));
roundAlt.addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
roundMain.addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'paused') sendAction('resume');
  else if (state.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) sendAction({ type: 'start', level: 1 });
});

canvas.addEventListener('pointerdown', (event) => {
  if (state.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  focused = -1;
  chooseTile(renderer.hitTest(event.clientX, event.clientY, state.level));
});

canvas.addEventListener('keydown', (event) => {
  if (state.phase !== 'playing') return;
  const { rows, cols, odd, common } = LEVELS[state.level];
  const directions = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  const move = directions[event.key];
  if (move) {
    event.preventDefault();
    if (focused < 0) focused = 0;
    else {
      const row = (Math.floor(focused / cols) + move[0] + rows) % rows;
      const col = (focused % cols + move[1] + cols) % cols;
      focused = row * cols + col;
    }
    announce(`Row ${Math.floor(focused / cols) + 1}, column ${focused % cols + 1}. ${focused === state.answer ? odd : common}.`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    chooseTile(focused);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (state.phase === 'playing') sendAction('pause');
  else if (state.phase === 'paused') sendAction('resume');
});

document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden) sendAction('pause');
});

function frame(now) {
  const dt = Math.max(0, Math.min(RULES.maxFrame, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  game.update(dt);
  if (state.phase === 'playing' && state.reveal === 0) {
    const second = Math.ceil(state.time);
    if (second <= 3 && second > 0 && second !== lastCountdown) {
      lastCountdown = second;
      audio.play('hurry');
    }
  }
  if (state.phase !== 'title' && state.phase !== 'paused') refreshHud();
  renderer.draw(dt, state, focused);
  refreshPhase();
  requestAnimationFrame(frame);
}

refreshPhase();
renderer.draw(0, state, focused);
requestAnimationFrame(frame);
bootstrapGameSdk('word-spot-meme');
