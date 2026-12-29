import { bootstrapGameSdk } from './sdk.js';
import { DIRECTIONS, FLOORS, STEP_SECONDS } from './config.js';
import { Tower, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { DungeonAudio } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]));
const root = document.querySelector('.tower');
const layout = document.querySelector('.layout');
const game = new Tower();
const renderer = new Renderer(ui.scene, ui['board-slot']);
const audio = new DungeonAudio();
const buttons = [...document.querySelectorAll('[data-move]')];
const held = new Map();
const keyboard = {
  arrowup: 'up', arrowleft: 'left', arrowdown: 'down', arrowright: 'right',
  w: 'up', a: 'left', s: 'down', d: 'right',
};
const phases = {
  title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss',
};

let cooldown = 0;
let previousPhase;
let previousFrame;
let wallTime = 0;

function write(id, value) {
  const text = String(value);
  if (ui[id].textContent !== text) ui[id].textContent = text;
}

function clearHeld() {
  held.clear();
  for (const button of buttons) button.classList.remove('pressed');
}

function syncHeld() {
  const directions = [...held.values()];
  for (const button of buttons) button.classList.toggle('pressed', directions.includes(button.dataset.move));
}

function updateHud() {
  const { player, phase, keys, floor, stage, score } = game;
  const floorNumber = String(stage + 1).padStart(2, '0');
  ui.stage.value = stage;
  write('floor-name', `Floor ${floorNumber} / ${floor.name}`);
  write('hp', player.hp);
  write('attack', player.attack);
  write('guard', player.guard);
  write('amber', keys.g);
  write('azure', keys.b);
  write('crimson', keys.r);
  write('score', score.toLocaleString());
  write('hint', game.hint());
  if (phase === previousPhase) return;

  root.dataset.phase = phase;
  ui['title-screen'].hidden = phase !== 'title';
  const showEnd = !['title', 'playing'].includes(phase);
  ui['end-screen'].hidden = !showEnd;
  layout.inert = phase !== 'playing';
  clearHeld();

  if (showEnd) {
    const final = stage === FLOORS.length - 1;
    const win = phase === 'victory';
    const paused = phase === 'paused';
    write('end-floor', `Floor ${floorNumber} / ${floor.name}`);
    write('end-title', paused ? 'Ascent paused' : win ? (final ? 'Tower conquered' : 'Floor cleared') : 'Your torch fell');
    write('end-summary', paused ? 'Take a breath. The tower will wait.' :
      win ? `${score.toLocaleString()} score · ${player.hp} HP remaining` : 'Try another route or collect gear before the duel.');
    write('continue', paused ? 'Resume' : win ? (final ? 'Replay floor' : 'Next floor') : 'Retry floor');
    ui.continue.focus({ preventScroll: true });
  } else if (phase === 'title' && previousPhase) {
    ui.play.focus({ preventScroll: true });
  }
  previousPhase = phase;
}

function flushEvents() {
  for (const event of game.events) audio.play(event.type);
  renderer.consume(game.events);
  game.events.length = 0;
}

function move(dir) {
  const moved = game.move(dir);
  flushEvents();
  updateHud();
  return moved;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action ?? {};
  const type = data.type ?? data.action;
  if (typeof type !== 'string') return false;
  audio.wake();
  if (Object.hasOwn(DIRECTIONS, type)) return move(type);
  if (type === 'move') return move(data.direction ?? data.dir);

  let changed = false;
  switch (type) {
    case 'start': changed = game.start(data.stage ?? Number(ui.stage.value)); break;
    case 'restart': changed = game.restart(); break;
    case 'next_level': changed = game.next(); break;
    case 'title': changed = game.select(data.stage ?? game.stage); break;
    case 'pause':
      changed = game.phase === 'playing';
      if (changed) game.phase = 'paused';
      break;
    case 'resume':
      changed = game.phase === 'paused';
      if (changed) game.phase = 'playing';
      break;
  }
  if (changed) {
    if (['start', 'restart', 'next_level', 'title'].includes(type)) {
      renderer.reset();
      if (type !== 'title') audio.play('start');
    }
    cooldown = 0;
    clearHeld();
    updateHud();
  }
  return changed;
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
    const { hp, attack, guard } = game.player;
    return {
      score: game.score, level: game.stage + 1, tick: game.tick, hp, attack, defense: guard,
      moves: game.moves, defeated: game.defeated, combo: game.combo, bestCombo: game.bestCombo,
      amberKeys: game.keys.g, azureKeys: game.keys.b, crimsonKeys: game.keys.r,
      seconds: Math.floor(game.elapsed),
    };
  },
  sendAction,
  runSelfTests,
};

FLOORS.forEach(({ name }, index) => {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = `${String(index + 1).padStart(2, '0')}  /  ${name}`;
  ui.stage.append(option);
});
ui.stage.addEventListener('change', () => sendAction({ type: 'title', stage: Number(ui.stage.value) }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  ui.sound.setAttribute('aria-pressed', enabled);
  write('sound', enabled ? 'Sound on' : 'Sound off');
});
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.stage < FLOORS.length - 1) sendAction('next_level');
  else sendAction('restart');
});
ui.back.addEventListener('click', () => sendAction('title'));

function hold(id, direction) {
  if (game.phase !== 'playing' || held.has(id)) return;
  audio.wake();
  held.set(id, direction);
  syncHeld();
  move(direction);
  cooldown = STEP_SECONDS * 1.45;
}

function release(id) {
  held.delete(id);
  syncHeld();
}

for (const button of buttons) {
  const { move: direction } = button.dataset;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    hold(event.pointerId, direction);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => release(event.pointerId));
  }
  button.addEventListener('click', event => {
    if (event.detail === 0) sendAction(direction);
  });
}
window.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const key = event.key.toLowerCase();
  if (key === 'escape' && ['paused', 'playing'].includes(game.phase)) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (!Object.hasOwn(keyboard, key) || game.phase !== 'playing') return;
  event.preventDefault();
  if (!event.repeat) hold(event.code || key, keyboard[key]);
});
window.addEventListener('keyup', event => release(event.code || event.key.toLowerCase()));
window.addEventListener('blur', clearHeld);
document.addEventListener('visibilitychange', () => {
  clearHeld();
  previousFrame = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  wallTime += dt;
  if (game.phase === 'playing') {
    game.update(dt);
    cooldown -= dt;
    if (held.size && cooldown <= 0) {
      move([...held.values()].at(-1));
      cooldown = STEP_SECONDS;
    }
  }
  renderer.draw(game, wallTime, dt);
  requestAnimationFrame(frame);
}

updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('magic-tower-rpg');
