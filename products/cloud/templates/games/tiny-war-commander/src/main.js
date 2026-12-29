import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, MODES } from './config.js';
import { createGame, runSimulationTests, setTarget, stepGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('battlefield');
const stageSelect = byId('stage');
const modeSelect = byId('mode');
const hud = byId('hud');
const instruction = byId('instruction');
const statusAction = byId('status-action');
const retry = byId('retry');
const sound = byId('sound');
const audio = createAudio();
const held = new Set();
const directions = { arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0], arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1] };
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let game = createGame();
let renderer;
let activePointer = null;
let lastFrame = null;
let visualTime = 0;
let drawnPhase;
let pendingStatus = 0;
let nextAction = 'resume';

function option(select, value, label) {
  select.add(new Option(label, value));
}

function stageNumber(index) {
  return String(index + 1).padStart(2, '0');
}

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
    phase: phases[game.phase],
    result: game.result,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, elapsed: game.time,
    captures: game.captureCount, flags: game.flags.length, combo: game.combo, shots: game.shots,
    recruits: game.recruits, squad: game.units.filter(unit => unit.team === 'blue').length,
    health: Math.round(game.player.hp),
  };
}

function clearInput() {
  if (activePointer !== null && canvas.hasPointerCapture(activePointer)) canvas.releasePointerCapture(activePointer);
  activePointer = null;
  held.clear();
}

function load(level, mode, phase) {
  clearInput();
  game = createGame(level, mode);
  game.phase = phase;
  renderer?.reset(game);
  lastFrame = null;
  drawnPhase = undefined;
  syncScreen();
  updateHud();
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (name) {
    case 'start':
    case 'restart':
      load(game.level, game.mode, 'playing');
      audio.unlock();
      audio.play({ kind: 'start' });
      return true;
    case 'next_level':
      if (game.level + 1 >= LEVELS.length) return false;
      load(game.level + 1, game.mode, 'playing');
      audio.unlock();
      audio.play({ kind: 'start' });
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      syncScreen();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      lastFrame = null;
      audio.unlock();
      syncScreen();
      return true;
    case 'move':
    case 'drag':
    case 'set_target':
      if (typeof action !== 'object') return false;
      return setTarget(game, action.x, action.z);
    case 'stop':
      if (game.phase !== 'playing') return false;
      game.target = null;
      return true;
    case 'title':
      load(game.level, game.mode, 'title');
      return true;
    default:
      return false;
  }
}

window.__omGame = { getState, getStats, sendAction, runSelfTests: runSimulationTests };

function updateHud() {
  byId('flag-count').textContent = game.captureCount + '/' + game.flags.length;
  byId('squad-count').textContent = game.units.filter(unit => unit.team === 'blue').length;
  byId('score').textContent = game.score.toLocaleString('en-US');
  byId('health').value = 100 * game.player.hp / game.player.maxHp;
  if (game.phase !== 'playing') return;
  const nearby = game.flags.find(flag => flag.pressure && !flag.captured);
  const capturing = nearby?.pressure > 0;
  instruction.textContent = nearby ? (capturing ? 'Hold position · Capturing flag' : 'Outnumber the garrison to capture')
    : game.supplies.some(supply => !supply.used) ? 'Drag to move · Collect gold drops'
      : 'Lead your squad to the remaining flags';
}

function syncScreen() {
  if (drawnPhase === game.phase) return;
  drawnPhase = game.phase;
  const stage = LEVELS[game.level];
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const finished = game.level === LEVELS.length - 1;
  stageSelect.value = game.level;
  modeSelect.value = game.mode;
  byId('mission-name').textContent = stage.name;
  byId('mission-index').textContent = stageNumber(game.level);
  byId('mission-sector').textContent = stage.sector.toUpperCase();
  byId('mission-flags').lastChild.nodeValue = ' ' + game.flags.length + ' flags';
  byId('hud-stage').textContent = stageNumber(game.level) + ' / ' + stage.name.toUpperCase();
  byId('title-screen').hidden = !title;
  hud.hidden = title;
  byId('game-controls').hidden = !playing;
  clearTimeout(pendingStatus);
  byId('status-screen').hidden = true;
  if (title || playing) return;

  nextAction = paused ? 'resume' : won && !finished ? 'next_level' : 'restart';
  byId('status-kicker').textContent = stageNumber(game.level) + ' / ' + stage.sector.toUpperCase();
  byId('status-title').textContent = paused ? 'Mission paused' : won ? finished ? 'Campaign secured' : 'Island secured' : 'Commander down';
  byId('status-summary').textContent = paused ? 'Your squad is holding position.' :
    game.captureCount + '/' + game.flags.length + ' flags secured · ' + game.score.toLocaleString('en-US') + ' points';
  statusAction.textContent = paused ? 'RESUME' : won && !finished ? 'NEXT STAGE' : 'PLAY AGAIN';
  retry.hidden = nextAction === 'restart';
  byId('status-screen').classList.toggle('single-action', retry.hidden);
  const reveal = () => { byId('status-screen').hidden = false; statusAction.focus({ preventScroll: true }); };
  if (paused) reveal();
  else pendingStatus = setTimeout(reveal, won ? 660 : 300);
}

function aim(event) {
  const point = renderer?.aim(event.clientX, event.clientY);
  if (point) setTarget(game, point.x, point.z);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || activePointer !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
  event.preventDefault();
  activePointer = event.pointerId;
  canvas.setPointerCapture(activePointer);
  audio.unlock();
  aim(event);
});
canvas.addEventListener('pointermove', event => {
  if (activePointer === event.pointerId) aim(event);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (activePointer === event.pointerId) activePointer = null;
  });
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  const key = event.key.toLowerCase();
  if (game.phase !== 'playing' || !Object.hasOwn(directions, key)) return;
  event.preventDefault();
  held.add(key);
});
window.addEventListener('keyup', event => {
  if (held.delete(event.key.toLowerCase()) && held.size === 0) sendAction('stop');
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

LEVELS.forEach((level, i) => option(stageSelect, i, stageNumber(i) + ' · ' + level.name));
for (const [id, mode] of Object.entries(MODES)) option(modeSelect, id, mode.name);
function selectMission() {
  load(Number(stageSelect.value), modeSelect.value, 'title');
}
stageSelect.addEventListener('change', selectMission);
modeSelect.addEventListener('change', selectMission);
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('briefing').addEventListener('click', () => { sendAction('title'); byId('play').focus(); });
statusAction.addEventListener('click', () => sendAction(nextAction));
retry.addEventListener('click', () => sendAction('restart'));
sound.addEventListener('click', () => {
  const muted = audio.toggleMute();
  sound.setAttribute('aria-pressed', muted);
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

try {
  renderer = createRenderer(canvas, byId('map-overlay'));
  renderer.reset(game);
} catch (error) {
  console.warn('Battlefield renderer unavailable.', error);
  byId('render-error').hidden = false;
  byId('play').disabled = true;
}

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min(0.04, (now - lastFrame) / 1000);
  lastFrame = now;
  if (game.phase !== 'paused') visualTime += dt;
  if (game.phase === 'playing') {
    if (held.size && activePointer === null) {
      let x = 0;
      let z = 0;
      for (const key of held) {
        x += directions[key][0];
        z += directions[key][1];
      }
      setTarget(game, game.player.x + x, game.player.z + z);
    }
    stepGame(game, dt);
    for (const event of game.events) {
      renderer?.effect(event);
      audio.play(event);
    }
    game.events.length = 0;
    updateHud();
    syncScreen();
  }
  renderer?.render(game, visualTime, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('tiny-war-commander');
