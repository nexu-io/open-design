import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES, STAGES, TOTAL_LEVELS } from './config.js';
import { cutLine, findSolution, Game, levelInfo, makeLevel } from './game.js';
import { Renderer } from './renderer.js';
import { TailorAudio } from './audio.js';

const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const {
  game: scene, canvas, title, stage, pattern, play, workbench, progress, feedback,
  undo, hint, mute, pause, overlay,
} = elements;
const boardSpace = elements['board-space'];
const STORAGE_SLOT = 'button-cut-200.progress';
const colors = { R: 'rose', C: 'teal', G: 'amber', P: 'lavender', B: 'blue', O: 'coral' };
const blankInteraction = () => ({ anchor: -1, cursor: -1, cells: [], hint: [], shears: null });
let saved = {};
try {
  saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
} catch {
  // Storage can be unavailable in a sandboxed preview.
}
const initialLevel = Number.isInteger(saved.level) && saved.level >= 1 && saved.level <= TOTAL_LEVELS ? saved.level : 1;
const game = new Game(initialLevel);
const renderer = new Renderer(canvas);
const audio = new TailorAudio();
let interaction = blankInteraction();
let pointer = null;
let reveal = 0;
let layoutPhase;
let resultAction;
let resultAlt;
let best = 0;

