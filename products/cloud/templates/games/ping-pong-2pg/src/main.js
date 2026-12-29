import { bootstrapGameSdk } from './sdk.js';
import { FIELD, PHYSICS, STAGES, VIEW } from './config.js';
import { Match } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const arena = document.querySelector('.arena');
const canvas = byId('court');
const menu = byId('menu');
const stage = byId('stage');
const solo = byId('solo');
const duo = byId('duo');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const scoreboard = byId('scoreboard');
const overlay = byId('overlay');
const continueButton = byId('continue');
const rematch = byId('rematch');
const back = byId('back');
const audio = createAudio();
const renderer = createRenderer(canvas);
const match = new Match((type, data) => {
  renderer.event(type, data);
  audio.play(type, data);
  if (type === 'point') {
    byId('announcement').textContent = `${data.index === 0 ? 'Player 1' : match.mode === 'duo' ? 'Player 2' : 'CPU'} scores. ${match.points.join(' to ')}.`;
    updateHud();
  }
  if (type === 'win' || type === 'loss') {
    clearInput();
    updateHud();
    continueButton.focus({ preventScroll: true });
  }
});

let carry = 0;
let lastFrame;
const pointers = new Map();
const pressed = new Set();
const nextAvailable = () => match.phase === 'win' && match.levelIndex + 1 < STAGES.length;

STAGES.forEach((data, i) => {
  const index = String(i + 1).padStart(2, '0');
  stage.add(new Option(`${index}  /  ${data.name}`, i));
});

function updateHud() {
  const ready = match.phase === 'ready';
  const paused = match.phase === 'paused';
  arena.dataset.phase = match.phase;
  menu.hidden = !ready;
  scoreboard.hidden = ready;
  pause.hidden = ready || Boolean(match.result);
  pause.textContent = paused ? 'Resume' : 'Pause';
  overlay.hidden = !paused && !match.result;
  solo.setAttribute('aria-pressed', match.mode === 'solo');
  duo.setAttribute('aria-pressed', match.mode === 'duo');
  stage.value = match.levelIndex;
  byId('score1').textContent = match.points[0];
  byId('score2').textContent = match.points[1];
  byId('opponent').textContent = match.mode === 'duo' ? 'PLAYER 2' : 'CPU';
  byId('match-stage').textContent = `STAGE ${String(match.levelIndex + 1).padStart(2, '0')}`;
  byId('match-target').textContent = `FIRST TO ${match.stage.points}`;
  byId('help').lastElementChild.textContent = match.mode === 'duo'
    ? 'Drag on your half · P1 W/S · P2 ↑/↓'
    : 'Tap or drag on court · W/S or ↑/↓';
  byId('table-label').textContent = match.stage.name.toUpperCase();

  if (!overlay.hidden) {
    byId('overlay-label').textContent = paused ? 'TIME OUT' : 'MATCH COMPLETE';
    byId('overlay-title').textContent = paused ? 'Paused' : match.mode === 'duo'
      ? `Player ${match.phase === 'win' ? 1 : 2} wins`
      : match.phase === 'win' ? (nextAvailable() ? 'Table cleared' : 'Club champion') : 'Match lost';
    byId('overlay-detail').textContent = paused ? match.stage.name
      : `${match.points.join(' – ')} · Best rally: ${match.bestRally}`;
    continueButton.textContent = paused ? 'Resume' : nextAvailable() ? 'Next stage' : 'Play again';
    continueButton.dataset.action = paused ? 'resume' : nextAvailable() ? 'next_level' : 'restart';
    rematch.hidden = !nextAvailable();
  }
}

function clearInput() {
  pressed.clear();
  pointers.clear();
}

function reset(phase) {
  clearInput();
  carry = 0;
  match.reset(phase);
  renderer.clear();
  byId('announcement').textContent = '';
  updateHud();
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data) return false;
  const type = data.type ?? data.action;
  switch (type) {
    case 'start':
      if (match.phase !== 'ready') return false;
      reset('playing');
      return true;
    case 'restart':
      reset('playing');
      return true;
    case 'pause':
      if (match.phase !== 'playing') return false;
      match.phase = 'paused';
      clearInput();
      carry = 0;
      updateHud();
      return true;
    case 'resume':
      if (match.phase !== 'paused') return false;
      match.phase = 'playing';
      updateHud();
      return true;
    case 'next_level':
      if (!nextAvailable()) return false;
      match.select(match.levelIndex + 1, match.mode);
      reset('playing');
      return true;
    case 'serve':
      return match.launch();
    case 'move':
    case 'move_up':
    case 'move_down': {
      if (match.phase !== 'playing') return false;
      const index = data.player === 2 || data.player === 'player-2' ? 1 : 0;
      if (index === 1 && match.mode !== 'duo') return false;
      const y = type === 'move_up' ? FIELD.top : type === 'move_down' ? FIELD.bottom : data.y ?? data.z;
      if (!Number.isFinite(y)) return false;
      match.aim(index, y);
      return true;
    }
    default:
      return false;
  }
}

function apply(action, focusTarget) {
  audio.unlock();
  if (sendAction(action)) focusTarget?.focus({ preventScroll: true });
}

