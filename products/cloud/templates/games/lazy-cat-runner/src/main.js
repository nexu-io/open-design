import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ENDLESS, RUN, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'openGame.lazyCatRunner.best';
const id = name => document.getElementById(name);
const view = {
  canvas: id('track'), effects: id('effects'), hud: id('hud'), title: id('title-panel'),
  form: id('play-form'), stage: id('stage'), best: id('best'), score: id('score'), fish: id('fish'),
  hearts: id('hearts'), route: id('route'), progress: id('progress'), cue: id('cue'),
  result: id('result-panel'), resultTitle: id('result-title'), resultRoute: id('result-route'),
  resultCaption: id('result-caption'), primary: id('result-primary'), routes: id('routes'),
  replay: id('replay'), pause: id('pause'), sound: id('sound'), error: id('error'),
};
const number = new Intl.NumberFormat('en-US');
const touch = matchMedia('(pointer: coarse)');
const audio = createAudio();
let renderer;
let best = 0;
let persistedBest = 0;
let visiblePhase;
let refreshedState;

try {
  const stored = Number(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(stored) && stored >= 0) best = persistedBest = Math.floor(stored);
} catch {
  // The game also runs in sandboxed embeds without storage access.
}

function saveRecord() {
  if (persistedBest === best) return;
  try {
    sdkStorage.setItem(STORAGE_SLOT, String(best));
    persistedBest = best;
  } catch {
    // Keep the record in memory when storage is unavailable.
  }
}

const game = createGame((event, state, points) => {
  renderer?.feedback(event, state, points);
  audio.play(event, state);
});

const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const controls = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump', ArrowDown: 'slide', KeyS: 'slide' };
const aliases = { up: 'jump', down: 'slide', swipe_left: 'left', swipe_right: 'right', swipe_up: 'jump', swipe_down: 'slide' };
const routeName = state => state.endless ? 'Endless City' : STAGES[state.selection].name;
const canAdvance = state => state.phase === 'victory' && state.selection < STAGES.length - 1;

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type;
  if (typeof name !== 'string') return false;
  if (name === 'start' || name === 'restart' || name === 'resume' || name === 'next_level') audio.unlock();
  const changed = game.action(Object.hasOwn(aliases, name) ? aliases[name] : name);
  if (changed) refresh();
  return changed;
}

window.__omGame = {
  getState() {
    const state = game.state;
    const phase = phaseNames[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.x, z: state.distance ? -state.distance : 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, selection, tick, fish, combo, hearts, distance } = game.state;
    return { score, level: selection + 1, tick, fish, combo, hearts, distance, best };
  },
  sendAction,
  runSelfTests,
};

function refresh() {
  const state = game.state;
  const { phase } = state;
  const title = phase === 'title';
  const paused = phase === 'paused';
  const playing = phase === 'playing';
  const won = phase === 'victory';
  best = Math.max(best, state.score);
  view.score.textContent = number.format(state.score);
  view.fish.textContent = state.combo > 1 ? state.fish + ' · ' + state.combo + '×' : state.fish;
  view.hearts.textContent = state.hearts + ' / ' + RUN.hearts;
  view.progress.hidden = state.endless;
  if (!state.endless) view.progress.value = state.distance / state.finish;
  const hazard = state.items.find(item => item.kind !== 'fish' && !item.spent
    && Math.abs(item.x - (state.lane - 1) * RUN.laneWidth) < 0.1 && item.z - state.distance > 1 && item.z - state.distance < 14);
  if (playing && hazard && state.selection < 2) {
    const move = { hurdle: ['Jump', 'Swipe up', '↑'], gate: ['Slide', 'Swipe down', '↓'], crate: ['Switch lanes', 'Swipe sideways', '← / →'] }[hazard.kind];
    view.cue.textContent = touch.matches ? move[1] + ' to ' + move[0].toLowerCase() : move[2] + '  ' + move[0];
    view.cue.hidden = false;
  } else {
    view.cue.hidden = true;
  }
  if (phase === visiblePhase && refreshedState === state) return;
  const previousPhase = visiblePhase;
  visiblePhase = phase;
  refreshedState = state;
  view.stage.value = state.selection;
  view.route.textContent = routeName(state);
  view.title.hidden = !title;
  view.hud.hidden = title || !playing;
  view.result.hidden = title || playing;
  view.pause.hidden = !playing;
  view.best.textContent = number.format(best);
  if (!playing) saveRecord();
  if (title || playing) {
    if (previousPhase && title) view.stage.focus({ preventScroll: true });
    return;
  }
  view.resultRoute.textContent = routeName(state);
  view.resultTitle.textContent = paused ? 'Taking a breather' : won ? 'Route cleared!' : 'Catnap time';
  view.resultCaption.textContent = number.format(state.score) + ' points · ' + state.fish + ' fish · Best ' + number.format(best);
  view.primary.textContent = paused ? 'Resume' : canAdvance(state) ? 'Next route' : 'Run again';
  view.replay.hidden = !canAdvance(state);
  view.resultTitle.focus({ preventScroll: true });
}

