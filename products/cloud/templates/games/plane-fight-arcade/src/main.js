import { bootstrapGameSdk } from './sdk.js';
import { FIELD, PILOT, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const game = new Game();
const audio = new FlightAudio();
const byId = id => document.getElementById(id);
const canvas = byId('flight');
const renderer = new Renderer(canvas);
const screens = { title: byId('title-screen'), hud: byId('hud'), debrief: byId('debrief') };
const stageSelect = byId('stage');
const play = byId('play');
const advance = byId('continue');
const bomb = byId('bomb');
const pause = byId('pause');
const keys = new Set();
const directions = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};
let pointer = null;
let shownPhase = null;
let endDelay = 0;
let hudSignature = '';
let displayedBoss = null;

const bridge = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};
window.__omGame = bridge;

canvas.tabIndex = -1;
for (const [i, stage] of STAGES.entries()) {
  stageSelect.add(new Option(stageNumber(i) + ' · ' + stage.name, String(i)));
}

const hullPips = Array.from({ length: PILOT.hull }, () => {
  const pip = document.createElement('i');
  pip.setAttribute('aria-hidden', 'true');
  byId('hull').append(pip);
  return pip;
});

function stageNumber(index) {
  return 'STAGE ' + String(index + 1).padStart(2, '0');
}

function selectStage(index) {
  game.select(index);
  stageSelect.value = String(game.level);
  byId('stage-number').textContent = stageNumber(game.level) + ' / ' + STAGES.length;
  byId('stage-name').textContent = game.stage.name;
  byId('prev-stage').disabled = game.level === 0;
  byId('next-stage').disabled = game.level === STAGES.length - 1;
}

function stopSteering() {
  keys.clear();
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  game.target = null;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      audio.unlock();
      game.begin();
      break;
    case 'restart':
      audio.unlock();
      game.begin();
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      break;
    case 'next_level':
      if (!game.nextLevel()) return false;
      break;
    case 'select_stage':
      if (game.phase !== 'title' || !Number.isInteger(action.level)) return false;
      selectStage(action.level - 1);
      return true;
    case 'menu':
      game.phase = 'title';
      selectStage(game.level);
      break;
    case 'move':
      return game.setTarget(action.x, action.z ?? action.y);
    case 'bomb':
      audio.unlock();
      if (!game.bomb()) return false;
      if (game.phase === 'victory') endDelay = 0.65;
      updateHud();
      return true;
    default:
      return false;
  }
  stopSteering();
  if (type !== 'pause' && type !== 'resume') {
    renderer.reset();
    endDelay = 0;
  }
  updateHud();
  return true;
}

function updateHud() {
  const phase = game.phase;
  const ending = phase === 'victory' || phase === 'gameover';
  const waiting = ending && endDelay > 0;
  const uiPhase = waiting ? 'settling' : phase;
  if (uiPhase !== shownPhase) {
    shownPhase = uiPhase;
    screens.title.hidden = phase !== 'title';
    screens.hud.hidden = phase === 'title';
    screens.debrief.hidden = phase === 'title' || phase === 'playing' || waiting;
    pause.disabled = phase !== 'playing';
    if (phase === 'playing') canvas.focus({ preventScroll: true });
    if (phase === 'title' && document.activeElement !== document.body) play.focus({ preventScroll: true });
    if (phase === 'paused' || (ending && !waiting)) {
      const won = phase === 'victory';
      const final = won && game.level === STAGES.length - 1;
      byId('debrief-label').textContent = stageNumber(game.level) + '  /  ' + game.stage.name;
      byId('debrief-title').textContent = phase === 'paused' ? 'Flight paused'
        : final ? 'Skies secured' : won ? 'Stage cleared' : 'Fighter down';
      byId('debrief-detail').textContent = phase === 'paused' ? 'Drag to steer. Tap Bomb to clear incoming fire.'
        : 'Score  ' + game.score.toLocaleString();
      advance.textContent = phase === 'paused' ? 'RESUME' : won && !final ? 'NEXT STAGE' : 'PLAY AGAIN';
      advance.focus({ preventScroll: true });
    }
  }
  if (phase === 'title') return;
  const { score, hull, bombs } = game.getStats();
  const signature = [game.level, score, hull, bombs, phase].join(':');
  if (signature !== hudSignature) {
    hudSignature = signature;
    byId('score').value = String(score).padStart(6, '0');
    byId('sector').textContent = stageNumber(game.level);
    byId('hull').setAttribute('aria-label', hull + ' of ' + PILOT.hull + ' hull remaining');
    hullPips.forEach((pip, i) => pip.classList.toggle('active', i < hull));
    byId('bomb-count').textContent = bombs;
    bomb.disabled = bombs === 0 || phase !== 'playing';
  }
  const boss = game.boss;
  if (boss !== displayedBoss) {
    displayedBoss = boss;
    byId('boss').hidden = !boss;
    if (boss) byId('boss-name').textContent = game.stage.boss;
  }
  if (boss) byId('boss-hull').value = Math.max(0, boss.hp / boss.maxHp);
}

function pointOnField(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * FIELD.width / bounds.width,
    y: (event.clientY - bounds.top) * FIELD.height / bounds.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  const origin = pointOnField(event);
  const { x, y } = game.player;
  pointer = { id: event.pointerId, origin, x, y };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = pointOnField(event);
  game.setTarget(pointer.x + point.x - pointer.origin.x, pointer.y + point.y - pointer.origin.y);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

document.addEventListener('keydown', event => {
  if (event.target === stageSelect) return;
  const playing = game.phase === 'playing';
  if (playing && Object.hasOwn(directions, event.code)) {
    keys.add(event.code);
    event.preventDefault();
  } else if ((event.code === 'KeyP' || event.code === 'Escape') && (playing || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(playing ? 'pause' : 'resume');
  } else if (playing && event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (!event.repeat) sendAction('bomb');
  }
});
document.addEventListener('keyup', event => {
  if (!keys.delete(event.code)) return;
  if (keys.size === 0 && !pointer) game.target = null;
});
window.addEventListener('blur', stopSteering);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

byId('prev-stage').addEventListener('click', () => selectStage(game.level - 1));
byId('next-stage').addEventListener('click', () => selectStage(game.level + 1));
stageSelect.addEventListener('change', () => selectStage(Number(stageSelect.value)));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
bomb.addEventListener('click', () => sendAction('bomb'));
byId('menu').addEventListener('click', () => sendAction('menu'));
advance.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

let last = performance.now();
let sceneTime = 0;
function frame(now) {
  const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000));
  last = now;
  if (game.phase !== 'paused') {
    sceneTime += dt;
    endDelay = Math.max(0, endDelay - dt);
    if (keys.size && !pointer) {
      let dx = 0;
      let dy = 0;
      for (const code of keys) {
        dx += directions[code][0];
        dy += directions[code][1];
      }
      game.setTarget(game.player.x + dx * 100, game.player.y + dy * 100);
    }
    game.update(dt);
    for (const event of game.events.splice(0)) {
      if (game.phase === 'title') continue;
      if (event.type === 'victory' || (event.type === 'hit' && event.fatal)) endDelay = 0.65;
      renderer.consume(event);
      audio.play(event);
    }
    renderer.update(dt);
  }
  renderer.draw(game, sceneTime);
  updateHud();
  requestAnimationFrame(frame);
}

selectStage(0);
updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('plane-fight-arcade');
