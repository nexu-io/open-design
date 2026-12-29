import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { MODES, WORLD, clamp } from './config.js';
import { StackGame } from './game.js';
import { Renderer } from './renderer.js';
import { GameAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('game-canvas');
const title = byId('title-screen');
const hud = byId('hud');
const controls = byId('controls');
const result = byId('result');
const resultAction = byId('result-action');
const mute = byId('mute');
const score = byId('score');
const level = byId('level');
const hearts = byId('hearts');
const height = byId('height');
const goal = byId('goal');
const progress = byId('progress');
const rotate = byId('rotate');
const drop = byId('drop');
const announcer = byId('announcer');
const modeButtons = [...document.querySelectorAll('[data-mode]')];

function readPreference(key, fallback) {
  try {
    return sdkStorage.getItem(`animal-tower-stack.${key}`) ?? fallback;
  } catch {
    return fallback;
  }
}

function writePreference(key, value) {
  try {
    sdkStorage.setItem(`animal-tower-stack.${key}`, String(value));
  } catch {
    // The game still works in hosts that disable storage.
  }
}

const savedBest = Number(readPreference('best', 0));
const game = new StackGame(Number.isFinite(savedBest) ? Math.max(0, savedBest) : 0);
const renderer = new Renderer(canvas);
const audio = new GameAudio(readPreference('muted', 'false') === 'true');

const results = {
  paused: { title: 'Taking a breather?', action: 'resume', label: 'Resume' },
  victory: { title: 'Level clear!', action: 'next_level', label: 'Next level' },
  gameover: { title: 'Tower tumble!', action: 'restart', label: 'Restart' },
};

let pointer = null;
let previousState;
let previousHud = '';
let previousMode;
let resultType;

function syncMute() {
  mute.setAttribute('aria-pressed', String(audio.muted));
  mute.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function syncUI() {
  const state = game.state;
  const stats = game.stats();
  if (game.mode !== previousMode) {
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
    byId('mode-hint').textContent = game.rules.hint;
    byId('active-mode').textContent = game.rules.name;
    previousMode = game.mode;
  }
  if (state !== previousState) {
    title.hidden = state !== 'title';
    hud.hidden = state === 'title';
    controls.hidden = state !== 'playing';
    const card = results[state];
    result.hidden = !card;
    if (card) {
      byId('result-title').textContent = card.title;
      byId('result-description').textContent = state === 'paused'
        ? 'Your herd can wait.'
        : `Height ${stats.height} m · Best ${stats.best} m · Score ${stats.score}`;
      resultAction.textContent = card.label;
      resultType = card.action;
      resultAction.focus({ preventScroll: true });
    }
    previousState = state;
  }

  const canDrop = state === 'playing' && !game.active && !game.clearPending;
  const signature = [stats.score, stats.level, stats.lives, stats.height, stats.goal, canDrop].join();
  if (signature === previousHud) return;
  previousHud = signature;
  score.value = stats.score;
  level.value = stats.level;
  height.textContent = `${stats.height} m`;
  goal.textContent = `${stats.goal} m`;
  progress.style.width = `${clamp(stats.height / stats.goal, 0, 1) * 100}%`;
  hearts.setAttribute('aria-label', `${stats.lives} ${stats.lives === 1 ? 'heart' : 'hearts'}`);
  [...hearts.children].forEach((heart, i) => heart.classList.toggle('empty', i >= stats.lives));
  rotate.disabled = !canDrop;
  drop.disabled = !canDrop;
}

function processEvents() {
  for (const event of game.events.splice(0)) {
    renderer.receive(event);
    audio.effect(event);
    if (event.type === 'record') writePreference('best', game.best);
    if (event.type === 'perfect') announcer.textContent = `Perfect drop. Combo ${event.combo}.`;
    if (event.type === 'milestone') announcer.textContent = `${event.meters} meter milestone reached.`;
    if (event.type === 'miss') announcer.textContent = `${game.lives} hearts remaining.`;
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const accepted = game.action(action);
  if (!accepted) return false;
  if (type === 'start' || type === 'restart' || type === 'title') {
    pointer = null;
    announcer.textContent = '';
    renderer.reset();
    if (type !== 'title') audio.effect('start');
  }
  if (type === 'pause') pointer = null;
  processEvents();
  syncUI();
  return true;
}

function runSelfTests() {
  const results = {};
  const check = (name, detail, assertion) => {
    try {
      const pass = Boolean(assertion());
      results[name] = { pass, detail: pass ? detail : `Failed: ${detail}` };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  const resolveDrop = model => {
    for (let i = 0; i < 360 && model.state === 'playing' && (model.active || model.clearPending); i += 1) {
      model.update(1 / 60);
    }
  };

  check('canvasMounted', 'Canvas is connected with a working 2D context.', () =>
    canvas.isConnected && canvas.width > 0 && canvas.height > 0 && Boolean(renderer.ctx));

  check('startTransitionsToPlaying', 'A new session starts at the title and enters play with three hearts.', () => {
    const model = new StackGame();
    return model.state === 'title' && model.action('start') && model.state === 'playing' && model.lives === 3;
  });

  check('coreActionUpdatesState', 'Movement, 45-degree rotation, a physical landing, and pause/resume update the model.', () => {
    const model = new StackGame();
    model.action('start');
    model.action('left');
    if (model.stats().position >= WORLD.platformCenter) return false;
    model.action('right');
    model.action('rotate');
    if (model.stats().rotation !== 45) return false;
    for (let i = 0; i < 7; i += 1) model.action('rotate');
    if (!model.action('drop') || model.stats().airborne !== 1) return false;
    resolveDrop(model);
    return model.score > 0 && model.stats().stacked === 1
      && model.action('pause') && model.state === 'paused' && model.action('resume');
  });

  check('levelSolvableOrInit', 'Three balanced placements reach the first goal and unlock the next level.', () => {
    const model = new StackGame();
    model.action('start');
    for (let i = 0; i < 3; i += 1) {
      if (!model.action('drop')) return false;
      resolveDrop(model);
    }
    if (model.state !== 'victory' || model.height < model.goal) return false;
    return model.action('next_level') && model.level === 2 && model.bodies.length === 3;
  });

  check('restartResetsCleanly', 'Three misses end the run and restart clears the tower, score, and aim.', () => {
    const model = new StackGame(123);
    model.action('start');
    model.action({ type: 'move', x: 0 });
    for (let i = 0; i < 3; i += 1) {
      model.action('drop');
      resolveDrop(model);
    }
    return model.state === 'gameover' && model.action('restart') && model.state === 'playing'
      && model.score === 0 && model.best === 123 && !model.active && !model.bodies.length
      && model.lives === 3 && model.stats().position === WORLD.platformCenter;
  });

  check('modeRules', 'Wind bends the forecast, the narrow perch changes collision geometry, and restart retains the mode.', () => {
    const model = new StackGame();
    const forecast = () => model.dropGuide(40).at(-1).x;
    if (forecast() !== WORLD.platformCenter || !model.action({ type: 'select_mode', mode: 'windy' })) return false;
    if (Math.abs(forecast() - WORLD.platformCenter) < 8 || !model.action('start')) return false;
    model.action('drop');
    resolveDrop(model);
    if (!model.bodies.length || Math.abs(model.bodies[0].x - WORLD.platformCenter) < 5) return false;
    if (!model.action('title') || !model.action({ type: 'select_mode', mode: 'tiny' })) return false;
    return model.action('restart') && model.stats().mode === 'tiny' && model.platform.width === MODES.tiny.width;
  });

  check('impactAndMilestone', 'A centered elephant makes one impact, awards double points, and raises the 5 m flag.', () => {
    const model = new StackGame();
    model.action('start');
    model.action('drop');
    resolveDrop(model);
    return model.score === 200 && model.stats().milestone === 5
      && model.events.filter(event => event.type === 'land' && event.kind === 0).length === 1
      && model.events.filter(event => event.type === 'milestone' && event.meters === 5).length === 1;
  });

  return results;
}

window.__omGame = {
  getState: () => game.state,
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function onGesture(action) {
  audio.unlock();
  sendAction(action);
}

byId('play').addEventListener('click', () => onGesture('start'));
for (const button of modeButtons) {
  button.addEventListener('click', () => onGesture({ type: 'select_mode', mode: button.dataset.mode }));
}
rotate.addEventListener('click', () => onGesture('rotate'));
drop.addEventListener('click', () => onGesture('drop'));
byId('restart').addEventListener('click', () => onGesture('restart'));
byId('pause').addEventListener('click', () => onGesture('pause'));
resultAction.addEventListener('click', () => onGesture(resultType));
byId('return-title').addEventListener('click', () => {
  onGesture('title');
  modeButtons.find(button => button.dataset.mode === game.mode).focus({ preventScroll: true });
});
mute.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) audio.unlock();
  writePreference('muted', audio.muted);
  syncMute();
});

function aimAt(event) {
  const rect = canvas.getBoundingClientRect();
  sendAction({ type: 'move', x: (event.clientX - rect.left) * WORLD.width / rect.width });
}

canvas.addEventListener('pointerdown', event => {
  if (game.state !== 'playing' || game.active || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimAt(event);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer || (pointer === null && event.pointerType === 'mouse' && event.buttons === 0)) {
    aimAt(event);
  }
});

canvas.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  pointer = null;
  aimAt(event);
  onGesture('drop');
});

for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, input => {
    if (pointer === input.pointerId) pointer = null;
  });
}

const keyActions = {
  ArrowLeft: 'left', ArrowRight: 'right', Space: 'rotate', KeyR: 'rotate',
  ArrowDown: 'drop', Enter: 'drop', KeyD: 'drop',
};

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat) onGesture(game.state === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.state !== 'playing' || (['Enter', 'Space'].includes(event.code) && event.target instanceof HTMLButtonElement)) return;
  const action = keyActions[event.code];
  if (!action) return;
  event.preventDefault();
  if (!event.repeat || action === 'left' || action === 'right') onGesture(action);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

window.addEventListener('resize', () => renderer.resize());
syncMute();
syncUI();
renderer.draw(game, 0);

let lastTime = performance.now();
function frame(now) {
  const dt = clamp((now - lastTime) / 1000, 0, 0.05);
  lastTime = now;
  game.update(dt);
  processEvents();
  renderer.draw(game, dt);
  audio.update(game.state === 'playing');
  syncUI();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('animal-tower-stack');
