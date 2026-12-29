import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, MAX_DT, SLOTS, STAGES, SUPPLY_COST, WIDTH, slotAt } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const { state } = game;
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const input = { selected: -1, over: -1, cursor: -1, drag: null };
let pointer = null;
let muted = false;
let overlayAction;
let visiblePhase;
let visibleStage;

window.__omGame = {
  getState() {
    const phase = phases[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.x, z: state.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.score ?? 0, level: state.level + 1, tick: state.tick,
      armor: state.health ?? 0, wave: state.wave === undefined ? 0 : state.wave + 1,
      scrap: state.cash ?? 0, kills: state.kills ?? 0, merges: state.merges ?? 0,
      combo: state.comboTime > 0 ? state.combo : 0,
      deployed: state.slots.slice(0, 3).filter(Boolean).length,
    };
  },
  sendAction,
  runSelfTests,
};

const $ = (id) => document.getElementById(id);
const canvas = $('field');
const cabinet = document.querySelector('.cabinet');
const title = $('title-screen');
const hud = $('hud');
const overlay = $('overlay');
const stageSelect = $('stage');
const supplyButton = $('supply');
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));
const audio = createAudio();

STAGES.forEach((stage, index) => stageSelect.add(new Option(number(index + 1) + '  ' + stage.name, index + 1)));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageSelect.value) }));
$('play').addEventListener('click', () => {
  if (sendAction('start')) canvas.focus({ preventScroll: true });
});
$('pause').addEventListener('click', () => sendAction('pause'));
$('sound').addEventListener('click', () => sendAction('toggle_sound'));
supplyButton.addEventListener('click', () => sendAction('supply'));
$('overlay-primary').addEventListener('click', () => {
  if (sendAction(overlayAction)) canvas.focus({ preventScroll: true });
});
$('overlay-menu').addEventListener('click', () => {
  if (sendAction('menu')) $('play').focus({ preventScroll: true });
});

function number(value) {
  return String(value).padStart(2, '0');
}

function setText(id, value) {
  const element = $(id);
  const label = String(value);
  if (element.textContent !== label) element.textContent = label;
}

function resetInput() {
  const captured = pointer?.id;
  pointer = null;
  input.drag = null;
  input.selected = input.over = input.cursor = -1;
  if (captured !== undefined && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (type === 'toggle_sound') {
    muted = !muted;
    audio.setMuted(muted);
    $('sound').setAttribute('aria-pressed', String(muted));
    $('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    return true;
  }
  const was = state.phase;
  const accepted = game.sendAction(action);
  if (!accepted) return false;
  if (was !== state.phase || type === 'restart') resetInput();
  publish();
  update();
  return true;
}

function publish() {
  for (const effect of state.events.splice(0)) {
    renderer.event(effect);
    audio.event(effect);
    if (effect.type === 'merge') setText('announcement', 'Merged to tier ' + effect.tier + '.');
    if (effect.type === 'wave') setText('announcement', 'Wave ' + effect.wave + ' incoming.');
  }
}

function update() {
  const stage = STAGES[state.level];
  if (visibleStage !== state.level) {
    visibleStage = state.level;
    stageSelect.value = state.level + 1;
    setText('stage-name', stage.name);
    setText('stage-caption', number(state.level + 1) + ' / ' + STAGES.length);
    setText('operation-number', 'OPERATION ' + number(state.level + 1));
    setText('operation-name', stage.name);
  }
  if (visiblePhase !== state.phase) {
    visiblePhase = state.phase;
    cabinet.dataset.phase = state.phase;
    title.hidden = state.phase !== 'title';
    hud.hidden = state.phase === 'title';
    overlay.hidden = state.phase === 'title' || state.phase === 'playing';
    hud.inert = !overlay.hidden;
    canvas.tabIndex = state.phase === 'playing' ? 0 : -1;
    if (!overlay.hidden) {
      const win = state.phase === 'victory';
      const paused = state.phase === 'paused';
      const last = state.level === STAGES.length - 1;
      overlayAction = paused ? 'resume' : win && !last ? 'next_level' : 'restart';
      setText('overlay-kicker', 'OPERATION ' + number(state.level + 1) + ' / ' + stage.name.toUpperCase());
      setText('overlay-title', paused ? 'Paused' : win ? last ? 'Campaign clear' : 'Sector secured' : 'Line breached');
      setText('overlay-summary', paused ? 'Your formation is holding.' :
        state.score.toLocaleString('en-US') + ' points · ' + state.kills + ' armor destroyed');
      setText('overlay-primary', paused ? 'RESUME' : win && !last ? 'NEXT STAGE' : win ? 'PLAY AGAIN' : 'RETRY');
      $('overlay-primary').focus({ preventScroll: true });
    }
  }
  if (state.phase === 'title') return;
  setText('armor', state.health + '/' + stage.armor);
  setText('wave', (state.wave + 1) + '/' + stage.waves.length);
  setText('score', state.score.toLocaleString('en-US'));
  const full = state.slots.slice(3).every(Boolean);
  const canSupply = !full && state.cash >= SUPPLY_COST;
  supplyButton.disabled = !canSupply || state.phase !== 'playing';
  setText('supply-label', full ? 'Bay full' : 'Fabricate scout');
  setText('supply-price', full ? '' : SUPPLY_COST + ' SCRAP');
  const nextHint = input.selected !== -1 ? 'Choose a slot or a matching tank' :
    state.merges ? 'Frontline tanks fire automatically' : 'Drag matching tanks together to upgrade';
  setText('hint', nextHint);
}

function boardPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * WIDTH / bounds.width,
    y: (event.clientY - bounds.top) * HEIGHT / bounds.height,
  };
}

