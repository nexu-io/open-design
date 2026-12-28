import { bootstrapGameSdk } from './sdk.js';
import { LEVELS } from './config.js';
import { Puzzle, bounds, cellId, clockwise, makeLevel } from './game.js';
import { PuzzleRenderer } from './renderer.js';
import { PuzzleAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'app', 'world', 'title', 'showcase', 'stage', 'mode', 'play', 'playfield', 'stage-label', 'stage-name',
  'score', 'filled', 'clock', 'clock-box', 'progress', 'board-space', 'pieces-left', 'dock', 'feedback',
  'undo', 'rotate', 'pause', 'overlay', 'dialog-kicker', 'dialog-title', 'dialog-text', 'advance', 'restart', 'menu', 'sound',
].map(id => [id, byId(id)]));
const game = new Puzzle();
const audio = new PuzzleAudio();
const defaultHint = 'Drag a piece onto the tray.';
let renderer;
let selected;
let drag;
let cursor = { x: 0, z: 0 };
let showCursor = false;
let slots = [];
let hint = defaultHint;
let hudSignature = '';

function start(index = game.index, mode = game.mode, phase = 'playing') {
  if (!Number.isInteger(index) || !LEVELS[index]) return false;
  if (mode !== 'relaxed' && mode !== 'timed') return false;
  audio.wake();
  cancelDrag();
  game.reset(index, mode, phase);
  selected = null;
  showCursor = false;
  cursor = { x: 0, z: 0 };
  hint = defaultHint;
  renderer?.clearEffects();
  document.querySelectorAll('.popup').forEach(popup => popup.remove());
  ui.progress.classList.add('instant');
  syncScene();
  requestAnimationFrame(() => ui.progress.classList.remove('instant'));
  if (phase === 'playing') ui.world.focus({ preventScroll: true, focusVisible: false });
  return true;
}

function syncScene() {
  ui.stage.value = game.index;
  ui.mode.value = game.mode;
  ui['stage-label'].textContent = 'STAGE ' + String(game.index + 1).padStart(2, '0') + ' / ' + LEVELS.length;
  ui['stage-name'].textContent = game.level.name;
  ui['clock-box'].hidden = game.mode !== 'timed';
  const count = game.level.pieces.length;
  const columns = count <= 4 ? count : Math.ceil(count / 2);
  ui.dock.style.setProperty('--columns', columns);
  slots = game.level.pieces.map(piece => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.piece = piece.id;
    const label = document.createElement('span');
    label.setAttribute('aria-hidden', 'true');
    button.append(label);
    button.addEventListener('pointerdown', event => grab(event, piece));
    button.addEventListener('click', event => {
      if (event.detail === 0) select(piece, true);
    });
    return button;
  });
  ui.dock.replaceChildren(...slots);
  syncPhase();
  syncControls();
  layout();
}

function syncPhase() {
  const { phase } = game;
  if (ui.app.dataset.phase === phase) return;
  ui.app.dataset.phase = phase;
  ui.title.hidden = phase !== 'ready';
  ui.playfield.hidden = phase === 'ready';
  const blocked = phase === 'paused' || phase === 'win' || phase === 'loss';
  ui.overlay.hidden = !blocked;
  ui.playfield.inert = blocked;
  ui.world.tabIndex = phase === 'playing' ? 0 : -1;
  if (!blocked) return;
  cancelDrag();
  const final = game.index === LEVELS.length - 1;
  ui['dialog-kicker'].textContent = game.level.name;
  ui['dialog-title'].textContent = { paused: 'On a break', win: final ? 'Collection complete' : 'Perfect fit!', loss: 'Time’s up' }[phase];
  ui['dialog-text'].textContent = {
    paused: 'Your pieces will be here when you return.',
    win: game.score.toLocaleString() + ' points · Every space filled.',
    loss: game.filled + ' of ' + game.level.cells.length + ' spaces filled.',
  }[phase];
  ui.advance.textContent = phase === 'paused' ? 'Resume' : phase === 'loss' ? 'Try again' : final ? 'Play again' : 'Next stage';
  ui.restart.hidden = phase === 'loss' || (phase === 'win' && final);
  ui.advance.focus();
}

