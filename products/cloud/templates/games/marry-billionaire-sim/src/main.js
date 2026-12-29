import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, paintIcon } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'art', 'title', 'play', 'hud', 'pause', 'composure', 'score', 'stage', 'start', 'chapter',
  'progress', 'scene-title', 'category', 'prompt', 'feedback', 'choices', 'overlay',
  'overlay-label', 'overlay-title', 'overlay-copy', 'continue', 'menu', 'footer-note', 'sound',
].map(id => [id, byId(id)]));

const game = createGame();
const audio = createAudio();
const renderer = createRenderer(ui.art, matchMedia('(prefers-reduced-motion: reduce)'));
const number = new Intl.NumberFormat('en');
const formatScore = score => number.format(score);
const state = game.state;
let shownScene;
let shownPhase;
let overlayAction;

window.__omGame = Object.freeze({
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests,
});

for (const [index, stage] of STAGES.entries()) {
  ui.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, index));
}
for (let i = 0; i < RULES.composure; i += 1) {
  const diamond = document.createElement('i');
  diamond.setAttribute('aria-hidden', 'true');
  ui.composure.append(diamond);
}

function showChoices(scene) {
  const objects = scene.kind !== 'Dialogue';
  ui.choices.classList.toggle('objects', objects);
  ui.choices.replaceChildren(...scene.choices.map((choice, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.index = index;

    if (objects) {
      const icon = document.createElement('canvas');
      icon.className = 'choice-art';
      icon.width = 140;
      icon.height = 124;
      icon.setAttribute('aria-hidden', 'true');
      paintIcon(icon, choice.icon, index);
      button.append(icon);
    } else {
      const digit = document.createElement('span');
      digit.className = 'choice-index';
      digit.textContent = index + 1;
      digit.setAttribute('aria-hidden', 'true');
      button.append(digit);
    }
    const label = document.createElement('span');
    label.textContent = choice.label;
    button.append(label);
    return button;
  }));
}

function showOverlay() {
  const stats = game.getStats();
  const stage = game.stage();
  const labels = {
    paused: ['Take a breath', 'Paused', 'The party can wait.', 'Resume', 'resume'],
    chapterClear: ['Chapter complete', 'Nicely played.', stage.ending, 'Next chapter', 'next_level'],
    victory: ['The society pages', 'She said yes.', `${stage.ending} Final score ${formatScore(stats.score)}.`, 'Play again', 'start_over'],
    gameover: ['Social disaster', 'Exit, gracefully.', `${state.feedback?.text ?? ''} Try this chapter again with fresh composure.`, 'Retry chapter', 'restart'],
  };
  const [label, title, copy, button, action] = labels[state.phase];
  ui['overlay-label'].textContent = label;
  ui['overlay-title'].textContent = title;
  ui['overlay-copy'].textContent = copy;
  ui.continue.textContent = button;
  overlayAction = action;
}

function sync() {
  const { phase, level, beat, score, composure, feedback, rejected, pending } = state;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const scene = game.scene();
  const changedPhase = phase !== shownPhase;
  const changedScene = scene !== shownScene;
  const restoreChoiceFocus = changedScene && ui.choices.contains(document.activeElement);
  ui.title.hidden = !title;
  ui.play.hidden = title;
  ui.hud.hidden = title;
  ui.pause.disabled = !playing;
  ui.play.inert = !playing;
  ui.hud.inert = !playing;
  ui.overlay.hidden = title || playing;
  ui.stage.value = level;
  ui['footer-note'].textContent = title ? 'A HIGH SOCIETY COMEDY' : 'CHOOSE YOUR MOMENT';

  if (!title) {
    if (changedScene) {
      const stage = game.stage();
      ui.chapter.textContent = stage.place;
      ui.progress.textContent = `${String(level + 1).padStart(2, '0')} / ${STAGES.length}  ·  ${beat + 1} OF ${stage.beats.length}`;
      ui['scene-title'].textContent = stage.name;
      ui.category.textContent = scene.kind;
      ui.prompt.textContent = scene.prompt;
      showChoices(scene);
      shownScene = scene;
    }

    ui.score.textContent = formatScore(score);
    ui.score.setAttribute('aria-label', `Score ${formatScore(score)}`);
    ui.composure.setAttribute('aria-label', `Composure ${composure} of ${RULES.composure}`);
    for (const [index, diamond] of [...ui.composure.children].entries()) diamond.classList.toggle('empty', index >= composure);

    const defaultHint = scene.kind === 'Dialogue' ? 'Pick Cleo’s reply.' : 'Pick one of the illustrated cards.';
    ui.feedback.textContent = feedback?.text ?? defaultHint;
    ui.feedback.dataset.tone = feedback?.tone ?? '';
    for (const [index, button] of [...ui.choices.children].entries()) {
      const right = feedback?.tone === 'right' && index === feedback.index;
      button.dataset.result = right ? 'right' : rejected.includes(index) ? 'wrong' : '';
      button.disabled = !playing || Boolean(pending) || rejected.includes(index);
    }
  }
  if (!ui.overlay.hidden) {
    showOverlay();
    if (changedPhase) ui['overlay-title'].focus({ preventScroll: true });
  } else if (changedPhase && title && shownPhase) {
    ui.start.focus({ preventScroll: true });
  } else if (playing && (changedPhase || restoreChoiceFocus)) {
    ui.choices.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }
  shownPhase = phase;
}

function dispatch(action) {
  const accepted = game.sendAction(action);
  if (accepted) sync();
  return accepted;
}

function useAction(action) {
  audio.unlock();
  return dispatch(action);
}

ui.stage.addEventListener('change', () => dispatch({ type: 'select_stage', level: Number(ui.stage.value) }));
ui.start.addEventListener('click', () => useAction('start'));
ui.pause.addEventListener('click', () => useAction('pause'));
ui.menu.addEventListener('click', () => useAction('menu'));
ui.continue.addEventListener('click', () => {
  if (overlayAction === 'start_over') {
    dispatch('menu');
    useAction({ type: 'start', level: 0 });
  } else {
    useAction(overlayAction);
  }
});
ui.sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  ui.sound.textContent = enabled ? 'Sound on' : 'Sound off';
  ui.sound.setAttribute('aria-pressed', String(enabled));
  if (enabled) audio.play('entrance');
});
ui.choices.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button) useAction({ type: 'choose', index: Number(button.dataset.index) });
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === ui.stage) return;
  if (event.key === 'Escape' && (state.phase === 'paused' || state.phase === 'playing')) {
    event.preventDefault();
    useAction(state.phase === 'paused' ? 'resume' : 'pause');
  } else if (state.phase === 'playing' && /^[1-3]$/.test(event.key)) {
    event.preventDefault();
    useAction(`choice_${event.key}`);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    lastTime = null;
    dispatch('pause');
  }
});

let lastTime = null;
function frame(now) {
  const dt = lastTime === null ? 0 : Math.min(RULES.maxStep, (now - lastTime) / 1000);
  lastTime = now;
  game.step(dt);
  for (const event of game.drain()) {
    renderer.cue(event);
    audio.play(event.type);
  }
  if (state.phase !== shownPhase || (state.phase !== 'title' && game.scene() !== shownScene)) sync();
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(renderer.resize).observe(ui.art);
renderer.resize();
sync();
renderer.render(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('marry-billionaire-sim');
