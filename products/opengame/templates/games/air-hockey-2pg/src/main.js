import { bootstrapGameSdk } from './sdk.js';
import { STAGES, TABLE } from './config.js';
import { HockeyGame, runSelfTests } from './game.js';
import { RinkAudio } from './audio.js';
import { RinkRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const canvas = byId('rink');
const game = new HockeyGame();
const audio = new RinkAudio();
const renderer = new RinkRenderer(canvas);
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1],
};
const held = new Set();
const pad = number => String(number).padStart(2, '0');
let pointer = null;
let hudStamp = '';
let promptStamp = '';
let lastGoal = '';
let lastGoalTime = -2;

function getState() {
  const phase = phaseMap[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, rivalScore: game.rivalScore, level: game.level + 1,
    tick: game.tick, saves: game.saves, streak: game.streak, rally: game.rally,
  };
}

function clearInput() {
  held.clear();
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
}

function sendAction(action, data = {}) {
  const input = typeof action === 'string' ? { ...data, type: action } : action;
  const type = input?.type;
  switch (type) {
    case 'start':
    case 'restart':
      if (input.level !== undefined && !game.choose(input.level - 1)) return false;
      game.start();
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      clearInput();
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (!game.choose(game.level + 1)) return false;
      game.start();
      break;
    case 'select_stage':
    case 'select_level':
      if (!game.choose(input.level - 1)) return false;
      break;
    case 'stage_select':
      game.choose(game.level);
      break;
    case 'move':
    case 'aim':
    case 'drag':
    case 'swipe':
      return game.aimAt(input.x, input.z ?? input.y);
    case 'primary':
      if (game.phase === 'title') return sendAction('start');
      if (game.phase === 'paused') return sendAction('resume');
      if (game.phase === 'victory' && game.level < STAGES.length - 1) return sendAction('next_level');
      if (game.phase === 'victory' || game.phase === 'gameover') return sendAction('restart');
      return game.aimAt(input.x, input.z ?? input.y);
    default:
      return false;
  }

  if (type !== 'pause' && type !== 'resume') {
    clearInput();
    lastGoalTime = -2;
    renderer.reset();
  }
  updateHud();
  return true;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const ui = Object.fromEntries([
  'title-screen', 'scoreboard', 'pause', 'sound', 'stage-number', 'stage-name', 'stage-detail', 'match-stage', 'match-target',
  'player-score', 'rival-score', 'intermission', 'panel-kicker', 'panel-title', 'panel-detail', 'panel-main',
  'panel-menu', 'prompt',
].map(id => [id, byId(id)]));

function updateHud() {
  const { phase, level, score, rivalScore, stage } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const stamp = [phase, level, score, rivalScore].join(':');
  if (stamp !== hudStamp) {
    hudStamp = stamp;
    ui['title-screen'].hidden = !title;
    ui.scoreboard.hidden = title;
    ui.pause.hidden = !playing && !paused;
    ui.pause.textContent = paused ? 'Resume' : 'Pause';
    ui.intermission.hidden = title || playing;
    ui['stage-number'].textContent = 'STAGE ' + pad(level + 1) + ' / ' + pad(STAGES.length);
    ui['stage-name'].textContent = stage.name;
    ui['stage-detail'].textContent = 'First to ' + stage.target;
    ui['match-stage'].textContent = stage.name;
    ui['match-target'].textContent = 'FIRST TO ' + stage.target;
    ui['player-score'].textContent = score;
    ui['rival-score'].textContent = rivalScore;
    if (!title && !playing) {
      const won = phase === 'victory';
      const final = level === STAGES.length - 1;
      ui['panel-kicker'].textContent = 'STAGE ' + pad(level + 1) + ' · ' + stage.name.toUpperCase();
      ui['panel-title'].textContent = paused ? 'Match paused' : won ? (final ? 'Cup champion' : 'Stage won') : 'CPU wins';
      ui['panel-detail'].textContent = paused ? 'Pick up where you left off.' : 'You ' + score + ' · ' + rivalScore + ' CPU';
      ui['panel-main'].textContent = paused ? 'RESUME' : won && !final ? 'NEXT STAGE' : 'PLAY AGAIN';
      ui['panel-menu'].textContent = 'Stage select';
    }
  }
  const prompt = !playing ? '' : game.time - lastGoalTime < .94 ? lastGoal
    : game.serve > 0 ? 'GET READY' : game.time < 4.7 ? 'Drag or swipe to move your mallet' : '';
  if (prompt !== promptStamp) {
    promptStamp = prompt;
    ui.prompt.textContent = prompt;
    ui.prompt.hidden = !prompt;
  }
}

function clickAction(id, action) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(action());
  });
}

clickAction('play', () => 'start');
clickAction('pause', () => game.phase === 'paused' ? 'resume' : 'pause');
clickAction('panel-main', () => 'primary');
clickAction('panel-menu', () => 'stage_select');
for (const [id, change] of [['previous', -1], ['following', 1]]) {
  clickAction(id, () => {
    audio.play({ type: 'select' });
    return { type: 'select_stage', level: (game.level + change + STAGES.length) % STAGES.length + 1 };
  });
}
ui.sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  ui.sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
});

function aimPointer(event) {
  const point = renderer.point(event.clientX, event.clientY);
  game.aimAt(point.x, point.y);
}
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimPointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) aimPointer(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer === event.pointerId) pointer = null;
  });
}

window.addEventListener('keydown', event => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === 'Escape') sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  if (game.phase !== 'playing' || !Object.hasOwn(directions, key)) return;
  event.preventDefault();
  held.add(key);
});
window.addEventListener('keyup', event => {
  held.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key);
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', () => renderer.resize());

let previous = performance.now();
let time = 0;
function frame(now) {
  const dt = Math.min(.04, Math.max(0, (now - previous) / 1000));
  previous = now;
  time += dt;
  if (game.phase === 'playing') {
    for (const key of held) {
      const [x, y] = directions[key];
      game.aimAt(game.aim.x + x * 660 * dt, game.aim.y + y * 660 * dt);
    }
    game.update(dt);
  }
  for (const event of game.events) {
    renderer.cue(event);
    audio.play(event);
    if (event.type === 'goal') {
      lastGoal = event.side === 'player' ? 'GOAL! · YOU SCORED' : 'CPU SCORED';
      lastGoalTime = game.time;
    }
  }
  game.events.length = 0;
  updateHud();
  renderer.render(game, time, dt);
  requestAnimationFrame(frame);
}

renderer.resize();
updateHud();
renderer.render(game, 0, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('air-hockey-2pg');