function updateHud() {
  const seconds = Math.ceil(game.remaining);
  const filled = game.filled;
  const signature = [game.score, filled, game.level.cells.length, game.mode === 'timed' ? seconds : 0].join('/');
  if (signature === hudSignature) return;
  hudSignature = signature;
  ui.score.textContent = game.score.toLocaleString();
  ui.filled.textContent = filled + ' / ' + game.level.cells.length;
  ui.clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  ui['clock-box'].dataset.low = seconds <= 10;
  ui.progress.max = game.level.cells.length;
  ui.progress.value = filled;
}

function syncControls() {
  slots.forEach((slot, i) => {
    const piece = game.level.pieces[i];
    slot.dataset.selected = piece === selected;
    slot.setAttribute('aria-pressed', String(piece === selected));
    slot.setAttribute('aria-label', 'Piece ' + piece.id + (piece.at ? ', in tray' : ', in dock'));
    slot.firstElementChild.textContent = piece.at ? 'IN TRAY' : piece.id;
  });
  ui['pieces-left'].textContent = game.level.pieces.filter(p => !p.at).length + ' LEFT';
  ui.undo.disabled = !game.history.length;
  ui.rotate.disabled = !selected;
  ui.feedback.textContent = hint;
  updateHud();
}

function layout() {
  if (!renderer) return;
  renderer.resize();
  const title = game.phase === 'ready';
  const rect = (title ? ui.showcase : ui['board-space']).getBoundingClientRect();
  renderer.layout(game.level, rect, slots.map(slot => slot.getBoundingClientRect()), title);
  updatePreview();
}

function refresh() {
  renderer?.drawPieces(drag?.moved ? selected : undefined);
  updatePreview();
  syncControls();
}

function updatePreview() {
  if (!renderer) return;
  const piece = game.phase === 'playing' && showCursor ? selected : null;
  const moving = drag?.moved;
  renderer.preview(piece, cursor, piece && game.fits(piece, cursor.x, cursor.z), moving ? drag.point : null, drag?.offset);
}

function firstFit(piece) {
  for (const [x, z] of game.level.cells) {
    if (game.fits(piece, x, z)) return { x, z };
  }
  return { x: 0, z: 0 };
}

function select(piece, keyboard = false) {
  if (game.phase !== 'playing' || !piece) return false;
  selected = piece;
  cursor = piece.at ? { ...piece.at } : firstFit(piece);
  showCursor = keyboard;
  hint = keyboard ? 'Arrow keys to move · Enter to place · R to turn' : 'Drag or tap the tray · Rotate to turn';
  audio.play('tap');
  refresh();
  if (keyboard) ui.world.focus();
  return true;
}

function grab(event, piece) {
  if (!renderer || drag || game.phase !== 'playing' || event.button !== 0) return;
  event.preventDefault();
  audio.wake();
  select(piece);
  const at = piece.at;
  let offset = { x: 0, z: 0 };
  if (at && event.currentTarget === ui.world) {
    const point = renderer.localPoint(event.clientX, event.clientY);
    const { w, h } = bounds(piece.shape);
    offset = { x: point.x - at.x - (w - 1) / 2, z: point.z - at.z - (h - 1) / 2 };
  }
  const point = { x: event.clientX, y: event.clientY };
  drag = { id: event.pointerId, target: event.currentTarget, origin: point, point, offset, moved: false };
  drag.target.setPointerCapture(drag.id);
}

function move(event) {
  if (!drag || drag.id !== event.pointerId) return;
  drag.point = { x: event.clientX, y: event.clientY };
  if (!drag.moved) {
    if (Math.hypot(event.clientX - drag.origin.x, event.clientY - drag.origin.y) < 5) return;
    drag.moved = true;
    showCursor = true;
    renderer.drawPieces(selected);
  }
  cursor = renderer.anchor(event.clientX, event.clientY, selected, drag.offset);
  updatePreview();
}

function cancelDrag() {
  if (!drag) return;
  const { target, id } = drag;
  drag = null;
  if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
}

function release(event) {
  if (event.pointerId !== drag?.id) return;
  const { moved } = drag;
  if (moved && event.type === 'pointerup') move(event);
  cancelDrag();
  showCursor = false;
  if (moved && event.type === 'pointerup') {
    const dock = ui.dock.getBoundingClientRect();
    const overDock = event.clientY >= dock.top && event.clientY <= dock.bottom &&
      event.clientX >= dock.left && event.clientX <= dock.right;
    if (overDock) {
      if (game.remove(selected)) hint = 'Piece returned to the dock.';
    } else {
      place(selected, cursor.x, cursor.z);
    }
  }
  refresh();
}

