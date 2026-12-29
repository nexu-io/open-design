import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, WEAPONS } from './config.js';
import { clamp, createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const s = game.state;
const audio = createAudio();
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'scene', 'world-labels', 'title', 'stage', 'start', 'hud', 'operation', 'district', 'progress', 'score',
  'boss', 'boss-name', 'boss-hp', 'boss-bar', 'danger', 'steering', 'squad', 'weapon', 'pause', 'overlay',
  'result-label', 'result-title', 'result-detail', 'continue', 'retry', 'menu', 'sound', 'error',
].map(id => [id, byId(id)]));
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let resultAction = 'resume';
let previousPhase;
let previousStage;
let drag;
let renderer;
const held = new Set();

function sendAction(action) {
  const before = s.phase;
  const applied = game.action(action);
  if (!applied) return false;
  if (s.phase !== before || s.tick === 0) refresh();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[s.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: s.x, z: s.distance } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: s.tick, score: s.score, level: s.level + 1, squad: s.squad, weapon: s.weapon,
      combo: s.combo, distance: s.distance, bossHp: s.boss?.hp ?? 0,
    };
  },
  sendAction,
  runSelfTests,
};

const write = (node, value) => {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
};
const number = value => String(value).padStart(2, '0');

function refresh() {
  if (previousStage !== s.level) {
    ui.stage.value = String(s.level + 1);
    write(ui.operation, 'OPERATION ' + number(s.level + 1) + ' / ' + LEVELS.length);
    write(ui.district, s.stage.name);
    write(ui['boss-name'], s.stage.boss.toUpperCase());
    previousStage = s.level;
  }
  if (previousPhase !== s.phase) {
    const focusWasInGame = document.querySelector('.game').contains(document.activeElement);
    const showResult = ['paused', 'victory', 'gameover'].includes(s.phase);
    ui.title.hidden = s.phase !== 'title';
    ui.hud.hidden = s.phase === 'title';
    ui.hud.inert = showResult;
    ui.overlay.hidden = !showResult;
    if (s.phase !== 'playing') {
      drag = undefined;
      held.clear();
    }

    if (showResult) {
      const paused = s.phase === 'paused';
      const victory = s.phase === 'victory';
      const last = s.level === LEVELS.length - 1;
      write(ui['result-label'], 'OPERATION ' + number(s.level + 1) + ' / ' + s.stage.name.toUpperCase());
      write(ui['result-title'], paused ? 'Operation paused' : victory ? last ? 'Campaign cleared' : 'Route cleared' : 'Squad down');
      write(ui['result-detail'], paused ? 'Your squad is holding position.' : s.score.toLocaleString() + ' points · Best combo ×' + s.bestCombo);
      resultAction = paused ? 'resume' : victory ? last ? 'title' : 'next_level' : 'restart';
      write(ui.continue, paused ? 'RESUME' : victory ? last ? 'OPERATIONS' : 'NEXT OPERATION' : 'RETRY');
      ui.retry.hidden = !paused;
      ui.menu.hidden = victory && last;
      if (focusWasInGame) ui['result-title'].focus();
    } else if (focusWasInGame && previousPhase) {
      if (s.phase === 'title') ui.start.focus();
      else ui.scene.focus({ preventScroll: true });
    }
    previousPhase = s.phase;
  }

  write(ui.score, String(s.score).padStart(5, '0'));
  write(ui.squad, number(s.squad));
  write(ui.weapon, WEAPONS[s.weapon - 1]);
  const progress = Math.min(1, s.distance / Math.max(1, s.length - 15) * 0.94);
  const displayed = s.phase === 'victory' ? 1 : progress;
  ui.progress.firstElementChild.style.transform = 'scaleX(' + displayed + ')';
  ui.progress.setAttribute('aria-valuenow', Math.floor(displayed * 100));
  ui.boss.hidden = !(s.boss && s.boss.hp > 0);
  if (!ui.boss.hidden) {
    const fraction = s.boss.hp / s.boss.maxHp;
    write(ui['boss-hp'], Math.ceil(fraction * 100) + '%');
    ui['boss-bar'].style.transform = 'scaleX(' + fraction + ')';
  }
  ui.danger.hidden = !s.warning || s.phase !== 'playing';
  ui.steering.hidden = s.time > 3.4 || Boolean(s.warning) || s.phase !== 'playing';
}

for (const [index, level] of LEVELS.entries()) {
  ui.stage.add(new Option(number(index + 1) + '  /  ' + level.name, String(index + 1)));
}
ui.scene.tabIndex = -1;
ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) }));
ui.start.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.continue.addEventListener('click', () => {
  audio.unlock();
  sendAction(resultAction);
});
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.menu.addEventListener('click', () => sendAction('title'));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', String(muted));
  write(ui.sound, muted ? 'SOUND OFF' : 'SOUND ON');
});

ui.scene.addEventListener('pointerdown', event => {
  if (s.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  drag = { id: event.pointerId, x: event.clientX, target: s.x };
  ui.scene.setPointerCapture(event.pointerId);
});
ui.scene.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.id) return;
  const x = drag.target + (event.clientX - drag.x) * (2 * RULES.edge / ui.scene.clientWidth);
  game.action({ type: 'steer', x });
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.scene.addEventListener(type, event => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
}
const directions = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
window.addEventListener('keydown', event => {
  if (event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' && (s.phase === 'playing' || s.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(s.phase === 'playing' ? 'pause' : 'resume');
  } else if (s.phase === 'playing' && directions[event.code]) {
    event.preventDefault();
    audio.unlock();
    held.add(event.code);
  }
});
window.addEventListener('keyup', event => {
  if (!held.delete(event.code) || held.size || drag) return;
  game.action({ type: 'steer', x: s.x });
});
window.addEventListener('blur', () => sendAction('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

let lastFrame;
function frame(timestamp) {
  const dt = clamp((timestamp - (lastFrame ?? timestamp)) / 1000, 0, 1 / 24);
  lastFrame = timestamp;
  if (held.size && !drag) {
    const direction = [...held].reduce((sum, code) => sum + directions[code], 0);
    game.action({ type: 'steer', x: s.x + Math.sign(direction) * RULES.steer * dt });
  }
  game.update(dt);
  const events = game.drain();
  audio.play(events, s);
  renderer.draw(s, dt, events);
  refresh();
  requestAnimationFrame(frame);
}

refresh();
try {
  renderer = createRenderer(ui.scene, ui['world-labels']);
  requestAnimationFrame(frame);
} catch (error) {
  ui.error.hidden = false;
  ui.start.disabled = true;
  console.error(error);
}
bootstrapGameSdk('breakout-fire');
