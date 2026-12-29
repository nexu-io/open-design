import { bootstrapGameSdk } from './sdk.js';
import { STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

const find = selector => document.querySelector(selector);
const arena = find('.arena');
const canvas = find('#pitch');
const hud = find('.scoreboard');
const menu = find('#menu');
const intermission = find('#intermission');
const homeScore = find('#home-score');
const awayScore = find('#away-score');
const clock = find('#clock');
const objective = find('#objective');
const stageNumber = find('#stage-number');
const stageName = find('#stage-name');
const stageRules = find('#stage-rules');
const call = find('#match-call');
const play = find('#play');
const pause = find('#pause');
const sound = find('#sound');
const advance = find('#continue');
const retry = find('#retry');
const stages = find('#stages');
const touchMove = find('#touch-move');
const touchActions = find('#touch-actions');
const resultLabel = find('#result-label');
const resultTitle = find('#result-title');
const resultCopy = find('#result-copy');
const renderer = createRenderer(canvas);
const audio = createAudio();
const held = new Set();
const pads = new Map();
let gesture;
let muted = false;
let menuPhase;
let lastLevel = -1;
let lastTime = 0;
let resultDelay = 0;
let advanceAction = 'restart';
let previous = 0;
canvas.tabIndex = -1;

function setText(node, text) {
  const value = String(text);
  if (node.textContent !== value) node.textContent = value;
}

function sendAction(action) {
  if (!game.action(action)) return false;
  const type = typeof action === 'string' ? action : action.type;
  if (['start', 'restart', 'next_level', 'title', 'select'].includes(type)) {
    clearControls();
    renderer.clearEffects();
    resultDelay = 0;
  }
  syncHud();
  return true;
}

function clearControls() {
  held.clear();
  pads.clear();
  gesture = undefined;
  game.clearInput();
}

function syncHud() {
  const { phase, level, stage, score, remaining, extra, goalDelay, serve } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const resultVisible = !title && !playing && (paused || resultDelay <= 0);

  if (lastLevel !== level) {
    lastLevel = level;
    setText(stageNumber, `STAGE ${String(level + 1).padStart(2, '0')} / ${STAGES.length}`);
    setText(stageName, stage.name);
    setText(stageRules, `First to ${stage.target} · ${stage.seconds} seconds`);
  }
  if (menuPhase !== phase) {
    menuPhase = phase;
    arena.dataset.phase = phase;
    menu.hidden = !title;
    hud.hidden = title;
    pause.hidden = !playing;
    touchMove.hidden = touchActions.hidden = !playing;
    if (!playing) clearControls();
    if (!title && !playing) {
      const won = phase === 'victory';
      const final = level === STAGES.length - 1;
      setText(resultLabel, paused ? stage.name : `FULL TIME  /  ${stage.name.toUpperCase()}`);
      const draw = !paused && score[0] === score[1];
      setText(resultTitle, paused ? 'PAUSED' : won ? (final ? 'CUP CHAMPION' : 'MATCH WON') : draw ? 'MATCH DRAWN' : 'MATCH LOST');
      setText(resultCopy, `You ${score[0]} – ${score[1]} CPU${draw ? ' · Win to advance' : ''}`);
      advanceAction = paused ? 'resume' : won ? (final ? 'title' : 'next_level') : 'restart';
      setText(advance, paused ? 'RESUME' : won ? (final ? 'STAGE SELECT' : 'NEXT STAGE') : 'TRY AGAIN');
      retry.hidden = !paused;
      stages.hidden = won && final;
    }
  }
  const resultOpening = resultVisible && intermission.hidden;
  intermission.hidden = !resultVisible;
  if (resultOpening && !paused) advance.focus({ preventScroll: true });
  if (title) {
    call.hidden = true;
    return;
  }

  setText(homeScore, score[0]);
  setText(awayScore, score[1]);
  const seconds = Math.ceil(remaining);
  setText(clock, `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  setText(objective, extra ? 'GOLDEN GOAL' : `FIRST TO ${stage.target}`);
  const notice = goalDelay > 0 ? 'GOAL' : serve > 0 ? 'KICKOFF' : '';
  if (notice) setText(call, notice);
  call.hidden = !playing || !notice;
}

function control(action, focus) {
  audio.unlock();
  if (sendAction(action) && focus) focus.focus({ preventScroll: true });
}

play.addEventListener('click', () => control('start', canvas));
pause.addEventListener('click', () => control('pause', advance));
advance.addEventListener('click', () => control(advanceAction, advanceAction === 'title' ? play : canvas));
retry.addEventListener('click', () => control('restart', canvas));
stages.addEventListener('click', () => control('title', play));
find('#previous').addEventListener('click', () => control({ type: 'select', level: (game.level + STAGES.length - 1) % STAGES.length + 1 }));
find('#following').addEventListener('click', () => control({ type: 'select', level: (game.level + 1) % STAGES.length + 1 }));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  sound.setAttribute('aria-pressed', String(muted));
  sound.title = muted ? 'Unmute sound' : 'Mute sound';
  sound.setAttribute('aria-label', sound.title);
});

const keyCommands = new Map([
  ['ArrowLeft', 'left'], ['KeyA', 'left'], ['ArrowRight', 'right'], ['KeyD', 'right'],
  ['ArrowUp', 'jump'], ['KeyW', 'jump'], ['ArrowDown', 'kick'], ['Space', 'kick'],
]);

window.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) {
    if (game.phase === 'playing') control('pause', advance);
    else if (game.phase === 'paused') control('resume', canvas);
    return;
  }
  const command = keyCommands.get(event.code);
  if (!command || game.phase !== 'playing' || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  if (command === 'left' || command === 'right') held.add(event.code);
  else game.action(command);
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', clearControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  previous = 0;
});

document.querySelectorAll('[data-control]').forEach(button => {
  const command = button.dataset.control;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    button.setPointerCapture(event.pointerId);
    audio.unlock();
    if (command === 'left' || command === 'right') pads.set(event.pointerId, command);
    else game.action(command);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => pads.delete(event.pointerId));
  }
  button.addEventListener('click', event => {
    if (event.detail === 0) control(command);
  });
});

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing' || gesture) return;
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, direction: 0, committed: false };
});
canvas.addEventListener('pointermove', event => {
  if (!gesture || event.pointerId !== gesture.id) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.committed && Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx)) {
    gesture.committed = true;
    game.action(dy < 0 ? 'jump' : 'kick');
  } else if (Math.abs(dx) > 17) {
    gesture.committed = true;
    gesture.direction = Math.sign(dx);
  }
});
canvas.addEventListener('pointerup', event => {
  if (!gesture || event.pointerId !== gesture.id) return;
  if (gesture.direction) game.action(gesture.direction < 0 ? 'left' : 'right');
  else if (!gesture.committed) game.action('kick');
  gesture = undefined;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) gesture = undefined;
  });
}

function frame(now) {
  const dt = previous > 0 ? Math.min((now - previous) / 1000, 1 / 30) : 0;
  previous = now;
  const directions = [...held].map(code => keyCommands.get(code)).concat([...pads.values()]);
  game.move = (Number(directions.includes('right')) - Number(directions.includes('left'))) || gesture?.direction || 0;
  if (game.phase === 'playing') game.step(dt);
  if (game.events.length) {
    for (const event of game.events.splice(0)) {
      renderer.effect(event);
      audio.play(event);
      if (event.type === 'goal' && game.getState().result) resultDelay = .56;
    }
  }
  resultDelay = Math.max(0, resultDelay - dt);
  if (now - lastTime >= 70 || menuPhase !== game.phase) {
    syncHud();
    lastTime = now;
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

syncHud();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('head-soccer');