function place(piece, x, z) {
  if (!piece || game.phase !== 'playing') return false;
  const fit = game.place(piece, x, z);
  if (!fit) {
    hint = 'That piece needs clear space.';
    audio.play('reject');
    refresh();
    return false;
  }
  const won = game.phase === 'win';
  if (fit.points || won) {
    audio.play(won ? 'win' : 'fit', fit.streak);
    renderer?.burst(piece, won);
    if (renderer) {
      const { w, h } = bounds(piece.shape);
      const point = renderer.origin.clone();
      point.x += (x + (w - 1) / 2) * renderer.scale;
      point.z += (z + (h - 1) / 2) * renderer.scale;
      point.y += renderer.scale * .55;
      const screen = renderer.screen(point);
      const popup = document.createElement('span');
      popup.className = 'popup';
      popup.setAttribute('aria-hidden', 'true');
      popup.textContent = '+' + fit.points + (fit.streak > 1 ? '  ·  ×' + fit.streak + ' streak' : '');
      popup.style.left = screen.x + 'px';
      popup.style.top = screen.y + 'px';
      document.body.append(popup);
      setTimeout(() => popup.remove(), 850);
    }
  }
  selected = null;
  showCursor = false;
  hint = 'Fits! Drag another piece.';
  refresh();
  syncPhase();
  return true;
}

function rotate(piece) {
  if (!game.rotate(piece)) {
    if (piece && game.phase === 'playing') {
      hint = 'Lift or move this piece to turn it.';
      syncControls();
      audio.play('reject');
    }
    return false;
  }
  if (drag) {
    drag.offset = { x: -drag.offset.z, z: drag.offset.x };
    cursor = renderer.anchor(drag.point.x, drag.point.y, piece, drag.offset);
  } else if (showCursor) {
    cursor = firstFit(piece);
  }
  hint = 'Turned clockwise.';
  audio.play('tap');
  refresh();
  return true;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const piece = data?.piece == null ? selected : game.level.pieces.find(p => p.id === data.piece);
  switch (data?.type) {
    case 'start': return start(data.level == null ? Number(ui.stage.value) : data.level - 1, data.mode ?? ui.mode.value);
    case 'restart': return start();
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      cancelDrag();
      showCursor = false;
      refresh();
      syncPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncPhase();
      refresh();
      ui.world.focus({ preventScroll: true, focusVisible: false });
      return true;
    case 'next_level':
      return game.phase === 'win' && game.index + 1 < LEVELS.length && start(game.index + 1);
    case 'select': return select(piece);
    case 'rotate': return rotate(piece);
    case 'place': return place(piece, data.x, data.z);
    case 'remove':
      if (!game.remove(piece)) return false;
      hint = 'Piece returned to the dock.';
      refresh();
      return true;
    case 'undo':
      if (drag || !game.undo()) return false;
      selected = null;
      showCursor = false;
      hint = 'Last move undone.';
      refresh();
      return true;
    default: return false;
  }
}

