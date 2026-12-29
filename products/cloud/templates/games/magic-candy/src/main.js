import { bootstrapGameSdk } from './sdk.js';
import { GAME, LEVELS, MODES } from './config.js';
import { CandyGame, neighbors, runSelfTests } from './game.js';
import { CandyAudio } from './audio.js';
import { CandyRenderer } from './renderer.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const modeInputs = [...document.querySelectorAll('input[name="mode"]')];
const audio = new CandyAudio();
const renderer = new CandyRenderer(ui.scene, ui['board-space'], ui['board-space'].parentElement, ui['hero-art']);
const game = new CandyGame((event) => {
  audio.play(event);
  renderer.event(event, game);
});
const formatNumber = new Intl.NumberFormat('en');
const playerId = 'player-1';
let previousPhase;
let resultAction;
let drag;
let hudSnapshot;
let focusCell = 0;

LEVELS.forEach(({ name }, index) => {
  ui.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, String(index)));
});

function paintHud() {
  const linked = game.linked;
  const pairs = game.paths.length;
  const filled = game.filled / game.owners.length;
  const time = Math.ceil(game.remaining);
  const clock = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
  const progress = game.timed ? game.remaining / game.stage.seconds : filled;
  const snapshot = [game.level, game.mode, game.phase, game.score, linked, filled, time, audio.enabled].join('/');
  ui.meter.style.transform = `scaleX(${progress})`;
  if (snapshot === hudSnapshot) return;
  hudSnapshot = snapshot;
  ui['stage-caption'].textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length} · ${MODES[game.mode].label.toUpperCase()}`;
  ui['stage-name'].textContent = game.stage.name;
  ui.score.textContent = formatNumber.format(game.score);
  ui.linked.textContent = `${linked}/${pairs}`;
  ui.coverage.textContent = game.timed ? `${clock} LEFT` : `${Math.round(filled * 100)}% filled`;
  let instruction = MODES[game.mode].rule;
  if (game.phase === 'win') instruction = 'All pairs linked. Every tile filled.';
  else if (linked === pairs) instruction = 'Every pair is linked. Reroute to fill the empty tiles.';
  else if (game.level === 0 && linked === 0 && !game.timed) instruction = 'Swipe or tap matching sweets. Fill every tile.';
  ui.instruction.textContent = instruction;
  ui.sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
}

function releaseDrag() {
  const current = drag;
  drag = null;
  if (current && ui.scene.hasPointerCapture(current.id)) ui.scene.releasePointerCapture(current.id);
}

function paintInterface() {
  if (game.phase !== previousPhase) {
    const oldPhase = previousPhase;
    previousPhase = game.phase;
    const ready = game.phase === 'ready';
    const playing = game.phase === 'playing';
    const dialog = !ready && !playing;
    if (playing && oldPhase !== 'paused') focusCell = 0;
    ui.landing.hidden = !ready;
    ui['play-screen'].hidden = ready;
    ui['play-screen'].inert = dialog;
    ui.overlay.hidden = !dialog;
    ui.scene.tabIndex = playing ? 0 : -1;
    if (!playing) releaseDrag();

    if (dialog) {
      const final = game.level === LEVELS.length - 1;
      const states = {
        paused: ['PUZZLE PAUSED', 'Take a breath', 'Your candy paths are right where you left them.', 'Resume', 'resume'],
        win: ['STAGE CLEAR', final ? 'Sweet victory!' : 'Beautifully linked!', `${formatNumber.format(game.score)} points · Every tile filled`, final ? 'Stage select' : 'Next stage', final ? 'title' : 'next_level'],
        loss: ['TIME IS UP', 'Almost there!', `${game.linked} of ${game.paths.length} pairs linked. Give it another swirl.`, 'Try again', 'restart'],
      };
      const [caption, title, detail, button, action] = states[game.phase];
      ui['result-caption'].textContent = caption;
      ui['result-title'].textContent = title;
      ui['result-detail'].textContent = detail;
      ui['result-primary'].textContent = button;
      ui['result-restart'].hidden = action === 'restart';
      ui['result-menu'].hidden = action === 'title';
      resultAction = action;
      ui['result-primary'].focus({ preventScroll: true });
    } else if (oldPhase) {
      (playing ? ui.scene : ui.play).focus({ preventScroll: true });
    }
    renderer.measure();
  }

  if (game.phase === 'ready') {
    ui.stage.value = String(game.level);
    for (const input of modeInputs) input.checked = input.value === game.mode;
  } else {
    paintHud();
  }
}

function moveAlongLine(cell) {
  if (!game.validCell(cell) || game.active < 0) return false;
  const { size } = game.stage;
  const head = game.cursor;
  if (head === cell) return true;
  const sameColumn = head % size === cell % size;
  const sameRow = Math.floor(head / size) === Math.floor(cell / size);
  if (!sameColumn && !sameRow) return false;
  const step = (sameColumn ? size : 1) * Math.sign(cell - head);
  for (let next = head + step; game.active >= 0; next += step) {
    if (!game.extend(next)) return false;
    if (next === cell) return true;
  }
  return false;
}

function tapCell(cell) {
  return moveAlongLine(cell) || game.selectCell(cell);
}

function actionCell(action) {
  if (Number.isInteger(action.cell)) return action.cell;
  const col = action.col ?? action.x;
  const row = action.row ?? action.z;
  const { size } = game.stage;
  if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || col >= size || row < 0 || row >= size) return -1;
  return row * size + col;
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  audio.unlock();
  let accepted;
  switch (action.type ?? action.action) {
    case 'start': accepted = game.start(); break;
    case 'restart': releaseDrag(); accepted = game.restart(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.nextLevel(); break;
    case 'title': renderer.clearEffects(); accepted = game.title(); break;
    case 'select_level': accepted = game.selectLevel(action.index ?? action.level - 1); break;
    case 'select_mode': accepted = game.selectMode(action.mode); break;
    case 'select_cell':
    case 'pointer_down': accepted = game.selectCell(actionCell(action)); break;
    case 'extend_path':
    case 'pointer_move': accepted = game.extend(actionCell(action)); break;
    case 'pointer_up': releaseDrag(); accepted = true; break;
    case 'tap': accepted = tapCell(actionCell(action)); break;
    case 'sound': audio.toggle(); accepted = true; break;
    default: return false;
  }
  paintInterface();
  return accepted;
}

window.__omGame = {
  getState() {
    const { phase, cursor, stage } = game;
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: (cursor ?? 0) % stage.size, z: Math.floor((cursor ?? 0) / stage.size) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score,
      level: game.level + 1,
      links: game.linked,
      filled: game.filled,
      totalCells: game.owners.length,
      combo: game.combo,
      timeLeft: game.timed ? Math.ceil(game.remaining) : 0,
      tick: game.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function gridPosition(event) {
  const step = renderer.board.width / game.stage.size;
  return {
    x: (event.clientX - renderer.bounds.x - renderer.board.x) / step,
    y: (event.clientY - renderer.bounds.y - renderer.board.y) / step,
  };
}

function tracePointer(from, to) {
  const size = game.stage.size;
  let col = Math.floor(from.x);
  let row = Math.floor(from.y);
  const endCol = Math.floor(to.x);
  const endRow = Math.floor(to.y);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  while (game.active >= 0 && (col !== endCol || row !== endRow)) {
    const tx = col === endCol ? Infinity : (col + Number(dx > 0) - from.x) / dx;
    const ty = row === endRow ? Infinity : (row + Number(dy > 0) - from.y) / dy;
    if (tx < ty) col += Math.sign(dx);
    else row += Math.sign(dy);
    if (col < 0 || col >= size || row < 0 || row >= size) break;
    const cell = row * size + col;
    if (neighbors(game.cursor, cell, size)) game.extend(cell);
  }
}

ui.scene.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  const cell = renderer.cellAt(event.clientX, event.clientY, game.stage.size);
  if (cell < 0) return;
  event.preventDefault();
  audio.unlock();
  if (!tapCell(cell)) return;
  drag = { id: event.pointerId, point: gridPosition(event) };
  ui.scene.setPointerCapture(event.pointerId);
  paintInterface();
});

function traceEvent(event) {
  const point = gridPosition(event);
  if (point.x < 0 || point.x >= game.stage.size || point.y < 0 || point.y >= game.stage.size) {
    drag.point = null;
    return;
  }
  if (drag.point) tracePointer(drag.point, point);
  else {
    const cell = Math.floor(point.y) * game.stage.size + Math.floor(point.x);
    if (neighbors(game.cursor, cell, game.stage.size)) game.extend(cell);
  }
  drag.point = point;
}

ui.scene.addEventListener('pointermove', (event) => {
  if (event.pointerId !== drag?.id || game.active < 0) return;
  const events = event.getCoalescedEvents?.();
  for (const sample of events?.length ? events : [event]) traceEvent(sample);
  paintInterface();
});
ui.scene.addEventListener('pointerup', (event) => {
  if (event.pointerId !== drag?.id) return;
  if (game.active >= 0) traceEvent(event);
  releaseDrag();
  paintInterface();
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  ui.scene.addEventListener(type, (event) => {
    if (event.pointerId === drag?.id) releaseDrag();
  });
}

ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(ui.stage.value) }));
for (const input of modeInputs) {
  input.addEventListener('change', () => sendAction({ type: 'select_mode', mode: input.value }));
}
for (const [id, type] of Object.entries({
  play: 'start', reset: 'restart', pause: 'pause', sound: 'sound',
  'result-restart': 'restart', 'result-menu': 'title',
})) ui[id].addEventListener('click', () => sendAction(type));
ui['result-primary'].addEventListener('click', () => sendAction(resultAction));

ui.scene.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const { size } = game.stage;
  const base = game.active >= 0 ? game.cursor : focusCell;
  const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -size, ArrowDown: size };
  if (Object.hasOwn(steps, event.key)) {
    event.preventDefault();
    const target = base + steps[event.key];
    if (!game.validCell(target) || !neighbors(base, target, size)) return;
    focusCell = target;
    if (game.active >= 0) sendAction({ type: 'extend_path', cell: target });
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    sendAction({ type: 'tap', cell: Math.min(focusCell, size * size - 1) });
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || ui.overlay.hidden) return;
  const buttons = [...ui.overlay.querySelectorAll('button:not([hidden])')];
  const first = buttons[0];
  const last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', () => {
  releaseDrag();
  renderer.resize();
});

paintInterface();
let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min((now - lastFrame) / 1000, GAME.maxFrameSeconds);
  lastFrame = now;
  game.update(dt);
  paintInterface();
  const focusedCell = game.active >= 0 ? game.cursor : focusCell;
  renderer.keyboardFocus = ui.scene.matches(':focus-visible') && game.validCell(focusedCell) ? focusedCell : null;
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('magic-candy');
