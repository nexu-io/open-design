import { bootstrapGameSdk } from './sdk.js';
import { LEVELS } from './config.js';
import { createGame, step, nearby, interact, canBuild, publicState, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const find = id => document.getElementById(id);
const ui = Object.fromEntries([
  'game', 'world', 'world-labels', 'title-screen', 'stage-select', 'stage-index', 'play', 'hud',
  'biome', 'objective', 'timer', 'progress', 'hatch-total', 'score', 'amber', 'frond',
  'play-controls', 'joystick', 'stick', 'context', 'pause', 'sound', 'modal',
  'modal-kicker', 'modal-title', 'modal-body', 'modal-primary', 'modal-retry', 'modal-exit', 'render-error',
].map(id => [id, find(id)]));
const audio = createAudio();
const pressed = new Set();
const portableInput = { x: 0, z: 0 };
const joystickInput = { x: 0, z: 0 };
const directions = {
  ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0],
  KeyW: [0,-1], KeyS: [0,1], KeyA: [-1,0], KeyD: [1,0],
};
let game = createGame();
let renderer;
let pointer = null;
let muted = false;
let lastPhase;
let contextMessage = '';
let contextUntil = 0;

function getStats() {
  return {
    score: game.score, level: game.levelIndex + 1, tick: game.tick,
    amber: game.inventory.amber, frond: game.inventory.frond, combo: game.combo,
    hatched: game.plots.filter(plot => plot.status === 'open').length,
    visitors: game.plots.reduce((sum, plot) => sum + plot.visitors, 0),
    timeRemaining: Math.ceil(game.remaining), elapsed: game.elapsed,
  };
}

function clearInput() {
  if (pointer) {
    const { target, id } = pointer;
    pointer = null;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
  }
  pressed.clear();
  Object.assign(portableInput, { x: 0, z: 0 });
  Object.assign(joystickInput, { x: 0, z: 0 });
  ui.stick.style.transform = '';
}

function replaceGame(levelIndex, phase) {
  game = createGame(levelIndex, phase);
  ui['stage-select'].value = String(levelIndex);
  ui['stage-index'].textContent = String(levelIndex + 1).padStart(2, '0');
  renderer?.reset(game);
  clearInput();
  contextUntil = 0;
  contextMessage = '';
  if (phase === 'playing') {
    audio.unlock();
    audio.play('start');
  }
  lastPhase = undefined;
  updateHud();
}

function sendAction(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  const type = payload?.type ?? payload?.action;
  switch (type) {
    case 'start':
    case 'restart':
      replaceGame(game.levelIndex, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      clearInput();
      updateHud();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      updateHud();
      return true;
    case 'next_level':
      if (game.levelIndex + 1 >= LEVELS.length) return false;
      replaceGame(game.levelIndex + 1, 'playing');
      return true;
    case 'select_level': {
      const index = Number(payload.level) - 1;
      if (!Number.isInteger(index) || !LEVELS[index]) return false;
      replaceGame(index, 'title');
      return true;
    }
    case 'move': {
      if (game.phase !== 'playing') return false;
      const vector = payload.payload ?? payload;
      const x = Number(vector.x ?? 0);
      const z = Number(vector.z ?? vector.y ?? 0);
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      portableInput.x = Math.max(-1, Math.min(1, x));
      portableInput.z = Math.max(-1, Math.min(1, z));
      return true;
    }
    case 'stop':
      portableInput.x = portableInput.z = 0;
      return true;
    case 'interact':
    case 'build':
      return interact(game);
    default:
      return false;
  }
}

window.__omGame = {
  getState: () => publicState(game),
  getStats,
  sendAction,
  runSelfTests,
  start: () => sendAction('start'),
  restart: () => sendAction('restart'),
};

function updateHud() {
  const stats = getStats();
  const total = game.plots.length;
  const { phase } = game;
  if (lastPhase !== phase) {
    lastPhase = phase;
    ui.game.dataset.phase = phase;
    const title = phase === 'title';
    const playing = phase === 'playing';
    const paused = phase === 'paused';
    ui['title-screen'].hidden = !title;
    ui.hud.hidden = title;
    ui.pause.hidden = !playing;
    ui['play-controls'].hidden = !playing;
    ui.modal.hidden = title || playing;
    ui.biome.textContent = String(stats.level).padStart(2, '0') + ' / ' + LEVELS.length + ' · ' + game.level.biome;
    ui.objective.textContent = total === 1 ? 'Hatch your first dinosaur' : 'Hatch ' + total + ' dinosaurs';
    ui.progress.setAttribute('aria-valuemax', String(total));
    if (!ui.modal.hidden) {
      clearInput();
      ui['modal-kicker'].textContent = game.level.name;
      ui['modal-title'].textContent = paused ? 'Park paused' : phase === 'victory' ? 'Park open!' : 'Time’s up';
      ui['modal-body'].textContent = paused ? 'Your dinosaurs can wait.' : stats.hatched + ' of ' + total + ' hatched · ' + stats.score.toLocaleString() + ' points';
      ui['modal-primary'].textContent = paused ? 'Resume' : phase === 'gameover' ? 'Try again' : game.levelIndex < LEVELS.length - 1 ? 'Next expedition' : 'Expeditions';
      ui['modal-retry'].hidden = phase === 'gameover';
      ui['modal-title'].focus({ preventScroll: true });
    }
  }
  if (phase === 'title') return;
  ui.progress.setAttribute('aria-valuenow', String(stats.hatched));
  ui.progress.firstElementChild.style.width = stats.hatched / total * 100 + '%';
  ui['hatch-total'].textContent = stats.hatched + ' / ' + total + ' hatched';
  ui.score.textContent = stats.score.toLocaleString() + ' pts';
  const seconds = stats.timeRemaining;
  ui.timer.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  ui.timer.classList.toggle('urgent', seconds <= 15);
  ui.amber.textContent = stats.amber;
  ui.frond.textContent = stats.frond;
  if (phase !== 'playing') return;
  const { plot, node } = nearby(game);
  if (plot) {
    ui.context.textContent = canBuild(game, plot) ? 'Building ' + plot.name : 'Need ' + plot.cost.amber + ' amber · ' + plot.cost.frond + ' fronds';
  } else if (node) {
    ui.context.textContent = node.stock ? 'Gathering ' + (node.kind === 'frond' ? 'fronds' : 'amber') : 'Supplies return in ' + Math.ceil(node.cooldown) + 's';
  } else {
    ui.context.textContent = game.elapsed < contextUntil ? contextMessage : game.elapsed < 7
      ? 'Drag to move · WASD or arrow keys' : 'Gather supplies and step onto a build pad';
  }
}

LEVELS.forEach((level, index) => {
  ui['stage-select'].add(new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, String(index)));
});
ui['stage-select'].addEventListener('change', event => sendAction({ type: 'select_level', level: Number(event.target.value) + 1 }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
ui['modal-primary'].addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) replaceGame(game.levelIndex, 'title');
});
ui['modal-retry'].addEventListener('click', () => sendAction('restart'));
ui['modal-exit'].addEventListener('click', () => replaceGame(game.levelIndex, 'title'));
ui.game.addEventListener('pointerdown', event => {
  if (event.isTrusted) audio.unlock();
}, { passive: true });

