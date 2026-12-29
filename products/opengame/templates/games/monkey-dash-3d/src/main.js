import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { Runner, selfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const game = new Runner();
const audio = createAudio();
const shell = document.querySelector('.game');
const canvas = document.querySelector('canvas');
const byId = (id) => document.getElementById(id);
const picker = byId('stage');
const hud = document.querySelector('.hud');
const progress = document.querySelector('.progress');
const result = document.querySelector('.result');
const title = document.querySelector('.title-panel');
const popups = byId('popups');
const primary = byId('result-primary');
const sound = byId('audio');
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const aliases = { move_left: 'left', move_right: 'right', swipe_left: 'left', swipe_right: 'right', swipe_up: 'jump' };
let view, fps = 0, muted = false, lastPhase, lastLevel = -1, progressValue = -1, pointer;

window.__omGame = {
  getState() {
    const { x, z } = game.player;
    const phase = phaseMap[game.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, bananas: game.bananas,
      combo: game.combo, rings: game.rings, distance: game.player.z, fps: Math.round(fps),
      entities: game.entities.length, ...(view?.stats() ?? { drawCalls: 0, triangles: 0 }),
    };
  },
  sendAction(action) {
    const name = typeof action === 'string' ? action : action?.type ?? action?.action;
    return dispatch(aliases[name] ?? name, action?.level);
  },
  runSelfTests: selfTests,
};

for (const [index, stage] of STAGES.entries()) picker.add(new Option(stage.name, index));

function renderHud() {
  const stateChanged = lastPhase !== game.phase;
  const stageChanged = lastLevel !== game.level;
  const playing = game.phase === 'playing';
  const onTitle = game.phase === 'title';
  if (stateChanged) {
    shell.dataset.phase = game.phase;
    title.hidden = !onTitle;
    hud.hidden = onTitle;
    result.hidden = onTitle || playing;
    byId('pause-button').hidden = !playing;
    pointer = undefined;
    if (!playing) popups.replaceChildren();
    if (!result.hidden) {
      const won = game.phase === 'victory';
      const paused = game.phase === 'paused';
      const last = game.level === STAGES.length - 1;
      byId('result-label').textContent = paused ? game.stage.name : won ? 'Stage clear' : 'Run ended';
      byId('result-title').textContent = paused ? 'Paused' : won ? (last ? 'Vault reached!' : 'Trail complete!') : game.reason;
      byId('result-note').textContent = paused ? 'The trail will be here when you’re ready.' :
        `${game.score.toLocaleString('en-US')} points · ${game.bananas} banana${game.bananas === 1 ? '' : 's'}`;
      primary.dataset.action = paused ? 'resume' : won && !last ? 'next_level' : 'restart';
      primary.textContent = paused ? 'Resume' : won && !last ? 'Next stage' : 'Run again';
      primary.focus({ preventScroll: true });
    } else if (onTitle && lastPhase) {
      title.querySelector('.play').focus({ preventScroll: true });
    }
    lastPhase = game.phase;
  }
  if (stageChanged) {
    const number = String(game.level + 1).padStart(2, '0');
    picker.value = String(game.level);
    byId('stage-number').textContent = `${number} / ${STAGES.length}`;
    byId('stage-tip').textContent = game.stage.tip;
    byId('hud-stage-number').textContent = number;
    byId('hud-stage').textContent = game.stage.name;
    lastLevel = game.level;
  }
  if (onTitle) return;
  const percent = Math.round(game.player.z / game.stage.length * 100);
  if (progressValue !== percent) {
    progressValue = percent;
    byId('progress-fill').style.transform = `scaleX(${percent / 100})`;
    progress.setAttribute('aria-valuenow', percent);
  }
  const score = game.score.toLocaleString('en-US');
  if (byId('score').textContent !== score) byId('score').textContent = score;
  if (+byId('bananas').textContent !== game.bananas) byId('bananas').textContent = game.bananas;
  byId('boost').hidden = game.boost <= 0 || !playing;
}

function dispatch(action, level) {
  if (!game.action(action, level)) return false;
  if (action === 'start' || action === 'restart' || action === 'next_level' || action === 'title') popups.replaceChildren();
  renderHud();
  return true;
}

renderHud();
try {
  view = createRenderer(canvas, game);
} catch (error) {
  console.warn('Monkey Dash 3D renderer could not start.', error);
  document.querySelector('.render-error').hidden = false;
  title.querySelector('.play').disabled = true;
}

function popup(event) {
  if (!view || (event.type !== 'banana' && event.type !== 'boost')) return;
  const boost = event.type === 'boost';
  const point = view.screenPoint(game.player);
  const node = document.createElement('span');
  node.className = boost ? 'popup is-boost' : 'popup';
  node.textContent = boost ? 'BOOST +100' : event.multiplier > 1 ? `+${event.points} · ×${event.multiplier}` : `+${event.points}`;
  node.style.left = `${Math.min(81, Math.max(19, point.x + (game.bananas % 2 ? 5 : -5)))}%`;
  node.style.top = `${point.y}%`;
  node.addEventListener('animationend', () => node.remove(), { once: true });
  popups.append(node);
}

shell.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  dispatch(button.dataset.action);
});
picker.addEventListener('change', () => dispatch('select_level', Number(picker.value)));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  if (!muted) audio.unlock();
  sound.textContent = muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(muted));
});

const keyboard = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump', KeyR: 'restart',
};
window.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.target === picker) return;
  const { code } = event;
  let action;
  if (code === 'Escape' || code === 'KeyP') action = game.phase === 'paused' ? 'resume' : 'pause';
  else if (game.phase !== 'playing' && (code === 'Enter' || code === 'Space') && event.target.tagName !== 'BUTTON') {
    action = game.phase === 'title' ? 'start' : primary.dataset.action;
  } else if (game.phase === 'playing') action = keyboard[code];
  if (!action) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  dispatch(action);
});

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  pointer = { x: event.clientX, y: event.clientY, id: event.pointerId, acted: false };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});
function swipe(event, released = false) {
  if (pointer?.id !== event.pointerId || pointer.acted) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (Math.abs(dx) >= 20 && Math.abs(dx) > Math.abs(dy)) {
    pointer.acted = dispatch(dx < 0 ? 'left' : 'right');
  } else if (dy <= -18 || (released && Math.hypot(dx, dy) < 13)) {
    pointer.acted = dispatch('jump');
  }
}
canvas.addEventListener('pointermove', (event) => swipe(event));
canvas.addEventListener('pointerup', (event) => {
  swipe(event, true);
  if (event.pointerId === pointer?.id) pointer = undefined;
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (event.pointerId === pointer?.id) pointer = undefined;
});
function suspend() {
  pointer = undefined;
  if (game.phase === 'playing') dispatch('pause');
}
window.addEventListener('blur', suspend);
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });

let last = 0;
function frame(now) {
  const elapsed = last ? (now - last) / 1000 : 1 / 60;
  last = now;
  if (elapsed > 0) fps += (Math.min(240, 1 / elapsed) - fps) * 0.06;
  const dt = Math.min(RULES.maxStep, elapsed);
  if (!document.hidden) {
    game.step(dt);
    renderHud();
    const events = game.events.splice(0);
    for (const event of events) {
      audio.play(event);
      view?.effect(event.type, game.player);
    }
    view?.frame(game, dt);
    for (const event of events) if (game.phase === 'playing') popup(event);
    audio.update(game.phase === 'playing', game.boost > 0);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('monkey-dash-3d');
