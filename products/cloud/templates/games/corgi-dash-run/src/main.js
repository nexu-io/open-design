import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { Runner, stages } from './game.js';
import { Renderer } from './renderer.js';
import { ParkAudio } from './audio.js';

const element = (id) => document.getElementById(id);
const canvas = element('field');
const game = new Runner();
const renderer = new Renderer(canvas);
const audio = new ParkAudio();
const course = element('course');
const screen = element('title-screen');
const hud = element('hud');
const overlay = element('overlay');
const score = element('score');
const treats = element('treats');
const hearts = element('hearts');
const progress = element('progress');
const playGuide = element('play-guide');
const resultAction = element('result-action');
const retry = element('retry');
const sound = element('sound');
const RECORD_SLOT = 'corgi-dash-run-records';
const heartNodes = Array.from({ length: RULES.lives }, () => {
  const heart = document.createElement('span');
  heart.className = 'heart';
  heart.setAttribute('aria-hidden', 'true');
  hearts.append(heart);
  return heart;
});

let records = {};
try {
  const saved = JSON.parse(sdkStorage.getItem(RECORD_SLOT));
  if (saved && typeof saved === 'object') records = saved;
} catch {
  // Storage is optional in sandboxed game previews.
}

const stageLabel = (index) => index === STAGES.length ? stages[index].name : (index + 1) + ' · ' + stages[index].name;
stages.forEach((stage, index) => course.add(new Option(stageLabel(index), index)));

function showPhase() {
  screen.hidden = game.phase !== 'title';
  hud.hidden = game.phase !== 'playing';
  overlay.hidden = !['paused', 'victory', 'gameover'].includes(game.phase);
  element('hud-stage').textContent = game.course.name;
  progress.hidden = game.endless;
  if (overlay.hidden) return;

  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const points = game.getStats().score;
  const best = Number(records[game.stage]) || 0;
  let record = best;
  if (!paused && points > best) {
    records[game.stage] = record = points;
    try {
      sdkStorage.setItem(RECORD_SLOT, JSON.stringify(records));
    } catch {
      // Keep the record in memory if storage is unavailable.
    }
  }

  element('result-stage').textContent = game.course.name;
  element('result-title').textContent = paused ? 'Taking a breather' : won ? 'Trail cleared!' : 'One more lap?';
  element('result-summary').textContent = paused
    ? points + ' points · ' + game.treats + (game.treats === 1 ? ' treat' : ' treats')
    : points + ' points · Best ' + record;
  resultAction.textContent = paused ? 'Resume' : won ? (game.stage === STAGES.length - 1 ? 'Endless Dash' : 'Next trail') : 'Try again';
  retry.hidden = game.phase === 'gameover';
}

function updateHud() {
  const stats = game.getStats();
  const total = String(stats.score);
  const snacks = stats.treats + (stats.treats === 1 ? ' treat' : ' treats');
  if (score.textContent !== total) score.textContent = total;
  if (treats.textContent !== snacks) treats.textContent = snacks;
  if (hearts.dataset.lives !== String(stats.lives)) {
    hearts.dataset.lives = stats.lives;
    hearts.setAttribute('aria-label', stats.lives + ' of ' + RULES.lives + ' hearts');
    heartNodes.forEach((heart, i) => heart.classList.toggle('empty', i >= stats.lives));
  }
  if (!game.endless) progress.value = game.distance / game.finish;
  playGuide.hidden = game.elapsed > 8;
}

function sendAction(input) {
  const raw = typeof input === 'string' ? input : input?.type ?? input?.action;
  const action = raw === 'tap' || raw === 'swipe_up' ? 'jump'
    : raw === 'swipe_left' ? 'left' : raw === 'swipe_right' ? 'right' : raw;
  const previous = game.phase;
  if (!game.action(action)) return false;
  if (action === 'start' || action === 'restart' || action === 'next_level') {
    renderer.reset();
    course.value = game.stage;
    audio.play('start');
  }
  if (previous !== game.phase || action === 'restart' || action === 'next_level') {
    showPhase();
    updateHud();
  }
  return true;
}

