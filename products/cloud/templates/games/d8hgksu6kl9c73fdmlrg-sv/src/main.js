import { bootstrapGameSdk } from './sdk.js';
import { FIELD, MODES, RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('field');
const { game, step, action } = createGame();
const pressed = new Set();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directions = { move_left: [-1, 0], move_right: [1, 0], move_up: [0, -1], move_down: [0, 1] };
const bindings = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
};
const storageSlot = 'super-escape.session-best';
let renderer;
let audio;
let pointer = null;
let remoteVector = [0, 0];
let best = 0;
let lastFrame;
let shownPhase;
let hudStamp = '';

try {
  best = Math.max(0, Number(sessionStorage.getItem(storageSlot)) || 0);
} catch {
  // Sandboxed previews may not expose session storage.
}

function clearInput() {
  pointer = null;
  pressed.clear();
  remoteVector = [0, 0];
}

function sendAction(message) {
  const name = typeof message === 'string' ? message : message?.type ?? message?.action;
  if (typeof name !== 'string') return false;
  if (Object.hasOwn(directions, name) || name === 'move' || name === 'stop') {
    if (game.phase !== 'playing') return false;
    const axis = (value) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    remoteVector = name === 'move' ? [axis(message.x), axis(message.z ?? message.y)] : directions[name] ?? [0, 0];
    return true;
  }
  const command = name === 'tap' || name === 'shield' ? 'super' : name;
  if (!action(command)) return false;
  if (command !== 'super') clearInput();
  if (['start', 'restart', 'next_level', 'menu'].includes(command)) renderer?.reset();
  refreshHud();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player?.x ?? 0, z: game.player?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, best, level: (game.phase === 'title' ? game.selected : game.level) + 1,
      tick: game.tick, hull: game.phase === 'title' ? RULES.hull : game.hull,
      charge: game.phase === 'title' ? 0 : game.charge, timeLeft: game.phase === 'title' ? STAGES[game.selected].time : game.remaining,
      combo: game.phase === 'title' ? 0 : game.combo, bossHealth: game.phase === 'title' ? 0 : game.boss?.hp ?? 0,
    };
  },
  sendAction,
  runSelfTests,
};

renderer = createRenderer(canvas);
audio = createAudio();
const title = byId('title-screen');
const hud = byId('hud');
const result = byId('result-screen');
const resultAction = byId('result-action');
const power = byId('power');
const hullPips = makePips(byId('hull'), RULES.hull);
const chargePips = makePips(power.querySelector('.charge'), RULES.charge);
const pad = (number, digits = 2) => String(number).padStart(digits, '0');

function makePips(container, count) {
  const pips = Array.from({ length: count }, () => document.createElement('i'));
  container.append(...pips);
  return pips;
}

function showSelection() {
  byId('stage-kind').textContent = STAGES[game.selected].boss ? 'BOSS STAGE' : 'STAGE';
  byId('stage-number').textContent = pad(game.selected + 1);
  byId('stage-total').textContent = pad(STAGES.length);
  byId('stage-name').textContent = STAGES[game.selected].name;
  MODES.forEach((mode, index) => {
    byId(mode.single ? 'mode-single' : 'mode-run').setAttribute('aria-pressed', String(game.mode === index));
  });
}

function refreshHud() {
  if (game.phase !== shownPhase) {
    const previousPhase = shownPhase;
    shownPhase = game.phase;
    title.hidden = game.phase !== 'title';
    hud.hidden = game.phase === 'title';
    result.hidden = game.phase === 'title' || game.phase === 'playing';
    if (!result.hidden) {
      const paused = game.phase === 'paused';
      const won = game.phase === 'victory';
      byId('result-tag').textContent = paused ? 'RUN PAUSED' : won ? 'RUN COMPLETE' : 'SHIP LOST';
      byId('result-title').textContent = paused ? 'Hold position' : won ? 'You escaped' : 'Signal lost';
      byId('result-note').textContent = (paused ? STAGES[game.level].name + ' · ' : '') + 'Score ' + game.score.toLocaleString();
      resultAction.textContent = paused ? 'Resume' : 'Retry';
      resultAction.focus({ preventScroll: true });
    }
    if (game.phase === 'title' && previousPhase) byId('play').focus({ preventScroll: true });
    if (game.phase === 'playing' && resultAction === document.activeElement) resultAction.blur();
  }
  if (game.phase === 'title') return;
  const time = Math.ceil(game.remaining);
  const charged = game.charge === RULES.charge && !game.transition && game.phase === 'playing';
  const stamp = [game.score, best, time, game.level, game.hull, game.charge, game.boss?.hp, charged].join('/');
  if (stamp === hudStamp) return;
  hudStamp = stamp;
  byId('score').textContent = pad(game.score, 6);
  byId('best').textContent = pad(best, 6);
  byId('live-stage').textContent = 'STAGE ' + pad(game.level + 1);
  byId('time').textContent = pad(Math.floor(time / 60)) + ':' + pad(time % 60);
  byId('hull').setAttribute('aria-label', 'Hull ' + game.hull + ' of ' + RULES.hull);
  hullPips.forEach((pip, i) => pip.classList.toggle('lit', i < game.hull));
  chargePips.forEach((pip, i) => pip.classList.toggle('lit', i < game.charge));
  power.disabled = !charged;
  power.setAttribute('aria-label', charged ? 'Fire super shield' : 'Super charge ' + game.charge + ' of ' + RULES.charge);
  byId('power-label').textContent = charged ? 'FIRE SUPER' : 'SUPER';
  byId('boss-meter').hidden = !game.boss;
  if (game.boss) {
    byId('boss-name').textContent = STAGES[game.level].name.toUpperCase();
    byId('boss-life').style.width = game.boss.hp / game.boss.hull * 100 + '%';
  }
}

