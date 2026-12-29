import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, WIDTH, rules, stages } from './config.js';
import { createGame, getWaveFraction, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
let tick = 0;

// The host can inspect or drive the game as soon as the entry module initializes.
window.__omGame = {
  getState: game.getState,
  getStats() {
    const s = game.data;
    return { score: s.score, level: s.level + 1, tick, kills: s.kills, armor: s.armor,
      energy: Math.floor(s.energy), wave: s.wave + 1, combo: s.combo, elapsed: s.time };
  },
  sendAction: game.sendAction,
  runSelfTests,
};

const $ = id => document.getElementById(id);
const root = $('game');
const canvas = $('arena');
const select = $('stage');
const overlay = $('overlay');
const ultimate = $('ultimate');
const sound = $('sound');
const render = createRenderer(canvas);
const audio = createAudio();
const order = index => String(index + 1).padStart(2, '0');

stages.forEach((stage, index) => select.add(new Option(`${order(index)} / ${stage.name}`, index + 1)));
const choose = () => { $('brief').textContent = stages[select.selectedIndex].brief; };
select.addEventListener('change', choose);
choose();

const armorCells = Array.from({ length: rules.armor }, () => $('armor').appendChild(document.createElement('i')));
const hud = {
  sector: $('sector'), mission: $('mission-name'), score: $('score'), wave: $('wave'),
  fill: $('wave-fill'), charge: $('charge'), chargeText: $('charge-text'),
};
const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
let resultAction = 'restart';
let lastPhase = '';
let lastLevel = -1;
let lastHud = '';
let pointer = null;
const keys = new Set();

function sync(phase) {
  const s = game.data;
  if (lastPhase !== phase) {
    const previous = lastPhase;
    lastPhase = phase;
    root.dataset.phase = phase;
    $('hud').hidden = phase === 'ready';
    $('combat-controls').hidden = phase !== 'playing';
    overlay.hidden = phase === 'ready' || phase === 'playing';
    if (phase !== 'playing') {
      keys.clear();
      if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
      pointer = null;
    }
    if (!overlay.hidden) {
      const final = s.level === stages.length - 1;
      const paused = phase === 'paused';
      const won = phase === 'win';
      resultAction = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
      $('outcome-tag').textContent = `MISSION ${order(s.level)} / ${stages[s.level].name.toUpperCase()}`;
      $('outcome').textContent = paused ? 'Mission paused' : won ? (final ? 'City secured' : 'Mission clear') : 'Squad down';
      $('recap').textContent = paused ? 'Your squad is holding position.' :
        `${s.score.toLocaleString()} score · ${s.kills} robots defeated · Best streak ${s.bestCombo}`;
      $('primary-result').textContent = { resume: 'Resume', next_level: 'Next mission', restart: 'Replay mission' }[resultAction];
      $('retry').hidden = resultAction === 'restart';
      $('outcome').focus({ preventScroll: true });
    } else if (phase === 'ready' && previous) {
      select.value = s.level + 1;
      choose();
      $('play').focus({ preventScroll: true });
    } else if (phase === 'playing') {
      // Clear focus from a hidden menu button so Space can trigger the ultimate.
      document.activeElement?.blur();
    }
  }
  if (phase === 'ready') return;
  const stage = stages[s.level];
  if (lastLevel !== s.level) {
    lastLevel = s.level;
    hud.sector.textContent = `MISSION ${order(s.level)}`;
    hud.mission.textContent = stage.name;
  }
  const energy = Math.floor(s.energy);
  const ready = energy >= 100 && s.shield <= 0;
  const status = s.shield > 0 ? 'SHIELD ACTIVE' : ready ? 'READY · SPACE' : `CHARGING ${energy}%`;
  const snapshot = [s.level, s.score, s.wave, s.cleared, status, energy, s.armor].join('/');
  if (snapshot === lastHud) return;
  lastHud = snapshot;
  setText(hud.score, s.score.toLocaleString());
  setText(hud.wave, `WAVE ${s.wave + 1}/${stage.waves.length}`);
  hud.fill.style.transform = `scaleX(${(s.wave + getWaveFraction(s)) / stage.waves.length})`;
  setText(hud.chargeText, status);
  hud.charge.style.transform = `scaleX(${energy / 100})`;
  ultimate.disabled = !ready;
  armorCells.forEach((cell, index) => cell.classList.toggle('empty', index >= s.armor));
  $('armor').setAttribute('aria-label', `${s.armor} of ${rules.armor} armor`);
  $('armor').setAttribute('role', 'img');
}

function act(action) {
  audio.unlock();
  const accepted = game.sendAction(action);
  if (accepted) sync(game.getState().phase);
  return accepted;
}

$('play').onclick = () => act({ type: 'start', level: Number(select.value) });
$('pause').onclick = () => act('pause');
ultimate.onclick = () => act('ultimate');
$('primary-result').onclick = () => act(resultAction);
$('retry').onclick = () => act('restart');
$('menu').onclick = () => act('menu');
sound.onclick = () => {
  audio.unlock();
  const muted = audio.toggle();
  sound.textContent = muted ? 'SFX OFF' : 'SFX ON';
  sound.setAttribute('aria-pressed', String(muted));
};

let offsetX = 0;
let offsetY = 0;
function arenaPoint(event) {
  const r = canvas.getBoundingClientRect();
  return { x: (event.clientX - r.left) / r.width * WIDTH, z: (event.clientY - r.top) / r.height * HEIGHT };
}
canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || game.getState().phase !== 'playing') return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  const point = arenaPoint(event);
  // Grab the formation where it is, or touch elsewhere to steer toward that point.
  const p = game.data.player;
  const grabbed = Math.hypot(p.x - point.x, p.y - point.z) < 88;
  offsetX = grabbed ? p.x - point.x : 0;
  offsetY = grabbed ? p.y - point.z : 0;
  game.sendAction({ type: 'move', x: point.x + offsetX, z: point.z + offsetY });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const point = arenaPoint(event);
  game.sendAction({ type: 'move', x: point.x + offsetX, z: point.z + offsetY });
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (pointer === event.pointerId) pointer = null; });
}

