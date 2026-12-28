import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, TRACK } from './config.js';
import { Game, laneY, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: TRACK.playerX + game.distance, z: laneY(0, game.formation) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    const { score, tick, level, shields, combo, bestCombo, rings, gatesCleared, distance } = game;
    return { score, tick, level: level + 1, shields, combo, bestCombo, rings, gatesCleared, distance };
  },
  sendAction,
  runSelfTests
};

const byId = (id) => document.getElementById(id);
const shell = byId('game');
const canvas = byId('field');
const intro = byId('intro');
const play = byId('play');
const stage = byId('stage');
const hud = byId('hud');
const pause = byId('pause');
const flightName = byId('flight-name');
const score = byId('score');
const shields = byId('shields');
const progress = byId('progress');
const hint = byId('hint');
const overlay = byId('overlay');
const overlayTitle = byId('overlay-title');
const overlayDetail = byId('overlay-detail');
const next = byId('continue');
const stages = byId('stages');
const sound = byId('sound');
const soundLabel = byId('sound-label');
const compact = matchMedia('(orientation: portrait)');
const renderer = new Renderer(canvas);
const audio = new FlightAudio();
let lastFrame;
let pointer = null;

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index));
}
for (let index = 0; index < TRACK.shields; index++) {
  shields.append(document.createElement('i'));
}

function sendAction(action) {
  const request = typeof action === 'string' ? action : action?.type ?? action?.action;
  const type = ['tap', 'click', 'swipe'].includes(request) ? 'flip' : request;
  const level = action?.level === undefined ? game.level : action.level - 1;
  if (!game.action(type, level)) return false;

  if (['start', 'restart', 'next_level', 'title', 'select_stage'].includes(type)) {
    renderer.reset();
    if (game.phase === 'playing') game.events.push({ type: 'start' });
  }
  if (type !== 'flip') {
    pointer = null;
    lastFrame = undefined;
    syncInterface();
  }
  return true;
}

function syncInterface() {
  const { phase, course, level } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const won = phase === 'victory';
  const paused = phase === 'paused';
  const phaseChanged = shell.dataset.phase !== phase;

  shell.dataset.phase = phase;
  intro.hidden = !title;
  hud.hidden = title;
  pause.hidden = !playing;
  hint.hidden = !playing;
  overlay.hidden = title || playing;
  canvas.tabIndex = playing ? 0 : -1;
  stage.value = level;
  flightName.textContent = `${level + 1} / ${LEVELS.length} · ${course.name}`;
  syncHud();
  if (!overlay.hidden) {
    const finale = won && level + 1 === LEVELS.length;
    overlayTitle.textContent = paused ? 'Flight paused' : finale ? 'Skies conquered' : won ? 'Stage clear' : 'Flight down';
    overlayDetail.textContent = paused ? course.name :
      `${game.score.toLocaleString()} points · ${game.bestCombo} best combo`;
    next.textContent = paused ? 'Resume' : finale ? 'Fly again' : won ? 'Next stage' : 'Try again';
    next.dataset.action = paused ? 'resume' : won && !finale ? 'next_level' : 'restart';
  }
  if (phaseChanged) {
    const focus = title ? play : playing ? canvas : next;
    focus.focus({ preventScroll: true });
  }
}

function syncHud() {
  const value = game.score.toLocaleString();
  if (score.textContent !== value) score.textContent = value;
  progress.value = game.distance / (game.finish - TRACK.playerX);
  const shieldLabel = `${game.shields} shields left`;
  if (shields.getAttribute('aria-label') !== shieldLabel) {
    shields.setAttribute('aria-label', shieldLabel);
    for (const [index, pip] of [...shields.children].entries()) pip.classList.toggle('empty', index >= game.shields);
  }
}

play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stage.value) + 1 }));
pause.addEventListener('click', () => sendAction('pause'));
next.addEventListener('click', () => {
  audio.unlock();
  sendAction(next.dataset.action);
});
stages.addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', label);
  sound.title = label;
  soundLabel.textContent = audio.muted ? 'Sound off' : 'Sound on';
});

shell.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0 ||
      event.target.closest('button, select, label')) return;
  pointer = event.pointerId;
  shell.setPointerCapture(pointer);
  audio.unlock();
});
shell.addEventListener('pointerup', (event) => {
  if (pointer !== event.pointerId) return;
  pointer = null;
  sendAction('flip');
});
shell.addEventListener('lostpointercapture', (event) => {
  if (pointer === event.pointerId) pointer = null;
});
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (['Escape', 'KeyP'].includes(event.code) && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.target.closest?.('button, select')) return;
  if (['Space', 'Enter', 'ArrowUp', 'ArrowDown'].includes(event.code) && game.phase === 'playing') {
    event.preventDefault();
    audio.unlock();
    sendAction('flip');
  } else if (['Space', 'Enter'].includes(event.code) && game.phase === 'title') {
    event.preventDefault();
    play.click();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = undefined;
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.max(0, Math.min((now - lastFrame) / 1000, 0.034));
  lastFrame = now;
  if (game.phase === 'playing') {
    game.step(dt);
    syncHud();
  }
  for (const event of game.events) {
    renderer.event(event, game);
    audio.play(event.type, game.target, event.combo);
  }
  game.events.length = 0;
  if (shell.dataset.phase !== game.phase) syncInterface();
  renderer.draw(game, dt, compact.matches);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
syncInterface();
renderer.draw(game, 0, compact.matches);
requestAnimationFrame(frame);
bootstrapGameSdk('flip-bros');
