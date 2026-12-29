import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = createGame();
const renderer = createRenderer(byId('field'));
const audio = createAudio();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const controlButtons = [...document.querySelectorAll('[data-control]')];
const controls = new Set(controlButtons.map(button => button.dataset.control));
const held = new Map();
const pulses = new Map();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const keyBindings = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump', KeyX: 'fire', KeyJ: 'fire',
};
const hudIds = ['hud', 'mission-line', 'progress', 'controls', 'keyboard-guide'];
let jumpQueued = false;
let fireQueued = false;
let previousPhase;
let previousTime;
let previousHealth;
let sceneTime = 0;
let accumulator = 0;
const stepTime = 1 / 120;

function releaseInputs() {
  held.clear();
  pulses.clear();
  jumpQueued = false;
  fireQueued = false;
}

function press(control, source) {
  if (held.has(source)) return;
  held.set(source, control);
  if (control === 'jump') jumpQueued = true;
  if (control === 'fire') fireQueued = true;
}

function setStage(index) {
  game.load((index + LEVELS.length) % LEVELS.length, 'title');
  renderer.reset();
  updateUI();
}

function sendAction(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  const type = payload?.type ?? payload?.action;
  if (controls.has(type)) {
    if (game.phase !== 'playing') return false;
    const source = 'bridge:' + type;
    if (payload.pressed === false) held.delete(source);
    else if (payload.pressed === true) press(type, source);
    else if (type === 'jump') jumpQueued = true;
    else if (type === 'fire') fireQueued = true;
    else pulses.set(type, 0.22);
    return true;
  }
  if (type === 'select_level' && game.phase === 'title' &&
      Number.isInteger(payload.level) && payload.level >= 1 && payload.level <= LEVELS.length) {
    setStage(payload.level - 1);
    return true;
  }
  const oldPhase = game.phase;
  const oldPlayer = game.player;
  if (!game.act(type)) return false;
  if (oldPlayer !== game.player) {
    renderer.reset();
    if (game.phase === 'playing') audio.play('start');
  }
  if (oldPhase !== game.phase || oldPlayer !== game.player) {
    releaseInputs();
    accumulator = 0;
    updateUI();
  }
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.levelIndex + 1, health: game.player.health,
      feathers: game.feathers, kills: game.kills, combo: game.combo,
      progress: Math.min(1, game.player.x / game.level.exit), tick: game.tick };
  },
  sendAction,
  runSelfTests,
};

const ui = Object.fromEntries([
  ...hudIds, 'title-screen', 'result-screen', 'result-kicker', 'result-heading', 'result-copy',
  'result-action', 'selection-number', 'selection-name', 'stage-number', 'stage-name',
  'score', 'feathers', 'health', 'combo', 'progress-fill',
].map(id => [id, byId(id)]));
const healthBars = Array.from({ length: RULES.health }, () => document.createElement('i'));
ui.health.append(...healthBars);
const setText = (element, value) => {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
};
const stageNumber = index => String(index + 1).padStart(2, '0');

