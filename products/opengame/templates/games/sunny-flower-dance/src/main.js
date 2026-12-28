import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES, clamp } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { GardenAudio } from './audio.js';

const element = (id) => document.getElementById(id);
const canvas = element('garden');
const title = element('title-screen');
const hud = element('hud');
const overlay = element('overlay');
const play = element('play');
const pause = element('pause');
const sound = element('sound');
const advance = element('continue');
const retry = element('retry');
const stages = element('stages');
const previous = element('previous');
const following = element('following');
const stageCount = element('stage-count');
const stageName = element('stage-name');
const stageHint = element('stage-hint');
const hudStage = element('hud-stage');
const hearts = element('hearts');
const score = element('score');
const progress = element('progress');
const resultLabel = element('result-label');
const resultTitle = element('result-title');
const resultCopy = element('result-copy');
const game = new Game();
const audio = new GardenAudio();
const renderer = new Renderer(canvas);
const fixedStep = 1 / 120;
let pointer = null;
let accumulator = 0;
let overlayAction;
let lastPhase;
let lastHud = {};

function renderHud() {
  const stats = game.getStats();
  if (lastHud.score !== stats.score) score.textContent = stats.score.toLocaleString('en-US');
  if (lastHud.hearts !== stats.hearts) {
    hearts.setAttribute('aria-label', stats.hearts + (stats.hearts === 1 ? ' life left' : ' lives left'));
    [...hearts.children].forEach((heart, index) => heart.classList.toggle('spent', index >= stats.hearts));
  }
  if (lastHud.progress !== stats.progress) {
    progress.firstElementChild.style.transform = 'scaleX(' + stats.progress + ')';
    const percent = String(Math.round(stats.progress * 100));
    if (progress.getAttribute('aria-valuenow') !== percent) progress.setAttribute('aria-valuenow', percent);
  }
  lastHud = stats;
}

function renderPhase() {
  const { phase } = game;
  const oldFocus = document.activeElement;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  title.hidden = !ready;
  hud.hidden = ready;
  overlay.hidden = ready || playing;
  pause.hidden = !playing;
  stageCount.textContent = 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length;
  stageName.textContent = game.stage.name;
  stageHint.textContent = game.stage.hint;
  previous.disabled = game.level === 0;
  following.disabled = game.level === STAGES.length - 1;
  hudStage.textContent = stageCount.textContent;

  if (!overlay.hidden) {
    const won = phase === 'win';
    const final = won && game.level === STAGES.length - 1;
    resultLabel.textContent = game.stage.name;
    resultTitle.textContent = paused ? 'Taking a breather?' : final ? 'Golden encore!' : won ? 'Stage cleared!' : 'Out of bloom!';
    resultCopy.textContent = paused ? 'Your spot in the groove is saved.' :
      game.score.toLocaleString('en-US') + ' points · ' + game.orbs + (game.orbs === 1 ? ' sunbeam' : ' sunbeams');
    advance.textContent = paused ? 'RESUME' : final ? 'STAGE SELECT' : won ? 'NEXT STAGE' : 'TRY AGAIN';
    overlayAction = paused ? 'resume' : final ? 'title' : won ? 'next_level' : 'restart';
    retry.hidden = !paused && !won;
    stages.hidden = final;
    if (lastPhase !== phase) advance.focus({ preventScroll: true });
  } else if (ready && lastPhase && overlay.contains(oldFocus)) {
    play.focus({ preventScroll: true });
  } else if (playing && (overlay.contains(oldFocus) || title.contains(oldFocus))) {
    pause.focus({ preventScroll: true, focusVisible: false });
  }
  if (phase !== lastPhase) accumulator = 0;
  lastPhase = phase;
  renderHud();
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  const value = typeof action === 'object' && action ? action.x ?? action.value ?? action.level : undefined;
  if (name === 'title' && game.phase !== 'playing' && game.select(game.level)) {
    renderPhase();
    return true;
  }
  const previousPhase = game.phase;
  const previousStage = game.level;
  const accepted = game.action(name, value);
  if (accepted && ['start', 'restart', 'resume', 'next_level', 'jump', 'bounce', 'tap'].includes(name)) audio.wake();
  if (accepted && (game.phase !== previousPhase || game.level !== previousStage || name === 'restart')) {
    if (name === 'restart') accumulator = 0;
    renderPhase();
  }
  return accepted;
}

