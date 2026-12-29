import { bootstrapGameSdk } from './sdk.js';
import { ARENA, HERO, MODES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BladeAudio } from './audio.js';

const game = new Game();
const audio = new BladeAudio();
const ids = [
  'arena', 'title-screen', 'hud', 'overlay', 'stage', 'mode', 'brief', 'play', 'pause',
  'wave', 'health', 'score', 'blades', 'burst', 'outcome', 'result-stage',
  'result-detail', 'continue', 'retry', 'menu', 'sound',
];
const ui = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
const keys = new Set();
let stick = null;
let tick = 0;
let previousTime;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => ({ ...game.getStats(), tick }),
  sendAction,
  runSelfTests,
};

const renderer = new Renderer(ui.arena);
const directions = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};
const number = new Intl.NumberFormat('en');
STAGES.forEach((stage, index) => ui.stage.add(new Option(String(index + 1).padStart(2, '0') + '  ' + stage.name, index)));
Object.entries(MODES).forEach(([id, mode]) => ui.mode.add(new Option(mode.label, id)));

function write(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function updateHud() {
  write(ui.wave, game.stage.name + ' · Wave ' + (game.wave + 1) + '/' + game.stage.waves.length);
  ui.health.max = game.mode.hp;
  ui.health.value = game.player.hp;
  write(ui.score, number.format(game.score) + ' pts');
  write(ui.blades, game.blades.length + ' blades');
  ui.burst.disabled = game.charge < HERO.charge;
  write(ui.burst, ui.burst.disabled ? 'Burst ' + game.charge + '/' + HERO.charge : 'Burst');
}

function updateScreens() {
  const { phase } = game;
  const won = phase === 'victory';
  const lost = phase === 'gameover';
  ui['title-screen'].hidden = phase !== 'title';
  ui.hud.hidden = phase !== 'playing';
  ui.overlay.hidden = !won && !lost && phase !== 'paused';
  ui.stage.value = String(game.stageIndex);
  ui.mode.value = game.modeId;
  write(ui.brief, game.stage.brief);
  if (!ui.overlay.hidden) {
    const finalStage = game.stageIndex === STAGES.length - 1;
    write(ui['result-stage'], game.stage.name);
    write(ui.outcome, won ? (finalStage ? 'Siege survived' : 'Stage cleared') : lost ? 'Signal lost' : 'Paused');
    write(ui['result-detail'], number.format(game.score) + ' pts · ' + game.kills + ' defeated · ' + game.gems + ' gems');
    ui.continue.hidden = lost || (won && finalStage);
    write(ui.continue, won ? 'Next stage' : 'Resume');
    (ui.continue.hidden ? ui.retry : ui.continue).focus({ preventScroll: true });
  }
}

function clearInput() {
  const pointer = stick?.id;
  stick = null;
  if (pointer !== undefined && ui.arena.hasPointerCapture(pointer)) ui.arena.releasePointerCapture(pointer);
  keys.clear();
  game.steer(0, 0);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const accepted = game.sendAction(action);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'menu'].includes(type)) renderer.clearEffects();
  if (['start', 'restart', 'next_level', 'menu', 'pause', 'resume'].includes(type)) clearInput();
  if (!['move', 'steer', 'stop', 'burst'].includes(type)) updateScreens();
  updateHud();
  return true;
}

function clickAction(element, action) {
  element.addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}

clickAction(ui.play, 'start');
clickAction(ui.pause, 'pause');
clickAction(ui.burst, 'burst');
clickAction(ui.retry, 'restart');
clickAction(ui.menu, 'menu');
clickAction(ui.continue, () => game.phase === 'paused' ? 'resume' : 'next_level');
ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', index: Number(ui.stage.value) }));
ui.mode.addEventListener('change', () => sendAction({ type: 'select_mode', mode: ui.mode.value }));
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label;
  write(ui.sound, audio.muted ? 'Sound off' : 'Sound on');
});

function arenaPoint(event) {
  const rect = ui.arena.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * ARENA.width,
    y: (event.clientY - rect.top) / rect.height * ARENA.height,
  };
}

function steerKeyboard() {
  if (stick) return;
  let x = 0;
  let y = 0;
  for (const code of keys) {
    const [dx, dy] = directions[code];
    x += dx;
    y += dy;
  }
  game.steer(x, y);
}

ui.arena.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || stick || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  stick = { ...arenaPoint(event), id: event.pointerId, dx: 0, dy: 0 };
  ui.arena.setPointerCapture(event.pointerId);
  game.steer(0, 0);
});
ui.arena.addEventListener('pointermove', (event) => {
  if (stick?.id !== event.pointerId) return;
  const position = arenaPoint(event);
  const dx = position.x - stick.x;
  const dy = position.y - stick.y;
  const scale = Math.max(29, Math.hypot(dx, dy));
  stick.dx = dx / scale * 29;
  stick.dy = dy / scale * 29;
  game.steer(dx / scale, dy / scale);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.arena.addEventListener(type, (event) => {
    if (stick?.id !== event.pointerId) return;
    stick = null;
    steerKeyboard();
  });
}

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (game.phase !== 'playing') return;
  if (Object.hasOwn(directions, event.code)) {
    event.preventDefault();
    audio.unlock();
    keys.add(event.code);
    steerKeyboard();
  } else if (event.code === 'Space' && !event.repeat && !event.target.closest?.('button, select')) {
    event.preventDefault();
    audio.unlock();
    sendAction('burst');
  }
});
window.addEventListener('keyup', (event) => {
  if (keys.delete(event.code)) steerKeyboard();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(0.034, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase === 'playing' && dt > 0) {
    game.update(dt);
    tick++;
    updateHud();
    if (game.phase !== 'playing') {
      clearInput();
      updateScreens();
    }
  }
  const events = game.events.splice(0);
  audio.play(events);
  if (game.phase !== 'paused') renderer.effects(events, dt);
  renderer.render(game, dt, stick);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(ui.arena);
renderer.resize();
updateScreens();
updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('blade-spin-survivor');
