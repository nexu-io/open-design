import { LEVELS, SETTINGS } from './config.js';
import { Game, buildLevel, findBlocker } from './game.js';
import { GameAudio } from './audio.js';
import { PuzzleRenderer } from './renderer.js';
import {
  canOfferExtraLivesAd,
  initSdk,
  loadSave,
  showExtraLivesAd,
  showStageClearAd,
  signalReady,
  submitScore,
  syncGameplayLifecycle,
  trackExtraLivesAdShown,
  vibrate,
  writeSave,
} from './sdk.js';

const STORAGE_SLOT = 'arrow-out-3d:v2';

const game = new Game();
const audio = new GameAudio();
const byId = id => document.getElementById(id);
const surface = document.querySelector('.game');
const canvas = byId('puzzle');
const hud = document.querySelector('.hud');
const controls = document.querySelector('.controls');
const modal = document.querySelector('.modal');
const resultButton = byId('result-button');
const rewardLivesBtn = byId('reward-lives');
const adHint = byId('ad-hint');
const feedback = byId('feedback');
const undoButton = controls.querySelector('[data-action="undo"]');
const muteButton = controls.querySelector('[data-action="mute"]');
const progress = byId('progress');
const comboBadge = byId('combo');
const levelGrid = byId('level-grid');
const menuButton = document.querySelector('.menu-button');
const resultLevels = modal.querySelector('.result-levels');
const pointers = new Map();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let renderer;
let feedbackTimer;
let comboTimer;
let resultTimer;
let previousFocus;
let didDrag = false;
let pinchDistance = 0;
let resultAction = 'restart';
let renderedPhase;
let renderUnavailable = false;
let hostAudioEnabled = true;
let hostPaused = false;
let adInFlight = false;
let roundId = 0;
let reviveUsed = false;
let userToggledMute = false;
const bestScores = LEVELS.map(() => 0);

function applyAudioPolicy() {
  audio.setHostMuted(!hostAudioEnabled || adInFlight);
}

function persistState() {
  void writeSave(STORAGE_SLOT, { muted: audio.muted, bestScores });
}

function hydrateState() {
  loadSave(STORAGE_SLOT, null).then(saved => {
    if (!saved || typeof saved !== 'object') return;
    if (!userToggledMute && typeof saved.muted === 'boolean') {
      audio.setMuted(saved.muted);
      syncView();
    }
    if (Array.isArray(saved.bestScores)) {
      for (let i = 0; i < LEVELS.length; i++) {
        const val = Number.isFinite(saved.bestScores[i]) ? Math.max(0, saved.bestScores[i]) : 0;
        if (val > bestScores[i]) bestScores[i] = val;
      }
    }
  });
}

const two = number => String(number).padStart(2, '0');
const levelButtons = LEVELS.map(({ name }, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.action = `level:${index + 1}`;
  const number = document.createElement('span');
  number.className = 'number';
  number.setAttribute('aria-hidden', 'true');
  number.textContent = two(index + 1);
  const label = document.createElement('span');
  label.textContent = name;
  button.append(number, label);
  return button;
});
levelGrid.append(...levelButtons);

function showCombo(combo = 0) {
  clearTimeout(comboTimer);
  comboBadge.hidden = combo < 2;
  if (comboBadge.hidden) return;
  comboBadge.textContent = `COMBO x${combo}!`;
  comboBadge.getAnimations().forEach(animation => {
    animation.currentTime = 0;
    animation.play();
  });
  comboTimer = setTimeout(() => { comboBadge.hidden = true; }, 960);
}

function showFeedback(message = '', tone = '') {
  clearTimeout(feedbackTimer);
  if (renderUnavailable) {
    feedback.textContent = 'WebGL is unavailable. Enable it in your browser to view the puzzle.';
    feedback.dataset.tone = 'error';
    return;
  }
  feedback.textContent = message;
  feedback.dataset.tone = tone;
  if (message) feedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 2000);
}

