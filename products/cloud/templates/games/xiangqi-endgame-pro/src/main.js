import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PALETTE, SETTINGS } from './config.js';
import { Game, applyMove, createSolver, fileAt, inCheck, indexAt, legalMoves, makeBoard, rankAt } from './game.js';
import { Renderer } from './renderer.js';
import { XiangqiAudio } from './audio.js';

const STORAGE_SLOT = 'opengame.xiangqi-endgame-pro.v2';
const PLAYER = 'player-1';
const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('scene');
const area = byId('board-area');
const title = byId('title');
const stage = byId('stage');
const hud = byId('hud');
const toolbar = byId('toolbar');
const caption = byId('preview-caption');
const modal = byId('modal');
const resultButton = byId('result-primary');
const hintButton = byId('hint');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const game = new Game(LEVELS, SETTINGS);
const renderer = new Renderer(canvas, PALETTE, motion.matches);
const audio = new XiangqiAudio();
const solved = loadProgress();
let cursor = null;
let visiblePhase = null;
let resultAction = 'resume';
let dirty = true;

function loadProgress() {
  try {
    const values = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return new Set(Array.isArray(values) ? values.filter(i => Number.isInteger(i) && LEVELS[i]) : []);
  } catch {
    return new Set();
  }
}

function saveProgress() {
  solved.add(game.index);
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify([...solved]));
  } catch {
    // Progress remains available for the current session.
  }
  setStageLabels();
}

const number = n => String(n).padStart(2, '0');
const moveLabel = n => `Mate in ${n} ${n === 1 ? 'move' : 'moves'}`;
function setStageLabels() {
  LEVELS.forEach((level, index) => {
    const option = stage.options[index] ?? stage.appendChild(document.createElement('option'));
    option.value = index + 1;
    option.textContent = `${number(index + 1)}  ${level.name}${solved.has(index) ? ' (solved)' : ''}`;
  });
}

function layout() {
  renderer.layout(area.getBoundingClientRect());
}

function setText(id, value) {
  const element = byId(id);
  if (element.textContent !== String(value)) element.textContent = value;
}

function refresh() {
  const { phase, level, remaining } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const won = phase === 'win';
  const paused = phase === 'paused';
  const last = game.index === LEVELS.length - 1;
  const showModal = !ready && !playing;
  const changed = phase !== visiblePhase;

  root.dataset.phase = phase;
  title.hidden = !ready;
  hud.hidden = ready;
  toolbar.hidden = ready;
  caption.hidden = !ready;
  modal.hidden = !showModal;
  toolbar.inert = showModal;
  canvas.tabIndex = playing ? 0 : -1;
  stage.value = game.index + 1;
  setText('preview-caption', `${moveLabel(level.mate)}  ·  ${solved.size} of ${LEVELS.length} solved`);
  setText('chapter', `Puzzle ${number(game.index + 1)} / ${number(LEVELS.length)}  ·  ${level.native}`);
  setText('puzzle-name', level.name);
  setText('score', game.score);

  const status = game.outcome === 'win' ? 'Checkmate' : game.outcome === 'loss' ? 'The mate has slipped away' :
    game.side === 'b' ? 'Black is replying…' : inCheck(game.board, 'r') ? 'Red is in check' :
    game.hint !== null ? 'Play to the bright ring' :
    game.selected !== null && !game.targets.length ? 'This piece has no legal move' :
    game.selected !== null ? 'Choose a marked intersection' : 'Red to move · Pick a piece';
  setText('status', status);
  const pips = byId('moves');
  setText('move-count', `${remaining} ${remaining === 1 ? 'move' : 'moves'} left`);
  pips.replaceChildren(...Array.from({ length: level.mate }, (_, i) => {
    const pip = document.createElement('i');
    if (i >= remaining) pip.className = 'spent';
    pip.setAttribute('aria-hidden', 'true');
    return pip;
  }));
  hintButton.disabled = !playing || game.side === 'b';

  if (showModal) {
    setText('result-seal', paused ? '休' : won ? '勝' : '再');
    setText('result-kicker', paused ? level.name : `Puzzle ${number(game.index + 1)}`);
    setText('result-title', paused ? 'Paused' : won ? 'Checkmate' : 'Try another line');
    const winNote = `${game.score.toLocaleString('en')} points · ${game.moves} ${game.moves === 1 ? 'move' : 'moves'}`;
    setText('result-note', paused ? 'Resume from the current position.' : won ?
      `${winNote}${solved.size === LEVELS.length ? ' · All puzzles solved' : ''}` :
      `Red can no longer force mate in the allotted moves. Try a different opening or use a hint.`);
    resultAction = paused ? 'resume' : won ? (last ? 'menu' : 'next_level') : 'restart';
    setText('result-primary', paused ? 'Resume' : won ? (last ? 'Back to puzzles' : 'Next puzzle') : 'Try again');
    byId('result-menu').hidden = resultAction === 'menu';
  }

  if (changed) {
    layout();
    if (showModal) resultButton.focus({ preventScroll: true });
    else if (playing) canvas.focus({ preventScroll: true });
    else if (visiblePhase !== null) stage.focus({ preventScroll: true });
  }
  visiblePhase = phase;
  dirty = false;
}

