import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('ocean');
const game = new Game();
const audio = new ReefAudio();
const selfId = 'player-1';
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let renderer;

window.__omGame = Object.freeze({
  getState: () => {
    const phase = phaseMap[game.phase];
    return {
      selfId,
      players: { [selfId]: { connected: true, x: game.player.x, z: game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({
    score: game.score, level: game.levelIndex + 1, tick: game.tick, lives: game.lives,
    pearls: game.pearls, combo: game.combo, bestCombo: game.bestCombo, progress: game.progress,
  }),
  sendAction: action => dispatch(typeof action === 'string' ? action : action?.type ?? action?.action),
  start: () => dispatch('start'),
  runSelfTests,
});

const menu = byId('menu');
const hud = byId('hud');
const deck = byId('deck');
const select = byId('stage-select');
const stage = byId('stage');
const score = byId('score');
const pearls = byId('pearls');
const health = byId('health');
const lifeDots = Array.from(health.children);
const progress = byId('progress');
const current = byId('current');
const sound = byId('sound');
const result = byId('results');
const resultTitle = byId('result-title');
const resultDetail = byId('result-detail');
const resultStage = byId('result-stage');
const continueButton = byId('continue');
const announcement = byId('announcement');
const labelFor = index => String(index + 1).padStart(2, '0') + ' / ' + STAGES[index].name;
const keys = new Set();
let pointer = null;
let shownPhase;
let previousFrame;
let lastProgress = -1;
let lastScore = -1;
let lastPearls = -1;
let lastLives = -1;
let lastCurrent;

for (const [index] of STAGES.entries()) {
  select.add(new Option(labelFor(index), index));
}

function clearInput() {
  pointer = null;
  keys.clear();
  game.act('release');
}

function updateHud() {
  if (game.score !== lastScore) score.textContent = lastScore = game.score;
  if (game.pearls !== lastPearls) pearls.textContent = lastPearls = game.pearls;
  if (game.lives !== lastLives) {
    lastLives = game.lives;
    health.setAttribute('aria-label', game.lives + (game.lives === 1 ? ' life' : ' lives'));
    lifeDots.forEach((dot, index) => dot.classList.toggle('spent', index >= game.lives));
  }
  const percent = Math.round(game.progress * 100);
  if (percent !== lastProgress) {
    lastProgress = percent;
    progress.value = percent / 100;
  }
  const flow = Math.abs(game.current) < 13 ? '' : game.current > 0 ? 'Downcurrent' : 'Upcurrent';
  if (flow !== lastCurrent) {
    lastCurrent = flow;
    current.hidden = !flow;
    current.textContent = flow;
  }
}

function syncUI(force = false) {
  const phase = game.phase;
  if (!force && phase === shownPhase) return;
  const previousPhase = shownPhase;
  shownPhase = phase;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const won = phase === 'victory';
  const paused = phase === 'paused';
  const label = labelFor(game.levelIndex);
  if (!playing) clearInput();

  menu.hidden = !title;
  hud.hidden = title;
  deck.hidden = !playing;
  result.hidden = title || playing;
  select.value = String(game.levelIndex);
  stage.textContent = label;
  updateHud();
  if (title || playing) {
    announcement.textContent = '';
    if (title && previousPhase && previousPhase !== 'title') byId('play').focus({ preventScroll: true });
    return;
  }
  resultStage.textContent = label;
  resultTitle.textContent = paused ? 'Paused' : won
    ? (game.levelIndex === STAGES.length - 1 ? 'Rift escaped' : 'Reef cleared')
    : 'Caught in the reef';
  resultDetail.textContent = paused ? 'Hold to dive · Release to rise'
    : game.score.toLocaleString() + ' points · ' + game.pearls + (game.pearls === 1 ? ' pearl' : ' pearls');
  continueButton.textContent = paused ? 'Resume' : won && game.levelIndex < STAGES.length - 1
    ? 'Next stage' : 'Play again';
  announcement.textContent = resultTitle.textContent;
  continueButton.focus({ preventScroll: true });
}

function dispatch(action) {
  const fresh = ['start', 'restart', 'next_level', 'menu'].includes(action);
  if (!game.act(action)) return false;
  if (fresh) {
    clearInput();
    renderer?.reset();
    if (game.phase === 'playing') audio.play('start');
  }
  if (action === 'dive' || action === 'press' || action === 'tap') audio.play('dive');
  syncUI(fresh);
  return true;
}

function continueRun() {
  if (game.phase === 'paused') dispatch('resume');
  else if (game.phase === 'victory' && game.levelIndex < STAGES.length - 1) dispatch('next_level');
  else dispatch('restart');
}

function updateHold() {
  const held = pointer !== null || keys.size > 0;
  if (held !== game.held) dispatch(held ? 'dive' : 'release');
}

byId('play').addEventListener('click', () => {
  audio.unlock();
  dispatch('start');
});
byId('pause').addEventListener('click', () => dispatch('pause'));
byId('back').addEventListener('click', () => dispatch('menu'));
continueButton.addEventListener('click', () => {
  audio.unlock();
  continueRun();
});
select.addEventListener('change', () => {
  if (game.selectLevel(Number(select.value))) syncUI(true);
});
sound.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer !== null || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  updateHold();
});
function releasePointer(event) {
  if (event.pointerId !== pointer) return;
  pointer = null;
  updateHold();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, releasePointer);
}

const diveCodes = new Set(['Space', 'ArrowDown', 'KeyS']);
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (event.target === select && game.phase === 'title') return;
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      dispatch(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (event.target.closest?.('button, select') && game.phase !== 'playing') return;
  if (diveCodes.has(event.code) && game.phase === 'playing') {
    event.preventDefault();
    audio.unlock();
    keys.add(event.code);
    updateHold();
  }
});
window.addEventListener('keyup', event => {
  if (keys.delete(event.code)) {
    event.preventDefault();
    updateHold();
  }
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden) {
    clearInput();
    dispatch('pause');
  }
});

function frame(time) {
  const dt = Math.min(FIELD.maxStep, Math.max(0, (time - (previousFrame ?? time)) / 1000));
  previousFrame = time;
  if (game.phase === 'playing') {
    game.update(dt);
    for (const event of game.events.splice(0)) {
      renderer.effect(event);
      audio.play(event.type, event.combo);
    }
    updateHud();
    syncUI();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

renderer = new Renderer(canvas);
syncUI();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('crazy-fish-escape');
