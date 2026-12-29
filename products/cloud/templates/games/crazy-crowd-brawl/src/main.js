import { bootstrapGameSdk } from './sdk.js';
import { STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { StreetAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = new Game();
const audio = new StreetAudio();
const canvas = byId('arena');
const shell = canvas.parentElement;
const select = byId('stage');
const joystick = byId('joystick');
const stick = joystick.firstElementChild;
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const digits = number => String(number).padStart(2, '0');
let renderer;
let pointer;
let displayedPhase;
let displayedHud = '';
const keys = new Set();

function clearInput() {
  const id = pointer?.id;
  pointer = undefined;
  delete joystick.dataset.active;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  keys.clear();
  game.steer(0, 0);
}

function load(level = game.level, phase = 'playing') {
  clearInput();
  game.load(level, phase);
  renderer?.build(game.stage, level);
  select.value = String(level);
  byId('stage-number').textContent = `${digits(level + 1)} / ${STAGES.length}`;
  byId('district-label').textContent = `${digits(level + 1)} · ${game.stage.name}`;
  displayedPhase = undefined;
  refresh();
}

function refresh() {
  const phase = game.phase;
  if (phase !== displayedPhase) {
    displayedPhase = phase;
    shell.dataset.phase = phase;
    byId('title').hidden = phase !== 'title';
    byId('hud').hidden = phase !== 'playing';
    byId('result').hidden = phase === 'title' || phase === 'playing';
    if (phase !== 'playing') clearInput();
    if (phase === 'paused' || phase === 'victory' || phase === 'gameover') {
      const paused = phase === 'paused';
      const won = phase === 'victory';
      const final = game.level === STAGES.length - 1;
      byId('result-district').textContent = game.stage.name.toUpperCase();
      byId('result-title').textContent = paused ? 'On a break' : won ? final ? 'City conquered' : 'Block secured' : 'Crew wiped out';
      byId('result-detail').textContent = paused ? 'Your crew is holding position.' : won
        ? `${game.score.toLocaleString()} points · ${game.player.count} fighters standing`
        : `${game.score.toLocaleString()} points · Recruit a bigger crew before you clash.`;
      byId('continue').textContent = paused ? 'RESUME' : won ? final ? 'DISTRICT SELECT' : 'NEXT DISTRICT' : 'TRY AGAIN';
      byId('restart').hidden = !paused;
      byId('menu').hidden = won && final;
      if (!paused) audio.play(won ? 'win' : 'loss');
      byId('continue').focus({ preventScroll: true });
    }
  }
  const hud = [game.player.count, game.rivals.length, game.score, game.recruited, game.tick > 190, game.defeated].join('/');
  if (hud !== displayedHud) {
    displayedHud = hud;
    byId('crew').textContent = game.player.count;
    byId('rivals').textContent = game.rivals.length;
    byId('score').textContent = game.score.toLocaleString();
    byId('tip').textContent = game.defeated ? 'Clear the remaining rivals' : game.recruited
      ? 'Outnumber rivals before you clash' : game.tick > 190 ? 'Find the cream-colored recruits' : 'Drag to steer';
  }
}

function sendAction(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  switch (payload?.type || payload?.action) {
    case 'start':
    case 'restart':
      load();
      audio.play('start');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= STAGES.length - 1) return false;
      load(game.level + 1);
      audio.play('start');
      return true;
    case 'select_level':
      if (!Number.isInteger(payload.level) || !STAGES[payload.level]) return false;
      load(payload.level, 'title');
      return true;
    case 'menu':
      load(game.level, 'title');
      return true;
    case 'move':
    case 'steer':
      return game.phase === 'playing' && game.steer(payload.x, payload.z);
    case 'stop':
      clearInput();
      return true;
    default:
      return false;
  }
  refresh();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, crew: game.player.count,
      rivals: game.rivals.length, recruited: game.recruited, defeated: game.defeated,
      combo: game.combo, elapsed: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, stage] of STAGES.entries()) select.add(new Option(stage.name, index));
select.addEventListener('change', () => {
  audio.unlock();
  audio.play('select');
  sendAction({ type: 'select_level', level: Number(select.value) });
});
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('restart').addEventListener('click', () => sendAction('restart'));
byId('menu').addEventListener('click', () => sendAction('menu'));
byId('continue').addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory') sendAction(game.level === STAGES.length - 1 ? 'menu' : 'next_level');
  else sendAction('restart');
});
byId('sound').addEventListener('click', event => {
  audio.unlock();
  audio.muted = !audio.muted;
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  audio.play('select');
});

canvas.addEventListener('pointerdown', event => {
  if (pointer || game.phase !== 'playing' || event.button !== 0) return;
  audio.unlock();
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  joystick.style.left = `${event.clientX - rect.left}px`;
  joystick.style.top = `${event.clientY - rect.top}px`;
  stick.style.transform = '';
  joystick.dataset.active = '';
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id) return;
  const x = event.clientX - pointer.x;
  const z = event.clientY - pointer.y;
  const scale = Math.max(27, Math.hypot(x, z));
  game.steer(x / scale, z / scale);
  stick.style.transform = `translate(${x / scale * 22}px, ${z / scale * 22}px)`;
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (event.pointerId === pointer?.id) clearInput(); });
}

const directions = new Map([
  ['ArrowLeft', [-1, 0]], ['a', [-1, 0]], ['ArrowRight', [1, 0]], ['d', [1, 0]],
  ['ArrowUp', [0, -1]], ['w', [0, -1]], ['ArrowDown', [0, 1]], ['s', [0, 1]],
]);
function steerWithKeys() {
  let x = 0;
  let z = 0;
  for (const key of keys) {
    const [dx, dz] = directions.get(key);
    x += dx;
    z += dz;
  }
  game.steer(x, z);
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (game.phase !== 'playing' || !directions.has(key)) return;
  event.preventDefault();
  keys.add(key);
  steerWithKeys();
});
window.addEventListener('keyup', event => {
  if (keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key)) steerWithKeys();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

load(0, 'title');
try {
  renderer = new Renderer(canvas, byId('effects'));
  renderer.build(game.stage, game.level);
} catch (error) {
  console.warn('Unable to initialize the street renderer.', error);
  byId('error').hidden = false;
}
window.addEventListener('resize', () => renderer?.resize());

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, 0.04));
  previous = now;
  if (game.phase === 'playing') game.step(dt);
  for (const event of game.events.splice(0)) {
    audio.play(event.type);
    renderer?.burst(event);
  }
  refresh();
  renderer?.render(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('crazy-crowd-brawl');
