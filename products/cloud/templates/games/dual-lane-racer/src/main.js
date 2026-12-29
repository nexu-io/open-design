import { RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { RaceAudio } from './audio.js';
import {
  canOfferReviveAd,
  initSdk,
  loadSave,
  showReviveAd,
  showStageClearAd,
  signalReady,
  submitScore,
  syncGameplayLifecycle,
  trackReviveAdShown,
  vibrate,
  writeSave,
} from './sdk.js';

const game = new Game();
const audio = new RaceAudio();
const byId = (id) => document.getElementById(id);
const canvas = byId('track');
const cabinet = canvas.parentElement;
const title = byId('title-screen');
const record = byId('record');
const race = byId('race');
const intermission = byId('intermission');
const start = byId('start');
const pause = byId('pause');
const proceed = byId('continue');
const rewardReviveBtn = byId('reward-revive');
const adHint = byId('ad-hint');
const picker = byId('stages');
const prevStage = byId('prev-stage');
const nextStage = byId('next-stage');
const sound = byId('sound');
const score = byId('score');
const fuel = byId('fuel');
const progress = byId('progress');
const STORAGE_SLOT = 'dual-lane-racer.best.v2';

const points = (value) => String(value).padStart(5, '0');
const stageNumber = (level) => String(level + 1).padStart(2, '0');
const stageLabel = () => 'Stage ' + stageNumber(game.level);
let best = 0;
let hostAudioEnabled = true;
let hostPaused = false;
let adInFlight = false;
let roundId = 0;
let reviveUsed = false;

function applyAudioPolicy() {
  audio.setHostMuted(!hostAudioEnabled || adInFlight);
}

function hydrateBest() {
  loadSave(STORAGE_SLOT, 0).then((saved) => {
    const parsed = typeof saved === 'number' ? saved : Number.parseInt(String(saved ?? 0), 10);
    if (Number.isFinite(parsed) && parsed > best) {
      best = Math.max(0, parsed);
      byId('best').textContent = points(best);
    }
  });
}

const actionAliases = {
  tap_left: 'left', tap_right: 'right',
  move_left: 'left', move_right: 'right',
  switch_left: 'left', switch_right: 'right',
};

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const resolved = Object.hasOwn(actionAliases, type) ? actionAliases[type] : type;
  const changed = game.action(resolved, action?.side);
  if (changed) {
    if (resolved === 'start' || resolved === 'restart' || resolved === 'next_level') {
      roundId += 1;
      reviveUsed = false;
    }
    flush();
  }
  return changed;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

const renderer = new Renderer(canvas);
const nextFrame = new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game, 0);
});
nextFrame.observe(canvas);

STAGES.forEach((stage, index) => picker.add(new Option(stageNumber(index) + ' · ' + stage.name, index)));

function selectStage(level) {
  game.select(level);
  picker.value = game.level;
  byId('stage-number').textContent = stageLabel() + ' / ' + STAGES.length;
  byId('stage-name').textContent = game.stage.name;
  prevStage.disabled = game.level === 0;
  nextStage.disabled = game.level === STAGES.length - 1;
  syncScreen();
}

let lastPhase;
let lastScore;
let lastFuel;
let lastProgress;
function syncScreen() {
  if (lastPhase === game.phase) return;
  const playing = game.phase === 'playing';
  const onTitle = game.phase === 'title';
  const paused = game.phase === 'paused';
  const nextAvailable = game.level + 1 < STAGES.length;
  const isWin = game.phase === 'victory';
  const focusMoved = document.activeElement !== document.body
    && cabinet.contains(document.activeElement)
    && document.activeElement !== sound;
  const shouldFocusStatus = !playing && !onTitle && (paused || focusMoved);
  lastPhase = game.phase;

  cabinet.dataset.phase = game.phase;
  syncGameplayLifecycle(playing);
  title.hidden = record.hidden = !onTitle;
  race.hidden = onTitle;
  intermission.hidden = playing || onTitle;
  adHint.hidden = true;
  adHint.textContent = '';
  byId('best').textContent = points(best);
  byId('race-stage').textContent = stageLabel() + ' · ' + game.stage.name;
  if (onTitle || playing) {
    rewardReviveBtn.hidden = true;
    if (focusMoved) (onTitle ? start : pause).focus({ preventScroll: true });
    return;
  }

  if (isWin || game.phase === 'gameover') {
    if (game.score > 0) submitScore(game.score);
  }
  const offerRevive = game.phase === 'gameover' && !reviveUsed && canOfferReviveAd();
  rewardReviveBtn.hidden = !offerRevive;
  rewardReviveBtn.disabled = false;
  if (offerRevive) trackReviveAdShown();

  byId('status-stage').textContent = stageLabel() + ' · ' + game.stage.name;
  byId('status-title').textContent = paused ? 'Paused'
    : isWin ? (nextAvailable ? 'Stage clear' : 'Series complete') : 'Run ended';
  byId('status-description').textContent = paused ? 'Both cars are holding their lanes.'
    : isWin ? 'All fuel collected. ' + game.score.toLocaleString() + ' points.'
      : (game.reason === 'barrier' ? 'You hit a barrier.' : 'You missed a fuel ring.') + ' ' + game.score.toLocaleString() + ' points.';
  proceed.textContent = paused ? 'Resume' : isWin ? (nextAvailable ? 'Next stage' : 'Race again') : 'Retry';
  if (shouldFocusStatus) proceed.focus({ preventScroll: true });
}

