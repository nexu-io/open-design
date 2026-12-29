import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RUN } from './config.js';
import { action, createGame, selfTests, step } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const scene = element('scene');
const renderer = createRenderer(scene);
const audio = createAudio();
const title = element('title-screen');
const hud = element('hud');
const controls = element('controls');
const dialog = element('dialog');
const stage = element('stage-select');
const primary = element('continue');
const stagesButton = element('back-to-stages');
const score = element('score');
const progress = element('course-progress');
const percent = element('percent');
const cue = element('cue');
const playerId = 'player-1';
const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'dreadhead-parkour-v2-scores';

let records = {};
try { records = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {}; } catch {}
if (typeof records !== 'object' || Array.isArray(records)) records = {};

let game = createGame();
let tick = 0;
let reason = '';
let last = null;
let accumulator = 0;
let displayedProgress = -1;
let pointer = null;

function label(index) {
  return String(index + 1).padStart(2, '0') + ' · ' + LEVELS[index].name;
}

LEVELS.forEach((_, index) => stage.add(new Option(label(index), index)));

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function refresh() {
  const level = LEVELS[game.level];
  setText(score, String(game.score).padStart(4, '0'));
  const distance = Math.floor(100 * Math.max(0, game.x - RUN.start) / (level.finish - RUN.start));
  if (distance !== displayedProgress) {
    progress.value = displayedProgress = distance;
    setText(percent, distance + '%');
  }
  const threat = level.obstacles[game.nextObstacle];
  let hint = '';
  if (!threat) hint = 'Finish ahead';
  else if (threat.start - game.x < 245 && threat.end >= game.x) {
    hint = threat.type === 'gap' ? 'Gap ahead · Jump' : 'Beam ahead · Slide';
  } else if (game.nextObstacle === 0 && game.time < 1.4) {
    hint = 'Tap to jump · Swipe down to slide';
  }
  setText(cue, hint);
}

function paintPhase(moveFocus = true) {
  const { phase, level } = game;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  controls.hidden = phase !== 'playing';
  dialog.hidden = phase === 'title' || phase === 'playing';
  setText(element('route'), label(level));
  refresh();
  if (!dialog.hidden) {
    const won = phase === 'victory';
    const paused = phase === 'paused';
    const final = won && level === LEVELS.length - 1;
    const best = Number(records[level]) || 0;
    element('result-stage').textContent = label(level);
    element('dialog-title').textContent = paused ? 'Run paused' : final ? 'Skyline cleared' : won ? 'Stage cleared' : 'Run ended';
    element('summary').textContent = paused ? 'Ready when you are.' :
      won ? game.score + ' points · ' + game.coins + ' coins · Best ' + best : reason;
    primary.dataset.action = paused ? 'resume' : final ? 'title' : won ? 'next_level' : 'restart';
    primary.textContent = paused ? 'Resume' : final ? 'Choose stage' : won ? 'Next stage' : 'Run again';
    const retry = element('retry');
    retry.hidden = !paused && !won;
    stagesButton.hidden = final;
    if (moveFocus) primary.focus({ preventScroll: true });
  } else if (moveFocus && !title.hidden) {
    title.querySelector('button').focus({ preventScroll: true });
  }
}

function load(level, playing, moveFocus = true) {
  game = createGame(level);
  if (playing) game.phase = 'playing';
  stage.value = String(level);
  accumulator = 0;
  last = null;
  pointer = null;
  reason = '';
  renderer.reset();
  audio.reset();
  if (playing) audio.event({ type: 'start' });
  paintPhase(moveFocus);
}

function dispatch(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  switch (type) {
    case 'start':
    case 'restart':
      load(game.level, true);
      return true;
    case 'next_level':
      if (game.level >= LEVELS.length - 1) return false;
      load(game.level + 1, true);
      return true;
    case 'title':
      load(game.level, false);
      return true;
    case 'pause':
    case 'resume':
      if (!action(game, type)) return false;
      accumulator = 0;
      last = null;
      pointer = null;
      paintPhase();
      return true;
    default:
      return action(game, type);
  }
}

window.__omGame = {
  getState() {
    const phase = phaseName[game.phase];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: game.x, z: game.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return { tick, score: game.score, level: game.level + 1, coins: game.coins, combo: game.combo,
      distance: Math.floor(game.x - RUN.start), elapsed: game.time };
  },
  sendAction: dispatch,
  runSelfTests: selfTests
};

stage.addEventListener('change', () => {
  load(Number(stage.value), false, false);
});

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  dispatch(button.dataset.action);
});

scene.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  pointer = { id: event.pointerId, y: event.clientY };
  scene.setPointerCapture(event.pointerId);
});
scene.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id || event.clientY - pointer.y < 15) return;
  dispatch('slide');
  pointer = null;
});
scene.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer?.id) return;
  dispatch(event.clientY - pointer.y >= 15 ? 'slide' : 'jump');
  pointer = null;
});
scene.addEventListener('lostpointercapture', () => { pointer = null; });

document.addEventListener('keydown', event => {
  if (event.repeat || event.target.closest('button, select') && ['Space', 'Enter'].includes(event.code)) return;
  let type;
  if (event.code === 'Escape' || event.code === 'KeyP') type = game.phase === 'paused' ? 'resume' : 'pause';
  else if (event.code === 'ArrowDown' || event.code === 'KeyS') type = 'slide';
  else if (['Space', 'ArrowUp', 'KeyW'].includes(event.code)) type = game.phase === 'title' ? 'start' : 'jump';
  else if (event.code === 'Enter' && game.phase === 'title') type = 'start';
  if (!type || event.target === stage && event.code.startsWith('Arrow')) return;
  event.preventDefault();
  audio.unlock();
  dispatch(type);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
  last = null;
});

function frame(now) {
  const dt = last === null ? 0 : Math.min((now - last) / 1000, RUN.frameLimit);
  last = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RUN.step && game.phase === 'playing') {
      tick++;
      step(game, RUN.step);
      accumulator -= RUN.step;
    }
    for (const effect of game.events.splice(0)) {
      renderer.event(effect);
      audio.event(effect);
      if (effect.type === 'crash') reason = effect.reason;
    }
    if (game.phase === 'playing') {
      if (game.grounded && !game.slide) audio.footfall(dt, LEVELS[game.level].speed);
      refresh();
    } else {
      if (game.phase === 'victory' && game.score > (Number(records[game.level]) || 0)) {
        records[game.level] = game.score;
        try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records)); } catch {}
      }
      paintPhase();
    }
  }
  renderer.draw(game, (game.phase === 'title' ? now / 1000 : game.time), dt);
  requestAnimationFrame(frame);
}

paintPhase(false);
requestAnimationFrame(frame);
bootstrapGameSdk('dreadhead-parkour');