function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const sample = new Runner();
  const ready = sample.getState();
  sample.action('start');
  const before = sample.getStats().tick;
  sample.getStats();
  sample.getStats();
  sample.action('pause');
  sample.step(1 / 60);
  const paused = sample.getState().phase === 'paused' && sample.getStats().tick === before;
  sample.action('resume');
  sample.action('right');
  sample.action('jump');
  sample.step(.1);
  const player = sample.getState().players['player-1'];
  const live = player.x > .5 && player.z > 20 && sample.getStats().tick === before + 1;

  const collide = (kind, jumpAge = null) => {
    const runner = new Runner();
    runner.action('start');
    runner.nextRow = Infinity;
    runner.objects.push({ kind, lane: 0, at: 1 });
    runner.jumpAge = jumpAge;
    runner.step(1 / 60);
    return runner;
  };
  const bone = collide('b');
  const hurdle = collide('h', .28);
  const hedge = collide('x', .28);
  const puddle = collide('p');
  puddle.lives = 1;
  puddle.recovery = 0;
  puddle.objects.push({ kind: 'p', lane: 0, at: puddle.distance + 1 });
  puddle.step(1 / 60);
  const lost = puddle.getState();
  sample.distance = sample.finish - 1;
  sample.nextRow = Infinity;
  sample.step(1 / 60);
  const won = sample.getState();
  sample.action('next_level');
  const advanced = sample.getStats().level === 2;
  sample.action('restart');

  return {
    bridge: check(ready.phase === 'ready' && ready.result === null && ready.selfId === 'player-1'
      && ready.players[ready.selfId].connected, 'Ready state exposes the local runner.'),
    clock: check(paused && live, 'Only playing steps advance the clock and update live lane and jump coordinates.'),
    treats: check(bone.treats === 1 && bone.combo === 1 && bone.getStats().score >= RULES.treatPoints,
      'A bone increases score and combo.'),
    terrain: check(hurdle.lives === RULES.lives && hedge.lives === RULES.lives - 1,
      'A jump clears a hurdle. A hedge requires switching lanes.'),
    endings: check(lost.phase === 'loss' && lost.result === 'loss' && won.phase === 'win' && won.result === 'win',
      'The last heart ends the run. Passing the finish clears the trail.'),
    progression: check(advanced && sample.getState().phase === 'playing' && sample.getStats().tick === 0
      && sample.treats === 0 && sample.lives === RULES.lives,
      'Next trail advances the course and retry resets the run.'),
    courses: check(STAGES.length >= 8 && STAGES.length <= 12 && STAGES.every((stage) =>
      stage.rows.every((row) => /^[.bphx]{3}$/.test(row) && row !== 'xxx')),
      'The stage list contains editable three-lane patterns with a route through every row.'),
  };
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function userAction(action) {
  audio.unlock();
  return sendAction(action);
}

course.addEventListener('change', () => game.reset(Number(course.value), 'title'));
element('play').addEventListener('click', () => userAction('start'));
element('pause').addEventListener('click', () => {
  if (userAction('pause')) resultAction.focus();
});
resultAction.addEventListener('click', () => userAction(
  game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'restart'
));
retry.addEventListener('click', () => userAction('restart'));
element('trails').addEventListener('click', () => {
  game.reset(game.stage, 'title');
  renderer.reset();
  showPhase();
  course.focus();
});
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) audio.unlock();
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

let gesture;
canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture?.(event.pointerId);
});
canvas.addEventListener('pointerup', (event) => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  gesture = null;
  const swipe = Math.max(14, canvas.clientWidth * .052);
  if (Math.abs(dx) > swipe && Math.abs(dx) >= Math.abs(dy)) sendAction(dx < 0 ? 'left' : 'right');
  else if (dy < swipe) sendAction('jump');
});
const cancelGesture = () => { gesture = null; };
canvas.addEventListener('pointercancel', cancelGesture);
canvas.addEventListener('lostpointercapture', cancelGesture);

const bindings = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump',
};
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.target instanceof HTMLSelectElement
    || (event.target instanceof HTMLButtonElement && ['Enter', 'Space'].includes(event.code))) return;
  let action;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    action = game.phase === 'paused' ? 'resume' : 'pause';
  } else if (event.code === 'Enter' || (event.code === 'Space' && game.phase === 'title')) {
    action = { title: 'start', paused: 'resume', victory: 'next_level', gameover: 'restart' }[game.phase];
  } else {
    action = bindings[event.code];
  }
  if (action && userAction(action)) event.preventDefault();
});

showPhase();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.max(0, Math.min((now - previousTime) / 1000, .035));
  previousTime = now;
  const phase = game.phase;
  if (phase === 'playing') {
    game.step(dt);
    updateHud();
    if (phase !== game.phase) showPhase();
  }
  for (const event of game.drainEvents()) {
    renderer.effect(event);
    audio.play(event.type, event);
  }
  audio.footfall(game);
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('corgi-dash-run');