function dispatch(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  if (!payload || typeof payload.type !== 'string') return false;
  const success = game.action(payload.type, payload);
  if (!success) return false;
  if (['start', 'restart', 'menu', 'next_level', 'select_level'].includes(payload.type)) {
    cursor = null;
    renderer.clearEffects();
  }
  dirty = true;
  refresh();
  return success;
}

window.__omGame = {
  getState() {
    return {
      selfId: PLAYER,
      players: { [PLAYER]: { connected: true, x: game.focus === null ? 0 : fileAt(game.focus),
        z: game.focus === null ? 0 : rankAt(game.focus) } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.index + 1, moves: game.moves,
      movesRemaining: game.remaining, captures: game.captures, hints: game.hints,
      combo: game.combo, solved: solved.size,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  }
  check('horseLeg', 'A horse cannot jump over a blocked leg.', () => {
    const b = makeBoard([['bg',4,0], ['rg',5,9], ['rh',4,4], ['rs',4,3]]);
    const targets = legalMoves(b, 'r', indexAt(4, 4)).map(m => m.to);
    return !targets.includes(indexAt(5, 2)) && targets.includes(indexAt(6, 3));
  });
  check('cannonScreen', 'Captures require exactly one screen.', () => {
    const b = makeBoard([['bg',3,0], ['rg',5,9], ['rc',4,6], ['rs',4,4], ['ba',4,1]]);
    const reaches = () => legalMoves(b, 'r', indexAt(4, 6)).some(m => m.to === indexAt(4, 1));
    const one = reaches();
    b[indexAt(4, 4)] = null;
    const zero = !reaches();
    b[indexAt(4, 4)] = 'rs';
    b[indexAt(4, 3)] = 'rs';
    return one && zero && !reaches();
  });
  check('facingGenerals', 'A red move cannot expose the two generals to each other.', () => {
    const b = makeBoard([['bg',4,0], ['rg',4,9], ['rh',4,4]]);
    return !inCheck(b, 'r') && legalMoves(b, 'r', indexAt(4, 4)).length === 0;
  });
  check('stageDepths', 'All ten starts are legal and the advertised mate length is exact.', () =>
    LEVELS.every(level => {
      const b = makeBoard(level.pieces);
      return b.filter(Boolean).length === level.pieces.length && !inCheck(b, 'r') && !inCheck(b, 'b') &&
        createSolver().distance(b, 'r', level.mate) === level.mate;
    }));
  check('mateAndScoring', 'Tap, highlight and move produce a scored checkmate.', () => {
    const probe = new Game(LEVELS, SETTINGS);
    probe.action('start');
    const m = probe.solver.bestMove(probe.board, 'r', probe.remaining);
    probe.tap(m.from);
    if (!probe.targets.includes(m.to)) return false;
    probe.tap(m.to);
    probe.update(1);
    return probe.phase === 'win' && probe.score > 0 && probe.moves === 1;
  });
  check('blackReply', 'Black chooses a legal defense and Red still has a forcing continuation.', () => {
    const probe = new Game(LEVELS, SETTINGS);
    probe.action('start', { level: 4 });
    const m = probe.solver.bestMove(probe.board, 'r', probe.remaining);
    probe.tryMove(m.from, m.to);
    const replies = legalMoves(probe.board, 'b');
    probe.update(1);
    return probe.side === 'r' && replies.some(reply =>
      reply.from === probe.lastMove.from && reply.to === probe.lastMove.to) &&
      probe.solver.forcesMate(probe.board, 'r', probe.remaining);
  });
  check('retryAndClock', 'Pausing freezes simulation and a failed line can be restarted cleanly.', () => {
    const probe = new Game(LEVELS, SETTINGS);
    probe.action('start');
    const wrong = legalMoves(probe.board, 'r').find(m => !inCheck(applyMove(probe.board, m), 'b'));
    probe.tryMove(wrong.from, wrong.to);
    probe.action('pause');
    probe.update(1);
    if (probe.tick !== 0 || probe.phase !== 'paused') return false;
    probe.action('resume');
    probe.update(1);
    if (probe.phase !== 'loss' || probe.tick !== 1) return false;
    probe.action('restart');
    return probe.phase === 'playing' && probe.moves === 0 && probe.score === 0 && probe.outcome === null;
  });
  return checks;
}

function bind(id, fn) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    fn();
  });
}