function showResult() {
  const final = game.index === LEVELS.length - 1;
  const victory = game.phase === 'victory';
  const paused = game.phase === 'paused';
  byId('result-label').textContent = game.definition.name;
  byId('result-title').textContent = paused ? 'Paused' : victory ? 'Sculpture cleared!' : 'Out of lives';
  byId('result-detail').textContent = paused ? 'Pick up where you left off.' : victory ? `${game.score} points · Best streak ${game.bestCombo}` : 'Rotate the puzzle to spot an open path.';
  resultAction = paused ? 'resume' : victory ? 'next_level' : 'restart';
  byId('result-action').textContent = paused ? 'Resume' : victory ? final ? 'Play from Cube' : 'Next level' : 'Restart';
  adHint.hidden = true;
  adHint.textContent = '';
  const offerRevive = game.phase === 'gameover' && !reviveUsed && canOfferExtraLivesAd();
  rewardLivesBtn.hidden = !offerRevive;
  rewardLivesBtn.disabled = false;
  if (offerRevive) trackExtraLivesAdShown();
  previousFocus = document.activeElement;
  modal.hidden = false;
  hud.inert = controls.inert = menuButton.inert = true;
  resultButton.focus({ preventScroll: true });
}

function syncView() {
  const stats = game.stats();
  const title = game.phase === 'title';
  hud.hidden = controls.hidden = menuButton.hidden = title;
  if (title) {
    levelButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === game.index)));
    byId('piece-count').textContent = `${stats.total} blocks`;
    byId('play-label').textContent = `Play ${game.definition.name}`;
  }
  surface.dataset.phase = game.phase;
  if (renderer) renderer.presentation = game.phase;
  byId('level-label').textContent = `LEVEL ${two(stats.level)} / ${two(stats.totalLevels)}`;
  byId('level-name').textContent = game.definition.name;
  byId('remaining').textContent = two(stats.remaining);
  byId('score').textContent = String(stats.score).padStart(3, '0');
  byId('lives').textContent = two(stats.lives);
  byId('lives').classList.toggle('low', stats.lives < 3);
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', String(stats.total));
  progress.setAttribute('aria-valuenow', String(stats.removed));
  progress.style.setProperty('--progress', stats.removed / stats.total);
  undoButton.disabled = game.history.length === 0;
  muteButton.setAttribute('aria-pressed', String(audio.muted));
  byId('sound-label').textContent = audio.muted ? 'Muted' : 'Sound';

  if (renderedPhase === game.phase) return;
  const lastPhase = renderedPhase;
  renderedPhase = game.phase;
  syncGameplayLifecycle(game.phase === 'playing');
  clearTimeout(resultTimer);
  if (!modal.hidden) {
    modal.hidden = true;
    hud.inert = controls.inert = menuButton.inert = false;
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
  if (lastPhase && title) levelButtons[game.index].focus({ preventScroll: true });
  if (lastPhase === 'title' && game.phase === 'playing') menuButton.focus({ preventScroll: true });
  if (game.phase === 'victory') {
    if (game.score > bestScores[game.index]) {
      bestScores[game.index] = game.score;
      persistState();
    }
    submitScore(game.score);
  }
  if (game.phase === 'paused') showResult();
  if (game.phase === 'victory' || game.phase === 'gameover') {
    resultTimer = setTimeout(showResult, reducedMotion.matches ? 0 : game.phase === 'victory' ? 520 : 280);
  }
}