const directions = new Map([
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]], ['ArrowDown', [0, 1]], ['KeyS', [0, 1]],
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]], ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
]);
window.addEventListener('keydown', event => {
  const phase = game.getState().phase;
  if (event.code === 'Escape' && !event.repeat) {
    if (phase === 'playing') act('pause');
    else if (phase === 'paused') act('resume');
  }
  if (phase !== 'playing') return;
  if (directions.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  } else if (event.code === 'Space' && event.target.tagName !== 'BUTTON') {
    event.preventDefault();
    if (!event.repeat) act('ultimate');
  }
});
window.addEventListener('keyup', event => {
  if (!keys.delete(event.code) || keys.size || pointer !== null) return;
  const p = game.data.player;
  game.sendAction({ type: 'move', x: p.x, z: p.y });
});
window.addEventListener('blur', () => {
  keys.clear();
  if (game.sendAction('pause')) sync('paused');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.sendAction('pause')) sync('paused');
});

function steer() {
  if (pointer !== null || !keys.size) return;
  let x = 0;
  let z = 0;
  for (const code of keys) {
    const [dx, dz] = directions.get(code);
    x += dx;
    z += dz;
  }
  const p = game.data.player;
  const length = Math.hypot(x, z) || 1;
  game.sendAction({ type: 'move', x: p.x + x / length * 45, z: p.y + z / length * 45 });
}

let previousTime;
function frame(now) {
  const dt = Math.max(0, Math.min(.032, (now - (previousTime ?? now)) / 1000));
  previousTime = now;
  if (game.getState().phase === 'playing' && dt > 0) {
    steer();
    game.step(dt);
    tick++;
  }
  const state = game.data;
  const phase = game.getState().phase;
  const events = state.effects.splice(0);
  events.forEach(event => audio.play(event.type));
  sync(phase);
  render(state, phase, dt, events);
  requestAnimationFrame(frame);
}

sync('ready');
requestAnimationFrame(frame);
bootstrapGameSdk('big-hero-squad');
