import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { StadiumAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = new Game();
const audio = new StadiumAudio();
const renderer = new Renderer(byId('pitch'));
const keys = new Set();
const keyboard = new Map([
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]], ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]], ['ArrowDown', [0, 1]], ['KeyS', [0, 1]],
]);
const shootCodes = new Set(['Space', 'KeyZ']);
const joystick = { id: null, x: 0, z: 0 };
const remote = { x: 0, z: 0 };
let shotPointer = null;
let shotKey = '';
let tick = 0;
let lastFrame = null;
let accumulator = 0;
let shownPhase = '';
let shownLevel = -1;
const STEP = 1 / 120;

function resetStick() {
  joystick.id = null;
  joystick.x = joystick.z = 0;
  byId('knob').style.transform = '';
}

function clearInputs() {
  resetStick();
  shotPointer = null;
  shotKey = '';
  keys.clear();
  remote.x = remote.z = 0;
  game.charging = false;
  game.charge = 0;
}

function sendAction(request) {
  const data = typeof request === 'string' ? { action: request } : request;
  const action = data?.action ?? data?.type;
  if (action === 'move') {
    if (game.phase !== 'playing') return false;
    remote.x = Number.isFinite(data.x) ? clamp(data.x, -1, 1) : 0;
    remote.z = Number.isFinite(data.z) ? clamp(data.z, -1, 1) : 0;
    return true;
  }
  if (action === 'mute') {
    const muted = audio.toggle();
    byId('sound').setAttribute('aria-pressed', String(muted));
    byId('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    return true;
  }
  if (!game.dispatch(action, data)) return false;
  if (['start', 'restart', 'next_level', 'menu', 'pause', 'resume'].includes(action)) {
    clearInputs();
    accumulator = 0;
  }
  if (['start', 'restart', 'next_level', 'menu'].includes(action)) {
    renderer.resetEffects();
    byId('status').textContent = '';
  }
  syncView();
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.phase === 'ready' ? 0 : game.home.x, z: game.phase === 'ready' ? 0 : game.home.z } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats: () => ({
    tick, score: game.score, conceded: game.conceded, level: game.level + 1,
    time: Math.ceil(game.time), shots: game.shots, streak: game.streak, bestStreak: game.bestStreak,
  }),
  sendAction,
  runSelfTests,
};

function setText(id, value) {
  const node = byId(id);
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

function syncView() {
  const { phase, stage, level } = game;
  if (shownLevel !== level) {
    shownLevel = level;
    setText('stage-number', 'STAGE ' + String(level + 1).padStart(2, '0') + ' / ' + STAGES.length);
    setText('stage-name', stage.name);
    setText('stage-rules', 'First to ' + stage.target + ' · ' + stage.time + 's' + (stage.condition ? ' · ' + stage.condition : ''));
    byId('previous').disabled = level === 0;
    byId('forward').disabled = level === STAGES.length - 1;
  }
  if (shownPhase !== phase) {
    const previous = shownPhase;
    shownPhase = phase;
    const result = phase === 'win' || phase === 'loss';
    const inMenu = phase === 'ready';
    byId('arena').dataset.phase = phase;
    byId('title-screen').hidden = !inMenu;
    byId('controls').hidden = phase !== 'playing';
    byId('pause').hidden = phase !== 'playing';
    byId('intermission').hidden = !result && phase !== 'paused';
    if (inMenu && previous) byId('play').focus({ preventScroll: true });
    if (phase === 'playing' && previous) byId('pitch').focus({ preventScroll: true });
    if (result || phase === 'paused') {
      clearInputs();
      const final = level === STAGES.length - 1;
      const won = phase === 'win';
      setText('result-label', stage.name.toUpperCase());
      setText('result-title', won ? (final ? 'CAGE CHAMPION' : 'MATCH WON') : result ? 'MATCH LOST' : 'PAUSED');
      setText('result-copy', result ? 'You ' + game.score + ' – ' + game.conceded + ' Rival' : 'Your match is on hold.');
      setText('continue', won ? (final ? 'STAGE SELECT' : 'NEXT STAGE') : result ? 'PLAY AGAIN' : 'RESUME');
      byId('retry').hidden = phase === 'loss';
      byId('menu').hidden = won && final;
      byId('continue').focus({ preventScroll: true });
    }
  }
  const time = Math.ceil(game.time);
  setText('home-score', game.score);
  setText('away-score', game.conceded);
  setText('clock-label', game.overtime ? 'GOLDEN' : 'MATCH');
  setText('time', game.overtime ? 'GOAL' : Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0'));
  byId('power').classList.toggle('active', game.charging);
  byId('shoot').classList.toggle('charging', game.charging);
  if (game.charging) byId('power').firstElementChild.style.transform = 'scaleX(' + game.charge / RULES.chargeTime + ')';
}

const actions = {
  play: 'start', sound: 'mute', pause: 'pause', retry: 'restart', menu: 'menu',
};
for (const [id, action] of Object.entries(actions)) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(action);
  });
}
byId('continue').addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else sendAction(game.level === STAGES.length - 1 ? 'menu' : 'next_level');
});
byId('previous').addEventListener('click', () => changeStage(-1));
byId('forward').addEventListener('click', () => changeStage(1));

