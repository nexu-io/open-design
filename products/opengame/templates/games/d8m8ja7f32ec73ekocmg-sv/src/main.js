import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ENDLESS, HEROES, STAGES, STORAGE_SLOT } from './config.js';
import { RunnerGame, runSelfTests } from './game.js';
import { TrailRenderer } from './renderer.js';
import { TrailAudio } from './audio.js';

function readRecords() {
  try {
    const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
    return Object.fromEntries([...STAGES, ENDLESS].map((_, i) => [
      i, Number.isFinite(stored[i]) ? Math.max(0, Math.trunc(stored[i])) : 0
    ]));
  } catch {
    return {};
  }
}

const game = new RunnerGame(readRecords());
const audio = new TrailAudio();

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests
};

const byId = id => document.getElementById(id);
const canvas = byId('field'), stagePicker = byId('stage'), title = byId('title');
const hud = byId('hud'), overlay = byId('overlay'), controls = byId('controls');
const primaryResult = byId('result-primary'), pause = byId('pause'), retry = byId('retry');
const distance = byId('distance'), best = byId('best'), score = byId('score'), progress = byId('progress');
const routeLabel = byId('route-label'), progressTrack = byId('progress-track');
const runnerName = byId('skin-name'), runnerCards = byId('skins');

const portraits = HEROES.map((hero, index) => {
  const button = document.createElement('button');
  button.className = 'skin';
  button.type = 'button';
  button.setAttribute('aria-label', hero.name);
  button.style.setProperty('--portrait', hero.backdrop);
  const initial = document.createElement('b');
  initial.textContent = hero.name[0];
  initial.setAttribute('aria-hidden', 'true');
  button.append(initial);
  button.addEventListener('click', () => {
    if (game.selectHero(index)) syncSetup();
  });
  runnerCards.append(button);
  return null;
});

for (const [index, stage] of [...STAGES, ENDLESS].entries()) {
  const label = index === STAGES.length ? 'Endless Trail' : `${String(index + 1).padStart(2, '0')} / ${stage.name}`;
  stagePicker.add(new Option(label, index));
}

const renderer = new TrailRenderer(canvas, portraits);
new ResizeObserver(() => renderer.resize()).observe(canvas);

function saveRecords() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(game.records));
  } catch {
    // The session record is available when storage is denied.
  }
}

function flushEvents() {
  for (const event of game.events) {
    renderer.event(event, game);
    audio.play(event);
    if (event.type === 'victory' || event.type === 'gameover') saveRecords();
  }
  game.events.length = 0;
}

function syncSetup() {
  runnerName.textContent = HEROES[game.heroIndex].name;
  for (const [index, card] of [...runnerCards.children].entries()) {
    card.setAttribute('aria-pressed', index === game.heroIndex);
  }
  stagePicker.value = game.stageIndex;
}

let lastPhase;
let resultAction;
function syncPhase() {
  if (game.phase === lastPhase) return;
  lastPhase = game.phase;
  const ready = game.phase === 'title', playing = game.phase === 'playing';
  title.hidden = !ready;
  hud.hidden = ready;
  controls.hidden = !playing;
  overlay.hidden = ready || playing;
  pause.hidden = !playing;
  if (ready) syncSetup();
  else {
    routeLabel.textContent = game.stage.name;
    progressTrack.hidden = game.endless;
  }
  if (!overlay.hidden) {
    const paused = game.phase === 'paused', won = game.phase === 'victory';
    resultAction = paused ? 'resume' : won ? 'next_level' : 'restart';
    byId('result-title').textContent = paused ? 'PAUSED' : won ? 'TRAIL CLEAR' : 'RUN ENDED';
    byId('result-detail').textContent = `${game.meters} m  ·  ${game.getStats().score} pts  ·  Best ${game.best} pts`;
    byId('result-action').textContent = paused ? 'RESUME' : won ? (game.stageIndex === STAGES.length - 1 ? 'PLAY ENDLESS' : 'NEXT STAGE') : 'RUN AGAIN';
    retry.hidden = !paused && !won;
    primaryResult.focus({ preventScroll: true });
  }
}

function updateHud() {
  if (hud.hidden) return;
  const stats = game.getStats();
  const meters = `${stats.distance} m`, record = `${stats.best} pts`, points = `${stats.score} pts`;
  if (distance.textContent !== meters) distance.textContent = meters;
  if (best.textContent !== record) best.textContent = record;
  if (score.textContent !== points) score.textContent = points;
  if (!game.endless) progress.style.transform = `scaleX(${stats.progress})`;
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (name === 'select_stage' || name === 'select_hero') {
    const success = name === 'select_stage' ? game.selectStage(action.index) : game.selectHero(action.index);
    if (success) syncSetup();
    return success;
  }
  if ((name === 'restart' || name === 'title') && game.score > (game.records[game.stageIndex] ?? 0)) {
    game.records[game.stageIndex] = game.score;
    saveRecords();
  }
  const success = game.act(name);
  if (success) {
    flushEvents();
    syncPhase();
    updateHud();
  }
  return success;
}

function userAction(action) {
  audio.unlock();
  return sendAction(action);
}

stagePicker.addEventListener('change', () => sendAction({ type: 'select_stage', index: Number(stagePicker.value) }));
byId('play').addEventListener('click', () => userAction('start'));
pause.addEventListener('click', () => userAction('pause'));
primaryResult.addEventListener('click', () => userAction(resultAction));
retry.addEventListener('click', () => userAction('restart'));
byId('reselect').addEventListener('click', () => {
  sendAction('title');
  runnerCards.children[game.heroIndex].focus({ preventScroll: true });
});
for (const button of controls.querySelectorAll('button')) {
  button.addEventListener('click', () => userAction(button.dataset.action));
}

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const key = event.key.toLowerCase();
  const jump = [' ', 'arrowup', 'w'].includes(key);
  const slide = ['arrowdown', 's'].includes(key);
  let action;
  if (game.phase === 'playing' && jump) action = 'jump';
  else if (game.phase === 'playing' && slide) action = 'slide';
  else if (key === 'escape' || key === 'p') action = game.phase === 'paused' ? 'resume' : 'pause';
  else if (jump && game.phase === 'title' && !(event.target instanceof HTMLButtonElement)) action = 'start';
  if (action) {
    event.preventDefault();
    userAction(action);
  }
});

let gesture;
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, sent: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId || gesture.sent) return;
  const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
  if (Math.abs(dy) >= 27 && Math.abs(dy) >= Math.abs(dx) * .8) {
    gesture.sent = true;
    userAction(dy > 0 ? 'slide' : 'jump');
  }
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
  if (!gesture.sent && Math.hypot(dx, dy) < 24) userAction('jump');
  else if (!gesture.sent && Math.abs(dy) >= 27 && Math.abs(dy) >= Math.abs(dx) * .8) userAction(dy > 0 ? 'slide' : 'jump');
  gesture = undefined;
});
canvas.addEventListener('lostpointercapture', event => {
  if (gesture?.id === event.pointerId) gesture = undefined;
});

let lastFrame = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = 0;
});

function frame(now) {
  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, .034) : 0;
  lastFrame = now;
  game.step(dt);
  flushEvents();
  renderer.draw(dt, game);
  syncPhase();
  updateHud();
  requestAnimationFrame(frame);
}

syncPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('d8m8ja7f32ec73ekocmg-sv');