function runSelfTests() {
  const tests = {};
  const check = (name, detail, run) => {
    try { tests[name] = { pass: Boolean(run()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: String(error) }; }
  };
  check('connected_shapes', 'Every tray and piece is connected edge-to-edge.', () => {
    const connected = cells => {
      const rest = new Set(cells.map(([x, z]) => cellId(x, z)));
      const queue = [cells[0]];
      rest.delete(String(cells[0]));
      for (const [x, z] of queue) {
        for (const next of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
          if (rest.delete(String(next))) queue.push(next);
        }
      }
      return rest.size === 0;
    };
    return LEVELS.every((_, i) => {
      const { cells, pieces } = makeLevel(i);
      return connected(cells) && pieces.every(piece => connected(piece.solution));
    });
  });
  check('stage_solutions', 'All ten authored solutions clear their trays after legal turns.', () =>
    LEVELS.every((level, i) => {
      const sample = new Puzzle(i, 'relaxed', 'playing');
      return sample.level.pieces.every((piece, j) => {
        const x = Math.min(...piece.solution.map(cell => cell[0]));
        const z = Math.min(...piece.solution.map(cell => cell[1]));
        for (let r = level.spin[j]; r < 4 && level.spin[j]; r++) sample.rotate(piece);
        return Boolean(sample.place(piece, x, z));
      }) && sample.phase === 'win';
    }));
  check('collision', 'Cuts, overlaps and noninteger placements are rejected.', () => {
    const sample = new Puzzle(0, 'relaxed', 'playing');
    const [a, b] = sample.level.pieces;
    return !sample.place(a, -1, 0) && !sample.place(a, .5, 0) && sample.place(a, 0, 0) &&
      !sample.place(b, 0, 0) && sample.filled === 3;
  });
  check('rotation', 'Four turns restore the starting shape.', () => {
    const shape = makeLevel(0).pieces[0].shape;
    let rotated = shape;
    for (let i = 0; i < 4; i++) rotated = clockwise(rotated);
    return JSON.stringify(rotated) === JSON.stringify(shape);
  });
  check('scoring_and_undo', 'Rapid fits build a streak and undo restores score and coverage.', () => {
    const sample = new Puzzle(0, 'relaxed', 'playing');
    const [a, b] = sample.level.pieces;
    const first = sample.place(a, 0, 0);
    const second = sample.place(b, 2, 0);
    return second.streak === 2 && sample.undo() && sample.score === first.points && sample.filled === 3 && b.at === null;
  });
  check('simulation_clock', 'Only playing steps increment ticks and the timed mode can end in loss.', () => {
    const sample = new Puzzle(0, 'timed');
    sample.step(1);
    sample.phase = 'playing';
    sample.step(45);
    sample.step(2);
    return sample.phase === 'loss' && sample.tick === 1 && sample.remaining === 0 && sample.elapsed === 45;
  });
  return tests;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, filled: game.filled, total: game.level.cells.length,
    moves: game.moves, tick: game.tick, streak: game.streak, elapsed: game.elapsed, remaining: game.remaining,
  }),
  sendAction,
  runSelfTests,
};

ui.stage.replaceChildren(...LEVELS.map((level, i) => new Option(String(i + 1).padStart(2, '0') + ' · ' + level.name, i)));
ui.play.onclick = () => sendAction('start');
ui.undo.onclick = () => sendAction('undo');
ui.rotate.onclick = () => sendAction('rotate');
ui.pause.onclick = () => sendAction('pause');
ui.restart.onclick = () => sendAction('restart');
ui.menu.onclick = () => { start(game.index, game.mode, 'ready'); ui.stage.focus(); };
ui.advance.onclick = () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (game.index === LEVELS.length - 1) start(0);
  else sendAction('next_level');
};
ui.sound.onclick = () => {
  audio.enabled = !audio.enabled;
  ui.sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  audio.wake();
  audio.play('tap');
};

ui.world.addEventListener('pointerdown', event => {
  if (!renderer || drag || game.phase !== 'playing' || event.button !== 0) return;
  audio.wake();
  const point = renderer.localPoint(event.clientX, event.clientY);
  const x = Math.round(point.x);
  const z = Math.round(point.z);
  const hit = game.level.pieces.find(p => p.at && p.shape.some(([dx, dz]) => p.at.x + dx === x && p.at.z + dz === z));
  if (hit) grab(event, hit);
  else if (selected) {
    const anchor = renderer.anchor(event.clientX, event.clientY, selected);
    place(selected, anchor.x, anchor.z);
  }
});
window.addEventListener('pointermove', move);
window.addEventListener('pointerup', release);
window.addEventListener('pointercancel', release);
window.addEventListener('lostpointercapture', release);
window.addEventListener('resize', layout);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing' || !selected || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key.toLowerCase() === 'r') sendAction('rotate');
  if (event.target !== ui.world || drag) return;
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (delta) {
    event.preventDefault();
    cursor.x += delta[0];
    cursor.z += delta[1];
    showCursor = true;
    updatePreview();
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    place(selected, cursor.x, cursor.z);
  } else if (event.key === 'Backspace' || event.key === 'Delete') {
    event.preventDefault();
    sendAction('remove');
  }
});

try {
  renderer = new PuzzleRenderer(ui.world);
} catch (error) {
  console.error('Unable to initialize the 3D scene.', error);
  ui.play.disabled = true;
  ui.play.textContent = 'WebGL is unavailable';
}
syncScene();

let lastFrame;
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - (lastFrame ?? now)) / 1000));
  lastFrame = now;
  game.step(dt);
  updateHud();
  syncPhase();
  renderer?.draw(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('block-jigsaw-3d');