function pickOrPlace(index) {
  if (index < 0 || input.selected === index) {
    input.selected = -1;
  } else if (input.selected !== -1) {
    if (sendAction({ type: 'move', from: input.selected, to: index })) input.selected = -1;
    else if (state.slots[index]) input.selected = index;
  } else if (state.slots[index]) {
    input.selected = index;
  }
  update();
}

canvas.addEventListener('pointerdown', (event) => {
  if (state.phase !== 'playing' || pointer || event.button !== 0) return;
  const point = boardPoint(event);
  const from = slotAt(point.x, point.y);
  if (from < 0) {
    input.selected = -1;
    return;
  }
  input.cursor = -1;
  pointer = { ...point, from, id: event.pointerId };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const point = boardPoint(event);
  if (!input.drag && state.slots[pointer.from] && Math.hypot(point.x - pointer.x, point.y - pointer.y) > 6) {
    input.selected = pointer.from;
    input.drag = { from: pointer.from, ...point };
  }
  if (input.drag) {
    Object.assign(input.drag, point);
    input.over = slotAt(point.x, point.y);
  }
});

function finishPointer(event, canceled = false) {
  if (pointer?.id !== event.pointerId) return;
  const current = pointer;
  pointer = null;
  if (!canceled) {
    const point = boardPoint(event);
    const to = slotAt(point.x, point.y);
    if (input.drag) {
      sendAction({ type: 'move', from: current.from, to });
      input.selected = -1;
    } else if (to === current.from) {
      pickOrPlace(to);
    }
  } else {
    input.selected = -1;
  }
  input.drag = null;
  input.over = -1;
}
canvas.addEventListener('pointerup', (event) => finishPointer(event));
canvas.addEventListener('pointercancel', (event) => finishPointer(event, true));
canvas.addEventListener('lostpointercapture', (event) => finishPointer(event, true));

function moveCursor(key) {
  const index = input.cursor < 0 ? 0 : input.cursor;
  const rows = [[0, 1, 2], [3, 4, 5, 6], [7, 8, 9, 10]];
  const row = rows.findIndex((slots) => slots.includes(index));
  if (input.cursor < 0) {
    input.cursor = index;
  } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const column = rows[row].indexOf(index) + (key === 'ArrowLeft' ? -1 : 1);
    input.cursor = rows[row][Math.max(0, Math.min(rows[row].length - 1, column))];
  } else {
    const target = rows[row + (key === 'ArrowUp' ? -1 : 1)];
    if (target) {
      input.cursor = target.reduce((nearest, slot) =>
        Math.abs(SLOTS[slot].x - SLOTS[index].x) < Math.abs(SLOTS[nearest].x - SLOTS[index].x) ? slot : nearest);
    }
  }
}

document.addEventListener('pointerdown', audio.unlock, { capture: true });
document.addEventListener('click', audio.unlock, { capture: true });
document.addEventListener('keydown', (event) => {
  audio.unlock();
  if (event.target === stageSelect || event.repeat) return;
  const key = event.key.toLowerCase();
  if (key === 'p' || key === 'escape') {
    if (key === 'escape' && input.selected >= 0) resetInput();
    else if (state.phase === 'playing') sendAction('pause');
    else if (state.phase === 'paused' && sendAction('resume')) canvas.focus({ preventScroll: true });
    return;
  }
  if (state.phase !== 'playing') return;
  if (key === 'f') sendAction('supply');
  if (key === 'm') sendAction('toggle_sound');
  if (event.target !== canvas) return;
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    moveCursor(event.key);
  } else if (key === 'enter' || key === ' ') {
    event.preventDefault();
    pickOrPlace(input.cursor);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

let previous;
let time = 0;
let hudElapsed = 0;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(MAX_DT, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (state.phase !== 'paused') time += dt;
  game.step(dt);
  publish();
  hudElapsed += dt;
  if (visiblePhase !== state.phase || hudElapsed >= .09) {
    if (visiblePhase !== state.phase) resetInput();
    update();
    hudElapsed = 0;
  }
  renderer.draw(state, input, time, dt);
  requestAnimationFrame(frame);
}
update();
requestAnimationFrame(frame);
bootstrapGameSdk('tank-factory-merge');
