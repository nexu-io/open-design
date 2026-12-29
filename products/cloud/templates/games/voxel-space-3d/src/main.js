import { bootstrapGameSdk } from './sdk.js';
import { COLORS, PALETTE, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const sim = createGame();
const { game } = sim;
const audio = createAudio();
const byId = (id) => document.getElementById(id);
const canvas = byId('scene');
let view;
let gesture;

window.__omGame = {
  getState: sim.getState,
  getStats: sim.getStats,
  sendAction: dispatch,
  runSelfTests,
};

const buttons = {
  mode: [...document.querySelectorAll('[data-mode]')],
  tool: [...document.querySelectorAll('[data-tool]')],
  color: PALETTE.map((color) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.dataset.color = color;
    button.setAttribute('aria-label', COLORS[color].name);
    button.title = COLORS[color].name;
    button.style.setProperty('--swatch', COLORS[color].hex);
    button.append(document.createElement('span'));
    byId('swatches').append(button);
    return button;
  }),
};
const stages = byId('stages');
STAGES.forEach((stage, index) => stages.add(new Option(stage.name, index)));

function paintHUD() {
  const stage = STAGES[game.level];
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const win = game.phase === 'victory';
  const paused = game.phase === 'paused';
  const free = game.mode === 'sandbox';
  const last = game.level === STAGES.length - 1;
  const stageNumber = String(game.level + 1).padStart(2, '0');
  document.body.dataset.phase = game.phase;
  byId('intro').hidden = !title;
  byId('launcher').hidden = !title;
  byId('world-caption').hidden = !title;
  byId('hud').hidden = title;
  byId('live-actions').hidden = !playing;
  byId('workbench').hidden = !playing;
  byId('end-panel').hidden = title || playing;
  byId('world-name').textContent = stage.setting;
  byId('stage-kicker').textContent = 'STAGE ' + stageNumber + ' / ' + STAGES.length;
  stages.value = game.level;
  byId('previous').disabled = game.level === 0;
  byId('next').disabled = last;
  byId('level-tag').textContent = free ? 'FREE BUILD' : 'STAGE ' + stageNumber + '  /  ' + stage.setting;
  byId('stage-name').textContent = stage.name;
  byId('score-panel').hidden = free;
  byId('score').textContent = game.score.toLocaleString('en-US');
  byId('remaining').hidden = free;
  const remaining = game.missing.size + game.debris.size;
  byId('remaining').textContent = remaining + (remaining === 1 ? ' edit left' : ' edits left');
  const instructions = {
    build: free ? 'Tap a face to add a block' : game.missing.size ? 'Match the colors in the outlines' : 'Use Clear to remove the debris',
    clear: free ? 'Tap a block to remove it' : 'Tap the marked slate blocks',
    inspect: 'Tap a block to inspect it',
  };
  byId('instruction').textContent = instructions[game.tool];
  for (const [group, items] of Object.entries(buttons)) {
    const value = group === 'color' ? (game.tool === 'build' ? game.ink : null) : game[group];
    for (const button of items) button.setAttribute('aria-pressed', String(button.dataset[group] === value));
  }
  if (title || playing) return;
  byId('end-kicker').textContent = paused ? 'WORKSHOP' : 'STAGE ' + stageNumber;
  byId('end-title').textContent = paused ? 'Paused' : win ? (last ? 'Collection complete!' : 'World restored!') : 'Try again';
  byId('end-copy').textContent = paused ? 'Your world will be here when you return.' : win ? game.score.toLocaleString('en-US') + ' points earned' : 'Give this world another try.';
  byId('continue').textContent = paused ? 'Resume' : win ? (last ? 'Stage menu' : 'Next stage') : 'Restart';
  byId('home').hidden = win && last;
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'orbit' || type === 'zoom' || type === 'reset_view') {
    if (!view || game.phase === 'paused') return false;
    if (type === 'orbit') {
      if (!Number.isFinite(action.dx) || !Number.isFinite(action.dy)) return false;
      view.orbit(action.dx, action.dy);
    } else if (type === 'zoom') {
      if (!Number.isFinite(action.factor) || action.factor <= 0) return false;
      view.magnify(action.factor);
    } else {
      view.resetView();
    }
    return true;
  }

  const oldPhase = game.phase;
  const result = sim.sendAction(action);
  const events = game.events.splice(0);
  for (const event of events) {
    if (event.type === 'load') {
      view?.refresh(game, true);
      if (game.phase === 'playing') audio.play({ type: 'launch' });
      continue;
    }
    if (event.type === 'place' || event.type === 'clear') view?.refresh(game);
    view?.effect(event);
    audio.play(event);
  }
  if (result || events.length) paintHUD();
  if (game.phase !== oldPhase) gesture = null;
  return result;
}

const click = (id, handler) => byId(id).addEventListener('click', () => {
  audio.unlock();
  handler();
});
click('start', () => dispatch('start'));
click('pause', () => dispatch('pause'));
click('restart', () => dispatch('restart'));
click('home', () => dispatch('title'));
click('continue', () => dispatch(game.phase === 'paused' ? 'resume'
  : game.phase === 'victory' ? (game.level === STAGES.length - 1 ? 'title' : 'next_level') : 'restart'));
click('previous', () => dispatch({ type: 'select_level', level: game.level - 1 }));
click('next', () => dispatch({ type: 'select_level', level: game.level + 1 }));
click('reset-view', () => dispatch('reset_view'));
byId('sound').addEventListener('click', (event) => {
  const muted = audio.toggle();
  const label = muted ? 'Unmute sound' : 'Mute sound';
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
});
stages.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stages.value) }));
for (const [type, items] of Object.entries(buttons)) {
  for (const button of items) button.addEventListener('click', () => {
    audio.unlock();
    dispatch({ type: type === 'mode' ? 'select_mode' : type, [type]: button.dataset[type] });
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused') dispatch('resume');
    else if (game.phase === 'playing') dispatch('pause');
  }
});

canvas.addEventListener('pointerdown', (event) => {
  if (!view || !event.isPrimary || event.button !== 0 || game.phase === 'paused') return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
});
canvas.addEventListener('pointermove', (event) => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.dragging && Math.hypot(dx, dy) < 6) return;
  gesture.dragging = true;
  gesture.x = event.clientX;
  gesture.y = event.clientY;
  dispatch({ type: 'orbit', dx, dy });
});
canvas.addEventListener('pointerup', (event) => {
  if (gesture?.id !== event.pointerId) return;
  const tap = !gesture.dragging && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 6;
  gesture = null;
  if (tap && game.phase === 'playing') {
    const action = view.pick(event.clientX, event.clientY, game);
    if (action) dispatch(action);
  }
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}
canvas.addEventListener('wheel', (event) => {
  if (!view || game.phase === 'paused') return;
  event.preventDefault();
  dispatch({ type: 'zoom', factor: Math.exp(-event.deltaY * .0012) });
}, { passive: false });

try {
  view = createRenderer(canvas, byId('effects'));
  view.refresh(game, true);
  window.addEventListener('resize', view.resize);
} catch (error) {
  console.error('Voxel renderer unavailable', error);
  const notice = byId('notice');
  notice.textContent = '3D graphics are unavailable on this device.';
  notice.hidden = false;
  byId('start').disabled = true;
}
paintHUD();

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  sim.step(dt);
  view?.frame(dt, game.phase);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('voxel-space-3d');
