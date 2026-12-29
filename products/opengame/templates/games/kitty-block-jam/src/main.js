import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CATS, DIRECTIONS, LEVELS, RULES } from './config.js';
import { Game, slide } from './game.js';
import { Renderer } from './renderer.js';
import { CatAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('board');
const title = byId('title');
const stage = byId('stage');
const mode = byId('mode');
const hud = byId('hud');
const controls = byId('controls');
const modal = byId('modal');
const sound = byId('sound');
const next = byId('continue');
const undo = controls.querySelector('[data-action="undo"]');
const announcement = byId('announcement');
const game = new Game();
const audio = new CatAudio();
const renderer = new Renderer(canvas);
const format = new Intl.NumberFormat();
const STORAGE_SLOT = 'kitty-block-jam-sound';
let gesture = null;
let selected = null;
let showResultAt = 0;
let lastTime = 0;
let lastControlsFocus = null;

function reflow() {
  const top = game.phase === 'ready' ? sound.offsetTop + sound.offsetHeight + 13
    : hud.offsetTop + hud.offsetHeight + 14;
  const bottom = (game.phase === 'ready' ? title.offsetTop : controls.offsetTop) - 13;
  renderer.layout(game.level, top, bottom);
}

function resize() {
  cancelGesture();
  renderer.resize();
  reflow();
}

function syncUI() {
  const ready = game.phase === 'ready';
  const won = game.phase === 'win';
  const lost = game.phase === 'loss';
  const paused = game.phase === 'paused';
  const reveal = paused || ((won || lost) && renderer.time >= showResultAt);
  const wasModal = !modal.hidden;
  const final = game.index === LEVELS.length - 1;
  title.hidden = !ready;
  hud.hidden = controls.hidden = ready;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  byId('stage-number').textContent = 'Stage ' + (game.index + 1) + ' / ' + LEVELS.length;
  byId('stage-name').textContent = game.level.name;
  byId('rescued').textContent = (game.level.pieces.length - game.pieces.length) + ' / ' + game.level.pieces.length;
  byId('moves').textContent = game.moves + (game.mode === 'challenge' ? ' / ' + game.level.limit : '');
  byId('score').textContent = format.format(game.score);
  byId('tip').textContent = game.level.rows >= 6
    ? 'Match the gate’s color and dots.'
    : 'Drag each kitty through its matching gate.';
  undo.disabled = !game.history.length || game.phase !== 'playing';
  for (const button of controls.querySelectorAll('button:not([data-action="undo"])')) {
    button.disabled = game.phase !== 'playing';
  }
  canvas.inert = controls.inert = sound.inert = reveal;
  modal.hidden = !reveal;
  if (!reveal) return;

  byId('modal-title').textContent = paused ? 'Taking a paws?' : lost ? 'Out of moves' : final ? 'Every kitty is home!' : 'All kitties home!';
  byId('modal-note').textContent = paused ? game.level.name : lost ? 'Undo the last slide or try a fresh route.'
    : format.format(game.score) + ' points in ' + game.moves + ' moves';
  byId('modal-stars').replaceChildren(...(won ? Array.from({ length: 3 }, () => document.createElement('i')) : []));
  next.textContent = paused ? 'Resume' : lost ? 'Undo last slide' : final ? 'Choose a stage' : 'Next stage';
  next.dataset.action = paused ? 'resume' : lost ? 'undo' : final ? 'title' : 'next_level';
  if (!wasModal) next.focus();
}

function cancelGesture() {
  if (!gesture) return;
  const { pointer } = gesture;
  gesture = null;
  if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
}

function enter(index, newMode, phase = 'playing') {
  if (!game.load(index, newMode, phase)) return false;
  cancelGesture();
  selected = null;
  showResultAt = 0;
  renderer.reset();
  stage.value = String(index);
  mode.value = newMode;
  syncUI();
  reflow();
  if (phase === 'playing') {
    audio.play('start');
    canvas.focus({ preventScroll: true });
    announcement.textContent = 'Stage ' + (index + 1) + ', ' + game.level.name + '.';
  } else {
    byId('play').focus({ preventScroll: true });
  }
  return true;
}

function commit(id, direction, steps, from) {
  if (game.phase !== 'playing') return false;
  const event = game.move(id, direction, steps);
  if (!event) {
    audio.play('blocked');
    return false;
  }
  renderer.effect(event, game, from);
  audio.play(event.exit ? 'exit' : 'move', event.chain);
  if (event.exit) {
    selected = null;
    announcement.textContent = CATS[id].name + ' is home. ' + event.points + ' points.';
  }
  if (game.phase === 'win' || game.phase === 'loss') {
    showResultAt = renderer.time + (game.phase === 'win' ? 0.68 : 0.33);
    if (game.phase === 'win') audio.play('win');
  }
  syncUI();
  return true;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  switch (type) {
    case 'start':
      return enter(data.level == null ? Number(stage.value) : data.level - 1, data.mode ?? mode.value);
    case 'restart':
      return enter(game.index, game.mode);
    case 'title':
      return enter(game.index, game.mode, 'ready');
    case 'next_level':
      return enter(game.index + 1, game.mode);
    case 'pause':
      if (!game.setPaused(true)) return false;
      lastControlsFocus = document.activeElement;
      cancelGesture();
      syncUI();
      return true;
    case 'resume':
      if (!game.setPaused(false)) return false;
      syncUI();
      (lastControlsFocus?.closest('.controls') ? lastControlsFocus : canvas).focus({ preventScroll: true });
      return true;
    case 'undo': {
      const wasLoss = game.phase === 'loss';
      if (!game.undo()) return false;
      cancelGesture();
      selected = null;
      renderer.reset();
      audio.play('undo');
      announcement.textContent = 'Last slide undone.';
      syncUI();
      if (wasLoss || undo.disabled) canvas.focus({ preventScroll: true });
      return true;
    }
    case 'move':
    case 'slide':
      if (typeof data.id !== 'string' || !Object.hasOwn(DIRECTIONS, data.direction)) return false;
      cancelGesture();
      return commit(data.id.toUpperCase(), data.direction, data.steps ?? 1);
    default:
      return false;
  }
}

function runSelfTests() {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const checks = {
    stageLayouts() {
      assert(LEVELS.length === 10, 'Expected ten stages.');
      for (const level of LEVELS) {
        const cells = [...level.walls, ...level.pieces.flatMap(p => p.cells.map(([x, y]) => [x + p.x, y + p.y]))];
        assert(new Set(cells.map(cell => cell.join(','))).size === cells.length, level.name + ' overlaps.');
        assert(cells.every(([x, y]) => x >= 0 && y >= 0 && x < level.cols && y < level.rows), level.name + ' is out of bounds.');
        assert(level.pieces.every(p => CATS[p.id] && level.gates.filter(gate => gate.id === p.id).length === 1), level.name + ' is missing a gate.');
        const gateCells = level.gates.flatMap(gate => {
          const edge = DIRECTIONS[gate.direction].x ? level.rows : level.cols;
          assert(gate.offset >= 0 && gate.offset + gate.width <= edge, level.name + ' has an out-of-bounds gate.');
          return Array.from({ length: gate.width }, (_, i) => gate.direction + (gate.offset + i));
        });
        assert(gateCells.length === new Set(gateCells).size, level.name + ' has overlapping gates.');
      }
      return 'All ten boards have in-bounds pieces and one distinct gate per cat.';
    },
    collision() {
      const test = new Game();
      test.load(1);
      const [a, b] = test.pieces;
      assert(slide(test.level, test.pieces, a, 'right', 8).dx === 1, 'Orange kitty crossed another cat.');
      assert(!test.move(b.id, 'down', 1), 'Mint kitty crossed another cat.');
      test.load(2);
      assert(!test.move('A', 'up'), 'Kitty crossed a wall.');
      return 'Long drags stop at occupied cells and walls.';
    },
    gateAlignment() {
      const test = new Game();
      test.load(0);
      assert(!test.move('A', 'left', 4), 'Non-matching exit let a cat out.');
      test.move('A', 'up');
      assert(!test.move('A', 'right', 4)?.exit, 'Off-lane cat escaped.');
      test.load(2);
      test.move('A', 'right', 3);
      assert(!test.move('A', 'right')?.exit, 'Wide cat squeezed past the gate edge.');
      const wide = { id: 'A', x: 1, y: 0, cells: [[0, 0], [1, 0], [2, 0], [0, 1]] };
      const narrowHall = { cols: 4, rows: 2, walls: [[3, 1]], gates: [{ id: 'A', direction: 'right', offset: 0, width: 2 }] };
      assert(!slide(narrowHall, [wide], wide, 'right').exit, 'The tail passed through a wall at the exit.');
      return 'Gates require the matching cat, its full width and a clear exit path.';
    },
    scoringAndWin() {
      const test = new Game();
      test.load(0);
      test.move('A', 'right', 3);
      test.move('B', 'down', 2);
      assert(test.state().phase === 'win' && test.state().result === 'win', 'Expected a win.');
      assert(test.score === RULES.pointsPerCat * 2 + RULES.chainBonus + RULES.finishBonus, 'Incorrect combo score.');
      return 'Consecutive escapes award a combo, and every rescue completes the stage.';
    },
    moveLimitUndo() {
      const test = new Game();
      test.load(0, 'challenge');
      for (const direction of ['right', 'left', 'right', 'left']) test.move('A', direction);
      assert(test.state().result === 'loss' && test.moves === test.level.limit, 'Move limit was ignored.');
      assert(test.undo() && test.phase === 'playing' && test.moves === test.level.limit - 1, 'Undo failed to recover.');
      assert(test.state().players['player-1'].x === 1, 'Undo failed to restore position.');
      return 'Move-limit loss and undo restore board, counters and phase.';
    },
    liveTick() {
      const test = new Game();
      test.update(1);
      assert(test.stats().tick === 0, 'Title advanced the simulation.');
      test.load(0);
      test.update(1);
      test.setPaused(true);
      test.update(1);
      assert(test.stats().tick === 1 && test.stats().tick === 1, 'Paused or repeated stats advanced the clock.');
      test.setPaused(false);
      test.update(0.01);
      assert(test.stats().tick === 2 && test.stats().seconds <= RULES.maxFrameSeconds + 0.01, 'Clock failed to resume or clamp.');
      return 'Only active simulation updates advance tick and time.';
    },
    restart() {
      const test = new Game();
      test.load(0);
      test.move('A', 'right', 3);
      test.update(0.02);
      assert(!test.load(-1), 'Invalid selection changed the level.');
      test.load(0);
      const stats = test.stats();
      assert(stats.remaining === 2 && !stats.tick && !stats.moves && !stats.score && !test.history.length, 'Restart left stale progress.');
      return 'Restart restores the opening board and clears counters and undo history.';
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      return [name, { pass: true, detail: check() }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  getBoard: () => structuredClone({
    cols: game.level.cols, rows: game.level.rows, walls: game.level.walls,
    gates: game.level.gates, pieces: game.pieces,
  }),
  sendAction,
  runSelfTests,
};

function pointerPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function updateGesture(event) {
  const point = pointerPoint(event);
  const dx = (point.x - gesture.origin.x) / renderer.board.size;
  const dy = (point.y - gesture.origin.y) / renderer.board.size;
  if (!gesture.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= RULES.dragThreshold) {
    gesture.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
  }
  if (!gesture.axis) return;
  const amount = gesture.axis === 'x' ? dx : dy;
  const direction = gesture.axis === 'x' ? (amount < 0 ? 'left' : 'right') : (amount < 0 ? 'up' : 'down');
  if (gesture.direction !== direction) {
    gesture.limit = slide(game.level, game.pieces, gesture.piece, direction, Math.max(game.level.cols, game.level.rows));
  }
  const { limit, piece } = gesture;
  const vector = DIRECTIONS[direction];
  const distance = Math.abs(amount);
  const available = Math.abs(limit.dx || limit.dy);
  const visual = Math.min(distance, available + (limit.exit ? 0.54 : 0));
  gesture.direction = direction;
  gesture.steps = distance < RULES.dragThreshold ? 0 : Math.max(1, Math.floor(distance + 0.44));
  gesture.x = piece.x + vector.x * visual;
  gesture.y = piece.y + vector.y * visual;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || gesture || !event.isPrimary || event.button !== 0) return;
  const origin = pointerPoint(event);
  const piece = renderer.hit(game, origin.x, origin.y);
  if (!piece) return;
  event.preventDefault();
  audio.unlock();
  audio.play('pick');
  selected = piece.id;
  gesture = { origin, piece, id: piece.id, pointer: event.pointerId, x: piece.x, y: piece.y, steps: 0 };
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === gesture?.pointer) updateGesture(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== gesture?.pointer) return;
  updateGesture(event);
  const drag = gesture;
  cancelGesture();
  if (drag.steps) commit(drag.id, drag.direction, drag.steps, { x: drag.x, y: drag.y });
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === gesture?.pointer) cancelGesture();
  });
}

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (event.code === 'Space') {
    event.preventDefault();
    const index = game.pieces.findIndex(piece => piece.id === selected);
    selected = game.pieces[(index + 1) % game.pieces.length].id;
    announcement.textContent = CATS[selected].name + ' selected.';
    audio.unlock();
    audio.play('pick');
  }
  if (event.key.startsWith('Arrow')) {
    const direction = event.key.slice(5).toLowerCase();
    if (!Object.hasOwn(DIRECTIONS, direction)) return;
    event.preventDefault();
    audio.unlock();
    selected ??= game.pieces[0].id;
    sendAction({ type: 'move', id: selected, direction });
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
});

