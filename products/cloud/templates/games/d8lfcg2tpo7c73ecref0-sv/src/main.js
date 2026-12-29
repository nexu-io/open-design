import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('forest');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const renderer = createRenderer(canvas, reducedMotion);
const audio = createAudio();
const game = createGame((event, info) => {
  renderer.addEffect(event, info);
  audio.play(event, info);
  if (event === 'hit') setText(announcer, `${game.state.hits} of ${game.state.spirits.length} spirits tagged.`);
});
const { state } = game;

window.__omGame = Object.freeze({
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
});

const title = byId('title-screen');
const picker = byId('stage-picker');
const stageList = byId('stage-list');
const sector = byId('sector-button');
const mission = byId('mission');
const controls = byId('field-controls');
const scope = byId('scope');
const intermission = byId('intermission');
const resultMain = byId('result-main');
const resultSide = byId('result-side');
const announcer = byId('announcer');
const hud = Object.fromEntries(
  ['mission-name', 'time', 'found', 'score', 'time-bar', 'hint', 'sector-name', 'sector-number',
    'result-kicker', 'result-title', 'result-copy'].map(id => [id, byId(id)])
);
const stageNumber = index => String(index + 1).padStart(2, '0');
let pointer;
let previousFrame = 0;
let age = 0;
let returnFocus;

const choices = LEVELS.map((level, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stage-choice';
  const number = document.createElement('small');
  number.textContent = stageNumber(index);
  const name = document.createElement('strong');
  name.textContent = level.name;
  button.append(number, name);
  button.addEventListener('click', () => {
    sendAction({ type: 'stage_select', levelIndex: index });
    showPicker(false);
    sector.focus();
  });
  return button;
});
stageList.append(...choices);

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function showPicker(open) {
  picker.hidden = !open;
  title.inert = open;
  sector.setAttribute('aria-expanded', String(open));
  if (open) choices[state.index].focus();
}

function updateHud() {
  const { time, scoped, hits, score } = state;
  const seconds = Math.ceil(time);
  setText(hud.time, '0:' + String(seconds).padStart(2, '0'));
  setText(hud.found, `${hits} / ${state.spirits.length}`);
  setText(hud.score, score);
  hud['time-bar'].style.transform = `scaleX(${time / LEVELS[state.index].seconds})`;
  mission.classList.toggle('urgent', seconds <= 8);
  const pressed = String(scoped);
  if (scope.getAttribute('aria-pressed') !== pressed) scope.setAttribute('aria-pressed', pressed);
}

function syncScreen() {
  const { phase, index } = state;
  const level = LEVELS[index];
  const ready = phase === 'title';
  const active = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const finale = won && index === LEVELS.length - 1;
  root.dataset.phase = phase;
  title.hidden = !ready;
  mission.hidden = ready;
  controls.hidden = !active;
  intermission.hidden = ready || active;
  if (!ready) showPicker(false);
  setText(hud['sector-name'], level.name);
  setText(hud['sector-number'], stageNumber(index));
  setText(hud['mission-name'], `${stageNumber(index)} · ${level.name}`);
  setText(hud.hint, level.hint);
  choices.forEach((choice, stage) => choice.setAttribute('aria-pressed', String(stage === index)));
  if (!intermission.hidden) {
    setText(hud['result-kicker'], level.name);
    setText(hud['result-title'], paused ? 'Hunt paused' : finale ? 'Nightwatch complete' : won ? 'Sector clear' : 'Time ran out');
    setText(hud['result-copy'], paused ? 'The spirits will be here when you return.' :
      `${state.hits} of ${state.spirits.length} spirits tagged · ${state.score} points`);
    setText(resultMain, paused ? 'RESUME' : finale ? 'STAGE MENU' : won ? 'NEXT STAGE' : 'TRY AGAIN');
    setText(resultSide, finale ? 'Play again' : 'Stage menu');
  }
  if (!ready) updateHud();
}

function sendAction(action) {
  const previousPhase = state.phase;
  const changed = game.sendAction(action);
  if (!changed) return false;
  if (state.phase === 'title' && previousPhase !== 'title') renderer.addEffect('clear');
  if (state.phase !== previousPhase || ['stage_select', 'start', 'restart'].includes(action?.type ?? action)) {
    syncScreen();
    if (state.phase !== previousPhase) focusScreen(previousPhase);
  } else if (state.phase === 'playing') {
    updateHud();
  }
  return true;
}