function sendAction(action) {
  let name = typeof action === 'string' ? action : action?.type;
  if (name === 'tap' && typeof action !== 'string') {
    if (typeof action.id !== 'string') return false;
    name = `tap:${action.id}`;
  }
  if (name === 'level' && Number.isInteger(action?.level)) name = `level:${action.level}`;
  if (typeof name !== 'string') return false;
  if (name === 'mute') {
    userToggledMute = true;
    audio.toggle();
    persistState();
    syncView();
    return true;
  }
  const event = game.action(name);
  if (!event) return false;
  switch (event.type) {
    case 'start':
    case 'restart':
    case 'next_level':
    case 'levels':
    case 'preview':
      roundId += 1;
      reviveUsed = false;
      showCombo();
      if (event.type === 'start' || event.type === 'next_level') audio.play('start');
      renderer?.load(game);
      showFeedback();
      break;
    case 'launch':
      renderer?.launch(event.block);
      showFeedback();
      showCombo(game.combo);
      audio.play('launch', game.combo);
      if (game.combo >= 3) vibrate('light');
      if (game.phase === 'victory') audio.play('victory');
      break;
    case 'blocked':
      renderer?.bump(event.block, event.blocker);
      showCombo();
      showFeedback('Arrow is blocked');
      audio.play('blocked');
      break;
    case 'undo':
      showCombo();
      renderer?.restore(event.block);
      showFeedback('Block restored', 'positive');
      audio.play('undo');
      break;
    case 'hint':
      renderer?.showHint(event.block);
      showFeedback('Try the glowing block', 'positive');
      audio.play('hint');
      break;
    default:
      break;
  }
  syncView();
  return true;
}

function runSelfTests() {
  const check = (condition, detail) => ({ pass: Boolean(condition), detail });
  const sample = new Game();
  const title = sample.phase === 'title';
  sample.action('start');
  const started = sample.phase === 'playing';
  const total = sample.total;
  const moved = sample.action('tap')?.type === 'launch' && sample.blocks.size === total - 1 && sample.score > 0;
  sample.action('restart');
  const reset = sample.phase === 'playing' && sample.blocks.size === total && sample.lives === SETTINGS.lives && sample.score === 0 && sample.history.length === 0;
  const solvable = LEVELS.every(level => {
    const { blocks, order } = buildLevel(level);
    return order.every(id => {
      if (!blocks.has(id) || findBlocker(blocks.get(id), blocks)) return false;
      return blocks.delete(id);
    }) && blocks.size === 0;
  });
  return {
    canvasMounted: check(canvas instanceof HTMLCanvasElement && canvas.isConnected, 'Puzzle canvas is attached to the document.'),
    levelSolvableOrInit: check(solvable, `All ${LEVELS.length} seeded puzzles clear in their generated order.`),
    startTransitionsToPlaying: check(title && started, 'Start switches the title to playing.'),
    coreActionUpdatesState: check(moved, 'Launching a clear block reduces the remaining count and adds points.'),
    restartResetsCleanly: check(reset, 'Restart restores all blocks, lives, score, and undo history.'),
    levelSelection: check(LEVELS.every((level, index) => {
      const preview = new Game();
      return preview.action(`level:${index + 1}`)?.type === 'preview' && preview.phase === 'title' &&
        preview.action('start')?.type === 'start' && preview.definition === level;
    }), 'Every title preview starts the matching puzzle.'),
    hintAndUndo: check(sample.action('hint')?.block.id === sample.suggest() &&
      sample.action('tap')?.type === 'launch' && sample.action('undo')?.type === 'undo' &&
      sample.blocks.size === total && sample.score === 0, 'Hint picks a clear block and Undo restores it and the score.'),
  };
}

window.__omGame = {
  getState: () => game.phase,
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

try {
  renderer = new PuzzleRenderer(canvas, document.querySelector('.stage'));
  renderer.load(game);
} catch (error) {
  console.error('Could not initialize the 3D renderer.', error);
  renderer = null;
  renderUnavailable = true;
  showFeedback();
}
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  renderUnavailable = true;
  showFeedback();
});
canvas.addEventListener('webglcontextrestored', () => {
  renderUnavailable = false;
  showFeedback();
});
syncView();
hydrateState();
void initSdk({
  onAudioChange(enabled) {
    hostAudioEnabled = enabled;
    applyAudioPolicy();
  },
  onPauseChange(paused) {
    hostPaused = paused;
    if (paused && game.phase === 'playing') sendAction('pause');
  },
  onAdPause() {
    if (game.phase === 'playing') sendAction('pause');
  },
  onAdResume() {},
});
signalReady();

