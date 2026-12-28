import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { COLORS, HEIGHT, STAGES, WIDTH, XP_TARGET } from './config.js';
import { IslandGame, runSelfTests } from './game.js';
import { IslandRenderer } from './renderer.js';
import { IslandAudio } from './audio.js';

const $ = id => document.getElementById(id);
const root = $('island');
const canvas = $('field');
const renderer = new IslandRenderer(canvas);
const audio = new IslandAudio();
const stageSelect = $('stage');
const overlay = $('overlay');
const title = $('title');
const hud = $('hud');
const cards = $('cards');
const pulse = $('pulse');
const sound = $('sound');
const format = new Intl.NumberFormat('en');
const STORAGE_SLOT = 'island-raider-horde.records.v2';
const paths = {
  sound: 'M3 9v6h4l5 4V5L7 9z M16 9a4 4 0 0 1 0 6 M19 6a8 8 0 0 1 0 12',
  mute: 'M3 9v6h4l5 4V5L7 9z M16 10l5 5m0-5-5 5',
  pause: 'M8 5v14 M16 5v14',
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  bolt: 'M13 2L4 14h7l-1 8 10-12h-7z',
  spread: 'M4 12h16 M13 9l7-5 M13 15l7 5',
  impact: 'M12 2v5m0 10v5M2 12h5m10 0h5 M5 5l3 3m8 8 3 3m0-14-3 3m-8 8-3 3',
  arrow: 'M3 12h17m-5-5 5 5-5 5 M6 8l4 4-4 4',
  wind: 'M3 8h12a3 3 0 1 0-3-3 M3 12h15a3 3 0 1 1-3 3 M3 16h7',
  magnet: 'M4 4h5v8a3 3 0 0 0 6 0V4h5v8a8 8 0 0 1-16 0z M4 8h5m6 0h5',
  cross: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z'
};
const icon = id => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[id] + '"></path></svg>';
const coords = { x: 52, z: 628, dx: 0, dz: 0, active: false };
const remote = { x: 0, z: 0 };
const pressed = new Set();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', upgrade: 'paused', victory: 'win', gameover: 'loss' };

let pointer = null;
let callout = 0;
let lastView = '';
let lastChoices = null;
let nextPaint = 0;
let records = {};
try {
  const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (stored && typeof stored === 'object') records = stored;
} catch {
  // Private browsing or an embedded host may disable storage.
}

const game = new IslandGame(Math.random, (type, data) => {
  renderer.event(type, data);
  audio.play(type);
  if (type === 'wave') {
    callout = 2.4;
    $('callout-wave').textContent = 'WAVE ' + data.wave;
    $('callout-name').textContent = data.name;
  }
  if (type === 'victory' || type === 'loss') recordRun();
});

function recordRun() {
  if (game.kills === 0 || game.score <= (records[game.stage] || 0)) return;
  records[game.stage] = game.score;
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records));
  } catch {
    // The current session still keeps the record.
  }
}

function text(id, value) {
  const target = $(id);
  const content = String(value);
  if (target.textContent !== content) target.textContent = content;
}

function setSound() {
  const muted = audio.muted;
  sound.innerHTML = icon(muted ? 'mute' : 'sound');
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  sound.setAttribute('aria-pressed', String(muted));
}