function steer(event) {
  if (pointer?.id !== event.pointerId) return;
  const x = event.clientX - pointer.x;
  const z = event.clientY - pointer.y;
  const limit = Math.max(32, Math.hypot(x, z));
  joystickInput.x = x / limit;
  joystickInput.z = z / limit;
  ui.stick.style.transform = 'translate(' + joystickInput.x * 30 + 'px,' + joystickInput.z * 30 + 'px)';
}
for (const target of [ui.joystick, ui.world]) {
  target.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || pointer || event.button !== 0) return;
    event.preventDefault();
    const bounds = target.getBoundingClientRect();
    const fixed = target === ui.joystick;
    pointer = {
      id: event.pointerId, target,
      x: fixed ? bounds.left + bounds.width / 2 : event.clientX,
      y: fixed ? bounds.top + bounds.height / 2 : event.clientY,
    };
    target.setPointerCapture(event.pointerId);
    steer(event);
  });
  target.addEventListener('pointermove', steer);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    target.addEventListener(type, event => {
      if (pointer?.id !== event.pointerId) return;
      pointer = null;
      joystickInput.x = joystickInput.z = 0;
      ui.stick.style.transform = '';
    });
  }
}

window.addEventListener('keydown', event => {
  if (!event.repeat && event.code === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing') return;
  if (directions[event.code]) {
    event.preventDefault();
    pressed.add(event.code);
  }
  if (event.code === 'KeyE') sendAction('interact');
});
window.addEventListener('keyup', event => pressed.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  renderer = createRenderer(ui.world, ui['world-labels']);
  renderer.reset(game);
} catch (error) {
  ui['render-error'].hidden = false;
  ui.play.disabled = true;
  console.error(error);
}
updateHud();

let previousTime;
let hudClock = 0;
function frame(time) {
  const dt = previousTime === undefined ? 0 : Math.min(.05, Math.max(0, (time - previousTime) / 1000));
  previousTime = time;
  if (game.phase === 'playing') {
    const input = { x: joystickInput.x + portableInput.x, z: joystickInput.z + portableInput.z };
    for (const code of pressed) {
      input.x += directions[code][0];
      input.z += directions[code][1];
    }
    step(game, dt, input);
  }
  for (const event of game.events.splice(0)) {
    renderer?.burst(event);
    audio.play(event.type, game.combo);
    if (event.type === 'build' || event.type === 'hatch') {
      contextMessage = event.type === 'build' ? 'Egg incubating…' : event.text.split(' · ')[0];
      contextUntil = game.elapsed + 2.4;
    }
  }
  if (lastPhase !== game.phase && (game.phase === 'victory' || game.phase === 'gameover')) {
    audio.play(game.phase === 'victory' ? 'win' : 'loss');
  }
  hudClock += dt;
  if (hudClock >= .08 || lastPhase !== game.phase) {
    updateHud();
    hudClock = 0;
  }
  renderer?.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('dino-island-3d');
