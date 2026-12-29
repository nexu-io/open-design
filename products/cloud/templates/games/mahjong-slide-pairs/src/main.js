import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES, STORAGE_SLOT } from './config.js';
import { Game, bestSlide, lineLimits, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { MahjongAudio } from './audio.js';

const element = id => document.getElementById(id);
const canvas = element('canvas');
const shell = element('game');
const title = element('title-screen');
const playScreen = element('play-screen');
const modal = element('modal');
const stage = element('stage');
const instructions = element('instructions');
const game = new Game();
const audio = new MahjongAudio();
const cleared = new Set();
let drag = null;
let selected = null;
let hint = null;
let hintTime = 0;
let lastFrame;
let displayed = '';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: selected?.c ?? 0, z: selected?.r ?? 0 } },
    phase: phases[game.phase],
    result: game.result,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves,
    movesLeft: game.movesLeft, pairsLeft: game.remaining, combo: game.combo, elapsed: game.elapsed,
  }),
  sendAction,
  runSelfTests,
};

const renderer = new Renderer(canvas, element('board-target'));

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}') || {};
  if (Array.isArray(saved.cleared)) {
    for (const index of saved.cleared) if (Number.isInteger(index) && LEVELS[index]) cleared.add(index);
  }
  audio.enabled = saved.sound !== false;
} catch {
  // Storage may be unavailable in embedded previews.
}
function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ cleared: [...cleared], sound: audio.enabled }));
  } catch {
    // Gameplay remains available without persistence.
  }
}

LEVELS.forEach(({ name }, index) => stage.add(new Option(String(index + 1).padStart(2, '0') + '  ·  ' + name, index)));

function updateSoundLabels() {
  for (const id of ['title-sound', 'modal-sound']) {
    const button = element(id);
    button.textContent = audio.enabled ? 'Sound on' : 'Sound off';
    button.setAttribute('aria-pressed', String(audio.enabled));
  }
}

function announce(message) {
  element('announcement').textContent = message;
}

function defaultInstructions() {
  return game.level === 0 && !game.moves
    ? 'Drag a tile to bring matching faces together.'
    : 'Slide whole rows or columns to clear every pair.';
}

function refreshHUD() {
  element('score').textContent = game.score.toLocaleString('en');
  element('pairs').textContent = game.remaining;
  element('moves').textContent = game.movesLeft;
  element('moves').classList.toggle('low', game.movesLeft <= 3);
  element('undo').disabled = !game.history.length || !!game.motion;
  element('hint').disabled = !!game.motion;
  instructions.textContent = defaultInstructions();
}

function syncScene(focus = true) {
  const phase = game.phase;
  const changed = displayed !== phase;
  displayed = phase;
  shell.dataset.phase = phases[phase];
  title.hidden = phase !== 'title';
  playScreen.hidden = phase === 'title';
  modal.hidden = phase === 'title' || phase === 'playing';
  playScreen.inert = !modal.hidden;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  if (phase === 'title') {
    stage.value = game.level;
    element('previous').disabled = game.level === 0;
    element('following').disabled = game.level === LEVELS.length - 1;
    element('progress').textContent = cleared.size + ' / ' + LEVELS.length + ' stages cleared';
    if (changed && focus) element('play').focus({ preventScroll: true });
    return;
  }

  element('stage-number').textContent = 'Stage ' + String(game.level + 1).padStart(2, '0') + ' / ' + LEVELS.length;
  element('stage-name').textContent = LEVELS[game.level].name;
  refreshHUD();
  if (phase === 'playing') {
    if (changed && focus) canvas.focus({ preventScroll: true });
    return;
  }

  const finalStage = game.level === LEVELS.length - 1;
  const allCleared = cleared.size === LEVELS.length;
  const content = {
    paused: ['休', 'Take a breath', 'Your tiles will be here when you return.', 'Resume'],
    victory: ['福', allCleared ? 'Garden cleared' : 'Stage cleared', game.score.toLocaleString('en') + ' points  ·  ' + game.moves + ' moves', finalStage ? 'Stage select' : 'Next stage'],
    gameover: ['再', 'One more try?', game.movesLeft ? 'Every line is blocked.' : 'You’re out of moves.', 'Try again'],
  }[phase];
  for (const [i, id] of ['modal-seal', 'modal-title', 'modal-copy', 'modal-action'].entries()) {
    element(id).textContent = content[i];
  }
  element('retry').hidden = phase !== 'paused';
  element('stages').hidden = phase === 'victory' && finalStage;
  if (changed && focus) element('modal-action').focus({ preventScroll: true });
}