function selectStage(index) {
  if (game.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
  game.stage = index;
  const stage = STAGES[index];
  stageSelect.value = String(index);
  $('previous').disabled = index === 0;
  $('next').disabled = index === STAGES.length - 1;
  text('area', stage.area);
  text('stage-number', 'STAGE ' + String(index + 1).padStart(2, '0') + ' / ' + String(STAGES.length).padStart(2, '0'));
  text('stage-detail', stage.waves.length + ' WAVES' + (stage.captain ? ' + CAPTAIN' : ''));
  text('best', 'BEST ' + format.format(records[index] || 0));
  return true;
}

function meter(id, value, max) {
  const node = $(id);
  node.style.width = (Math.min(1, value / max) * 100).toFixed(1) + '%';
  const track = node.parentElement;
  if (track.hasAttribute('role')) {
    track.setAttribute('aria-valuemax', max);
    track.setAttribute('aria-valuenow', Math.floor(Math.min(value, max)));
  }
}

function updateHud() {
  const { player: p, stage: index } = game;
  const stage = STAGES[index];
  text('location', String(index + 1).padStart(2, '0') + ' / ' + stage.name);
  text('score', format.format(game.score));
  text('wave', 'WAVE ' + (game.wave + 1) + ' / ' + stage.waves.length);
  text('clock', game.waveTime > 0 ? '0:' + String(Math.ceil(game.waveTime)).padStart(2, '0') : game.enemies.length ? 'CLEAN UP' : 'CLEAR');
  text('health', Math.ceil(p.hp));
  text('rank', 'LV ' + p.level);
  meter('hp', p.hp, p.maxHp);
  meter('xp', p.xp, XP_TARGET(p.level));
  const captain = game.enemies.find(e => e.kind === 'boss');
  $('boss').hidden = !captain;
  if (captain) {
    text('boss-name', captain.name);
    meter('boss-hp', captain.hp, captain.maxHp);
  }
  $('combo').hidden = game.combo < 3;
  if (game.combo >= 3) text('combo', game.combo + '× COMBO');
  $('callout').hidden = callout <= 0;
  $('steer-hint').hidden = game.elapsed >= 4 || coords.active;
  const ready = p.charge >= 100;
  pulse.dataset.ready = String(ready);
  pulse.disabled = !ready || game.phase !== 'playing';
  text('charge', ready ? 'READY' : Math.floor(p.charge) + '%');
}

function perkCards() {
  cards.replaceChildren(...game.choices.map((perk, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'perk';
    button.dataset.action = 'choose_perk';
    button.dataset.index = index;
    button.style.setProperty('--perk', COLORS[perk.color]);
    button.innerHTML = '<span class="perk-symbol">' + icon(perk.symbol) + '</span><span><strong>' + perk.name +
      '</strong><small>' + perk.detail + '</small></span><b>' + (index + 1) + '</b>';
    return button;
  }));
}

function updateView() {
  const phase = game.phase;
  if (phase === lastView && (phase !== 'upgrade' || lastChoices === game.choices)) return;
  lastView = phase;
  lastChoices = game.choices;
  root.dataset.phase = phase;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  $('pause').hidden = phase !== 'playing';
  overlay.hidden = phase === 'title' || phase === 'playing';
  root.querySelector('.utility').inert = !overlay.hidden;
  hud.inert = !overlay.hidden;
  if (phase === 'title') {
    selectStage(game.stage);
    title.querySelector('.play').focus({ preventScroll: true });
    return;
  }
  updateHud();
  if (overlay.hidden) return;

  const isUpgrade = phase === 'upgrade';
  const cleared = phase === 'victory';
  const paused = phase === 'paused';
  const finished = cleared && game.stage === STAGES.length - 1;
  const result = cleared || phase === 'gameover';
  const proceed = $('proceed');
  cards.hidden = !isUpgrade;
  $('results').hidden = !result;
  proceed.hidden = isUpgrade;
  $('back').hidden = isUpgrade;

  text('dialog-kicker', isUpgrade ? 'LEVEL ' + game.player.level : paused ? STAGES[game.stage].name : cleared ? 'MISSION COMPLETE' : 'MISSION FAILED');
  text('dialog-title', isUpgrade ? 'Choose a perk' : paused ? 'Paused' : finished ? 'Island secured' : cleared ? 'Beach secured' : 'Overrun');
  text('dialog-copy', isUpgrade ? 'Your upgrade lasts for the rest of the run.' : paused ? 'Drag or use WASD to move. Press Space for a shock pulse.' :
    cleared ? finished ? 'All nine landing zones are clear.' : 'Carry your upgrades to the next landing.' : 'The raiders took the beach. Try another loadout.');
  if (isUpgrade) perkCards();
  if (result) {
    $('results').innerHTML = '<span>SCORE<b>' + format.format(game.score) + '</b></span><span>RAIDERS<b>' +
      format.format(game.kills) + '</b></span><span>LEVEL<b>' + game.player.level + '</b></span>';
  }
  if (!isUpgrade) {
    proceed.dataset.action = paused ? 'resume' : finished ? 'title' : cleared ? 'next_level' : 'restart';
    proceed.textContent = paused ? 'Resume' : finished ? 'Back to stages' : cleared ? 'Next stage' : 'Try again';
    $('back').hidden = finished;
  }
  $('dialog-title').focus({ preventScroll: true });
}

function stopPointer() {
  const id = pointer;
  pointer = null;
  Object.assign(coords, { x: 52, z: 628, dx: 0, dz: 0, active: false });
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function resetControls() {
  stopPointer();
  pressed.clear();
  remote.x = remote.z = 0;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const body = data.payload && typeof data.payload === 'object' ? data.payload : data;
  const type = data.type ?? data.action;
  let accepted;
  switch (type) {
    case 'select_stage': return selectStage(body.stage ?? body.index);
    case 'start':
    case 'restart':
      if (type === 'start' && game.phase !== 'title') return false;
      if (type === 'restart' && game.phase === 'title') return false;
      accepted = game.start(body.stage ?? game.stage);
      if (accepted) renderer.reset();
      break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level':
      accepted = game.next();
      if (accepted) renderer.reset();
      break;
    case 'title':
      recordRun();
      game.title();
      renderer.reset();
      accepted = true;
      break;
    case 'move':
    case 'joystick':
      if (game.phase !== 'playing' || !Number.isFinite(body.x) || !Number.isFinite(body.z ?? body.y)) return false;
      remote.x = Math.max(-1, Math.min(1, body.x));
      remote.z = Math.max(-1, Math.min(1, body.z ?? body.y));
      return true;
    case 'stop':
      remote.x = remote.z = 0;
      stopPointer();
      return true;
    case 'pulse': return game.pulse();
    case 'choose_perk': accepted = Number.isInteger(body.index) && game.choose(body.index); break;
    default: return false;
  }
  if (accepted) {
    resetControls();
    updateView();
  }
  return Boolean(accepted);
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player?.x ?? 0, z: game.player?.z ?? 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests
};

function position(event) {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) * WIDTH / box.width, z: (event.clientY - box.top) * HEIGHT / box.height };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  const at = position(event);
  coords.x = Math.max(29, Math.min(WIDTH - 29, at.x));
  coords.z = Math.max(29, Math.min(HEIGHT - 29, at.z));
  coords.active = true;
  canvas.setPointerCapture(pointer);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const at = position(event);
  const x = at.x - coords.x;
  const z = at.z - coords.z;
  const length = Math.hypot(x, z);
  const radius = 39;
  const magnitude = Math.max(0, Math.min(1, (length - 3) / (radius - 3)));
  coords.dx = length ? x / length * magnitude : 0;
  coords.dz = length ? z / length * magnitude : 0;
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (event.pointerId === pointer) stopPointer(); });
}

