import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { MODES, STAGES, TRACK, clamp } from './config.js';
import { RhythmGame, runSelfTests } from './game.js';
import { TrackRenderer } from './renderer.js';
import { RhythmAudio } from './audio.js';

const game = new RhythmGame();
const audio = new RhythmAudio();
const byId = (id) => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('track');
const stageField = byId('stage');
const colors = { title: 'ready', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'music-ball-3d.records.v2';
const PLAYER_ID = 'player-1';
const modeButtons = Array.from(document.querySelectorAll('[data-mode]'));
const directions = new Set();
let renderer;
let pointer = null;
let scoreRecords = {};
let resultAction = 'restart';
let hudSignature = '';

window.__omGame = {
  getState() {
    const phase = colors[game.phase] || game.phase;
    return {
      selfId: PLAYER_ID,
      players: { [PLAYER_ID]: { connected: true, x: game.x, z: game.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

try {
  const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
  if (stored && typeof stored === 'object') scoreRecords = stored;
} catch {
  // Storage can be unavailable in an embedded preview.
}

function recordId() {
  return game.mode + ':' + game.level;
}

function stageLabel(index) {
  return String(index + 1).padStart(2, '0') + '  ·  ' + STAGES[index].name;
}

function clearInput() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  directions.clear();
}

function resolveSelection(level, mode) {
  const index = Number.isFinite(level) ? clamp(Math.trunc(level) - 1, 0, STAGES.length - 1) : game.level;
  const rule = typeof mode === 'string' && Object.hasOwn(MODES, mode) ? mode : game.mode;
  return [index, rule];
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  switch (type) {
    case 'steer':
    case 'move':
      if (game.phase !== 'playing' || !Number.isFinite(data.x)) return false;
      game.steer(data.x);
      return true;
    case 'left':
    case 'right':
      if (game.phase !== 'playing') return false;
      game.steer(game.targetX + (type === 'left' ? -1 : 1) * TRACK.laneSpacing);
      return true;
    case 'start':
    case 'restart':
    case 'next_level': {
      if (type === 'next_level' && game.level + 1 >= STAGES.length) return false;
      clearInput();
      const level = type === 'next_level' ? game.level + 2 : data.level;
      game.start(...resolveSelection(level, data.mode));
      renderer?.clear();
      audio.unlock();
      break;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      audio.unlock();
      break;
    case 'select_stage':
    case 'select_mode':
    case 'menu':
      if (type !== 'menu' && game.phase !== 'title') return false;
      clearInput();
      game.configure(...resolveSelection(data.level, data.mode));
      game.phase = 'title';
      renderer?.clear();
      break;
    default:
      return false;
  }
  syncScreen();
  if (type === 'menu') byId('play').focus({ preventScroll: true });
  return true;
}

function syncScreen() {
  const { phase, level, mode, stage, rules } = game;
  const title = phase === 'title';
  const running = phase === 'playing';
  const paused = phase === 'paused';
  const ended = phase === 'victory' || phase === 'gameover';
  cabinet.style.setProperty('--accent', stage.colors.accent);
  byId('title-screen').hidden = !title;
  byId('result-wrap').hidden = title || running;
  byId('hud').hidden = title || ended;
  byId('pause').disabled = !running;
  stageField.value = level + 1;
  byId('previous').disabled = level === 0;
  byId('next').disabled = level === STAGES.length - 1;
  byId('tempo').textContent = Math.round(stage.bpm * rules.tempo) + ' BPM';
  const best = Number(scoreRecords[recordId()]) || 0;
  byId('mode-detail').textContent = (mode === 'flow' ? '3 lives' : '1 life · tighter tiles') + (best ? ' · Best ' + best : '');
  modeButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
  if (paused || ended) showResult(paused);
  syncHud();
}

function showResult(paused) {
  const won = game.phase === 'victory';
  const finalStage = game.level === STAGES.length - 1;
  byId('result-stage').textContent = stageLabel(game.level) + ' / ' + game.rules.label;
  byId('result-title').textContent = paused ? 'Paused' : won ? (finalStage ? 'Final stage cleared' : 'Stage cleared') : 'Beat dropped';
  byId('result-note').textContent = paused ? 'Ready when you are.' : won
    ? (game.misses ? 'You made it to the final beat.' : 'Every tile landed.')
    : 'Drag toward the center of the next tile.';
  byId('result-stats').hidden = paused;
  byId('result-score').textContent = game.score;
  byId('result-perfect').textContent = game.perfect + '/' + game.tiles.length;
  byId('result-combo').textContent = game.bestCombo + '×';
  resultAction = paused ? 'resume' : won && !finalStage ? 'next_level' : 'restart';
  byId('result-action').textContent = paused ? 'Resume' : resultAction === 'next_level' ? 'Next stage' : 'Play again';
  byId('replay').hidden = resultAction !== 'next_level';
  byId('result-title').focus({ preventScroll: true });
}

function syncHud() {
  const stats = game.stats();
  const signature = [stats.level, game.mode, stats.score, stats.combo, stats.lives, stats.beat].join();
  if (signature === hudSignature) return;
  hudSignature = signature;
  byId('score').textContent = String(stats.score).padStart(4, '0');
  byId('combo').textContent = stats.combo + '×';
  byId('streak').hidden = stats.combo < 2;
  byId('run-stage').textContent = stageLabel(game.level);
  byId('drag-hint').hidden = stats.beat >= 3;
  byId('progress-label').textContent = stats.beat + ' / ' + stats.total;
  byId('progress').setAttribute('aria-valuemax', stats.total);
  byId('progress').setAttribute('aria-valuenow', stats.beat);
  byId('progress-fill').style.transform = 'scaleX(' + stats.beat / stats.total + ')';
  const lives = byId('lives');
  lives.setAttribute('aria-label', stats.lives + ' lives remaining');
  lives.replaceChildren(...Array.from({ length: game.rules.lives }, (_, index) => {
    const icon = document.createElement('i');
    icon.className = index < stats.lives ? '' : 'empty';
    return icon;
  }));
}

function finishRun() {
  clearInput();
  const slot = recordId();
  if (game.score > (scoreRecords[slot] || 0)) {
    scoreRecords[slot] = game.score;
    try {
      sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(scoreRecords));
    } catch {
      // Keep the in-memory record for this visit.
    }
  }
  audio.finish(game.phase === 'victory', game.stage.root);
  syncScreen();
}

STAGES.forEach((_, index) => stageField.add(new Option(stageLabel(index), index + 1)));
stageField.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageField.value) }));
byId('previous').addEventListener('click', () => sendAction({ type: 'select_stage', level: game.level }));
byId('next').addEventListener('click', () => sendAction({ type: 'select_stage', level: game.level + 2 }));
modeButtons.forEach((button) => button.addEventListener('click', () => sendAction({ type: 'select_mode', mode: button.dataset.mode })));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('result-action').addEventListener('click', () => sendAction(resultAction));
byId('replay').addEventListener('click', () => sendAction('restart'));
byId('menu').addEventListener('click', () => sendAction('menu'));
byId('sound').addEventListener('click', (event) => {
  audio.setEnabled(!audio.enabled);
  event.currentTarget.setAttribute('aria-pressed', String(audio.enabled));
  event.currentTarget.textContent = audio.enabled ? 'Sound on' : 'Sound off';
});

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  pointer = { id: event.pointerId, screenX: event.clientX, startX: game.targetX };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId || game.phase !== 'playing') return;
  const scale = canvas.clientWidth / (TRACK.steerLimit * 2.1);
  sendAction({ type: 'steer', x: pointer.startX + (event.clientX - pointer.screenX) / scale });
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