function stateOf(simulation) {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[simulation.phase] || simulation.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function statsOf(simulation) {
  return {
    score: simulation.score,
    level: simulation.level,
    tick: simulation.tick,
    remaining: simulation.remaining,
    total: simulation.total,
    combo: simulation.combo,
    cuts: simulation.cuts,
    elapsed: simulation.elapsed,
  };
}

function runSelfTests() {
  const tests = [
    ['200 distinct and solvable puzzles', 'Each opening and seeded variation clears completely.', () => {
      const boards = new Set();
      for (let level = 1; level <= TOTAL_LEVELS; level++) {
        const board = makeLevel(level);
        boards.add(JSON.stringify(board));
        if (!findSolution(board)) return false;
      }
      return TOTAL_LEVELS === 200 && boards.size === TOTAL_LEVELS;
    }],
    ['Straight cuts and blockers', 'Accepts matching lines with gaps and rejects blockers, bends and out-of-range endpoints.', () => {
      const board = [['R', null, 'R'], ['C', 'G', 'C'], ['C', 'R', 'R']];
      return cutLine(board, 0, 2).join() === '0,2' && cutLine(board, 6, 3).join() === '6,3' &&
        !cutLine(board, 3, 5).length && !cutLine(board, 0, 8).length && !cutLine(board, 0, 7).length &&
        !cutLine(board, 0, 9).length;
    }],
    ['Ready, pause and live tick', 'Reading stats leaves tick untouched. Only playing advances the isolated simulation.', () => {
      const sim = new Game();
      if (stateOf(sim).phase !== 'ready' || !stateOf(sim).players['player-1'].connected) return false;
      sim.step(.02);
      sim.action('start');
      sim.step(.02);
      sim.action('pause');
      sim.step(.02);
      const frozen = statsOf(sim).tick === 1 && statsOf(sim).tick === 1 && !sim.cut(0, 1);
      sim.action('resume');
      sim.step(.02);
      return frozen && stateOf(sim).phase === 'playing' && statsOf(sim).tick === 2;
    }],
    ['Long cut scoring and undo', 'A three-button cut awards a bonus, then undo restores the board and score.', () => {
      const sim = new Game(21);
      sim.action('start');
      const before = JSON.stringify(sim.board);
      const hit = sim.cut(4, 12);
      return hit?.cells.length === 3 && sim.score === 3 * RULES.pointsPerButton + RULES.longCutBonus &&
        sim.combo === 1 && sim.undo() && sim.score === 0 && JSON.stringify(sim.board) === before;
    }],
    ['Win and next puzzle', 'Clearing the swatch wins and advances to a fresh puzzle.', () => {
      const sim = new Game();
      sim.action('start');
      for (const cells of findSolution(sim.board)) sim.cut(cells[0], cells.at(-1));
      return stateOf(sim).result === 'win' && sim.remaining === 0 && sim.action('next_level') &&
        sim.level === 2 && sim.score === 0 && sim.remaining === sim.total;
    }],
    ['Loss and recovery', 'A stranded button can be recovered with undo or a fresh board.', () => {
      const sim = new Game(21);
      sim.action('start');
      sim.cut(4, 8);
      sim.cut(0, 6);
      sim.cut(16, 20);
      return stateOf(sim).phase === 'loss' && stateOf(sim).result === 'loss' && sim.undo() &&
        stateOf(sim).phase === 'playing' && sim.action('restart') && sim.remaining === sim.total;
    }],
    ['Hints are playable', 'Following hints clears a final-stage puzzle with no changes to the live session.', () => {
      const sim = new Game(TOTAL_LEVELS);
      sim.action('start');
      while (sim.phase === 'playing') {
        const cells = sim.hint();
        if (!sim.cut(cells[0], cells.at(-1))) return false;
      }
      return stateOf(sim).phase === 'win' && !sim.action('next_level');
    }],
  ];
  return Object.fromEntries(tests.map(([name, detail, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? detail : `Check failed: ${detail}` }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

function rememberWin() {
  const previous = saved.best?.[game.level];
  best = Math.max(game.score, typeof previous === 'number' ? previous : 0);
  saved = {
    level: Math.min(TOTAL_LEVELS, game.level + 1),
    best: { ...saved.best, [game.level]: best },
  };
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(saved));
  } catch {
    // Finishing a puzzle never depends on storage.
  }
}

function resize() {
  renderer.resize(scene.getBoundingClientRect(), elements['hero-space'].getBoundingClientRect(),
    boardSpace.getBoundingClientRect());
}

function syncSelectors(stageIndex, level) {
  stage.value = stageIndex;
  if (pattern.dataset.stage !== String(stageIndex)) {
    pattern.dataset.stage = stageIndex;
    pattern.replaceChildren(...Array.from({ length: RULES.levelsPerStage }, (_, i) => {
      const value = stageIndex * RULES.levelsPerStage + i + 1;
      return new Option(`No. ${String(value).padStart(3, '0')}`, value);
    }));
  }
  pattern.value = level;
}

function syncUI() {
  const previous = layoutPhase;
  const { phase, level, score: points, remaining, total } = game;
  const { stage: stageIndex } = levelInfo(level);
  const isTitle = phase === 'title';
  const isDialog = phase === 'paused' || (reveal <= 0 && ['victory', 'gameover'].includes(phase));
  scene.dataset.phase = phase;
  title.hidden = !isTitle;
  workbench.hidden = isTitle;
  workbench.inert = isDialog;
  elements['stage-name'].textContent = STAGES[stageIndex].name;
  elements['puzzle-name'].textContent = `Puzzle ${String(level).padStart(3, '0')}`;
  elements.remaining.textContent = remaining;
  elements.score.textContent = points.toLocaleString('en-US');
  progress.setAttribute('aria-valuemax', total);
  progress.setAttribute('aria-valuenow', total - remaining);
  progress.firstElementChild.style.width = `${100 * (total - remaining) / total}%`;
  undo.disabled = !game.history.length || phase !== 'playing';
  hint.disabled = phase !== 'playing';
  if (isTitle) syncSelectors(stageIndex, level);
  if (previous !== phase) {
    layoutPhase = phase;
    if (isTitle || previous === 'title' || !previous) resize();
    if (isTitle && previous && previous !== 'title') play.focus({ preventScroll: true });
  }

  const wasHidden = overlay.hidden;
  overlay.hidden = !isDialog;
  if (!isDialog) return;
  const config = {
    paused: ['ON A BREAK', 'Puzzle paused', 'Your buttons will be right here.', 'Resume', 'resume', 'Restart', 'restart'],
    victory: ['PATTERN COMPLETE', level === TOTAL_LEVELS ? 'Collection complete' : 'Spotless swatch',
      `${points.toLocaleString('en-US')} points · Best ${best.toLocaleString('en-US')}`,
      level === TOTAL_LEVELS ? 'Stage select' : 'Next puzzle', level === TOTAL_LEVELS ? 'title' : 'next_level', 'Replay', 'restart'],
    gameover: ['THREADS TANGLED', 'No cuts left', 'Undo the last cut and try a different line.', 'Undo last cut', 'undo', 'Restart', 'restart'],
  }[phase];
  const [label, heading, copy, actionText, action, altText, alt] = config;
  elements['result-label'].textContent = label;
  elements['result-title'].textContent = heading;
  elements['result-copy'].textContent = copy;
  elements['result-action'].textContent = actionText;
  elements['result-alt'].textContent = altText;
  elements['result-home'].hidden = action === 'title';
  resultAction = action;
  resultAlt = alt;
  if (wasHidden) elements['result-action'].focus({ preventScroll: true });
}

function clearInteraction() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = null;
  interaction = blankInteraction();
  feedback.textContent = '';
}

function indexOf(value) {
  if (Number.isInteger(value)) return value;
  const col = value?.col ?? value?.x;
  const row = value?.row ?? value?.y;
  const size = game.board.length;
  if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0 || col >= size || row >= size) return -1;
  return row * size + col;
}

function applyCut(from, to) {
  if (game.phase !== 'playing') return false;
  const cut = game.cut(from, to);
  if (!cut) {
    feedback.textContent = 'Try a straight line of matching buttons.';
    audio.miss();
    return false;
  }
  interaction.hint = [];
  const size = game.board.length;
  renderer.cutEffect(cut, size);
  audio.cut(cut.cells.length, (from % size / (size - 1) - .5) * 1.2);
  feedback.textContent = `${cut.cells.length} buttons snipped · +${cut.points}`;
  if (game.phase === 'victory') {
    rememberWin();
    audio.finish();
  }
  if (game.phase !== 'playing') reveal = renderer.reduced ? .16 : .52;
  syncUI();
  return true;
}

function sendAction(action) {
  const command = typeof action === 'string' ? { type: action } : action;
  if (!command || typeof command !== 'object') return false;
  if (navigator.userActivation?.isActive) audio.unlock();
  if (['cut', 'swipe', 'snip'].includes(command.type)) {
    return applyCut(indexOf(command.from), indexOf(command.to));
  }
  if (command.type === 'hint') {
    if (game.phase !== 'playing') return false;
    interaction.hint = game.hint();
    feedback.textContent = interaction.hint.length ? 'Try the highlighted line.' : 'No clear route found. Try undoing a cut.';
    return interaction.hint.length > 0;
  }
  if (command.type === 'mute') {
    audio.setMuted(!audio.muted);
    if (!audio.muted && navigator.userActivation?.isActive) audio.unlock();
    mute.setAttribute('aria-pressed', String(audio.muted));
    mute.lastChild.textContent = audio.muted ? 'Muted' : 'Sound';
    return true;
  }

  const accepted = command.type === 'undo' ? game.undo() :
    game.action(command.type === 'menu' ? 'title' : command.type, command.level);
  if (!accepted) return false;
  reveal = 0;
  clearInteraction();
  renderer.effects = [];
  renderer.shake = 0;
  syncUI();
  return true;
}

window.__omGame = {
  getState: () => stateOf(game),
  getStats: () => statsOf(game),
  sendAction,
  runSelfTests,
};

function pointerPosition(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function hitButton(point) {
  const size = game.board.length;
  const { left, top, cell } = renderer.layout(size);
  const col = Math.floor((point.x - left) / cell);
  const row = Math.floor((point.y - top) / cell);
  if (!game.board[row]?.[col]) return -1;
  const index = row * size + col;
  const center = renderer.point(index, size);
  return Math.hypot(center.x - point.x, center.y - point.y) <= cell * .48 ? index : -1;
}

function straightSwipe(points, start, end, cell) {
  const a = renderer.point(start, game.board.length);
  const b = renderer.point(end, game.board.length);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  return points.every(({ x, y }) => {
    const along = ((x - a.x) * dx + (y - a.y) * dy) / length;
    const across = Math.abs(dx * (y - a.y) - dy * (x - a.x)) / length;
    return along >= -cell * .55 && along <= length + cell * .55 && across <= cell * .51;
  });
}

canvas.addEventListener('pointerdown', event => {
  if (pointer || game.phase !== 'playing' || event.button !== 0) return;
  const point = pointerPosition(event);
  const from = hitButton(point);
  if (from < 0) {
    interaction.anchor = -1;
    return;
  }
  audio.unlock();
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, from, points: [point], previous: interaction.anchor };
  interaction.anchor = from;
  interaction.cursor = -1;
  interaction.hint = [];
  interaction.shears = { ...point, angle: -.38 };
  feedback.textContent = '';
});

canvas.addEventListener('pointermove', event => {
  if (!pointer || event.pointerId !== pointer.id) return;
  const point = pointerPosition(event);
  const origin = pointer.points[0];
  if (pointer.points.length < 180) pointer.points.push(point);
  const target = hitButton(point);
  interaction.cells = cutLine(game.board, pointer.from, target);
  const distance = Math.hypot(point.x - origin.x, point.y - origin.y);
  interaction.shears = {
    ...point,
    angle: distance < 4 ? -.38 : Math.atan2(point.y - origin.y, point.x - origin.x),
  };
});

canvas.addEventListener('pointerup', event => {
  if (!pointer || event.pointerId !== pointer.id) return;
  const { from, points, previous } = pointer;
  const point = pointerPosition(event);
  const target = hitButton(point);
  const { cell } = renderer.layout(game.board.length);
  const dragged = points.some(sample => Math.hypot(sample.x - points[0].x, sample.y - points[0].y) > cell * .32) ||
    Math.hypot(point.x - points[0].x, point.y - points[0].y) > cell * .32;
  clearInteraction();
  if (dragged && target !== from && target >= 0 && straightSwipe([...points, point], from, target, cell)) {
    applyCut(from, target);
  } else if (dragged) {
    feedback.textContent = 'End your swipe on an aligned matching button.';
    audio.miss();
  } else if (target >= 0) {
    selectEndpoint(target, previous);
  }
});

canvas.addEventListener('pointercancel', event => {
  if (event.pointerId === pointer?.id) clearInteraction();
});
canvas.addEventListener('lostpointercapture', event => {
  if (event.pointerId === pointer?.id) clearInteraction();
});

function selectEndpoint(index, previous = interaction.anchor) {
  if (previous >= 0 && previous !== index && applyCut(previous, index)) interaction.anchor = -1;
  else interaction.anchor = index === previous ? -1 : index;
}

boardSpace.addEventListener('focus', () => {
  interaction.cursor = Math.max(0, game.board.flat().findIndex(Boolean));
});
boardSpace.addEventListener('blur', () => { interaction.cursor = -1; });
boardSpace.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const size = game.board.length;
  const row = Math.floor(interaction.cursor / size);
  const col = interaction.cursor % size;
  const shift = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (shift) {
    const x = Math.max(0, Math.min(size - 1, col + shift[0]));
    const y = Math.max(0, Math.min(size - 1, row + shift[1]));
    interaction.cursor = y * size + x;
    elements['cursor-status'].textContent = `Row ${y + 1}, column ${x + 1}, ${colors[game.board[y][x]] || 'empty'}`;
  } else if (event.key === 'Enter' || event.key === ' ') {
    audio.unlock();
    if (game.board[row]?.[col]) selectEndpoint(interaction.cursor);
  } else if (event.key === 'Escape' && interaction.anchor >= 0) {
    interaction.anchor = -1;
    event.stopPropagation();
  } else return;
  event.preventDefault();
});

