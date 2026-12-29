import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD, GRID, LEVELS, MAX_DT, STORAGE_SLOT } from './config.js';
import { createGame, minimumMoves, motionRange } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const scene = $('scene');
const shell = $('game');
const levels = $('levels');
const game = createGame();
const { state } = game;
const renderer = createRenderer(scene);
const audio = createAudio();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directions = { left: ['x', -1], right: ['x', 1], up: ['y', -1], down: ['y', 1] };
const arrowActions = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

let selected = 'X';
let keyboardFocus = false;
let drag = null;
let laneOpen = false;
let winDelay = 0;
let muted = false;
let records = {};

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
  muted = saved?.muted === true;
  if (saved?.records && typeof saved.records === 'object') records = saved.records;
} catch {
  // Embedded previews can disable storage.
}

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ muted, records }));
  } catch {
    // The current run remains playable without storage.
  }
}

function number(value) { return String(value).padStart(2, '0'); }
function escapeCar() { return state.cars.find(car => car.id === 'X'); }
function announce(message) { $('announcement').textContent = message; }

function soundState() {
  audio.mute(muted);
  $('sound').setAttribute('aria-pressed', String(muted));
  $('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
}

function refresh({ focus = false } = {}) {
  const { phase, level, moves, score } = state;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const won = phase === 'victory';
  const last = level === LEVELS.length - 1;
  const showDialog = phase === 'paused' || phase === 'gameover' || (won && winDelay <= 0);
  const stage = LEVELS[level];
  laneOpen = won || motionRange(state.cars, escapeCar()).escape;
  shell.dataset.phase = phase;
  $('hero').hidden = !title;
  $('launch').hidden = !title;
  $('hud').hidden = title;
  $('drive').hidden = title || won;
  $('undo').disabled = !playing || !state.history.length;
  $('restart').disabled = !playing;
  $('pause').disabled = !playing;
  $('stage-index').textContent = `STAGE ${number(level + 1)} / ${LEVELS.length}`;
  $('stage-name').textContent = stage.name;
  $('moves').textContent = number(moves);
  $('par').textContent = number(stage.par);
  const best = records[level];
  if (title) {
    $('tip').textContent = Number.isInteger(best)
      ? `Best: ${best} moves · Par: ${stage.par}`
      : 'Drag cars along their lane to free the gold coupe.';
  } else if (won) {
    $('tip').textContent = 'The gold coupe made it to the street.';
  } else {
    $('tip').textContent = laneOpen
      ? 'Lane clear. Slide the gold coupe out to the right.'
      : 'Drag vehicles forward or back along their lane.';
  }

  $('scrim').hidden = !showDialog;
  $('sound').inert = showDialog;
  scene.inert = showDialog;
  if (showDialog) {
    $('modal-kicker').textContent = won ? (last ? 'FINAL STAGE CLEARED' : 'STAGE CLEARED') : `STAGE ${number(level + 1)}`;
    $('modal-title').textContent = won ? (last ? 'Last light, home free.' : 'Street Clear') : phase === 'paused' ? 'In Park' : 'Try Again';
    $('modal-detail').textContent = won
      ? `${moves} ${moves === 1 ? 'move' : 'moves'} · ${score.toLocaleString('en-US')} points${moves === stage.par ? ' · At par' : ''}`
      : phase === 'paused' ? 'Pick up where you left off.' : 'Reset the lot and make another run.';
    $('continue').textContent = won ? (last ? 'Stage Select' : 'Next Stage') : phase === 'paused' ? 'Resume' : 'Restart';
    $('menu').hidden = won && last;
    if (focus) $('continue').focus({ preventScroll: true });
  }
}

function endDrag() {
  if (!drag) return null;
  const finished = drag;
  drag = null;
  audio.release();
  if (scene.hasPointerCapture(finished.pointer)) scene.releasePointerCapture(finished.pointer);
  return finished;
}

function load(level, phase, focus = false) {
  if (!game.load(level, phase)) return false;
  endDrag();
  renderer.clear();
  selected = 'X';
  keyboardFocus = false;
  winDelay = 0;
  levels.value = String(level);
  refresh();
  if (focus) (phase === 'title' ? $('play') : scene).focus({ preventScroll: true });
  if (phase === 'playing') {
    audio.start();
    announce(`Stage ${level + 1}, ${LEVELS[level].name}. Slide the gold coupe to the exit.`);
  }
  return true;
}

function move(id, to, from) {
  const outcome = game.slide(id, to);
  if (!outcome) {
    if (state.phase === 'playing' && from !== undefined) {
      const car = state.cars.find(item => item.id === id);
      if (car) renderer.settle(car, from);
    }
    return false;
  }

  const { car, previous, won, opened } = outcome;
  selected = car.id;
  renderer.animateMove(car, from ?? previous, won);
  if (won) {
    const best = records[state.level];
    if (!Number.isInteger(best) || state.moves < best) {
      records[state.level] = state.moves;
      save();
    }
    winDelay = .76;
    audio.escape();
    renderer.showPopup(`+${state.score}  •  ${state.moves === LEVELS[state.level].par ? 'PERFECT ROUTE' : 'ESCAPED'}`);
    announce(`Stage cleared in ${state.moves} moves for ${state.score} points.`);
  } else {
    audio.park(car.length === 3);
    if (opened) {
      audio.clearLane();
      renderer.showPopup('LANE CLEAR');
      announce('Exit lane open. Slide the gold coupe to the right.');
    }
  }
  refresh();
  return true;
}

function sendAction(action, focus = false) {
  const { type, level, id, to, cells } = typeof action === 'string' ? { type: action } : action ?? {};
  switch (type) {
    case 'start':
      return load(level ?? state.level, 'playing', focus);
    case 'restart':
      return load(state.level, 'playing', focus);
    case 'next_level':
      if (state.level + 1 < LEVELS.length) return load(state.level + 1, 'playing', focus);
      return false;
    case 'menu':
      return load(state.level, 'title', focus);
    case 'select_level':
      return load(level, 'title', focus);
    case 'pause': {
      if (state.phase !== 'playing') return false;
      const finished = endDrag();
      if (finished) renderer.settle(finished.car, finished.position);
      state.phase = 'paused';
      refresh({ focus });
      return true;
    }
    case 'resume':
      if (state.phase !== 'paused') return false;
      state.phase = 'playing';
      refresh();
      if (focus) scene.focus({ preventScroll: true });
      return true;
    case 'undo': {
      const outcome = game.undo();
      if (!outcome) return false;
      endDrag();
      renderer.animateMove(outcome.car, outcome.previous);
      audio.park(outcome.car.length === 3);
      refresh();
      return true;
    }
    case 'select_car':
      if (state.phase !== 'playing' || !state.cars.some(car => car.id === id)) return false;
      selected = id;
      keyboardFocus = true;
      return true;
    case 'slide':
    case 'move': {
      const car = state.cars.find(vehicle => vehicle.id === (id ?? selected));
      if (!car || state.phase !== 'playing') return false;
      endDrag();
      return move(car.id, to ?? car[car.axis] + cells);
    }
    default: {
      if (!Object.hasOwn(directions, type)) return false;
      const car = state.cars.find(vehicle => vehicle.id === (id ?? selected));
      const [axis, step] = directions[type];
      if (!car || car.axis !== axis || state.phase !== 'playing') return false;
      endDrag();
      const exit = car.id === 'X' && step === 1 && motionRange(state.cars, car).escape;
      return move(car.id, exit ? GRID : car[axis] + step);
    }
  }
}

// Probe independent simulations so tests leave the active run and clock intact.
function runSelfTests() {
  const tests = {
    'All ten stage pars match shortest solutions': () => {
      const pars = LEVELS.map(minimumMoves);
      if (!pars.every((par, i) => par === LEVELS[i].par && (!i || par > pars[i - 1]))) return false;
      return pars.join(', ') + ' moves';
    },
    'Blocked cars stop at the occupied cell': () => {
      const { state: sample, slide, load: start } = createGame();
      start();
      return slide('X', GRID)?.car.x === 1 && sample.phase === 'playing' && sample.moves === 1;
    },
    'Slides follow the vehicle axis': () => {
      const sample = createGame();
      sample.load();
      const car = sample.slide('A', 99)?.car;
      return car?.x === 3 && car.y === 4 && !sample.slide('A', NaN);
    },
    'Clearing the lane and passing the gate wins': () => {
      const sample = createGame();
      sample.load();
      return sample.slide('A', 0)?.opened && sample.slide('X', GRID)?.won &&
        sample.state.moves === 2 && sample.state.score === 1000 && phases[sample.state.phase] === 'win';
    },
    'Undo restores the move and origin': () => {
      const sample = createGame();
      sample.load();
      sample.slide('A', 0);
      return sample.undo()?.car.y === 1 && sample.state.moves === 0 && !sample.undo();
    },
    'Only playing updates advance the clock': () => {
      const sample = createGame();
      sample.update(.02);
      sample.load();
      sample.update(.02);
      sample.state.phase = 'paused';
      sample.update(.04);
      return sample.state.tick === 1 && sample.state.time === .02;
    },
    'Restart clears round progress and keeps the clock monotonic': () => {
      const sample = createGame();
      sample.load();
      sample.slide('A', 0);
      sample.update(.01);
      sample.load();
      return sample.state.cars.find(car => car.id === 'A').y === 1 && sample.state.tick === 1 &&
        sample.state.time === 0 && sample.state.moves === 0 && sample.state.history.length === 0;
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, test]) => {
    try {
      const result = test();
      return [name, { pass: Boolean(result), detail: typeof result === 'string' ? result : result ? 'Passed' : 'Unexpected state' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}

window.__omGame = {
  getState() {
    const { x = 0, y = 0 } = escapeCar() ?? {};
    const phase = phases[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: drag?.car.id === 'X' ? drag.position : x, z: y } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.level + 1, moves: state.moves, par: LEVELS[state.level].par,
      tick: state.tick, elapsedSeconds: state.time,
    };
  },
  sendAction: action => sendAction(action),
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) levels.add(new Option(`${number(index + 1)}  ${level.name}`, index));
levels.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(levels.value) }));
for (const [button, action] of Object.entries({ play: 'start', undo: 'undo', restart: 'restart', pause: 'pause', menu: 'menu' })) {
  $(button).addEventListener('click', () => {
    audio.unlock();
    sendAction(action, true);
  });
}
$('continue').addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'paused') sendAction('resume', true);
  else if (state.phase === 'gameover') sendAction('restart', true);
  else sendAction(state.level + 1 < LEVELS.length ? 'next_level' : 'menu', true);
});
$('sound').addEventListener('click', () => {
  audio.unlock();
  muted = !muted;
  soundState();
  save();
});

