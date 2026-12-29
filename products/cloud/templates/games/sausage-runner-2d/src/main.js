import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { KitchenAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('scene');
const stage = byId('stage');
const score = byId('score');
const progress = byId('progress');
const stageLabel = byId('stage-label');
const sound = byId('sound');
const stance = byId('stance');
const resultAction = byId('result-action');
const game = new Game();
const audio = new KitchenAudio();
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));
const inputs = new Set();
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const fails = {
  knife: ['Too tall!', 'Hold before the blade and stay low until you clear it.'],
  pan: ['Fried!', 'Hold as you approach, then release when you reach the gold strip.'],
  burner: ['Toasted!', 'Release early and sprint across the blue flames.'],
};
const aliases = { press: 'hold', lean: 'hold', slide: 'hold', sprint: 'release' };
let accumulator = 0;

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: game.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score,
      level: game.index + 1,
      tick: game.tick,
      distance: Math.floor(game.x),
      time: game.elapsed,
      combo: game.combo,
      cleared: game.cleared,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

function dispatch(action, fromInput = false) {
  const raw = typeof action === 'string' ? action : action?.type ?? action?.action;
  const type = Object.hasOwn(aliases, raw) ? aliases[raw] : raw;
  const previous = game.phase;
  const accepted = type === 'select_level' ? game.select(action.level - 1) : game.action(type);
  if (!accepted) return false;
  if (type === 'hold' || type === 'release') return true;

  inputs.clear();
  accumulator = 0;
  if (['start', 'restart', 'title', 'next_level', 'select_level'].includes(type)) renderer.reset();
  if (fromInput && ['start', 'restart', 'next_level', 'resume'].includes(type)) audio.unlock();
  if (type === 'start' || type === 'restart' || type === 'next_level') audio.play({ type: 'start' });
  refreshView(previous, fromInput);
  return true;
}

function refreshView(previous, focus = false) {
  const { phase } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  byId('title').hidden = !title;
  byId('run-controls').hidden = !playing;
  byId('hud').hidden = title;
  byId('overlay').hidden = title || playing;
  sound.classList.toggle('in-run', !title);
  stage.value = game.index;
  stageLabel.textContent = `Stage ${String(game.index + 1).padStart(2, '0')} · ${game.level.name}`;

  if (phase === 'paused') {
    showResult('On hold', 'Paused', 'Your place at the counter is saved.', 'Resume', 'resume');
  } else if (phase === 'victory') {
    const final = game.index === LEVELS.length - 1;
    showResult(
      final ? 'Last call complete' : 'Stage clear',
      final ? 'Kitchen champion!' : 'Unburnt!',
      `${game.cleared} hazards cleared · ${game.score.toLocaleString()} points`,
      final ? 'Run again' : 'Next stage', final ? 'restart' : 'next_level',
    );
  } else if (phase === 'gameover') {
    showResult('Run over', ...fails[game.failure], 'Try again', 'restart');
  }

  if (focus && phase !== previous) {
    if (title) byId('play').focus({ preventScroll: true });
    else if (playing) document.activeElement?.blur();
    else resultAction.focus({ preventScroll: true });
  }
  refreshHud();
}

function showResult(kicker, heading, detail, button, action) {
  byId('result-kicker').textContent = kicker;
  byId('result-title').textContent = heading;
  byId('result-detail').textContent = detail;
  resultAction.textContent = button;
  resultAction.dataset.action = action;
}

function refreshHud() {
  const points = game.score.toLocaleString();
  if (score.textContent !== points) score.textContent = points;
  const percent = Math.floor(game.x / game.level.length * 100);
  if (progress.value !== percent) progress.value = percent;
  const posture = game.z > 0 ? 'Airborne' : game.held ? 'Slide' : 'Sprint';
  if (stance.textContent !== posture) {
    stance.textContent = posture;
    stance.dataset.stance = posture.toLowerCase();
  }
}

function setInput(source, down, canceled = false) {
  if (game.phase !== 'playing') return;
  if (down) {
    if (inputs.size === 0) game.action('hold');
    inputs.add(source);
  } else if (inputs.delete(source) && inputs.size === 0) {
    if (canceled) {
      game.held = false;
      game.releaseQueued = false;
    } else game.action('release');
  }
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  setInput(event.pointerId, true);
});
canvas.addEventListener('pointerup', event => setInput(event.pointerId, false));
canvas.addEventListener('pointercancel', event => setInput(event.pointerId, false, true));
canvas.addEventListener('lostpointercapture', event => setInput(event.pointerId, false, true));
canvas.addEventListener('contextmenu', event => event.preventDefault());

const slideKeys = new Set(['Space', 'ArrowDown', 'KeyS']);
window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (slideKeys.has(event.code) && game.phase === 'playing' &&
      !(event.target instanceof HTMLButtonElement && event.code === 'Space')) {
    event.preventDefault();
    audio.unlock();
    setInput(event.code, true);
  }
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (dispatch(game.phase === 'paused' ? 'resume' : 'pause', true)) event.preventDefault();
  }
});
window.addEventListener('keyup', event => {
  if (slideKeys.has(event.code)) setInput(event.code, false);
});
window.addEventListener('blur', () => dispatch('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

cabinet.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button) dispatch(button.dataset.action, true);
});
sound.addEventListener('click', () => {
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

LEVELS.forEach(({ name }, i) => stage.add(new Option(`${String(i + 1).padStart(2, '0')} · ${name}`, i)));
stage.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stage.value) + 1 }));

function resize() {
  const { width, height } = cabinet.getBoundingClientRect();
  if (!width || !height) return;
  renderer.resize(width, height, Math.min(window.devicePixelRatio || 1, 2));
}
new ResizeObserver(resize).observe(cabinet);
resize();
refreshView();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      game.step(RULES.step);
      accumulator -= RULES.step;
    }
    for (const event of game.drainEvents()) {
      renderer.event(event, game);
      audio.play(event);
    }
    if (game.phase === 'playing') refreshHud();
    else {
      inputs.clear();
      refreshView('playing', true);
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('sausage-runner-2d');