function updateUI() {
  const { phase, levelIndex, level, player, score, feathers, combo } = game;
  if (previousPhase !== phase) {
    const playing = phase === 'playing';
    ui['title-screen'].hidden = phase !== 'title';
    ui['result-screen'].hidden = playing || phase === 'title';
    for (const id of hudIds) ui[id].hidden = !playing;
    if (!ui['result-screen'].hidden) {
      const paused = phase === 'paused';
      const lost = phase === 'gameover';
      const finale = levelIndex === LEVELS.length - 1;
      setText(ui['result-kicker'], 'Stage ' + stageNumber(levelIndex) + ' / ' + level.name);
      setText(ui['result-heading'], paused ? 'Paused' : lost ? 'Rooster down' : finale ? 'Roost reclaimed' : 'Stage clear');
      setText(ui['result-copy'], paused ? 'Your run is on hold.' : score.toLocaleString() + ' points · ' + feathers + ' golden plumes');
      setText(ui['result-action'], paused ? 'Resume' : lost ? 'Retry stage' : finale ? 'Stage select' : 'Next stage');
      ui['result-action'].dataset.action = paused ? 'resume' : lost ? 'restart' : finale ? 'title' : 'next_level';
      byId('return-title').hidden = phase === 'victory' && finale;
      ui['result-action'].focus({ preventScroll: true });
    } else if (previousPhase && phase === 'title') {
      byId('play').focus({ preventScroll: true });
    }
    previousPhase = phase;
  }
  if (phase === 'title') {
    setText(ui['selection-number'], 'Stage ' + stageNumber(levelIndex) + ' / ' + LEVELS.length);
    setText(ui['selection-name'], level.name);
  }
  if (phase === 'playing') {
    setText(ui['stage-number'], 'Stage ' + stageNumber(levelIndex));
    setText(ui['stage-name'], level.name);
    setText(ui.score, String(score).padStart(6, '0'));
    setText(ui.feathers, feathers);
    ui.combo.hidden = combo < 2;
    setText(ui.combo, '×' + combo + ' COMBO');
    if (previousHealth !== player.health) {
      healthBars.forEach((bar, i) => bar.classList.toggle('empty', i >= player.health));
      ui.health.setAttribute('aria-label', player.health + ' of ' + RULES.health + ' hearts');
      previousHealth = player.health;
    }
    ui['progress-fill'].style.transform = 'scaleX(' + Math.max(0, Math.min(1, (player.x - 72) / (level.exit - 72))) + ')';
    for (const button of controlButtons) {
      button.toggleAttribute('data-active', [...held.values()].includes(button.dataset.control));
    }
  }
}

function perform(type) {
  audio.wake();
  sendAction(type);
}

byId('play').addEventListener('click', () => perform('start'));
byId('pause').addEventListener('click', () => perform('pause'));
byId('return-title').addEventListener('click', () => perform('title'));
ui['result-action'].addEventListener('click', () => perform(ui['result-action'].dataset.action));
for (const [id, amount] of [['previous', -1], ['next', 1]]) {
  byId(id).addEventListener('click', () => {
    audio.wake();
    audio.play('select');
    setStage(game.levelIndex + amount);
  });
}

for (const button of controlButtons) {
  const control = button.dataset.control;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    event.preventDefault();
    audio.wake();
    button.setPointerCapture(event.pointerId);
    press(control, event.pointerId);
  });
  for (const ending of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(ending, event => held.delete(event.pointerId));
  }
  button.addEventListener('click', event => {
    if (event.detail === 0) perform(control);
  });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (event.repeat) return;
    if (game.phase === 'playing') perform('pause');
    else if (game.phase === 'paused') perform('resume');
    return;
  }
  const control = keyBindings[event.code];
  if (!control || game.phase !== 'playing') return;
  event.preventDefault();
  if (!event.repeat) {
    audio.wake();
    press(control, event.code);
  }
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseInputs();
    sendAction('pause');
    previousTime = undefined;
  }
});

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - (previousTime ?? now)) / 1000));
  previousTime = now;
  if (game.phase !== 'paused') sceneTime += dt;
  if (game.phase === 'playing') {
    accumulator += dt;
    const active = new Set(held.values());
    while (accumulator >= stepTime && game.phase === 'playing') {
      game.step(stepTime, {
        left: active.has('left') || pulses.has('left'),
        right: active.has('right') || pulses.has('right'),
        jump: jumpQueued,
        fire: fireQueued || active.has('fire'),
      });
      jumpQueued = false;
      if (game.player.recoil === 1) fireQueued = false;
      for (const [control, remaining] of pulses) {
        if (remaining > stepTime) pulses.set(control, remaining - stepTime);
        else pulses.delete(control);
      }
      accumulator -= stepTime;
    }
    if (game.phase !== 'playing') releaseInputs();
  }
  const events = game.events.splice(0);
  for (const event of events) audio.play(event.type, event.combo);
  renderer.render(game, sceneTime, dt, events, reducedMotion.matches);
  updateUI();
  requestAnimationFrame(frame);
}

renderer.resize();
window.addEventListener('resize', renderer.resize);
updateUI();
renderer.render(game, 0, 0, [], reducedMotion.matches);
requestAnimationFrame(frame);
bootstrapGameSdk('gunner-rooster-run');
