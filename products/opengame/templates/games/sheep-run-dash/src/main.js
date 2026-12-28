import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PHYSICS } from './config.js';
import { Dash, runSelfTests } from './game.js';
import { PastureRenderer } from './renderer.js';
import { PastureAudio } from './audio.js';

const ui = Object.fromEntries([
  'game', 'field', 'title', 'previous', 'forward', 'stage-count', 'stages', 'play', 'hud',
  'score', 'clovers', 'trail', 'percent', 'distance', 'overlay', 'result-label',
  'result-title', 'result-info', 'result-main', 'result-menu', 'mute', 'pause',
].map(id => [id, document.getElementById(id)]));

const run = new Dash();
const audio = new PastureAudio();
const renderer = new PastureRenderer(ui.field);
let lastFrame = null;
let accumulator = 0;

for (const [index, level] of LEVELS.entries()) ui.stages.add(new Option(level.name, index));
ui.game.tabIndex = -1;

function focus(element) {
  element.focus({ preventScroll: true });
}

function selectTrail(index) {
  if (!Number.isInteger(index) || !LEVELS[index]) return false;
  run.reset(index, 'ready');
  renderer.clear();
  syncScreen();
  return true;
}

function syncHud() {
  const progress = run.x / run.finish;
  ui.score.textContent = String(run.score).padStart(4, '0');
  ui.clovers.textContent = run.clovers;
  ui.percent.textContent = `${Math.floor(progress * 100)}%`;
  ui.distance.value = progress;
}

function syncScreen() {
  const { phase, index } = run;
  ui.title.hidden = phase !== 'ready';
  ui.hud.hidden = phase === 'ready';
  ui.pause.hidden = phase !== 'playing';
  ui.overlay.hidden = phase === 'ready' || phase === 'playing';
  ui.stages.value = index;
  ui.previous.disabled = index === 0;
  ui.forward.disabled = index === LEVELS.length - 1;
  ui['stage-count'].textContent = `TRAIL ${String(index + 1).padStart(2, '0')} / ${LEVELS.length}`;
  ui.trail.textContent = `${index + 1}. ${run.level.name}`;
  syncHud();

  if (ui.overlay.hidden) return;
  const results = {
    paused: ['TAKE A BREATHER', 'Run paused', run.level.name, 'Resume'],
    loss: ['TRAIL INCOMPLETE', 'A little tumble!', `${run.score} points · ${run.clovers} clovers`, 'Try again'],
    win: [index === LEVELS.length - 1 ? 'PASTURE CUP' : 'TRAIL COMPLETE',
      index === LEVELS.length - 1 ? 'Crown claimed!' : 'Pasture perfect!',
      `${run.score} points · ${run.clovers} clovers · Best streak ${run.bestCombo}`,
      index === LEVELS.length - 1 ? 'Run again' : 'Next trail'],
  };
  const [label, title, info, action] = results[phase];
  ui['result-label'].textContent = label;
  ui['result-title'].textContent = title;
  ui['result-info'].textContent = info;
  ui['result-main'].textContent = action;
  focus(ui['result-main']);
}

function start(index = run.index) {
  audio.unlock();
  run.reset(index);
  renderer.clear();
  accumulator = 0;
  audio.play({ type: 'start' });
  syncScreen();
  focus(ui.game);
  return true;
}

function sendAction(input) {
  const action = typeof input === 'string' ? input : input?.type ?? input?.action;
  switch (action) {
    case 'start': return run.phase === 'ready' && start();
    case 'restart': return start();
    case 'pause':
      if (run.phase !== 'playing') return false;
      run.phase = 'paused';
      accumulator = 0;
      syncScreen();
      return true;
    case 'resume':
      if (run.phase !== 'paused') return false;
      audio.unlock();
      run.phase = 'playing';
      syncScreen();
      focus(ui.game);
      return true;
    case 'next_level': return run.index < LEVELS.length - 1 && start(run.index + 1);
    case 'select_level': return run.phase === 'ready' && selectTrail(Number(input.level) - 1);
    case 'jump':
    case 'tap':
    case 'double_jump': return run.jump();
    default: return false;
  }
}

window.__omGame = {
  getState() {
    const { x, z, phase } = run;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, index, clovers, combo, bestCombo, x, finish, elapsed, tick } = run;
    return { score, level: index + 1, clovers, combo, bestCombo, distance: x, progress: x / finish, elapsed, tick };
  },
  sendAction,
  runSelfTests,
};

ui.previous.addEventListener('click', () => selectTrail(run.index - 1));
ui.forward.addEventListener('click', () => selectTrail(run.index + 1));
ui.stages.addEventListener('change', () => selectTrail(Number(ui.stages.value)));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui['result-main'].addEventListener('click', () => {
  if (run.phase === 'paused') sendAction('resume');
  else if (run.phase === 'win' && run.index < LEVELS.length - 1) sendAction('next_level');
  else sendAction('restart');
});
ui['result-menu'].addEventListener('click', () => {
  selectTrail(run.index);
  focus(ui.stages);
});
ui.mute.addEventListener('click', () => {
  audio.mute(!audio.muted);
  if (!audio.muted) audio.unlock();
  ui.mute.setAttribute('aria-pressed', String(audio.muted));
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  ui.mute.setAttribute('aria-label', label);
  ui.mute.title = label;
});
ui.field.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || run.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  sendAction('jump');
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (sendAction(run.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (!['Space', 'ArrowUp', 'KeyW'].includes(event.code) || event.target.closest?.('button, select')) return;
  if (run.phase === 'ready' || run.phase === 'playing') {
    event.preventDefault();
    audio.unlock();
    sendAction(run.phase === 'ready' ? 'start' : 'jump');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = null;
});
new ResizeObserver(() => renderer.resize()).observe(ui.field);

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, PHYSICS.maxFrame);
  lastFrame = now;
  const previous = run.phase;
  if (run.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && run.phase === 'playing') {
      run.advance(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
  }

  for (const event of run.events) {
    renderer.effect(event);
    audio.play(event);
  }
  run.events.length = 0;
  renderer.update(dt, run);
  renderer.draw(run);
  if (previous !== run.phase) syncScreen();
  else if (run.phase === 'playing') syncHud();
  requestAnimationFrame(frame);
}

syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('sheep-run-dash');