function cancelDrag() {
  if (!drag) return;
  const { pointer } = drag;
  drag = null;
  if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
}

function resetScene(level, phase) {
  cancelDrag();
  game.load(level, phase);
  selected = hint = null;
  renderer.clear();
  syncScene();
}

function move(axis, index, step, dragOffset = 0) {
  const motion = game.move(axis, index, step);
  if (!motion) return false;
  motion.dragOffset = dragOffset;
  hint = null;
  if (selected && (axis === 'row' ? selected.r : selected.c) === index) {
    const target = axis === 'row' ? 'c' : 'r';
    selected[target] += step;
  }
  if (selected && !game.board[selected.r]?.[selected.c]) selected = null;
  refreshHUD();
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      resetScene(action?.level ?? game.level, 'playing');
      audio.play('start');
      return true;
    case 'restart':
      resetScene(game.level, 'playing');
      audio.play('start');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelDrag();
      game.phase = 'paused';
      syncScene();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncScene();
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= LEVELS.length - 1) return false;
      resetScene(game.level + 1, 'playing');
      audio.play('start');
      return true;
    case 'stage_select':
      resetScene(game.level, 'title');
      return true;
    case 'select_level':
      if (!Number.isInteger(action.level) || !LEVELS[action.level]) return false;
      resetScene(action.level, 'title');
      return true;
    case 'slide':
      // Row and column indices are zero-based. A positive step goes right or down.
      return move(action.axis, action.index, action.step ?? 1);
    case 'undo':
      if (!game.undo()) return false;
      cancelDrag();
      selected = hint = null;
      renderer.clear();
      syncScene();
      audio.play('slide');
      announce('Move undone.');
      return true;
    case 'hint': {
      if (game.phase !== 'playing' || game.motion) return false;
      hint = bestSlide(game.board);
      if (!hint) return false;
      hintTime = 4;
      const horizontal = hint.axis === 'row';
      const direction = horizontal ? hint.step > 0 ? 'right' : 'left' : hint.step > 0 ? 'down' : 'up';
      const spaces = Math.abs(hint.step);
      const message = 'Slide ' + hint.axis + ' ' + (hint.index + 1) + ' ' + direction + ' ' + spaces + (spaces === 1 ? ' space.' : ' spaces.');
      instructions.textContent = message;
      announce(message);
      return true;
    }
    default:
      return false;
  }
}

function interact(action) {
  audio.unlock();
  sendAction(action);
}

element('play').onclick = () => interact('start');
element('pause').onclick = () => interact('pause');
element('undo').onclick = () => interact('undo');
element('hint').onclick = () => interact('hint');
element('retry').onclick = () => interact('restart');
element('stages').onclick = () => interact('stage_select');
element('previous').onclick = () => interact({ type: 'select_level', level: game.level - 1 });
element('following').onclick = () => interact({ type: 'select_level', level: game.level + 1 });
stage.onchange = () => interact({ type: 'select_level', level: Number(stage.value) });
element('modal-action').onclick = () => {
  if (game.phase === 'paused') interact('resume');
  else if (game.phase === 'gameover') interact('restart');
  else if (game.level === LEVELS.length - 1) interact('stage_select');
  else interact('next_level');
};
for (const id of ['title-sound', 'modal-sound']) {
  element(id).onclick = () => {
    audio.enabled = !audio.enabled;
    if (audio.enabled) audio.unlock();
    save();
    updateSoundLabels();
    audio.play('start');
  };
}

function tileAt(canvasX, canvasY) {
  const { x, y, cell } = renderer.layout(game.board);
  return { r: Math.floor((canvasY - y) / cell), c: Math.floor((canvasX - x) / cell) };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || game.motion || drag || event.button !== 0) return;
  const bounds = canvas.getBoundingClientRect();
  const tile = tileAt(event.clientX - bounds.left, event.clientY - bounds.top);
  if (!game.board[tile.r]?.[tile.c]) return;
  event.preventDefault();
  audio.unlock();
  selected = tile;
  canvas.setPointerCapture(event.pointerId);
  drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, ...tile, offset: 0 };
});

