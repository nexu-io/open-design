import { bootstrapGameSdk } from './sdk.js';
import { COLORS, LEVELS } from './config.js';
import { PoolGame, runSelfTests } from './game.js';
import { PoolRenderer } from './renderer.js';
import { PoolAudio } from './audio.js';

const find = id => document.getElementById(id);
const room = find('room'), canvas = find('table'), effects = find('effects');
const stage = find('stage'), play = find('play'), sound = find('sound');
const scoreboard = find('scoreboard'), controls = find('controls'), slider = find('power'), targets = find('targets');
const modal = find('modal'), modalPrimary = find('modal-primary'), modalRetry = find('modal-retry');
const announcement = find('announcement');
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = new PoolGame();
const audio = new PoolAudio();
let aimPointer = null, pull = null, renderer = null, finishDelay = 0, visiblePhase = '', hudCache = '';
let notice = '', noticeFor = 0, primaryAction = '', ballIcons = [];
let graphicsFailed = false;

// Actions accept strings or objects. Level numbers are one-based and power is 0 to 1.
function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
      return openDrill(request.level === undefined ? game.level : request.level - 1);
    case 'restart':
      return openDrill(game.level);
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      syncPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncPhase();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      return game.phase === 'victory' && game.level + 1 < LEVELS.length && openDrill(game.level + 1, true);
    case 'stage_select':
      clearInput();
      game.title();
      finishDelay = 0;
      syncPhase();
      stage.focus({ preventScroll: true });
      return true;
    case 'aim':
      return game.aimAt(request.x, request.z);
    case 'charge':
      return game.charge(request.power);
    case 'shoot':
    case 'strike':
      return game.shoot(request.power);
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.cue.x, z: game.cue.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, shots: game.shots, potted: game.potted,
      remaining: game.balls.length - 1 - game.potted, combo: game.combo, banks: game.railPots,
      best: game.best, power: game.power, tick: game.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function clearInput() {
  if (aimPointer !== null && canvas.hasPointerCapture(aimPointer)) canvas.releasePointerCapture(aimPointer);
  if (pull && slider.hasPointerCapture(pull.id)) slider.releasePointerCapture(pull.id);
  aimPointer = null;
  pull = null;
  game.charge(0);
}

function openDrill(index, carry = false) {
  if (graphicsFailed || !Number.isInteger(index) || !LEVELS[index]) return false;
  clearInput();
  game.start(index, carry);
  notice = '';
  noticeFor = 0;
  finishDelay = 0;
  stage.value = String(index);
  stageNote();
  find('drill-number').textContent = String(index + 1).padStart(2, '0');
  find('drill').textContent = LEVELS[index].name;
  ballIcons = game.balls.slice(1).map(ball => {
    const icon = document.createElement('span');
    icon.className = 'target';
    icon.classList.toggle('striped', ball.id > 8);
    icon.classList.toggle('eight', ball.id === 8);
    icon.style.setProperty('--ball', COLORS[ball.id]);
    icon.textContent = ball.id;
    return [ball, icon];
  });
  targets.replaceChildren(...ballIcons.map(([, icon]) => icon));
  hudCache = '';
  syncPhase();
  refreshHud();
  canvas.focus({ preventScroll: true });
  announcement.textContent = `Drill ${index + 1}. ${LEVELS[index].name}. ${LEVELS[index].tip}`;
  return true;
}

function stageNote() {
  const level = LEVELS[game.level];
  find('drill-note').textContent = `${level.balls.length} ${level.balls.length === 1 ? 'ball' : 'balls'} · ${level.shots} shots${level.bank ? ' · Bank required' : ''}`;
}

function syncPhase() {
  const title = game.phase === 'title';
  const open = !title && game.phase !== 'playing' && finishDelay <= 0;
  const nextVisible = open ? game.phase : title ? 'title' : 'playing';
  if (nextVisible === visiblePhase) return;
  visiblePhase = nextVisible;
  room.dataset.phase = nextVisible;
  find('title-screen').hidden = !title;
  find('title-hint').hidden = !title;
  scoreboard.hidden = title;
  controls.hidden = title;
  modal.hidden = !open;
  controls.inert = open;
  canvas.inert = open;
  sound.inert = open;
  if (!open) return;

  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = won && game.level === LEVELS.length - 1;
  find('modal-overline').textContent = `Drill ${String(game.level + 1).padStart(2, '0')} · ${LEVELS[game.level].name}`;
  find('modal-title').textContent = paused ? 'Take a break' : final ? 'House cleared' : won ? 'Table cleared' : 'Out of shots';
  find('modal-message').textContent = paused ? 'Your table is ready when you are.' :
    won ? `${game.score.toLocaleString()} points · ${game.shots} ${game.shots === 1 ? 'shot' : 'shots'} to spare` :
    'Try a different angle and give yourself an easier next shot.';
  primaryAction = paused ? 'resume' : won && !final ? 'next_level' : final ? 'stage_select' : 'restart';
  modalPrimary.textContent = paused ? 'Resume' : won && !final ? 'Next drill' : final ? 'Choose drill' : 'Try again';
  modalRetry.hidden = !paused && !won;
  modalRetry.textContent = won ? 'Play again' : 'Restart';
  find('menu').hidden = final;
  modalPrimary.focus({ preventScroll: true });
}