stage.replaceChildren(...STAGES.map(({ name }, i) => new Option(name, i)));
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) * RULES.levelsPerStage + 1 }));
pattern.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(pattern.value) }));
const focusBoard = () => boardSpace.focus({ preventScroll: true });
play.addEventListener('click', event => {
  if (sendAction('start') && event.detail === 0) focusBoard();
});
for (const [button, action] of [[undo, 'undo'], [hint, 'hint'], [mute, 'mute'], [pause, 'pause']]) {
  button.addEventListener('click', () => sendAction(action));
}
elements['result-action'].addEventListener('click', () => {
  if (sendAction(resultAction) && game.phase === 'playing') focusBoard();
});
elements['result-alt'].addEventListener('click', () => {
  if (sendAction(resultAlt)) focusBoard();
});
elements['result-home'].addEventListener('click', () => sendAction('title'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    const resume = game.phase === 'paused';
    sendAction(resume ? 'resume' : 'pause');
    if (resume) focusBoard();
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const index = buttons.indexOf(document.activeElement);
    const next = (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();
  }
});

new ResizeObserver(resize).observe(scene);
syncUI();
let last = performance.now();
function loop(now) {
  const dt = Math.max(0, Math.min((now - last) / 1000, RULES.maxFrame));
  last = now;
  game.step(dt);
  if (reveal > 0) {
    reveal = Math.max(0, reveal - dt);
    if (!reveal) syncUI();
  }
  renderer.frame(game, interaction, dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
bootstrapGameSdk('button-cut-200');
