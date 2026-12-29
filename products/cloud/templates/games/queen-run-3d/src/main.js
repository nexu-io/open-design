import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTES, TRACK } from './config.js';
import { RunwayGame, clamp, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('runway');
const game = new RunwayGame();
const audio = createAudio();
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
const scoreFormat = new Intl.NumberFormat('en');
const menu = byId('stage');
const hud = byId('hud');
const bar = byId('progress-fill');
const stainPips = [...byId('stains').children];
let renderer;
let muted = false;
let needsPaint = false;
let lastPhase;
let lastIndex;
let previousTime = 0;
let pointer = null;

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type;
  switch (name) {
    case 'start':
    case 'restart':
      game.start(name === 'start' && Number.isInteger(action?.level) ? action.level - 1 : game.index);
      audio.unlock();
      audio.cue('start');
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pointer = null;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      audio.unlock();
      break;
    case 'next_level':
      if (game.index >= LEVELS.length - 1) return false;
      game.start(game.index + 1);
      audio.unlock();
      audio.cue('start');
      break;
    case 'left':
    case 'right':
    case 'swipe_left':
    case 'swipe_right':
      if (game.phase !== 'playing' || game.pose > 0) return false;
      game.steer(name.endsWith('left') ? -1 : 1);
      break;
    case 'steer':
      if (!Number.isFinite(action?.direction) || action.direction === 0) return false;
      return sendAction(action.direction < 0 ? 'left' : 'right');
    default:
      return false;
  }
  sync();
  return true;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase: phaseNames[game.phase] ?? game.phase,
      result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick,
      combo: game.combo, bestCombo: game.bestCombo, stains: game.stains,
      collected: game.collected, progress: game.player.z / game.finish,
      target: game.level.goal,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [i, level] of LEVELS.entries()) {
  const number = String(i + 1).padStart(2, '0');
  menu.add(new Option(`${number}  /  ${level.name}`, String(i)));
}

function sync() {
  if (lastIndex !== game.index) {
    lastIndex = game.index;
    const palette = PALETTES[game.level.theme];
    document.documentElement.style.setProperty('--accent', `#${palette.neon.toString(16).padStart(6, '0')}`);
    menu.value = String(game.index);
    byId('stage-theme-name').textContent = `${palette.label} theme`;
    byId('show-theme').textContent = palette.label;
    byId('show-number').textContent = `Show ${game.index + 1} / ${LEVELS.length}`;
    byId('show-name').textContent = game.level.name;
    byId('goal').textContent = `/ ${scoreFormat.format(game.level.goal)}`;
  }
  if (lastPhase !== game.phase) {
    lastPhase = game.phase;
    needsPaint = true;
    const title = game.phase === 'title';
    const paused = game.phase === 'paused';
    const finished = Boolean(game.result);
    hud.hidden = title || finished;
    byId('title').hidden = !title;
    byId('pause-screen').hidden = !paused;
    byId('finish-screen').hidden = !finished;
    byId('pause').hidden = title || paused || finished;
    if (paused) byId('resume').focus({ preventScroll: true });
    if (finished) {
      const won = game.result === 'win';
      const last = game.index === LEVELS.length - 1;
      byId('finish-eyebrow').textContent = game.level.name;
      byId('finish-heading').textContent = won ? (last ? 'Couture Queen' : 'Show won') : 'Show over';
      byId('finish-message').textContent = won ? (last ? 'You owned the finale.' : 'The next runway is ready.') :
        game.stains >= TRACK.maxStains ? 'Three mud splashes ended your run.' : `Reach ${scoreFormat.format(game.level.goal)} points to win this show.`;
      byId('finish-score').textContent = scoreFormat.format(game.score);
      byId('finish-combo').textContent = `×${game.bestCombo}`;
      byId('finish-action').textContent = won && !last ? 'NEXT SHOW' : 'PLAY AGAIN';
      byId('finish-action').focus({ preventScroll: true });
      audio.cue(game.result);
    }
  }
  if (!hud.hidden) {
    const percent = Math.floor(100 * game.player.z / game.finish);
    bar.style.transform = `scaleX(${game.player.z / game.finish})`;
    bar.parentElement.setAttribute('aria-valuenow', String(percent));
    byId('score').textContent = scoreFormat.format(game.score);
    byId('combo').textContent = game.combo >= 2 ? `×${game.combo} style streak` : '';
    stainPips.forEach((pip, i) => pip.classList.toggle('used', i < game.stains));
    byId('stains').setAttribute('aria-label', `${TRACK.maxStains - game.stains} clean chances left`);
  }
}

function chooseShow() {
  game.prepare();
  pointer = null;
  sync();
  byId('play').focus({ preventScroll: true });
}

menu.addEventListener('change', () => {
  game.prepare(Number(menu.value));
  sync();
});
byId('play').addEventListener('click', () => {
  sendAction('start');
  canvas.focus({ preventScroll: true, focusVisible: false });
});
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('resume').addEventListener('click', () => {
  sendAction('resume');
  canvas.focus({ preventScroll: true, focusVisible: false });
});
byId('exit-pause').addEventListener('click', chooseShow);
byId('exit-finish').addEventListener('click', chooseShow);
byId('finish-action').addEventListener('click', () => {
  sendAction(game.result === 'win' && game.index < LEVELS.length - 1 ? 'next_level' : 'restart');
  canvas.focus({ preventScroll: true, focusVisible: false });
});
byId('sound').addEventListener('click', event => {
  muted = !muted;
  audio.setMuted(muted);
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id) return;
  const dx = event.clientX - pointer.x;
  if (Math.abs(dx) >= 29 && Math.abs(dx) > Math.abs(event.clientY - pointer.y) * 0.85) {
    sendAction(dx < 0 ? 'left' : 'right');
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  }
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (event.pointerId === pointer?.id) pointer = null;
  });
}
window.addEventListener('keydown', event => {
  if (event.repeat || event.target === menu) return;
  const key = event.key.toLowerCase();
  if (key === 'escape' || key === 'p') {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
  } else if (['arrowleft', 'arrowright', 'a', 'd'].includes(key)) {
    if (sendAction(key === 'arrowleft' || key === 'a' ? 'left' : 'right')) event.preventDefault();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function frame(now) {
  const dt = previousTime ? clamp((now - previousTime) / 1000, 0, 0.045) : 0;
  previousTime = now;
  if (game.phase === 'playing') {
    game.step(dt);
    for (const event of game.events.splice(0)) {
      renderer?.showEvent(event, game);
      audio.cue(event.item?.type ?? 'pose');
    }
    sync();
  }
  audio.update(game.phase === 'playing' && game.pose === 0);
  if (game.phase !== 'paused' || needsPaint) renderer?.render(game, dt);
  needsPaint = false;
  requestAnimationFrame(frame);
}

sync();
try {
  renderer = createRenderer(canvas, byId('effects'));
} catch (error) {
  console.error(error);
  byId('error').hidden = false;
  byId('title').hidden = true;
  byId('game-controls').hidden = true;
}
requestAnimationFrame(frame);
bootstrapGameSdk('queen-run-3d');
