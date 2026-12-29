import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ArcadeAudio } from './audio.js';

const byId = id => document.getElementById(id);
const arcade = byId('arcade');
const canvas = byId('field');
const title = byId('title-screen');
const hud = byId('hud');
const dialog = byId('result-screen');
const selector = byId('stage');
const sound = byId('sound');
const pause = byId('pause');
const play = byId('play');
const resultAction = byId('result-action');
const score = byId('score');
const time = byId('time');
const progress = byId('goal');
const target = byId('target');
const lives = byId('lives');
const best = byId('best');
const STORAGE_SLOT = 'fruit-slash-frenzy.best.v2';
const SOUND_SLOT = 'fruit-slash-frenzy.muted.v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function read(slot) {
  try { return sdkStorage.getItem(slot); } catch { return null; }
}

function write(slot, value) {
  try { sdkStorage.setItem(slot, String(value)); } catch { /* Storage can be disabled in a host frame. */ }
}

const game = new Game();
const renderer = new Renderer(canvas);
const audio = new ArcadeAudio(read(SOUND_SLOT) === '1');
let highScore = Math.max(0, Number(read(STORAGE_SLOT)) || 0);
let pointer = null;
let previousFrame = null;
let drawnPhase;
let drawnLevel;
let drawnStats;
let resultType;

function stopPointer() {
  if (!pointer) return;
  const { id } = pointer;
  pointer = null;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function dispatch(type, data) {
  if (!game.action(type, data)) return false;
  if (type !== 'swipe' && type !== 'slice') {
    stopPointer();
    if (['start', 'restart', 'next_level', 'title'].includes(type)) renderer.resetEffects();
    if (['start', 'restart', 'next_level'].includes(type)) audio.play('start');
    updateHud();
  } else {
    renderer.blade(data.from, data.to);
    consumeEvents();
    updateHud();
  }
  return true;
}

function consumeEvents() {
  for (const event of game.drainEvents()) {
    renderer.react(event);
    audio.play(event.kind, event.combo, event.object?.type);
  }
  if (game.score > highScore) {
    highScore = game.score;
    write(STORAGE_SLOT, highScore);
  }
  if (game.phase !== 'playing') stopPointer();
}

function format(number) { return String(number).padStart(4, '0'); }

function updateHud() {
  const levelChanged = drawnLevel !== game.level;
  if (levelChanged) {
    drawnLevel = game.level;
    selector.value = String(game.level);
    byId('round-name').textContent = game.stage.name;
    progress.max = game.stage.target;
  }
  if (drawnPhase !== game.phase || levelChanged) {
    const previousPhase = drawnPhase;
    drawnPhase = game.phase;
    arcade.dataset.phase = game.phase;
    title.hidden = game.phase !== 'title';
    hud.hidden = game.phase === 'title';
    pause.hidden = game.phase !== 'playing';
    dialog.hidden = game.phase === 'title' || game.phase === 'playing';
    if (!dialog.hidden) {
      const paused = game.phase === 'paused';
      const won = game.phase === 'victory';
      const final = won && game.level === STAGES.length - 1;
      byId('result-label').textContent = game.stage.name.toUpperCase();
      byId('result-title').textContent = paused ? 'Paused' : final ? 'Island champion!' : won ? 'Stage clear!' : 'Harvest over';
      byId('result-detail').textContent = paused ? 'Your round will be here when you return.' :
        game.strikes === 0 ? 'Three bomb strikes. Give the harvest another go.' :
          game.score + ' points · ' + game.sliced + ' fruit sliced · longest combo ' + game.bestCombo + '×';
      resultAction.textContent = paused ? 'RESUME' : won && !final ? 'NEXT STAGE' : 'PLAY AGAIN';
      resultType = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
      resultAction.focus({ preventScroll: true });
    } else if (game.phase === 'title') {
      if (previousPhase && previousPhase !== 'title') play.focus({ preventScroll: true });
    } else if (previousPhase !== 'playing') {
      canvas.focus({ preventScroll: true });
    }
  }
  const seconds = Math.ceil(game.remaining);
  const next = [game.score, seconds, game.strikes, highScore, game.stage.target].join(':');
  if (drawnStats === next) return;
  drawnStats = next;
  score.textContent = format(game.score);
  time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  progress.value = game.score;
  target.textContent = game.score >= game.stage.target ? 'TARGET MET' : game.stage.target + ' POINT TARGET';
  lives.setAttribute('aria-label', game.strikes + ' strikes left');
  [...lives.children].forEach((icon, index) => icon.classList.toggle('spent', index >= game.strikes));
  best.textContent = format(highScore);
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.lastPoint.x, z: game.lastPoint.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, strikes: game.strikes,
      sliced: game.sliced, missed: game.missed, combo: game.combo, bestCombo: game.bestCombo,
      bestScore: highScore, timeRemaining: game.remaining, target: game.stage.target,
    };
  },
  sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    const data = action?.payload ?? action ?? {};
    if (type === 'slice' || type === 'swipe') {
      // Bridge swipes use logical playfield pixels, independent of viewport and pixel density.
      const from = data.from ?? { x: data.x1, y: data.y1 };
      const to = data.to ?? { x: data.x2, y: data.y2 };
      return dispatch(type, { from, to });
    }
    return dispatch(type, data);
  },
  runSelfTests,
};

for (const [level, stage] of STAGES.entries()) {
  selector.add(new Option(String(level + 1).padStart(2, '0') + ' / ' + stage.name, String(level)));
}

function soundLabel() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

soundLabel();
updateHud();

function control(type) {
  audio.unlock();
  dispatch(type);
}

play.addEventListener('click', () => control('start'));
pause.addEventListener('click', () => control('pause'));
resultAction.addEventListener('click', () => control(resultType));
byId('menu').addEventListener('click', () => control('title'));
selector.addEventListener('change', () => dispatch('select', { level: Number(selector.value) }));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  write(SOUND_SLOT, Number(audio.muted));
  soundLabel();
});

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const point = renderer.point(event.clientX, event.clientY);
  if (point.x < 0 || point.x > FIELD.width || point.y < 0 || point.y > FIELD.height) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, point };
});

function extendSwipe(event) {
  if (event.pointerId !== pointer?.id) return;
  const coalesced = event.getCoalescedEvents?.();
  for (const sample of coalesced?.length ? coalesced : [event]) {
    if (!pointer) break;
    const from = pointer.point;
    const to = renderer.point(sample.clientX, sample.clientY);
    if (Math.hypot(to.x - from.x, to.y - from.y) < RULES.minSwipe) continue;
    pointer.point = to;
    dispatch('swipe', { from, to });
  }
}

canvas.addEventListener('pointermove', extendSwipe);
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer?.id) return;
  extendSwipe(event);
  stopPointer();
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId === pointer?.id) stopPointer();
  });
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    control(game.phase === 'playing' ? 'pause' : 'resume');
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden) dispatch('pause');
});
window.addEventListener('resize', () => {
  stopPointer();
  renderer.resize();
});

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.max(0, Math.min((now - previousFrame) / 1000, 0.04));
  previousFrame = now;
  if (game.phase === 'playing') {
    game.step(dt);
    consumeEvents();
    updateHud();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('fruit-slash-frenzy');