function collectEvents() {
  if (game.score > best) {
    best = game.score;
    try {
      sessionStorage.setItem(storageSlot, String(best));
    } catch {
      // Keep the score available in this page when storage is denied.
    }
  }
  for (const event of game.events.splice(0)) {
    if (event.type === 'stage' && pointer?.target) pointer = null;
    renderer.effect(event);
    audio.play(event.type, game.combo);
    if (event.type === 'win' || event.type === 'loss') {
      console.info('Super Escape score', game.score);
    }
  }
}

function frame(now) {
  const dt = Math.min(0.035, (now - (lastFrame ?? now)) / 1000);
  lastFrame = now;
  const held = (...codes) => Number(codes.some((code) => pressed.has(code)));
  step(dt, {
    x: held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft') + remoteVector[0],
    y: held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp') + remoteVector[1],
    target: pointer?.target,
  });
  collectEvents();
  refreshHud();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

function selectStage(offset) {
  game.selected = (game.selected + offset + STAGES.length) % STAGES.length;
  audio.unlock();
  audio.play('select');
  showSelection();
}

function selectMode(index) {
  game.mode = index;
  audio.unlock();
  audio.play('select');
  showSelection();
}

byId('previous').addEventListener('click', () => selectStage(-1));
byId('next').addEventListener('click', () => selectStage(1));
byId('mode-run').addEventListener('click', () => selectMode(0));
byId('mode-single').addEventListener('click', () => selectMode(1));
byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('menu').addEventListener('click', () => sendAction('menu'));
power.addEventListener('click', () => {
  audio.unlock();
  sendAction('super');
});
resultAction.addEventListener('click', () => {
  audio.unlock();
  sendAction(game.phase === 'paused' ? 'resume' : 'restart');
});
byId('sound').addEventListener('click', (event) => {
  event.currentTarget.setAttribute('aria-pressed', String(audio.toggle()));
});

window.addEventListener('keydown', (event) => {
  const { code } = event;
  if (bindings[code] && game.phase === 'playing') {
    event.preventDefault();
    pressed.add(code);
  }
  if (event.repeat) return;
  if (code === 'Escape' || code === 'KeyP') {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (code === 'Space' && game.phase === 'playing' &&
    (game.charge === RULES.charge || !(event.target instanceof HTMLButtonElement))) {
    event.preventDefault();
    audio.unlock();
    sendAction('super');
  }
});
window.addEventListener('keyup', (event) => pressed.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, shipX: game.player.x, shipY: game.player.y, target: null };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (!pointer.target && Math.hypot(dx, dy) < 6) return;
  const bounds = canvas.getBoundingClientRect();
  pointer.target = {
    x: Math.min(FIELD.right, Math.max(FIELD.left, pointer.shipX + dx * FIELD.width / bounds.width)),
    y: Math.min(FIELD.bottom, Math.max(FIELD.top, pointer.shipY + dy * FIELD.height / bounds.height)),
  };
});
canvas.addEventListener('pointerup', (event) => {
  if (pointer?.id !== event.pointerId) return;
  if (!pointer.target && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 6) sendAction('super');
  pointer = null;
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

if (window.matchMedia('(pointer: coarse)').matches) {
  byId('move-hint').textContent = 'DRAG';
  byId('power-hint').textContent = 'TAP';
}

new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
showSelection();
refreshHud();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('d8hgksu6kl9c73fdmlrg-sv');