scene.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || drag || event.button !== 0) return;
  const { x, y } = renderer.point(event.clientX, event.clientY);
  const col = (x - BOARD.x) / BOARD.cell;
  const row = (y - renderer.boardTop) / BOARD.cell;
  const car = state.cars.find(item =>
    col >= item.x && col < item.x + (item.axis === 'x' ? item.length : 1) &&
    row >= item.y && row < item.y + (item.axis === 'y' ? item.length : 1));
  if (!car) return;
  event.preventDefault();
  scene.setPointerCapture(event.pointerId);
  audio.unlock();
  audio.grab(car.length === 3);
  selected = car.id;
  keyboardFocus = false;
  renderer.freeze(car);
  drag = {
    pointer: event.pointerId, car, position: car[car.axis], range: motionRange(state.cars, car),
    anchor: car.axis === 'x' ? x : y, bumped: false,
  };
});

scene.addEventListener('pointermove', event => {
  if (drag?.pointer !== event.pointerId) return;
  const position = renderer.point(event.clientX, event.clientY)[drag.car.axis];
  const raw = drag.car[drag.car.axis] + (position - drag.anchor) / BOARD.cell;
  // The pointer can reach the street before the full car leaves the frame.
  const requested = drag.range.escape && raw >= GRID - 1.35 ? GRID : raw;
  const clamped = Math.max(drag.range.min, Math.min(drag.range.max, requested));
  const blocked = Math.abs(raw - clamped) > .14 && requested !== GRID;
  if (blocked && !drag.bumped) {
    renderer.bump();
    audio.bump();
  }
  drag.bumped = blocked;
  audio.throttle(clamped - drag.position);
  drag.position = clamped;
});
scene.addEventListener('pointerup', event => {
  if (drag?.pointer !== event.pointerId) return;
  const { car, position } = endDrag();
  move(car.id, Math.round(position) === GRID - 1 && car.id === 'X' ? GRID - 2 : position, position);
});
for (const eventType of ['pointercancel', 'lostpointercapture']) {
  scene.addEventListener(eventType, event => {
    if (drag?.pointer !== event.pointerId) return;
    const { car, position } = endDrag();
    renderer.settle(car, position);
  });
}