STAGES.forEach((stage, index) => view.stage.add(new Option((index + 1) + ' · ' + stage.name, index)));
view.stage.add(new Option('Endless · Endless City', ENDLESS));
view.stage.addEventListener('change', () => {
  game.reset(Number(view.stage.value));
  refresh();
});
view.form.addEventListener('submit', event => {
  event.preventDefault();
  sendAction('start');
});
view.pause.addEventListener('click', () => sendAction('pause'));
view.primary.addEventListener('click', () => sendAction(game.state.phase === 'paused' ? 'resume' : canAdvance(game.state) ? 'next_level' : 'restart'));
view.replay.addEventListener('click', () => sendAction('restart'));
view.routes.addEventListener('click', () => {
  game.reset(game.state.selection);
  refresh();
});
view.sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  view.sound.textContent = enabled ? 'Sound on' : 'Sound off';
  view.sound.setAttribute('aria-pressed', String(enabled));
});
window.addEventListener('keydown', event => {
  if (event.target.closest?.('select, button') && (event.code === 'Space' || event.code === 'Enter' || event.target.tagName === 'SELECT')) return;
  if (event.repeat) return;
  const state = game.state;
  const move = controls[event.code];
  if (move && state.phase === 'playing') {
    event.preventDefault();
    sendAction(move);
  }
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (state.phase === 'playing') sendAction('pause');
    else if (state.phase === 'paused') sendAction('resume');
  }
});

let gesture;
function readSwipe(event) {
  if (gesture?.id !== event.pointerId || gesture.used) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 23) return;
  gesture.used = true;
  sendAction(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'slide' : 'jump'));
}

view.canvas.addEventListener('pointerdown', event => {
  if (game.state.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  view.canvas.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, used: false };
});
view.canvas.addEventListener('pointermove', readSwipe);
view.canvas.addEventListener('pointerup', event => {
  readSwipe(event);
  if (gesture?.id === event.pointerId) gesture = undefined;
});
view.canvas.addEventListener('lostpointercapture', () => { gesture = undefined; });

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    sendAction('pause');
    saveRecord();
  }
});
window.addEventListener('pagehide', saveRecord);

try {
  renderer = createRenderer(view.canvas, view.effects);
} catch {
  view.error.hidden = false;
  view.form.querySelector('button').disabled = true;
}

view.canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  sendAction('pause');
  view.error.hidden = false;
});
view.canvas.addEventListener('webglcontextrestored', () => { view.error.hidden = true; });

refresh();
let lastTime;
function frame(now) {
  const dt = Math.min(1 / 30, Math.max(0, (now - (lastTime ?? now)) / 1_000));
  lastTime = now;
  game.step(dt);
  refresh();
  audio.update(game.state.phase === 'playing');
  renderer?.render(game.state, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('lazy-cat-runner');