play.addEventListener('click', () => apply('start', pause));
pause.addEventListener('click', () => {
  if (match.phase === 'paused') apply('resume', pause);
  else apply('pause', continueButton);
});
continueButton.addEventListener('click', () => apply(continueButton.dataset.action, pause));
rematch.addEventListener('click', () => apply('restart', pause));
back.addEventListener('click', () => {
  reset('ready');
  play.focus({ preventScroll: true });
});
sound.addEventListener('click', () => {
  const muted = audio.toggle();
  sound.textContent = muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(muted));
});
function selectOptions() {
  match.select(Number(stage.value), match.mode);
  updateHud();
}
stage.addEventListener('change', selectOptions);
solo.addEventListener('click', () => { match.mode = 'solo'; selectOptions(); });
duo.addEventListener('click', () => { match.mode = 'duo'; selectOptions(); });

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (match.phase !== 'playing' || event.button !== 0) return;
  const { x, y } = pointerPosition(event);
  const player = match.mode === 'duo' && x >= VIEW.width / 2 ? 1 : 0;
  if ([...pointers.values()].includes(player)) return;
  event.preventDefault();
  audio.unlock();
  pointers.set(event.pointerId, player);
  canvas.setPointerCapture(event.pointerId);
  match.aim(player, y);
});
canvas.addEventListener('pointermove', event => {
  if (match.phase !== 'playing' || !pointers.has(event.pointerId)) return;
  match.aim(pointers.get(event.pointerId), pointerPosition(event).y);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => pointers.delete(event.pointerId));
}

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (match.phase === 'playing') apply('pause', continueButton);
    else if (match.phase === 'paused') apply('resume', pause);
    return;
  }
  if (match.phase !== 'playing' || event.target === stage) return;
  if (['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
    event.preventDefault();
    pressed.add(event.code);
  }
});
window.addEventListener('keyup', event => pressed.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(renderer.resize).observe(canvas);

function keyboard() {
  const aim = (index, up, down) => {
    if (up || down) {
      const direction = Number(down) - Number(up);
      match.aim(index, match.paddles[index].y + direction * PHYSICS.playerSpeed * PHYSICS.step);
    }
  };
  const up = pressed.has('ArrowUp');
  const down = pressed.has('ArrowDown');
  if (match.mode === 'duo') aim(1, up, down);
  aim(0, pressed.has('KeyW') || (match.mode === 'solo' && up),
    pressed.has('KeyS') || (match.mode === 'solo' && down));
}

function frame(now) {
  const dt = Math.min(.05, (now - (lastFrame ?? now)) / 1000);
  lastFrame = now;
  if (match.phase === 'playing') {
    carry += dt;
    while (carry >= PHYSICS.step && match.phase === 'playing') {
      keyboard();
      match.step(PHYSICS.step);
      carry -= PHYSICS.step;
    }
  }
  renderer.render(match, now / 1000, dt);
  requestAnimationFrame(frame);
}

function runSelfTests() {
  const probe = new Match();
  const { step, ballRadius, paddleWidth } = PHYSICS;
  const checks = {};
  const check = (name, pass, detail) => { checks[name] = { pass, detail }; };

  probe.step(step);
  check('ready_clock', probe.tick === 0 && probe.result === null, 'An idle table keeps its simulation clock at zero.');

  probe.reset();
  probe.aim(0, FIELD.top - 500);
  probe.step(step);
  check('paddle_limit', probe.paddles[0].target === FIELD.top + probe.reach / 2 && probe.tick === 1,
    'A live input clamps to the rail and one step advances one tick.');

  probe.launch();
  probe.ball.y = FIELD.top + ballRadius + 1;
  probe.ball.vy = -600;
  probe.step(step);
  check('rail_bounce', probe.ball.vy > 0 && probe.ball.y >= FIELD.top + ballRadius,
    'The ball reflects into the court after hitting the rail.');

  const left = probe.paddles[0];
  probe.ball.x = left.x + paddleWidth / 2 + ballRadius + 1;
  probe.ball.y = left.y;
  probe.ball.vx = -700;
  probe.ball.vy = 0;
  probe.step(step);
  check('paddle_return', probe.ball.vx > 0 && probe.hits === 1 && probe.rally === 1,
    'A swept paddle hit reverses the ball and records the rally.');

  probe.points[0] = probe.stage.points - 1;
  probe.ball.x = FIELD.right + ballRadius - 1;
  probe.ball.vx = 700;
  probe.step(step);
  check('winning_point', probe.phase === 'win' && probe.result === 'win' && probe.points[0] === probe.stage.points,
    'The winning point sets a terminal result at the stage target.');

  probe.select(STAGES.length - 1, 'duo');
  probe.reset();
  probe.aim(1, FIELD.bottom);
  probe.step(step);
  check('duo_and_reset', probe.paddles[1].velocity > 0 && probe.points.every(value => value === 0)
    && probe.result === null && probe.stage === STAGES.at(-1) && probe.tick === 1,
  'A fresh local match accepts independent player two input at the final table.');

  probe.phase = 'paused';
  probe.step(step);
  check('pause_clock', probe.tick === 1, 'A paused table leaves the simulation clock unchanged.');
  return checks;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: {
      'player-1': { connected: true, x: match.paddles[0].x, z: match.paddles[0].y },
      ...(match.mode === 'duo' ? {
        'player-2': { connected: true, x: match.paddles[1].x, z: match.paddles[1].y },
      } : {}),
    },
    phase: match.phase,
    result: match.result,
  }),
  getStats: () => ({
    score: match.points[0], opponentScore: match.points[1], level: match.levelIndex + 1,
    rally: match.rally, bestRally: match.bestRally, hits: match.hits, tick: match.tick,
  }),
  sendAction,
  runSelfTests,
};

updateHud();
renderer.resize();
requestAnimationFrame(frame);
bootstrapGameSdk('ping-pong-2pg');