function refreshHud() {
  const percent = Math.round(game.power * 100);
  const disabled = !game.canAim;
  const status = `${game.shots}|${game.score}|${percent}|${disabled}|${notice}`;
  if (status === hudCache) return;
  hudCache = status;
  find('shots').textContent = game.shots;
  find('score').textContent = game.score.toLocaleString();
  find('amount').value = `${percent}%`;
  slider.setAttribute('aria-valuenow', percent);
  slider.setAttribute('aria-disabled', disabled);
  slider.style.setProperty('--pull', `${percent}%`);
  find('prompt').textContent = disabled ? 'Shot in play' : percent ? 'Release to strike' : 'Aim the cue';
  find('tip').textContent = notice || LEVELS[game.level].tip;
  for (const [ball, icon] of ballIcons) icon.classList.toggle('potted', !ball.active && !game.rejected.includes(ball));
}

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index));
}
stage.addEventListener('change', () => {
  game.select(Number(stage.value));
  stageNote();
});
stageNote();

function userAction(action) {
  audio.unlock();
  return sendAction(action);
}
play.addEventListener('click', () => userAction('start'));
find('pause').addEventListener('click', () => userAction('pause'));
modalPrimary.addEventListener('click', () => userAction(primaryAction));
modalRetry.addEventListener('click', () => userAction('restart'));
find('menu').addEventListener('click', () => userAction('stage_select'));
sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', audio.muted);
  audio.unlock();
});

function aimPointerAt(event) {
  const point = renderer?.worldPoint(event.clientX, event.clientY);
  if (point) game.aimAt(point.x, point.z);
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (!game.canAim || aimPointer !== null || pull || event.button !== 0) return;
  audio.unlock();
  aimPointer = event.pointerId;
  canvas.setPointerCapture(aimPointer);
  aimPointerAt(event);
});
canvas.addEventListener('pointermove', event => {
  if (aimPointer === event.pointerId) aimPointerAt(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (aimPointer !== event.pointerId) return;
    if (type === 'pointerup') aimPointerAt(event);
    aimPointer = null;
  });
}

slider.addEventListener('pointerdown', event => {
  if (!game.canAim || pull || aimPointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  slider.focus({ preventScroll: true });
  pull = { id: event.pointerId, x: event.clientX, width: slider.clientWidth, start: game.power };
  slider.setPointerCapture(pull.id);
});
function pullPower(event) {
  if (pull?.id !== event.pointerId) return false;
  return game.charge(pull.start + (pull.x - event.clientX) / (pull.width * .94));
}
slider.addEventListener('pointermove', pullPower);
slider.addEventListener('pointerup', event => {
  if (!pullPower(event)) return;
  pull = null;
  if (!game.shoot()) game.charge(0);
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  slider.addEventListener(type, event => {
    if (pull?.id !== event.pointerId) return;
    pull = null;
    game.charge(0);
  });
}

window.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button')].filter(button => !button.hidden);
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (userAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (!game.canAim || event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('button, select')) return;
  if (['ArrowLeft', 'ArrowRight'].includes(event.key) && event.target !== slider) {
    const angle = game.angle + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? .018 : .048);
    game.aimAt(game.cue.x + Math.cos(angle), game.cue.z + Math.sin(angle));
  } else if (['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
    game.charge(game.power + (['ArrowDown', 'ArrowLeft'].includes(event.key) ? -.055 : .055));
  } else if ((event.code === 'Space' || event.key === 'Enter') && !event.repeat) {
    userAction({ type: 'shoot', power: game.power || .51 });
  } else return;
  event.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function handleEvents() {
  for (const event of game.events.splice(0)) {
    renderer?.event(event);
    audio.play(event);
    if (event.type === 'pocket' || event.type === 'scratch') {
      notice = event.type === 'scratch' ? (event.id ? 'The purple ball will return. Hit a cushion first.' : 'Scratch. The cue ball returns when play stops.') :
        `${event.label} · +${event.points}`;
      noticeFor = 2.4;
      announcement.textContent = notice;
    }
    if (event.type === 'victory' || event.type === 'gameover') finishDelay = .62;
  }
}

try {
  renderer = new PoolRenderer(canvas, effects);
  window.addEventListener('resize', () => renderer.resize());
} catch (error) {
  graphicsFailed = true;
  play.disabled = true;
  stage.disabled = true;
  find('drill-note').textContent = '3D rendering is unavailable. Open the game in a browser with WebGL 2 enabled.';
  console.error(error);
}

let previous;
function frame(now) {
  const dt = Math.min(.036, Math.max(0, previous === undefined ? 0 : (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    game.update(dt);
    noticeFor -= dt;
    if (noticeFor <= 0) notice = '';
  }
  if (finishDelay > 0) {
    finishDelay = Math.max(0, finishDelay - dt);
    if (!finishDelay) syncPhase();
  }
  renderer?.render(game, dt);
  handleEvents();
  if (game.phase !== 'title') refreshHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('billiards-trick-shot');