function flush() {
  for (const event of game.events) {
    renderer.react(event);
    audio.react(event);
    if (event.type === 'barrier' || event.type === 'miss') vibrate('medium');
  }
  game.events.length = 0;
  if (game.score > best) {
    best = game.score;
    void writeSave(STORAGE_SLOT, best);
  }

  syncScreen();
  if (game.score !== lastScore) {
    lastScore = game.score;
    score.textContent = points(lastScore);
  }
  const fuelText = game.fuel + ' / ' + game.totalFuel;
  if (fuelText !== lastFuel) {
    lastFuel = fuelText;
    fuel.textContent = fuelText;
  }
  const percent = Math.floor(Math.min(1, game.elapsed / game.finish) * 100);
  if (percent !== lastProgress) {
    lastProgress = percent;
    progress.style.setProperty('--progress', percent + '%');
    progress.setAttribute('aria-valuenow', percent);
  }
  audio.update(game);
}

function interact(event, action) {
  if (event.isTrusted) audio.unlock();
  sendAction(action);
}

start.addEventListener('click', (event) => interact(event, 'start'));
pause.addEventListener('click', (event) => interact(event, 'pause'));
proceed.addEventListener('click', async (event) => {
  if (adInFlight) return;
  if (event.isTrusted) audio.unlock();
  const action = game.phase === 'paused' ? 'resume'
    : game.phase === 'victory' && game.level + 1 < STAGES.length ? 'next_level' : 'restart';
  if (action === 'next_level') {
    adInFlight = true;
    applyAudioPolicy();
    try {
      await showStageClearAd({ onPause: () => { previous = undefined; }, onResume: () => { previous = undefined; } });
    } finally {
      adInFlight = false;
      applyAudioPolicy();
    }
  }
  sendAction(action);
});
rewardReviveBtn.addEventListener('click', async (event) => {
  if (adInFlight || game.phase !== 'gameover' || reviveUsed) return;
  if (event.isTrusted) audio.unlock();
  adInFlight = true;
  rewardReviveBtn.disabled = true;
  adHint.hidden = true;
  applyAudioPolicy();
  const activeRound = roundId;
  try {
    const res = await showReviveAd({ onPause: () => { previous = undefined; }, onResume: () => { previous = undefined; } });
    if (res.rewarded === true && roundId === activeRound && game.phase === 'gameover') {
      reviveUsed = true;
      game.revive();
      previous = undefined;
      flush();
    } else if (res.status === 'unavailable' || res.status === 'error') {
      adHint.textContent = 'No ad available right now. Tap Retry to start a new run.';
      adHint.hidden = false;
      rewardReviveBtn.disabled = false;
    } else {
      rewardReviveBtn.disabled = false;
    }
  } finally {
    adInFlight = false;
    applyAudioPolicy();
  }
});
byId('back').addEventListener('click', () => selectStage(game.level));
prevStage.addEventListener('click', () => selectStage(game.level - 1));
nextStage.addEventListener('click', () => selectStage(game.level + 1));
picker.addEventListener('change', () => selectStage(Number(picker.value)));
sound.addEventListener('click', (event) => {
  audio.setMuted(!audio.muted);
  if (event.isTrusted) audio.unlock();
  sound.setAttribute('aria-pressed', audio.muted);
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  const bounds = canvas.getBoundingClientRect();
  interact(event, event.clientX - bounds.left < bounds.width / 2 ? 'left' : 'right');
});
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey || event.target === picker) return;
  const key = event.key.toLowerCase();
  let action;
  if (key === 'a' || key === 'arrowleft') action = 'left';
  if (key === 'd' || key === 'arrowright') action = 'right';
  if (key === 'escape' || key === 'p') action = game.phase === 'playing' ? 'pause' : 'resume';
  if ((key === ' ' || key === 'enter') && !(event.target instanceof HTMLButtonElement)) {
    if (game.phase === 'title') action = 'start';
    if (game.phase === 'paused') action = 'resume';
  }
  if (!action) return;
  event.preventDefault();
  interact(event, action);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
window.addEventListener('blur', () => sendAction('pause'));

let previous;
function frame(now) {
  const dt = Math.min(RULES.maxStep, Math.max(0, (now - (previous ?? now)) / 1000));
  previous = now;
  if (dt > 0 && !document.hidden && !hostPaused && !adInFlight) {
    game.step(dt);
    flush();
    renderer.draw(game, dt);
  }
  requestAnimationFrame(frame);
}

selectStage(0);
flush();
renderer.draw(game, 0);
hydrateBest();
void initSdk({
  onAudioChange(enabled) {
    hostAudioEnabled = enabled;
    applyAudioPolicy();
  },
  onPauseChange(paused) {
    hostPaused = paused;
    previous = undefined;
    if (paused && game.phase === 'playing') sendAction('pause');
  },
  onAdPause() {
    previous = undefined;
    if (game.phase === 'playing') sendAction('pause');
  },
  onAdResume() {
    previous = undefined;
  },
});
signalReady();
requestAnimationFrame(frame);
