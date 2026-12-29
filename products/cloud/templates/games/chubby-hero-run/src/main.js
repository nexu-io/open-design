import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { QuestAudio } from './audio.js';
import { RULES, STAGES } from './config.js';
import { clamp, createCourse, Game } from './game.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('world');
const title = byId('title-screen');
const hud = byId('hud');
const veil = byId('veil');
const progress = byId('progress');
const primary = byId('result-primary');
const retry = byId('result-retry');
const sound = byId('sound');
const game = new Game();
const audio = new QuestAudio();
const number = new Intl.NumberFormat('en');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const drivenKeys = new Set();
const leftKeys = ['ArrowLeft', 'KeyA'];
const rightKeys = ['ArrowRight', 'KeyD'];
const jumpKeys = ['Space', 'ArrowUp', 'KeyW'];
const STORAGE_SLOT = 'chubby-hero-quest.v2';
let renderer;
let pointer = null;
let target = null;
let bridgeAxis = 0;
let shownPhase;
let record = {};

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) record = saved;
} catch {
  // The game also runs in previews that disable storage.
}

function saveRecord() {
  if (game.score <= (Number(record[game.level]) || 0)) return;
  record[game.level] = game.score;
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(record)); } catch { /* Optional persistence. */ }
}

function clearInput() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  drivenKeys.clear();
  target = null;
  bridgeAxis = 0;
}

function showStage() {
  const label = 'Stage ' + String(game.level + 1).padStart(2, '0');
  byId('stage-count').textContent = label + ' / ' + String(STAGES.length).padStart(2, '0');
  byId('stage-name').textContent = STAGES[game.level].name;
  byId('hud-stage').textContent = label;
  byId('hud-name').textContent = STAGES[game.level].name;
}

function start(index) {
  clearInput();
  game.reset(index);
  renderer?.load(game);
  showStage();
  audio.play('start');
  syncPhase();
  updateHud();
  canvas.focus({ preventScroll: true });
}

function select(index) {
  clearInput();
  game.reset((index + STAGES.length) % STAGES.length, 'title');
  renderer?.load(game);
  showStage();
  syncPhase();
}

function syncPhase() {
  if (shownPhase === game.phase) return;
  const previousPhase = shownPhase;
  shownPhase = game.phase;
  const isTitle = game.phase === 'title';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const lost = game.phase === 'gameover';
  const modal = paused || won || lost;
  title.hidden = !isTitle;
  hud.hidden = isTitle;
  hud.inert = modal;
  sound.inert = modal;
  veil.hidden = !modal;
  cabinet.dataset.phase = phases[game.phase];

  if (previousPhase && isTitle) byId('play').focus({ preventScroll: true });
  if (previousPhase === 'paused' && game.phase === 'playing') canvas.focus({ preventScroll: true });
  if (!modal) return;
  clearInput();
  if (won) saveRecord();
  const finalStage = game.level === STAGES.length - 1;
  byId('result-label').textContent = paused ? 'Paused' : won ? 'Stage cleared' : 'Stage lost';
  byId('result-title').textContent = paused ? 'Take a breather' : won ? (finalStage ? 'Crown claimed!' : 'Trail conquered!') : 'Off the trail';
  byId('result-detail').textContent = paused ? STAGES[game.level].name : won
    ? number.format(game.score) + ' points · Best ' + number.format(record[game.level] || game.score)
    : 'Retry with three hearts, or choose another stage.';
  primary.textContent = paused ? 'Resume' : lost ? 'Try again' : finalStage ? 'Stage select' : 'Next stage';
  retry.hidden = lost;
  byId('result-menu').hidden = won && finalStage;
  primary.focus({ preventScroll: true });
}

function updateHud() {
  byId('score').textContent = number.format(game.score);
  byId('combo').textContent = game.combo >= 2 ? '×' + Math.min(5, game.combo) + ' combo' : '';
  byId('run-tip').hidden = game.level > 0 || game.clock > 4.6;
  const hearts = byId('hearts');
  hearts.setAttribute('aria-label', game.hearts + (game.hearts === 1 ? ' heart' : ' hearts'));
  for (let i = 0; i < RULES.hearts; i++) hearts.children[i].classList.toggle('empty', i >= game.hearts);
  progress.setAttribute('aria-valuenow', String(Math.round(game.progress * 100)));
  progress.firstElementChild.style.transform = 'scaleX(' + game.progress + ')';
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
    case 'restart':
      start(game.level);
      return true;
    case 'select_level':
      if (!Number.isInteger(request.level) || request.level < 1 || request.level > STAGES.length) return false;
      select(request.level - 1);
      return true;
    case 'next_level':
      if (game.level + 1 >= STAGES.length) return false;
      start(game.level + 1);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      syncPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncPhase();
      return true;
    case 'jump':
      if (game.phase !== 'playing') return false;
      game.requestJump();
      return true;
    case 'steer':
      if (game.phase !== 'playing' || !Number.isFinite(request.x)) return false;
      bridgeAxis = clamp(request.x, -1, 1);
      return true;
    case 'left':
    case 'right':
    case 'stop':
      if (game.phase !== 'playing') return false;
      bridgeAxis = request.type === 'left' ? -1 : request.type === 'right' ? 1 : 0;
      return true;
    default:
      return false;
  }
}