function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const fresh = new Game();
  const initial = fresh.getState();
  const ready = initial.selfId === 'player-1' && initial.players[initial.selfId].connected &&
    initial.players[initial.selfId].x === 0 && initial.players[initial.selfId].z === 0 &&
    initial.phase === 'ready' && initial.result === null;

  fresh.action('start');
  const before = fresh.getStats().tick;
  fresh.action('right');
  fresh.action('jump');
  for (let i = 0; i < 25; i++) fresh.step(fixedStep);
  const live = fresh.getState().players['player-1'];
  const activeTick = fresh.getStats().tick;
  fresh.action('pause');
  fresh.step(fixedStep);
  const paused = fresh.getState().phase === 'paused' && fresh.getStats().tick === activeTick;
  fresh.action('resume');
  fresh.step(fixedStep);
  const resumed = fresh.getState().phase === 'playing' && fresh.getStats().tick === activeTick + 1;

  const collect = new Game();
  collect.action('start');
  collect.distance = FIELD.firstRow - 5;
  collect.step(fixedStep);
  const collected = collect.score === 100 && collect.orbs === 1 && collect.combo === 1 &&
    collect.drainEvents().some(event => event.kind === 'collect');

  const spring = new Game();
  spring.action('start');
  const pad = spring.objects.find(object => object.kind === 'pad');
  spring.distance = pad.distance - 27;
  while (spring.distance < pad.distance + FIELD.rowGap + 27) spring.step(fixedStep);
  const bounced = spring.score === 150 &&
    spring.drainEvents().some(event => event.kind === 'spring');

  const hit = new Game();
  hit.action('start');
  const thorn = hit.objects.find(object => object.kind === 'thorn' && object.lane === 0);
  hit.distance = thorn.distance - 5;
  hit.step(fixedStep);
  const damaged = hit.hearts === FIELD.hearts - 1;
  const fatal = hit.objects.find(object => object.kind === 'thorn' && object.lane === 0 && !object.used);
  hit.hearts = 1;
  hit.mercy = 0;
  hit.distance = fatal.distance - 5;
  hit.step(fixedStep);
  const lost = hit.getState().phase === 'loss' && hit.getState().result === 'loss';
  hit.action('restart');
  const restarted = hit.phase === 'playing' && hit.hearts === FIELD.hearts && hit.score === 0;

  const finish = new Game();
  finish.action('start');
  finish.distance = finish.finish - 1;
  finish.step(fixedStep);
  const won = finish.getState().phase === 'win' && finish.getState().result === 'win' && finish.score === 750;
  const advanced = finish.action('next_level') && finish.level === 1 && finish.phase === 'playing' && finish.distance === 0;
  const validChart = STAGES.length === 10 && STAGES.every(({ rows }) => rows.length >= 10 &&
    rows.every(row => /^[.o+tbps]{3}$/.test(row) && /[.o+p]/.test(row)));

  return {
    readyState: check(ready, 'The bridge starts with a connected player at rest.'),
    movementAndTick: check(live.x > .75 && live.z > 60 && activeTick === before + 25, 'Steering and hopping move the live player and advance simulation ticks.'),
    pauseResume: check(paused && resumed, 'Pause freezes ticks and resume continues the run.'),
    sunlightCombo: check(collected, 'Sunlight collection awards points and starts a combo.'),
    bouncePad: check(bounced, 'The bounce pad lifts the player to the next high sunbeam.'),
    collisionAndRestart: check(damaged && lost && restarted, 'Thorns consume lives, signal a loss and allow a clean retry.'),
    stageProgression: check(won && advanced && validChart, 'Finishing pays the life bonus, advances the stage and validates all ten charts.'),
  };
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function setSoundLabel(enabled) {
  const label = enabled ? 'Mute sound' : 'Unmute sound';
  sound.setAttribute('aria-label', label);
  sound.setAttribute('aria-pressed', String(!enabled));
  sound.title = label;
}

sound.addEventListener('click', () => setSoundLabel(audio.toggle()));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
previous.addEventListener('click', () => sendAction({ type: 'select_level', level: game.level }));
following.addEventListener('click', () => sendAction({ type: 'select_level', level: game.level + 2 }));
advance.addEventListener('click', () => sendAction(overlayAction));
retry.addEventListener('click', () => sendAction('restart'));
stages.addEventListener('click', () => sendAction('title'));

function laneAt(clientX) {
  const rect = canvas.getBoundingClientRect();
  return clamp((clientX - rect.left - rect.width / 2) / (rect.width * .27), -FIELD.edge, FIELD.edge);
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, hopped: false };
  canvas.setPointerCapture(event.pointerId);
  audio.wake();
  sendAction({ type: 'steer', x: laneAt(event.clientX) });
});
canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (Math.hypot(dx, dy) >= 9) pointer.moved = true;
  sendAction({ type: 'drag', x: laneAt(event.clientX) });
  if (dy < -28 && !pointer.hopped) pointer.hopped = sendAction('jump');
});
canvas.addEventListener('pointerup', (event) => {
  if (pointer?.id !== event.pointerId) return;
  if (!pointer.moved) sendAction({ type: 'tap', x: laneAt(event.clientX) });
  pointer = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

const bindings = {
  ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right',
  ArrowUp: 'jump', w: 'jump', W: 'jump', ' ': 'jump',
};
window.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLButtonElement &&
      (game.phase !== 'playing' || event.target === sound)) return;
  if (game.phase === 'ready' && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    sendAction('start');
  } else if (game.phase === 'playing' && bindings[event.key]) {
    event.preventDefault();
    sendAction(bindings[event.key]);
  }
});

window.addEventListener('resize', () => renderer.resize());
setSoundLabel(audio.enabled);
renderPhase();

let lastTime;
let scenicTime = 0;
function frame(timestamp) {
  const dt = lastTime === undefined ? 0 : clamp((timestamp - lastTime) / 1000, 0, .05);
  lastTime = timestamp;
  if (game.phase !== 'paused') scenicTime += dt;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= fixedStep && game.phase === 'playing') {
      game.step(fixedStep);
      accumulator -= fixedStep;
    }
  }
  const events = game.drainEvents();
  renderer.effects(events);
  audio.effects(events);
  audio.music(game.phase === 'playing', game.stage.speed);
  if (game.phase !== lastPhase) renderPhase();
  else if (game.phase === 'playing') renderHud();

  const visualTime = renderer.reducedMotion.matches && game.phase === 'ready' ? 0 : scenicTime;
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, visualTime);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('sunny-flower-dance');