function track(event) {
  if (drag?.pointer !== event.pointerId) return;
  const x = event.clientX - drag.x;
  const y = event.clientY - drag.y;
  const distance = Math.max(Math.abs(x), Math.abs(y));
  if (!drag.axis && distance < RULES.dragThreshold) return;
  if (!drag.axis) {
    drag.axis = Math.abs(x) >= Math.abs(y) ? 'row' : 'column';
    drag.index = drag.axis === 'row' ? drag.r : drag.c;
    [drag.min, drag.max] = lineLimits(game.board, drag.axis, drag.index);
  }
  const cell = renderer.layout(game.board).cell;
  drag.raw = (drag.axis === 'row' ? x : y) / cell;
  drag.offset = Math.max(drag.min, Math.min(drag.max, drag.raw));
}

canvas.addEventListener('pointermove', track);
canvas.addEventListener('pointerup', event => {
  if (drag?.pointer !== event.pointerId) return;
  track(event);
  const { axis, index, offset, raw } = drag;
  cancelDrag();
  if (!axis) return;
  const step = Math.sign(offset) * Math.floor(Math.abs(offset) + .62);
  if ((!step || !move(axis, index, step, offset)) && Math.abs(raw) > .35) audio.play('blocked');
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => { if (drag?.pointer === event.pointerId) cancelDrag(); });
}

const arrows = { ArrowLeft: ['row', -1], ArrowRight: ['row', 1], ArrowUp: ['column', -1], ArrowDown: ['column', 1] };
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused' || game.phase === 'playing') {
      event.preventDefault();
      interact(game.phase === 'paused' ? 'resume' : 'pause');
    }
    return;
  }
  if (!modal.hidden && event.key === 'Tab') {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    if (document.activeElement === (event.shiftKey ? buttons[0] : buttons.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
  if (event.target !== canvas || game.phase !== 'playing' || game.motion || drag) return;
  const command = arrows[event.key];
  if (!command && event.key !== ' ') return;
  event.preventDefault();
  audio.unlock();
  const tiles = game.board.flatMap((row, r) => row.flatMap((face, c) => face ? [{ r, c }] : []));
  if (!selected) {
    selected = tiles.find(tile => command && lineLimits(game.board, command[0], command[0] === 'row' ? tile.r : tile.c)
      .some(limit => Math.sign(limit) === command[1])) || tiles[0];
  } else if (event.key === ' ' || event.shiftKey) {
    selected = tiles[(tiles.findIndex(tile => tile.r === selected.r && tile.c === selected.c) + 1) % tiles.length];
  }
  if (command && !event.shiftKey && selected) {
    const [axis, step] = command;
    if (!move(axis, axis === 'row' ? selected.r : selected.c, step)) audio.play('blocked');
  }
});

function frame(time) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrameTime, Math.max(0, (time - lastFrame) / 1e3));
  lastFrame = time;
  const phase = game.phase;
  const motion = game.motion;
  game.update(dt, landed => {
    renderer.burst(game, landed);
    audio.play(landed.pairs.length ? 'pair' : 'slide', game.combo || 1);
    if (landed.pairs.length) announce(landed.pairs.length + (landed.pairs.length === 1 ? ' pair cleared. ' : ' pairs cleared. ') + game.remaining + ' remaining.');
  });
  if (phase !== game.phase) {
    if (game.result === 'win') {
      cleared.add(game.level);
      save();
    }
    audio.play(game.result);
    syncScene();
  } else if (motion && !game.motion) refreshHUD();
  if (hint && game.phase === 'playing') {
    hintTime -= dt;
    if (hintTime <= 0) {
      hint = null;
      instructions.textContent = defaultInstructions();
    }
  }
  renderer.draw(game, Math.min(dt, .035), drag, hint, selected);
  requestAnimationFrame(frame);
}

canvas.setAttribute('aria-description', 'Use Space or Shift plus an arrow to select a tile. Use arrows to slide its row or column.');
updateSoundLabels();
syncScene(false);
new ResizeObserver(() => { cancelDrag(); renderer.resize(); }).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('mahjong-slide-pairs');
