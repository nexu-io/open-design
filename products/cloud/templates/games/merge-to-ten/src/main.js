import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTES, RULES } from './config.js';
import { MergeGame } from './game.js';
import { Renderer } from './renderer.js';
import { CandyAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const shell = byId('shell');
const veil = byId('veil');
const dialogAction = byId('dialog-action');
const game = new MergeGame();
const audio = new CandyAudio();
const playerId = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const hint = 'Tap two or more matching neighbors.';
let renderer;
let resultAt = null;
let hover = -1;
let focus = -1;
let returnFocus = null;

function getState() {
  const phase = phases[game.phase];
  const cell = game.lastCell ?? 0;
  return {
    selfId: playerId,
    players: { [playerId]: { connected: true, x: cell % game.size, z: Math.floor(cell / game.size) } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, moves: game.turns,
    movesLeft: game.movesLeft, goal: game.stage.goal, bestTile: game.best,
    combo: game.combo, elapsed: game.elapsed, nextTile: game.next,
  };
}

function sendAction(action, details) {
  const command = typeof action === 'string' ? action : action?.type ?? action?.action ?? action?.name;
  const data = typeof action === 'string' ? details : action;
  if (command === 'start' && game.phase === 'title') {
    const level = data?.level === undefined ? game.level : data.level - 1;
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    start(level);
  } else if (command === 'restart') {
    start(game.level);
  } else if (command === 'pause' && game.phase === 'playing') {
    game.phase = 'paused';
    returnFocus = document.activeElement;
    sync();
  } else if (command === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
    sync();
    (returnFocus === byId('pause') ? returnFocus : canvas).focus({ preventScroll: true });
    returnFocus = null;
  } else if (command === 'next_level' && game.level < LEVELS.length - 1) {
    if (game.phase === 'title') pick(game.level + 1);
    else start(game.level + 1);
  } else if (command === 'tap' || command === 'merge' || command === 'click' || command === 'primary') {
    return playCell(actionCell(data));
  } else {
    return false;
  }
  return true;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

function actionCell(data) {
  if (Number.isInteger(data)) return data;
  if (Number.isInteger(data?.index)) return data.index;
  const row = data?.row ?? data?.z ?? data?.y;
  const col = data?.col ?? data?.x;
  if (data && (row !== undefined || col !== undefined)) {
    if (![row, col].every(value => Number.isInteger(value) && value >= 0 && value < game.size)) return -1;
    return row * game.size + col;
  }
  if (focus >= 0) return focus;
  return game.board.findIndex((tile, index) => tile && game.cluster(index).length > 1);
}

function pick(level) {
  if (!LEVELS[level]) return;
  game.load(level);
  resultAt = null;
  renderer.clear();
  sync();
  if (level === 0 && document.activeElement === byId('previous')) byId('forward').focus();
  if (level === LEVELS.length - 1 && document.activeElement === byId('forward')) byId('previous').focus();
}

function start(level) {
  audio.unlock();
  audio.play('start');
  game.load(level, 'playing');
  resultAt = null;
  hover = focus = -1;
  returnFocus = null;
  renderer.clear();
  sync();
  canvas.focus({ preventScroll: true });
}

function showStages() {
  pick(game.level);
  returnFocus = null;
  byId('play').focus();
}

function playCell(index) {
  if (game.phase !== 'playing' || index < 0 || index >= game.board.length) return false;
  audio.unlock();
  const event = game.merge(index);
  if (!event) {
    if (game.board[index]) {
      renderer.miss = { index, start: renderer.clock };
      audio.play('miss');
      announce('Choose a tile with a matching neighbor.');
    }
    return false;
  }
  renderer.merge(event);
  audio.play('merge', event.fused.value, event.combo);
  if (focus >= 0) focus = event.destination;
  announce(`Made a ${event.fused.value}. Plus ${event.points} points. ${game.movesLeft} moves left.`);
  if (game.phase !== 'playing') resultAt = renderer.clock + .66;
  sync();
  return true;
}

function announce(message) {
  byId('announcement').textContent = message;
}

function sync() {
  const title = game.phase === 'title';
  shell.dataset.phase = game.phase;
  byId('masthead-label').textContent = title ? 'Puzzle game' : 'Merge to Ten';
  byId('hero').hidden = byId('title-panel').hidden = !title;
  byId('hud').hidden = byId('tray').hidden = title;
  const firstMoveHint = game.next ? 'Merge matching neighbors to drop the incoming tile.' : hint;
  byId('hint').textContent = title ? hint : game.turns === 0 ? firstMoveHint : `Highest tile · ${game.best}`;
  const stageLabel = `Stage ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  byId('pick-number').textContent = byId('stage-number').textContent = stageLabel;
  byId('pick-name').textContent = byId('stage-name').textContent = game.stage.name;
  byId('previous').disabled = game.level === 0;
  byId('forward').disabled = game.level === LEVELS.length - 1;
  byId('score').textContent = game.score.toLocaleString('en');
  byId('moves').textContent = game.movesLeft;
  byId('target').textContent = game.stage.goal;
  byId('incoming').textContent = game.next || '—';
  byId('incoming').style.setProperty('--feed-color', PALETTES[game.next]?.[1] ?? '#6a345413');
  byId('sound').setAttribute('aria-pressed', String(audio.muted));
  byId('sound').textContent = audio.muted ? 'Sound off' : 'Sound on';

  const show = game.phase === 'paused' || (resultAt === null && !title && game.phase !== 'playing');
  const wasHidden = veil.hidden;
  veil.hidden = !show;
  shell.inert = show;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  if (show) {
    const paused = game.phase === 'paused';
    const won = game.phase === 'victory';
    const last = game.level === LEVELS.length - 1;
    byId('dialog-kicker').textContent = game.stage.name;
    byId('dialog-title').textContent = paused ? 'Taking a break?' : won ? (last ? 'The Grand Ten!' : 'Stage clear!') : 'Out of moves';
    byId('dialog-detail').textContent = paused ? 'Pick up right where you left off.'
      : won ? `You made a ${game.stage.goal} and scored ${game.score.toLocaleString('en')} points.`
      : game.movesLeft === 0 ? 'You used all your turns. Try a different first match.'
      : 'No matching neighbors remain. Try a different match.';
    dialogAction.textContent = paused ? 'Resume' : won ? (last ? 'Stage select' : 'Next stage') : 'Try again';
    byId('dialog-retry').hidden = !paused && !won;
    byId('dialog-stages').hidden = won && last;
    if (wasHidden) dialogAction.focus();
  }
  renderer.resize();
}

function runSelfTests() {
  const fixture = (rows, options = {}) => {
    const testGame = new MergeGame(0, [{ rows, moves: 5, goal: 10, feed: '', ...options }]);
    testGame.phase = 'playing';
    return testGame;
  };
  const checks = [
    ['Orthogonal clusters', 'A match crosses corners only via matching horizontal or vertical neighbors.', () => {
      const test = fixture(['12.', '211', '..1']);
      return test.cluster(0).length === 1 && test.cluster(4).length === 3 && test.merge(0) === null;
    }],
    ['Fusion and gravity', 'The tapped tile gains one and falls into the lowest free pocket.', () => {
      const test = fixture(['...','11.','...']);
      const event = test.merge(4);
      return event?.destination === 7 && test.board[7]?.value === 2 && test.board.filter(Boolean).length === 1;
    }],
    ['Deterministic feed', 'A move drops the next authored digit into the merge column.', () => {
      const test = fixture(['...','...','11.'], { feed: '34' });
      test.merge(7);
      return test.board[4]?.value === 3 && test.next === 4 && test.turns === 1;
    }],
    ['Combo points', 'Fast successive matches award an increasing multiplier.', () => {
      const test = fixture(['...', '11.', '22.']);
      test.merge(3);
      test.step(.04);
      const event = test.merge(6);
      return test.combo === 2 && event?.points === 180 && test.score === 220;
    }],
    ['Win and loss', 'The target wins even on the last move. A stalled board loses.', () => {
      const win = fixture(['..', '99'], { moves: 1 });
      const loss = fixture(['..', '11']);
      win.merge(2);
      loss.merge(2);
      return win.phase === 'victory' && loss.phase === 'gameover';
    }],
    ['Simulation clock', 'Only simulation updates while playing advance the tick.', () => {
      const test = fixture(['..', '11']);
      test.step(.02);
      test.phase = 'paused';
      test.step(.02);
      const liveTick = getStats().tick;
      return test.tick === 1 && test.elapsed === .02 && getStats().tick === liveTick;
    }],
    ['Stage data', 'Every stage starts with a legal match and correctly sized authored rows.', () =>
      LEVELS.every((stage, level) => stage.rows.every(row => row.length === stage.rows.length) &&
        new MergeGame(level).hasMove())],
  ];
  return Object.fromEntries(checks.map(([name, detail, check]) => {
    try { return [name, { pass: !!check(), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  }));
}

renderer = new Renderer(canvas, byId('board-space'));
byId('previous').onclick = () => pick(game.level - 1);
byId('forward').onclick = () => pick(game.level + 1);
byId('play').onclick = () => sendAction('start');
byId('pause').onclick = () => sendAction('pause');
byId('sound').onclick = () => {
  audio.mute(!audio.muted);
  sync();
};
byId('dialog-retry').onclick = () => sendAction('restart');
byId('dialog-stages').onclick = showStages;
dialogAction.onclick = () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (game.level === LEVELS.length - 1) showStages();
  else sendAction('next_level');
};

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  const index = renderer.hit(event.clientX, event.clientY, game.size);
  if (index < 0) return;
  event.preventDefault();
  focus = -1;
  playCell(index);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || game.phase !== 'playing') return;
  hover = renderer.hit(event.clientX, event.clientY, game.size);
  canvas.style.cursor = game.board[hover] ? 'pointer' : '';
});
canvas.addEventListener('pointerleave', () => { hover = -1; canvas.style.cursor = ''; });
canvas.addEventListener('blur', () => { focus = -1; });
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (delta) {
    event.preventDefault();
    const size = game.size;
    const current = focus >= 0 ? focus : game.board.findIndex(Boolean);
    const col = Math.max(0, Math.min(size - 1, current % size + delta[0]));
    const row = Math.max(0, Math.min(size - 1, Math.floor(current / size) + delta[1]));
    focus = row * size + col;
    announce(`Row ${row + 1}, column ${col + 1}. ${game.board[focus]?.value ?? 'Empty'}.`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    sendAction('tap');
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  } else if (event.key === 'Tab' && !veil.hidden) {
    const buttons = [...veil.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
});
window.addEventListener('resize', () => renderer.resize());
new ResizeObserver(() => renderer.resize()).observe(byId('board-space'));

let frameTime;
function frame(now) {
  const dt = frameTime === undefined ? 0 : Math.max(0, Math.min(RULES.maxFrameSeconds, (now - frameTime) / 1000));
  frameTime = now;
  game.step(dt);
  renderer.draw(dt, game, focus, hover);
  if (resultAt !== null && renderer.clock >= resultAt) {
    resultAt = null;
    audio.play(game.phase === 'victory' ? 'win' : 'loss');
    sync();
  }
  requestAnimationFrame(frame);
}

sync();
requestAnimationFrame(frame);
bootstrapGameSdk('merge-to-ten');
