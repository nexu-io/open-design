import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { STAGES, TUNING } from './config.js';
import { TowerGame, runSelfTests } from './game.js';
import { TowerRenderer } from './renderer.js';
import { TowerAudio } from './audio.js';

const STORAGE_SLOT = 'tower-stack-3d.v2';
const game = new TowerGame();
const audio = new TowerAudio();
const element = (id) => document.getElementById(id);
const host = element('game');
const selector = element('stages');
const progress = element('progress');
const feedback = element('feedback');
const endAction = element('end-action');
const titleScreen = element('title-screen');
const runScreen = element('run-screen');
const endScreen = element('end-screen');
const formatter = new Intl.NumberFormat('en');
let renderer;
let best = 0;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

try {
  best = Math.max(0, Number(sdkStorage.getItem(STORAGE_SLOT)) || 0);
} catch {
  // Storage can be unavailable in embedded previews.
}

STAGES.forEach(({ name }, index) => selector.add(new Option(name, index + 1)));

function updateProgress() {
  if (progress.childElementCount !== game.stage.goal) {
    progress.replaceChildren(...Array.from({ length: game.stage.goal }, () => document.createElement('span')));
  }
  Array.from(progress.children).forEach((bar, index) => bar.classList.toggle('filled', index < game.floors));
  progress.setAttribute('aria-valuemax', game.stage.goal);
  progress.setAttribute('aria-valuenow', game.floors);
}

function updateHud() {
  const { phase } = game.getState();
  const locked = phase === 'paused' || phase === 'win' || phase === 'loss';
  host.dataset.phase = phase;
  titleScreen.hidden = phase !== 'ready';
  runScreen.hidden = phase === 'ready';
  endScreen.hidden = !locked;
  element('pause').hidden = phase !== 'playing';

  selector.value = game.level + 1;
  element('stage-number').textContent = `${String(game.level + 1).padStart(2, '0')} / ${STAGES.length}`;
  element('stage-goal').textContent = game.stage.goal;
  element('run-stage').textContent = game.stage.name;
  element('score').textContent = formatter.format(game.score);
  element('best').textContent = formatter.format(best);
  element('floor-label').textContent = `${game.floors} / ${game.stage.goal} floors`;
  element('run-hint').textContent = game.streak > 1 ? `${game.streak} perfect in a row` : game.floors ? 'Line up the next slab' : 'Tap when the slabs line up';
  updateProgress();

  if (!locked) return;
  const finale = game.level === STAGES.length - 1;
  const outcome = phase === 'paused' ? ['On hold', 'Paused', 'Resume', 'resume']
    : phase === 'loss' ? ['Run ended', 'Slab missed', 'Try again', 'restart']
      : finale ? ['All stages cleared', 'Above the clouds', 'Play again', 'restart']
        : ['Stage cleared', 'Tower complete', 'Next stage', 'next_level'];
  const [label, title, button, action] = outcome;
  element('end-label').textContent = label;
  element('end-title').textContent = title;
  element('end-summary').textContent = `${game.floors} of ${game.stage.goal} floors · ${formatter.format(game.score)} points`;
  endAction.textContent = button;
  endAction.dataset.action = action;
}

function sendAction(action) {
  const previousTower = game.tower;
  const previousPhase = game.phase;
  const accepted = game.action(action);
  if (!accepted) return false;
  audio.unlock();

  if (game.tower !== previousTower) {
    renderer?.reset(game);
    feedback.replaceChildren();
    if (game.phase === 'playing') audio.play('start');
  }
  if (typeof accepted === 'object') {
    renderer?.impact(accepted);
    audio.play(game.phase === 'victory' ? 'victory' : accepted.type, game.streak);
    if (game.score > best) {
      best = game.score;
      try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch {}
    }
    if (accepted.points) {
      const popup = document.createElement('span');
      const label = { slice: 'Clean cut', perfect: 'Perfect', growth: 'Tower expanded' };
      popup.textContent = `${label[accepted.type]} +${accepted.points}`;
      feedback.replaceChildren(popup);
    }
  }
  updateHud();

  if (previousPhase !== game.phase) {
    if (!endScreen.hidden) element('end-title').focus({ preventScroll: true });
    else if (previousPhase !== 'title' && game.phase === 'title') selector.focus({ preventScroll: true });
  }
  return true;
}

host.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (button) sendAction(button.dataset.action);
});

element('audio').addEventListener('click', (event) => {
  audio.muted = !audio.muted;
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  if (!audio.muted) {
    audio.unlock();
    audio.play('start');
  }
});

selector.addEventListener('change', () => sendAction({ type: 'select', level: Number(selector.value) }));
host.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0 && !event.target.closest('button, select, #end-screen')) sendAction('drop');
});

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  const { code } = event;
  if (code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (code === 'Space' && !event.target.closest?.('button, select')) {
    if (game.phase === 'playing') sendAction('drop');
    else if (game.phase === 'title') sendAction('start');
    else sendAction(endAction.dataset.action);
    event.preventDefault();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  renderer = new TowerRenderer(element('scene'));
  renderer.reset(game);
} catch (error) {
  element('render-error').hidden = false;
  console.warn('Tower Stack 3D could not initialize WebGL.', error);
}
updateHud();

let lastTime;
function frame(time) {
  const dt = lastTime === undefined ? 0 : Math.min(TUNING.maxStep, Math.max(0, (time - lastTime) / 1000));
  lastTime = time;
  if (game.phase === 'playing') game.step(dt);
  renderer?.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('tower-stack-3d');
