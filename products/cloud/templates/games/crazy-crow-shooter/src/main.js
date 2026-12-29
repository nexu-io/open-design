import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { OrchardAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('field');
const stage = byId('stage');
const overlay = byId('overlay');
const primary = byId('continue');
const sound = byId('sound');
const reload = byId('reload');
const render = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = new OrchardAudio();
const game = new Game((name, data) => {
  render.event(name, data);
  audio.play(name, data);
});
const hud = Object.fromEntries([
  'score', 'wave', 'stage-name', 'orchard', 'banner', 'combo', 'ammo', 'reload-label'
].map(id => [id, byId(id)]));
const directionKeys = new Map([
  ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]
]);
const directions = new Set();
let keyboardAim = false;
let lastPhase = '';
let lastAmmo = -1;

for (const [index, level] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = String(index + 1).padStart(2, '0') + ' / ' + level.name;
  stage.append(option);
}
for (let i = 0; i < RULES.magazine; i++) hud.ammo.append(document.createElement('i'));
reload.style.setProperty('--sweet-start', RULES.sweetStart * 100 + '%');
reload.style.setProperty('--sweet-width', (RULES.sweetEnd - RULES.sweetStart) * 100 + '%');

function setText(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function setSound() {
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', label);
  sound.title = label;
}

function displayPhase() {
  if (lastPhase === game.phase) return;
  const previous = lastPhase;
  lastPhase = game.phase;
  root.dataset.phase = game.phase;
  overlay.hidden = game.phase === 'title' || game.phase === 'playing';
  if (overlay.hidden) {
    if (game.phase === 'title') {
      stage.value = String(game.level);
      if (previous) byId('play').focus();
    } else {
      canvas.focus();
    }
    return;
  }
  const paused = game.phase === 'paused';
  const victory = game.phase === 'victory';
  const final = game.level === LEVELS.length - 1;
  setText(byId('result-kicker'), 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + game.stage.name.toUpperCase());
  setText(byId('result-title'), paused ? 'Taking a breather' : victory ? (final ? 'Orchard saved!' : 'Stage clear!') : 'Out of apples!');
  setText(byId('result-copy'), paused ? 'Pick up right where you left off.' : victory ?
    (final ? 'You held off the final flock.' : 'The next flock is on its way.') : 'Too many crows slipped past.');
  setText(primary, paused ? 'Resume' : victory && !final ? 'Next stage' : 'Play again');
  primary.dataset.action = paused ? 'resume' : victory && !final ? 'next_level' : 'restart';
  byId('retry').hidden = !paused && (!victory || final);
  const report = byId('report');
  report.hidden = paused;
  if (!paused) {
    const accuracy = game.shots ? Math.round(game.hits / game.shots * 100) : 0;
    report.replaceChildren();
    for (const [label, value] of [['SCORE', game.score], ['ACCURACY', accuracy + '%'], ['BEST STREAK', game.bestCombo]]) {
      const metric = document.createElement('div');
      const title = document.createElement('span');
      const amount = document.createElement('strong');
      title.textContent = label;
      amount.textContent = value;
      metric.append(title, amount);
      report.append(metric);
    }
  }
  primary.focus();
}

function displayHud() {
  if (game.phase !== 'playing') return;
  setText(hud.score, String(game.score).padStart(6, '0'));
  setText(hud.wave, 'WAVE ' + (game.wave + 1) + '/' + game.stage.waves.length);
  setText(hud['stage-name'], game.stage.name);
  setText(hud.orchard, Math.max(0, game.stage.escapes - game.escapes) + '/' + game.stage.escapes);
  setText(hud.banner, game.banner > 0 ? 'WAVE ' + (game.wave + 1) : '');
  hud.combo.hidden = game.combo < 2;
  if (!hud.combo.hidden) setText(hud.combo, '×' + game.multiplier + ' COMBO · ' + game.combo + ' HITS');
  if (lastAmmo !== game.ammo) {
    lastAmmo = game.ammo;
    hud.ammo.setAttribute('aria-label', 'Ammo ' + game.ammo + ' of ' + RULES.magazine);
    [...hud.ammo.children].forEach((bullet, index) => bullet.classList.toggle('empty', index >= game.ammo));
  }
  const reloading = game.reloadTime > 0;
  reload.classList.toggle('reloading', reloading);
  reload.classList.toggle('sweet', game.canCleanReload);
  reload.classList.toggle('empty', !reloading && game.ammo === 0);
  if (reloading) reload.style.setProperty('--reload-position', game.reloadProgress * 100 + '%');
  setText(hud['reload-label'], reloading ? (game.canCleanReload ? 'Tap now!' : 'Reloading') : 'Reload');
}

function sendAction(action, payload = {}) {
  if (typeof action === 'object' && action !== null) {
    payload = action;
    action = action.type ?? action.action ?? action.name;
  }
  if (action === 'start' && payload.level === undefined) payload = { ...payload, level: Number(stage.value) };
  const accepted = game.action(action, payload);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'menu'].includes(action)) {
    render.clear();
    directions.clear();
    keyboardAim = false;
    stage.value = String(game.level);
  }
  displayPhase();
  displayHud();
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests
};

byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  setSound();
});
byId('pause').addEventListener('click', () => sendAction('pause'));
reload.addEventListener('click', () => sendAction('reload'));
primary.addEventListener('click', () => sendAction(primary.dataset.action));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('menu').addEventListener('click', () => sendAction('menu'));

function pointerCoordinates(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height
  };
}
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  keyboardAim = false;
  sendAction('shoot', pointerCoordinates(event));
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || game.phase !== 'playing') return;
  keyboardAim = false;
  sendAction('aim', pointerCoordinates(event));
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  if (directionKeys.has(event.code)) {
    event.preventDefault();
    keyboardAim = true;
    directions.add(event.code);
  } else if (!event.repeat && (event.code === 'KeyR' || event.code === 'Space' && !event.target.closest?.('button'))) {
    event.preventDefault();
    audio.unlock();
    if (event.code === 'KeyR') {
      sendAction('reload');
    } else {
      keyboardAim = true;
      sendAction('shoot');
    }
  }
});
window.addEventListener('keyup', event => directions.delete(event.code));
window.addEventListener('blur', () => directions.clear());
document.addEventListener('visibilitychange', () => {
  previousFrame = 0;
  directions.clear();
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', () => render.resize());

let previousFrame = 0;
let animationTime = 0;
function frame(now) {
  const dt = previousFrame ? Math.min((now - previousFrame) / 1000, RULES.maxStep) : 0;
  previousFrame = now;
  if (game.phase !== 'paused') animationTime += dt;
  if (game.phase === 'playing') {
    if (directions.size) {
      let x = 0;
      let y = 0;
      for (const direction of directions) {
        const [dx, dy] = directionKeys.get(direction);
        x += dx;
        y += dy;
      }
      const distance = Math.hypot(x, y) || 1;
      game.setAim(game.aim.x + x / distance * dt * 330, game.aim.y + y / distance * dt * 330);
    }
    game.step(dt);
  }
  displayPhase();
  displayHud();
  render.draw(game, animationTime, dt, keyboardAim);
  requestAnimationFrame(frame);
}

setSound();
displayPhase();
render.draw(game, 0, 0, false);
requestAnimationFrame(frame);
bootstrapGameSdk('crazy-crow-shooter');