scene.addEventListener('keydown', event => {
  if (state.phase !== 'playing' || typeof event.key !== 'string') return;
  const key = event.key.toLowerCase();
  if (key === 'q' || key === 'e') {
    event.preventDefault();
    const index = state.cars.findIndex(car => car.id === selected);
    const next = (index + state.cars.length + (key === 'q' ? -1 : 1)) % state.cars.length;
    sendAction({ type: 'select_car', id: state.cars[next].id });
    announce(state.cars[next].id === 'X' ? 'Gold coupe selected' : `Vehicle ${state.cars[next].id} selected`);
  } else if (Object.hasOwn(arrowActions, event.key) || key === 'z') {
    event.preventDefault();
    audio.unlock();
    keyboardFocus = true;
    sendAction(key === 'z' ? 'undo' : arrowActions[event.key]);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (state.phase === 'playing' || state.phase === 'paused')) {
    event.preventDefault();
    sendAction(state.phase === 'playing' ? 'pause' : 'resume', true);
  }
  if (event.key === 'Tab' && !$('scrim').hidden) {
    const buttons = [$('continue'), $('menu')].filter(button => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    const step = event.shiftKey ? -1 : 1;
    event.preventDefault();
    const next = index === -1 ? (event.shiftKey ? buttons.length - 1 : 0) : (index + step + buttons.length) % buttons.length;
    buttons[next].focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

soundState();
refresh();
renderer.fit();
new ResizeObserver(renderer.fit).observe(shell);
let previousFrame;
function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min(MAX_DT, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  game.update(dt);
  if (winDelay > 0) {
    winDelay -= dt;
    if (winDelay <= 0) refresh({ focus: true });
  }
  renderer.paint(state, dt, { drag, focus: keyboardFocus ? selected : null, open: laneOpen, levelCount: LEVELS.length });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('escape-parking-jam');