function focusScreen(previousPhase) {
  if (!intermission.hidden) {
    returnFocus = document.activeElement;
    resultMain.focus({ preventScroll: true });
  } else if (state.phase === 'title') {
    byId('play').focus({ preventScroll: true });
  } else if (previousPhase === 'paused' && controls.contains(returnFocus)) {
    returnFocus.focus({ preventScroll: true });
  } else if (document.activeElement !== document.body) {
    scope.focus({ preventScroll: true });
  }
}

function resize() {
  const box = canvas.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const view = renderer.resize(box.width, box.height, window.devicePixelRatio || 1);
  game.resize(view.width, view.height);
  renderer.draw(state, age, 0);
}

function frame(now) {
  const dt = previousFrame ? Math.min(FIELD.maxFrame, (now - previousFrame) / 1000) : 0;
  previousFrame = now;
  if (state.phase !== 'paused') age += dt;
  const previousPhase = state.phase;
  game.update(dt);
  if (previousPhase !== state.phase) {
    syncScreen();
    focusScreen(previousPhase);
  } else if (state.phase === 'playing') {
    updateHud();
  }
  renderer.draw(state, age, state.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

function point(event) {
  const box = canvas.getBoundingClientRect();
  const scale = state.view.width / box.width;
  return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
}

canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  const at = point(event);
  pointer = { id: event.pointerId, start: at, previous: at, dragged: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id || state.phase !== 'playing') return;
  const at = point(event);
  if (!pointer.dragged && Math.hypot(at.x - pointer.start.x, at.y - pointer.start.y) < 6) return;
  pointer.dragged = true;
  sendAction({ type: 'pan', dx: pointer.previous.x - at.x, dy: pointer.previous.y - at.y });
  pointer.previous = at;
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer?.id) return;
  const at = point(event);
  if (!pointer.dragged) sendAction({ type: 'tap', ...at });
  pointer = undefined;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === pointer?.id) pointer = undefined;
  });
}
canvas.addEventListener('wheel', event => {
  if (state.phase !== 'playing' || event.deltaY === 0) return;
  event.preventDefault();
  audio.unlock();
  const enabled = event.deltaY < 0;
  if (enabled !== state.scoped) sendAction({ type: 'scope', enabled });
}, { passive: false });

sector.addEventListener('click', () => showPicker(true));
byId('close-picker').addEventListener('click', () => {
  showPicker(false);
  sector.focus();
});
for (const [id, action] of [['play', 'start'], ['scope', 'scope'], ['fire', 'fire'], ['pause', 'pause']]) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(action);
  });
}
resultMain.addEventListener('click', () => {
  audio.unlock();
  const action = state.phase === 'paused' ? 'resume' : state.phase === 'gameover' ? 'restart' :
    state.index === LEVELS.length - 1 ? 'title' : 'next_level';
  sendAction(action);
});
resultSide.addEventListener('click', () => {
  audio.unlock();
  sendAction(state.phase === 'victory' && state.index === LEVELS.length - 1
    ? { type: 'start', levelIndex: 0 }
    : 'title');
});
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'Escape') {
    if (!picker.hidden) {
      showPicker(false);
      sector.focus();
    } else if (state.phase === 'playing' || state.phase === 'paused') {
      sendAction(state.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (state.phase !== 'playing') return;
  const arrows = { ArrowUp: [0, -44], ArrowDown: [0, 44], ArrowLeft: [-55, 0], ArrowRight: [55, 0] };
  const movement = arrows[event.key];
  if (movement) {
    event.preventDefault();
    sendAction({ type: 'pan', dx: movement[0], dy: movement[1] });
  } else if (!event.repeat && (event.key.toLowerCase() === 'q' || (event.code === 'Space' && !event.target.closest('button')))) {
    event.preventDefault();
    audio.unlock();
    sendAction(event.code === 'Space' ? 'fire' : 'scope');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
  previousFrame = 0;
});

syncScreen();
new ResizeObserver(resize).observe(root);
resize();
requestAnimationFrame(frame);
bootstrapGameSdk('d8lfcg2tpo7c73ecref0-sv');