setStageLabels();
stage.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stage.value) }));
bind('play', () => dispatch('start'));
bind('hint', () => dispatch('hint'));
bind('restart', () => dispatch('restart'));
bind('pause', () => dispatch('pause'));
bind('sound', () => {
  const enabled = audio.toggle();
  byId('sound').setAttribute('aria-pressed', String(enabled));
  setText('sound-label', enabled ? 'Sound on' : 'Sound off');
});
bind('result-primary', () => dispatch(resultAction));
bind('result-menu', () => dispatch('menu'));

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  const at = renderer.intersection(event.clientX, event.clientY);
  if (at === null) return;
  event.preventDefault();
  audio.unlock();
  cursor = null;
  if (game.tap(at)) dirty = true;
});

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const delta = arrows[event.key];
  if (delta) {
    event.preventDefault();
    const [dx, dy] = delta;
    const start = cursor ?? game.selected ?? game.board.findIndex(p => p?.[0] === 'r');
    cursor = indexAt(Math.max(0, Math.min(8, fileAt(start) + dx)),
      Math.max(0, Math.min(9, rankAt(start) + dy)));
  } else if (event.key === 'Enter' || event.key === ' ') {
    if (cursor === null) return;
    event.preventDefault();
    audio.unlock();
    if (game.tap(cursor)) dirty = true;
  }
});
canvas.addEventListener('blur', () => { cursor = null; });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    dispatch(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
motion.addEventListener('change', () => {
  renderer.reducedMotion = motion.matches;
  renderer.clearEffects();
});
new ResizeObserver(layout).observe(area);
window.addEventListener('resize', layout);
refresh();

let previous = null;
function frame(now) {
  const dt = previous === null ? 0 : Math.min(SETTINGS.maxDelta, Math.max(0, (now - previous) / 1000));
  previous = now;
  const before = game.phase;
  if (before === 'playing') game.update(dt);
  for (const event of game.drain()) {
    if (event.type === 'win') saveProgress();
    renderer.receive(event);
    audio.play(event);
    dirty = true;
  }
  if (dirty || before !== game.phase) refresh();
  renderer.draw(game, dt, cursor);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('xiangqi-endgame-pro');