const movement = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
window.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !overlay.hidden) {
    const focusable = [...overlay.querySelectorAll('button:not([hidden])')].filter(button => !button.closest('[hidden]'));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === $('dialog-title'))) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
    return;
  }
  if (game.phase === 'playing' && movement.includes(event.code)) {
    event.preventDefault();
    pressed.add(event.code);
    return;
  }
  if (event.repeat) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (game.phase === 'playing' && event.code === 'Space') {
    event.preventDefault();
    audio.unlock();
    sendAction('pulse');
  } else if (game.phase === 'upgrade' && /^Digit[1-3]$/.test(event.code)) {
    sendAction({ type: 'choose_perk', index: Number(event.code.at(-1)) - 1 });
  }
});
window.addEventListener('keyup', event => pressed.delete(event.code));
window.addEventListener('blur', resetControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

root.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  sendAction({ type: button.dataset.action, index: Number(button.dataset.index) });
});
sound.addEventListener('click', () => {
  audio.unlock();
  audio.toggle();
  setSound();
});
$('previous').addEventListener('click', () => selectStage(game.stage - 1));
$('next').addEventListener('click', () => selectStage(game.stage + 1));
stageSelect.addEventListener('change', () => selectStage(Number(stageSelect.value)));

stageSelect.replaceChildren(...STAGES.map((stage, i) => new Option(stage.name, String(i))));
$('pause').innerHTML = icon('pause');
$('pulse-icon').innerHTML = icon('pulse');
setSound();
selectStage(0);
updateView();

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.max(0, Math.min(.034, (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    const keyX = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) - Number(pressed.has('KeyA') || pressed.has('ArrowLeft'));
    const keyZ = Number(pressed.has('KeyS') || pressed.has('ArrowDown')) - Number(pressed.has('KeyW') || pressed.has('ArrowUp'));
    game.step(dt, { x: coords.active ? coords.dx : keyX || remote.x, z: coords.active ? coords.dz : keyZ || remote.z });
    callout -= dt;
    if (game.phase !== 'playing') resetControls();
  }
  updateView();
  if (game.player && now >= nextPaint) {
    updateHud();
    nextPaint = now + 45;
  }
  renderer.draw(game, dt, coords);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('island-raider-mow');
