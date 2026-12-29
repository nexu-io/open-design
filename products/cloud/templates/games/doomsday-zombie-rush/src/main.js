import { bootstrapGameSdk } from './sdk.js';
import { STAGES, SURVIVOR } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { AudioDesk } from './audio.js';

const game = new Game();
const audio = new AudioDesk();
const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
const shell = ui['game-shell'];
const keys = new Set();
const movement = { x: 0, z: 0 };
const number = new Intl.NumberFormat('en-US');
const directions = new Map([
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]], ['ArrowDown', [0, 1]], ['KeyS', [0, 1]],
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]], ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
]);
const buildMessages = {
  turret: 'Turret online',
  weapon: 'Rifle upgraded',
  zone: 'Safe zone expanded · Barricade repaired',
};
let selection = 0;
let renderer;
let pointer = null;
let notice = 0;
let damageFlash = 0;
let displayedPhase;
let waveSignature = '';

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, wave: game.wave + 1, cash: game.cash,
    kills: game.kills, health: game.player.health, barricade: game.barricade,
    turrets: game.pads.filter(pad => pad.kind === 'turret' && pad.built).length,
    expanded: Number(game.expanded), upgraded: Number(game.upgraded),
  }),
  sendAction,
  runSelfTests,
};

function setSelection(level) {
  selection = Math.max(0, Math.min(STAGES.length - 1, level));
  const stage = STAGES[selection];
  ui.stage.value = selection;
  ui['stage-index'].textContent = String(selection + 1).padStart(2, '0');
  ui['stage-waves'].textContent = `${stage.waves.length} WAVES`;
  ui.briefing.textContent = stage.briefing;
}

function resetInput() {
  if (pointer && ui.field.hasPointerCapture(pointer.id)) ui.field.releasePointerCapture(pointer.id);
  pointer = null;
  keys.clear();
  movement.x = 0;
  movement.z = 0;
  ui.joystick.hidden = true;
}

function message(copy, duration = 2.5) {
  ui.callout.textContent = copy;
  ui.callout.hidden = false;
  notice = duration;
}

function start(level) {
  audio.unlock();
  resetInput();
  game.reset(level);
  renderer?.reset();
  setSelection(game.level);
  damageFlash = 0;
  message('Drag to move · Stand on a pad to build', 3.9);
  game.emit('start');
}

function sendAction(action) {
  const data = typeof action === 'object' && action ? action : {};
  const type = typeof action === 'string' ? action : data.type ?? data.action;
  switch (type) {
    case 'start':
      start(Number.isInteger(data.level) ? data.level - 1 : selection);
      break;
    case 'restart':
      start(game.phase === 'ready' ? selection : game.level);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      resetInput();
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.level >= STAGES.length - 1) return false;
      start(game.level + 1);
      break;
    case 'select_stage':
      if (game.phase !== 'ready' || !Number.isInteger(data.level) || data.level < 1 || data.level > STAGES.length) return false;
      setSelection(data.level - 1);
      game.reset(selection, 'ready');
      break;
    case 'title':
      resetInput();
      game.reset(selection, 'ready');
      renderer?.reset();
      damageFlash = 0;
      break;
    case 'move':
      if (game.phase !== 'playing' || !Number.isFinite(data.x) || !Number.isFinite(data.z)) return false;
      setMove(data.x, data.z);
      break;
    case 'stop':
      setMove(0, 0);
      break;
    case 'dash':
      if (game.phase !== 'playing') return false;
      game.dash();
      break;
    default:
      return false;
  }
  displayPhase();
  updateHud(0);
  return true;
}

function setMove(x, z) {
  const length = Math.max(1, Math.hypot(x, z));
  movement.x = x / length;
  movement.z = z / length;
}

function displayPhase() {
  if (displayedPhase === game.phase) return;
  const previous = displayedPhase;
  displayedPhase = game.phase;
  shell.dataset.phase = game.phase;
  ui['title-screen'].hidden = game.phase !== 'ready';
  ui.hud.hidden = game.phase === 'ready';
  ui.hud.inert = game.phase !== 'playing';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  ui.overlay.hidden = game.phase === 'ready' || playing;
  if (ui.overlay.hidden) {
    if (previous === 'paused') ui.pause.focus({ preventScroll: true });
    if (game.phase === 'ready' && previous) ui.stage.focus({ preventScroll: true });
    return;
  }
  resetInput();
  ui['overlay-kicker'].textContent = game.stage.name.toUpperCase();
  ui['overlay-title'].textContent = paused ? 'Game paused' : won ? 'Sector secured' : 'Defense overrun';
  ui['overlay-detail'].textContent = paused ? 'Drag to move, or use WASD. Press Space to dash.'
    : won ? (game.level === STAGES.length - 1 ? 'You held the highway through the final assault.' : 'The barricade held. The next sector is waiting.')
      : game.barricade <= 0 ? 'The horde breached the barricade.' : 'Your survivor was overwhelmed.';
  ui['debrief-score'].hidden = paused;
  ui['final-score'].textContent = number.format(game.score);
  ui['final-kills'].textContent = number.format(game.kills);
  ui['overlay-action'].textContent = paused ? 'Resume' : won && game.level < STAGES.length - 1 ? 'Next stage' : 'Play again';
  ui['overlay-action'].focus({ preventScroll: true });
}

