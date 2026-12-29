import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, LEVELS, STORAGE_SLOT } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BattleAudio } from './audio.js';

const find = (id) => document.getElementById(id);
const shell = find('game');
const canvas = find('field');
const title = find('title');
const hud = find('hud');
const modal = find('intermission');
const stageSelect = find('stage');
const primary = find('continue');
const menu = find('menu');
const armor = find('armor');
const sound = find('sound');
const settings = readSettings();
const game = new Game(Number.isInteger(settings.level) && LEVELS[settings.level] ? settings.level : 0);
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));
const audio = new BattleAudio(settings.muted === true);
const keys = new Set();
let joystick = null;
let previousRender = '';
let previousPhase = '';
let modalAction = 'resume';

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function readSettings() {
  try {
    return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
  } catch {
    return {};
  }
}

function saveSettings() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ level: game.level, muted: audio.muted }));
  } catch {
    // The template also runs in embeds where storage is unavailable.
  }
}

function sendAction(action) {
  if (typeof action !== 'string' && (!action || typeof action !== 'object')) return false;
  const type = typeof action === 'string' ? action : action.type ?? action.action;
  const data = typeof action === 'object' ? { ...action, ...action.payload } : {};
  if (type === 'mute') {
    audio.muted = typeof data.muted === 'boolean' ? data.muted : !audio.muted;
    audio.unlock();
    saveSettings();
    display();
    return true;
  }
  const phase = game.phase;
  if (!game.command(type, data)) return false;
  if (['start', 'restart', 'next_level', 'menu', 'select_level'].includes(type)) {
    renderer.reset();
    saveSettings();
  }
  if (phase !== game.phase || type === 'restart') releaseInput();
  display();
  return true;
}

const pad = (value, digits = 2) => String(value).padStart(digits, '0');

function display() {
  const { phase, level, sector } = game;
  const stats = game.stats();
  const view = [phase, level, stats.score, stats.health, stats.combo, stats.wave, stats.cannons, Number(audio.muted)].join();
  if (view === previousRender) return;
  previousRender = view;
  shell.dataset.phase = phase;
  shell.style.setProperty('--accent', sector.accent);
  title.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  modal.hidden = phase === 'ready' || phase === 'playing';
  hud.inert = !modal.hidden;
  stageSelect.value = String(level);
  find('stage-index').textContent = `${pad(level + 1)} / ${pad(LEVELS.length)}`;
  find('stage-brief').textContent = sector.brief;
  find('sector-label').textContent = `Sector ${pad(level + 1)} / ${sector.name}`;
  find('score').textContent = pad(stats.score, 6);
  find('combo').textContent = stats.combo > 1 ? `×${stats.combo} COMBO` : '';
  find('wave-label').textContent = `WAVE ${stats.wave}/${stats.waves} · ${stats.cannons === 2 ? 'TWIN' : 'SINGLE'} CANNON`;
  armor.setAttribute('aria-valuemax', stats.maxHealth);
  armor.setAttribute('aria-valuenow', stats.health);
  for (let i = 0; i < armor.children.length; i++) armor.children[i].classList.toggle('empty', i >= stats.health);
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Enable audio' : 'Mute audio');

  if (!modal.hidden) {
    find('result-sector').textContent = `Sector ${pad(level + 1)} / ${sector.name}`;
    const final = level === LEVELS.length - 1;
    const outcome = phase === 'paused'
      ? ['Holding position', 'Resume when you’re ready.', 'Resume', 'resume']
      : phase === 'loss'
        ? ['Armor down', `${stats.kills} targets destroyed · ${stats.score.toLocaleString()} points`, 'Retry sector', 'restart']
        : [final ? 'Campaign cleared' : 'Sector secured',
          `${stats.kills} targets destroyed · ${stats.score.toLocaleString()} points`,
          final ? 'Replay sector' : 'Next sector', final ? 'restart' : 'next_level'];
    const [heading, detail, label, action] = outcome;
    find('result-title').textContent = heading;
    find('result-detail').textContent = detail;
    primary.textContent = label;
    modalAction = action;
  }
  if (previousPhase && previousPhase !== phase) {
    if (!modal.hidden) primary.focus({ preventScroll: true });
    else if (phase === 'ready') find('play').focus({ preventScroll: true });
    else if (modal.contains(document.activeElement) || title.contains(document.activeElement)) {
      find('pause').focus({ preventScroll: true });
    }
  }
  previousPhase = phase;
}

LEVELS.forEach(({ name }, i) => stageSelect.add(new Option(`${pad(i + 1)} · ${name}`, String(i))));
for (let i = 0; i < game.player.maxHp; i++) armor.append(document.createElement('i'));

function activate(action) {
  audio.unlock();
  sendAction(action);
}

stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
find('play').addEventListener('click', () => activate('start'));
find('pause').addEventListener('click', () => activate('pause'));
primary.addEventListener('click', () => activate(modalAction));
menu.addEventListener('click', () => activate('menu'));
sound.addEventListener('click', () => sendAction('mute'));

function pointerPosition(event) {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) * FIELD.width / box.width, y: (event.clientY - box.top) * FIELD.height / box.height };
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || joystick || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  joystick = { ...pointerPosition(event), pointer: event.pointerId, dx: 0, dy: 0 };
});
canvas.addEventListener('pointermove', (event) => {
  if (joystick?.pointer !== event.pointerId) return;
  const point = pointerPosition(event);
  const dx = point.x - joystick.x;
  const dy = point.y - joystick.y;
  const length = Math.hypot(dx, dy);
  const scale = length > 5 ? Math.min(1, (length - 5) / 37) / length : 0;
  joystick.dx = dx * scale;
  joystick.dy = dy * scale;
  game.command('move', { x: joystick.dx, y: joystick.dy });
});

function finishPointer(event) {
  if (joystick?.pointer !== event.pointerId) return;
  joystick = null;
  readKeys();
}

for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, finishPointer);
canvas.addEventListener('contextmenu', (event) => event.preventDefault());

const directions = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};

function readKeys() {
  if (joystick) return;
  let x = 0;
  let y = 0;
  for (const code of keys) {
    x += directions[code][0];
    y += directions[code][1];
  }
  game.command('move', { x, y });
}

function releaseInput() {
  const pointer = joystick?.pointer;
  joystick = null;
  if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  keys.clear();
  game.command('stop');
}

window.addEventListener('keydown', (event) => {
  if (event.code === 'Tab' && !modal.hidden) {
    event.preventDefault();
    (document.activeElement === primary ? menu : primary).focus();
  }
  if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) {
    if (game.phase === 'playing') activate('pause');
    else if (game.phase === 'paused') activate('resume');
  }
  if (event.code in directions && game.phase === 'playing') {
    event.preventDefault();
    keys.add(event.code);
    readKeys();
  }
});
window.addEventListener('keyup', (event) => {
  if (keys.delete(event.code)) readKeys();
});
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.033, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const phase = game.phase;
  if (phase === 'playing') game.step(dt);
  if (phase === 'playing' && game.phase !== 'playing') releaseInput();
  const events = game.drainEvents();
  for (const { type, twin } of events) audio.play(type, twin);
  renderer.effects(game, dt, events);
  renderer.draw(game, joystick);
  display();
  requestAnimationFrame(frame);
}

renderer.resize();
display();
requestAnimationFrame(frame);
bootstrapGameSdk('tank-drift-ace');