function updateSound() {
  const text = audio.enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(audio.enabled));
  sound.setAttribute('aria-label', text);
  byId('sound-label').textContent = text;
}
try { audio.enabled = sdkStorage.getItem(STORAGE_SLOT) !== 'off'; } catch { /* Storage can be unavailable in embedded previews. */ }
updateSound();
sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  updateSound();
  if (audio.enabled) audio.play('pick');
  try { sdkStorage.setItem(STORAGE_SLOT, audio.enabled ? 'on' : 'off'); } catch { /* Keep the current session preference. */ }
});

stage.append(...LEVELS.map((level, i) => new Option((i + 1) + ' · ' + level.name, i)));
for (const select of [stage, mode]) {
  select.addEventListener('change', () => {
    game.load(Number(stage.value), mode.value, 'ready');
    renderer.reset();
    reflow();
  });
}
byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
document.querySelectorAll('.tools button, .dialog-tools button, #continue').forEach(button => {
  button.addEventListener('click', () => {
    audio.unlock();
    sendAction(button.dataset.action);
  });
});
document.addEventListener('visibilitychange', () => {
  lastTime = 0;
  if (document.hidden) cancelGesture();
});

function frame(time) {
  const dt = lastTime ? Math.min(Math.max(0, (time - lastTime) / 1000), RULES.maxFrameSeconds) : 0;
  lastTime = time;
  game.update(dt);
  renderer.draw(dt, game, gesture, selected);
  if (modal.hidden && (game.phase === 'win' || game.phase === 'loss') && renderer.time >= showResultAt) syncUI();
  requestAnimationFrame(frame);
}

syncUI();
resize();
new ResizeObserver(resize).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('kitty-block-jam');