function updateHud(dt) {
  if (game.phase === 'ready') return;
  const signature = `${game.level}-${game.wave}-${game.cursor}`;
  if (waveSignature !== signature) {
    waveSignature = signature;
    ui.sector.textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} · ${game.stage.name.toUpperCase()}`;
    ui['wave-title'].textContent = `Wave ${game.wave + 1} / ${game.stage.waves.length}`;
    ui['wave-track'].replaceChildren(...game.stage.waves.map((_, i) => {
      const bar = document.createElement('span');
      bar.classList.toggle('active', i <= game.wave);
      return bar;
    }));
  }
  const integrity = game.barricade / SURVIVOR.barricade;
  const health = game.player.health / SURVIVOR.health;
  ui['integrity-text'].textContent = `${Math.ceil(integrity * 100)}%`;
  ui['health-text'].textContent = `${Math.ceil(health * 100)}%`;
  ui.integrity.style.transform = `scaleX(${integrity})`;
  ui.health.style.transform = `scaleX(${health})`;
  ui.cash.textContent = `$${number.format(game.cash)}`;
  ui.score.textContent = number.format(game.score);
  ui.combo.hidden = game.combo < 3 || game.phase !== 'playing';
  if (!ui.combo.hidden) ui.combo.textContent = `×${game.combo} COMBO`;
  ui.dash.disabled = game.dashClock > 0;
  ui.dash.textContent = game.dashClock > 0 ? `${Math.ceil(game.dashClock)}s` : 'Dash';
  if (notice > 0) notice -= dt;
  if (notice <= 0) ui.callout.hidden = true;
  damageFlash = Math.max(0, damageFlash - dt * 1.65);
  ui['damage-flash'].style.opacity = damageFlash;
}

for (const [i, stage] of STAGES.entries()) {
  ui.stage.add(new Option(`${stage.name}`, i));
}
setSelection(0);
displayPhase();
ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stage.value) + 1 }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.dash.addEventListener('click', () => sendAction('dash'));
ui.stages.addEventListener('click', () => sendAction('title'));
ui['overlay-action'].addEventListener('click', () => {
  sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'win' && game.level < STAGES.length - 1 ? 'next_level' : 'restart');
});
for (const button of [ui['audio-title'], ui['audio-pause']]) {
  button.addEventListener('click', () => {
    audio.toggle();
    for (const control of [ui['audio-title'], ui['audio-pause']]) {
      control.textContent = audio.muted ? 'Sound off' : 'Sound on';
      control.setAttribute('aria-pressed', String(!audio.muted));
    }
  });
}

ui.field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  const rect = ui.field.getBoundingClientRect();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  ui.field.setPointerCapture(event.pointerId);
  ui.joystick.style.left = `${event.clientX - rect.left}px`;
  ui.joystick.style.top = `${event.clientY - rect.top}px`;
  ui.stick.style.transform = 'none';
  ui.joystick.hidden = false;
});
ui.field.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id) return;
  setMove((event.clientX - pointer.x) / 37, (event.clientY - pointer.y) / 37);
  ui.stick.style.transform = `translate(${movement.x * 31}px,${movement.z * 31}px)`;
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.field.addEventListener(name, event => {
    if (event.pointerId !== pointer?.id) return;
    pointer = null;
    setMove(0, 0);
    ui.joystick.hidden = true;
  });
}
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  if (directions.has(event.code) || event.code === 'Space') event.preventDefault();
  if (event.code === 'Space' && !event.repeat) sendAction('dash');
  if (directions.has(event.code)) keys.add(event.code);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function currentInput() {
  if (!keys.size) return movement;
  let x = 0;
  let z = 0;
  for (const code of keys) {
    const [dx, dz] = directions.get(code);
    x += dx;
    z += dz;
  }
  return { x: Math.sign(x), z: Math.sign(z) };
}

try {
  renderer = new Renderer(ui.field, ui['world-labels'], game);
} catch (error) {
  console.error(error);
  ui.fatal.hidden = false;
  ui.play.disabled = true;
}

let previousTime;
function frame(time) {
  const dt = Math.min(.05, Math.max(0, (time - (previousTime ?? time)) / 1000));
  previousTime = time;
  if (game.phase === 'playing') game.step(dt, currentInput());
  for (const event of game.events.splice(0)) {
    renderer?.effect(event);
    audio.play(event.type, event);
    if (event.type === 'build') message(buildMessages[event.kind]);
    if (event.type === 'wave') message(`Wave ${game.wave + 1} incoming`);
    if (event.type === 'hurt' || event.type === 'breach') damageFlash = .43;
  }
  displayPhase();
  updateHud(game.phase === 'paused' ? 0 : dt);
  renderer?.draw(game, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('doomsday-zombie-rush');