const keyboard = { ArrowLeft: -1, ArrowRight: 1, a: -1, d: 1 };
window.addEventListener('keydown', (event) => {
  const input = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (input === 'Escape' && !event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  if (!Object.hasOwn(keyboard, input) || game.phase !== 'playing') return;
  event.preventDefault();
  directions.add(input);
});
window.addEventListener('keyup', (event) => directions.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', () => sendAction('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

syncScreen();
try {
  renderer = new TrackRenderer(canvas, byId('landings'));
} catch (error) {
  byId('render-message').hidden = false;
  byId('play').disabled = true;
  console.error('Could not initialize the 3D track.', error);
}

let previousFrame;
function frame(now) {
  const dt = clamp((now - (previousFrame ?? now)) / 1000, 0, 0.05);
  previousFrame = now;
  if (game.phase === 'playing') {
    if (!pointer && directions.size) {
      let direction = 0;
      directions.forEach((input) => { direction += keyboard[input]; });
      game.steer(game.x + Math.sign(direction) * 0.62);
    }
    game.step(dt);
    for (const event of game.takeEvents()) {
      audio.cue(event, game);
      renderer?.cue(event);
    }
    if (game.phase === 'playing') syncHud();
    else finishRun();
  }
  renderer?.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('music-ball-3d');