function runSelfTests() {
  // Use fresh simulations so these checks leave the live run and its timer untouched.
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const test = new Game();
  const staged = STAGES.map((_, index) => createCourse(index));
  const tests = {
    authoredStages: check(staged.length === 8 && staged.every(course => course.platforms.length >= 7
      && course.platforms.every((island, i) => i === 0 || island.z < course.platforms[i - 1].z)
      && course.coins.length > 0 && course.enemies.length > 0), 'Eight ordered routes with coins and guards'),
  };
  test.step(1 / 60);
  test.reset();
  const z = test.player.z;
  test.step(1 / 60, { axis: 1 });
  test.phase = 'paused';
  test.step(1 / 60);
  tests.activeTick = check(test.tick === 1 && test.player.z < z && test.player.x > 0, 'Steering and time advance during play and freeze while paused');
  test.phase = 'playing';
  test.requestJump();
  test.step(1 / 60);
  tests.jump = check(test.player.y > 0 && test.player.platform === null, 'A buffered jump leaves the ground');
  test.reset();
  const coin = test.coins[1];
  const island = test.platforms[coin.platform];
  Object.assign(test.player, { platform: island.id, x: island.x + coin.offset, y: island.y, z: coin.z });
  test.step(1 / 60);
  tests.pickup = check(coin.taken && test.collected > 0 && test.score >= RULES.coinScore, 'A nearby coin is collected and scored');
  test.hearts = 2;
  test.player.platform = null;
  test.player.y = -4;
  test.step(1 / 60);
  const recovered = test.hearts === 1 && test.player.platform === test.checkpoint && test.phase === 'playing';
  test.recover = 0;
  test.player.platform = null;
  test.player.y = -4;
  test.step(1 / 60);
  tests.recovery = check(recovered && test.phase === 'gameover', 'Falls spend a heart and recover until the final heart is lost');
  test.reset();
  Object.assign(test.player, { platform: test.gate.id, x: test.gate.x, y: test.gate.y, z: test.gate.z + 0.03 });
  test.step(1 / 60);
  tests.stageClear = check(test.phase === 'victory' && test.progress === 1 && test.score === RULES.clearScore * RULES.hearts,
    'Touching the gate ends the stage and awards the clear bonus');
  return tests;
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
    return { score: game.score, level: game.level + 1, tick: game.tick, coins: game.collected,
      hearts: game.hearts, combo: game.combo, stomps: game.stomps, progress: game.progress };
  },
  sendAction,
  runSelfTests,
};

canvas.tabIndex = -1;
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('previous').addEventListener('click', () => { audio.unlock(); select(game.level - 1); audio.play('select'); });
byId('forward').addEventListener('click', () => { audio.unlock(); select(game.level + 1); audio.play('select'); });
retry.addEventListener('click', () => sendAction('restart'));
byId('result-menu').addEventListener('click', () => select(game.level));
primary.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) select(game.level);
});
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, playerX: game.player.x, dragged: false, jumped: false };
  target = game.player.x;
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer.dragged ||= Math.abs(dx) > 8 || Math.abs(dy) > 8;
  target = clamp(pointer.playerX + dx * 9.6 / canvas.clientWidth, -RULES.steerLimit, RULES.steerLimit);
  if (!pointer.jumped && dy < -26 && -dy > Math.abs(dx) * 0.66) {
    pointer.jumped = true;
    game.requestJump();
  }
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  if (!pointer.dragged) game.requestJump();
  pointer = null;
});
function cancelPointer(event) {
  if (pointer?.id === event.pointerId) {
    pointer = null;
    target = null;
  }
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

window.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !veil.hidden) {
    const buttons = [...veil.querySelectorAll('button:not([hidden])')];
    const at = buttons.indexOf(document.activeElement);
    if (at < 0 || (at === 0 && event.shiftKey) || (at === buttons.length - 1 && !event.shiftKey)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
    return;
  }
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  if (jumpKeys.includes(event.code) && !(event.code === 'Space' && event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (!event.repeat) game.requestJump();
  }
  if (leftKeys.includes(event.code) || rightKeys.includes(event.code)) {
    event.preventDefault();
    target = null;
    drivenKeys.add(event.code);
  }
});

window.addEventListener('keyup', event => drivenKeys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

try {
  renderer = new Renderer(canvas, byId('effects'));
  renderer.load(game);
} catch (error) {
  byId('render-error').hidden = false;
  console.error(error);
}
showStage();
syncPhase();

let lastTime;
function frame(time) {
  const dt = lastTime === undefined ? 0 : clamp((time - lastTime) / 1000, 0, 0.05);
  lastTime = time;
  if (game.phase === 'playing' && dt > 0) {
    const keys = Number(rightKeys.some(code => drivenKeys.has(code))) - Number(leftKeys.some(code => drivenKeys.has(code)));
    game.step(dt, { axis: keys || bridgeAxis, target: keys || bridgeAxis ? null : target });
    for (const event of game.events.splice(0)) {
      renderer?.burst(event);
      audio.play(event.type, game.combo);
    }
    updateHud();
    syncPhase();
  }
  if (renderer) {
    renderer.resize(cabinet.clientWidth, cabinet.clientHeight);
    renderer.draw(game, dt);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('chubby-hero-run');