function changeStage(delta) {
  if (game.select(game.level + delta)) syncView();
}

const stick = byId('stick');
function readStick(event) {
  const bounds = stick.getBoundingClientRect();
  const reach = bounds.width * .30;
  const dx = (event.clientX - bounds.left - bounds.width / 2) / reach;
  const dz = (event.clientY - bounds.top - bounds.height / 2) / reach;
  const length = Math.hypot(dx, dz);
  const scale = Math.max(1, length);
  joystick.x = length > .17 ? dx / scale : 0;
  joystick.z = length > .17 ? dz / scale : 0;
  byId('knob').style.transform = 'translate(' + joystick.x * reach + 'px,' + joystick.z * reach + 'px)';
}
stick.addEventListener('pointerdown', event => {
  if (event.button !== 0 || joystick.id !== null || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  joystick.id = event.pointerId;
  stick.setPointerCapture(event.pointerId);
  readStick(event);
});
stick.addEventListener('pointermove', event => {
  if (event.pointerId === joystick.id) readStick(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  stick.addEventListener(type, event => {
    if (event.pointerId === joystick.id) resetStick();
  });
}

const shoot = byId('shoot');
shoot.addEventListener('pointerdown', event => {
  if (event.button !== 0 || shotPointer !== null || shotKey) return;
  event.preventDefault();
  audio.unlock();
  if (!sendAction('shoot_press')) return;
  shotPointer = event.pointerId;
  shoot.setPointerCapture(event.pointerId);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  shoot.addEventListener(type, event => {
    if (event.pointerId !== shotPointer) return;
    shotPointer = null;
    sendAction(type === 'pointerup' ? 'shoot_release' : 'shoot_cancel');
  });
}
shoot.addEventListener('click', event => {
  if (event.detail === 0) sendAction('shoot');
});
const jump = byId('jump');
jump.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  sendAction('jump');
});
jump.addEventListener('click', event => {
  if (event.detail === 0) sendAction('jump');
});

window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const { code } = event;
  if (code === 'Escape' || code === 'KeyP') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (game.phase === 'ready' && (code === 'ArrowLeft' || code === 'ArrowRight')) {
    event.preventDefault();
    changeStage(code === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (game.phase !== 'playing' || (code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  if (keyboard.has(code)) {
    event.preventDefault();
    keys.add(code);
  } else if (shootCodes.has(code)) {
    event.preventDefault();
    if (!event.repeat && !shotKey && shotPointer === null && sendAction('shoot_press')) {
      audio.unlock();
      shotKey = code;
    }
  } else if (code === 'KeyX' || code === 'ShiftLeft' || code === 'ShiftRight') {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      sendAction('jump');
    }
  }
});
window.addEventListener('keyup', event => {
  keys.delete(event.code);
  if (event.code === shotKey) {
    event.preventDefault();
    shotKey = '';
    sendAction('shoot_release');
  }
});
window.addEventListener('blur', clearInputs);
document.addEventListener('visibilitychange', () => {
  lastFrame = null;
  accumulator = 0;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function movement() {
  let { x, z } = joystick.id === null ? remote : joystick;
  let horizontal = 0;
  let vertical = 0;
  for (const code of keys) {
    const [dx, dz] = keyboard.get(code);
    horizontal += dx;
    vertical += dz;
  }
  x += clamp(horizontal, -1, 1);
  z += clamp(vertical, -1, 1);
  const magnitude = Math.max(1, Math.hypot(x, z));
  return { x: x / magnitude, z: z / magnitude };
}

function frame(now) {
  const dt = lastFrame === null ? 0 : clamp((now - lastFrame) / 1000, 0, .05);
  lastFrame = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    const input = movement();
    while (accumulator >= STEP && game.phase === 'playing') {
      game.update(STEP, input);
      tick++;
      accumulator -= STEP;
    }
  }
  for (const event of game.events) {
    renderer.event(event);
    audio.play(event);
    if (event.type === 'goal') setText('status', (event.side === 'home' ? 'You score.' : 'Rival scores.') + ' ' + game.score + ' to ' + game.conceded);
    if (event.type === 'overtime') setText('status', 'Golden goal. Next goal wins.');
  }
  game.events.length = 0;
  renderer.draw(game, dt);
  syncView();
  requestAnimationFrame(frame);
}

byId('pitch').tabIndex = -1;
syncView();
requestAnimationFrame(frame);
bootstrapGameSdk('stick-soccer-duel');