async function handleResultButton() {
  if (adInFlight) return;
  if (resultAction === 'next_level') {
    adInFlight = true;
    applyAudioPolicy();
    try {
      await showStageClearAd({ onPause: () => {}, onResume: () => {} });
    } finally {
      adInFlight = false;
      applyAudioPolicy();
    }
  }
  sendAction(resultAction);
}

async function handleRewardLives() {
  if (adInFlight || game.phase !== 'gameover' || reviveUsed) return;
  adInFlight = true;
  rewardLivesBtn.disabled = true;
  adHint.hidden = true;
  applyAudioPolicy();
  const activeRound = roundId;
  try {
    const res = await showExtraLivesAd({ onPause: () => {}, onResume: () => {} });
    if (res.rewarded === true && roundId === activeRound && game.phase === 'gameover') {
      reviveUsed = true;
      game.revive(3);
      syncView();
    } else if (res.status === 'unavailable' || res.status === 'error') {
      adHint.textContent = 'No ad available right now. Tap Restart to try again.';
      adHint.hidden = false;
      rewardLivesBtn.disabled = false;
    } else {
      rewardLivesBtn.disabled = false;
    }
  } finally {
    adInFlight = false;
    applyAudioPolicy();
  }
}

surface.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  audio.unlock();
  if (button === resultButton) void handleResultButton();
  else if (button === rewardLivesBtn) void handleRewardLives();
  else if (button.dataset.action) sendAction(button.dataset.action);
});

function distanceBetweenPointers() {
  const [a, b] = pointers.values();
  return Math.hypot(a.x - b.x, a.y - b.y);
}

surface.addEventListener('pointerdown', event => {
  if (event.button !== 0 || event.target.closest('button, .modal')) return;
  if (game.phase !== 'playing' && game.phase !== 'title') return;
  audio.unlock();
  const { pointerId, clientX: x, clientY: y } = event;
  if (!pointers.size) {
    didDrag = false;
    renderer?.stopOrbit();
  }
  pointers.set(pointerId, { x, y, startX: x, startY: y, isCanvas: event.target === canvas });
  surface.setPointerCapture(pointerId);
  if (pointers.size >= 2) {
    didDrag = true;
    pinchDistance = distanceBetweenPointers();
  }
});

surface.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  if (pointers.size >= 2) {
    const distance = distanceBetweenPointers();
    if (pinchDistance > 0 && distance > 0) renderer?.zoomBy(distance / pinchDistance);
    pinchDistance = distance;
    return;
  }
  if (Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) > SETTINGS.tapSlop) didDrag = true;
  if (didDrag) renderer?.orbit(dx, dy);
});

function endPointer(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  pointers.delete(event.pointerId);
  if (pointers.size || didDrag || !pointer.isCanvas || event.type !== 'pointerup' || game.phase !== 'playing') return;
  const id = renderer?.pick(event.clientX, event.clientY);
  if (id) sendAction(`tap:${id}`);
}
surface.addEventListener('pointerup', endPointer);
surface.addEventListener('pointercancel', endPointer);
surface.addEventListener('lostpointercapture', endPointer);
surface.addEventListener('wheel', event => {
  if (!renderer || (game.phase !== 'playing' && game.phase !== 'title')) return;
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
  renderer.zoomBy(Math.exp(-Math.max(-200, Math.min(200, delta)) * 0.0016));
}, { passive: false });

document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !modal.hidden) {
    event.preventDefault();
    (document.activeElement === resultButton ? resultLevels : resultButton).focus();
  }
  if (event.key === 'Escape') sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  if (game.phase !== 'playing' || event.repeat || (event.key === ' ' && event.target.closest?.('button'))) return;
  const actions = { h: 'hint', z: 'undo', ' ': 'tap' };
  const action = actions[event.key.toLowerCase()];
  if (action) {
    event.preventDefault();
    audio.unlock();
    sendAction(action);
  }
});

let previousTime;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - (previousTime ?? now)) / 1000));
  previousTime = now;
  if (!renderUnavailable && !document.hidden && !hostPaused && !adInFlight && game.phase !== 'paused') renderer?.frame(dt, pointers.size > 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
