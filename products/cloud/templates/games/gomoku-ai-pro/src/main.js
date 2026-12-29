import { bootstrapGameSdk } from './sdk.js';
import { AI, HUMAN, MAX_STEP, SIZE, STAGES } from './config.js';
import { chooseMove, Game, winningLine } from './game.js';
import { Renderer } from './renderer.js';
import { TableAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('scene');
const slot = byId('board');
const stageSelect = byId('stage');
const overlay = byId('overlay');
const overlayMain = byId('overlay-main');
const overlayAlt = byId('overlay-alt');
const pauseButton = byId('pause');
const soundButton = byId('sound');
const playButton = byId('play');
const renderer = new Renderer(canvas, slot);
const audio = new TableAudio();
let overlayWait = 0;
let cursor = { x: 7, y: 7 };

const game = new Game((event) => {
  if (event.type === 'reset') {
    renderer.reset();
    overlayWait = 0;
    cursor = { x: 7, y: 7 };
    return;
  }
  renderer.impact(event);
  audio.sound(event.side === AI ? 'light' : 'dark');
  if (event.phase === 'victory' || event.phase === 'gameover') {
    overlayWait = 0.95;
    audio.sound(event.draw ? 'draw' : event.phase === 'victory' ? 'win' : 'loss');
  } else if (event.combo) audio.sound('combo');
});

function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const board = new Uint8Array(SIZE * SIZE);
  const fullAxes = [[1, 0], [0, 1], [1, 1], [1, -1]].every(([dx, dy]) => {
    board.fill(0);
    for (let i = 0; i < 5; i++) board[(7 + dy * i) * SIZE + 7 + dx * i] = HUMAN;
    return winningLine(board, 7, 7, HUMAN).length === 5;
  });

  board.fill(0);
  for (let x = 4; x < 8; x++) board[7 * SIZE + x] = HUMAN;
  board[7 * SIZE + 3] = AI;
  const block = chooseMove(board, STAGES[0]);
  for (let x = 4; x < 8; x++) board[8 * SIZE + x] = AI;
  const beforeSearch = board.slice();
  const finish = chooseMove(board, STAGES.at(-1));
  const tactics = block?.x === 8 && block.y === 7 && finish?.y === 8 &&
    [3, 8].includes(finish.x) && board.every((cell, i) => cell === beforeSearch[i]);

  const turns = new Game();
  const ready = turns.getState().phase === 'ready';
  turns.start();
  const legal = turns.play(0, 0) && !turns.play(1, 0) && turns.getStats().score === 25;
  turns.update(1);
  const turnRules = ready && legal && turns.turn === HUMAN && turns.board.includes(AI) &&
    !turns.play(0, 0) && !turns.play(-1, 0) && !turns.play(0.2, 0);
  const tick = turns.getStats().tick;
  const paused = turns.pause() && !turns.play(2, 0);
  turns.update(1);
  const frozen = turns.getStats().tick === tick && turns.getStats().tick === tick;
  turns.resume();
  turns.update(0);
  const clock = paused && frozen && turns.getStats().tick === tick + 1;

  const progression = new Game();
  progression.start();
  for (let x = 0; x < 4; x++) progression.board[7 * SIZE + x] = HUMAN;
  const wins = progression.play(4, 7) && progression.getState().result === 'win' &&
    progression.getStats().score === 650 && progression.getStats().combos === 1 &&
    progression.getState().players['player-1'].z === 7;
  const advances = progression.next() && progression.getStats().level === 2 &&
    progression.getStats().score === 0 && progression.board[7 * SIZE + 7] === HUMAN;

  const terminal = new Game();
  terminal.start();
  terminal.turn = AI;
  for (let x = 0; x < 4; x++) terminal.board[7 * SIZE + x] = AI;
  const loses = terminal.place(4, 7, AI) && terminal.getState().result === 'loss' && !terminal.next();
  terminal.start();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) terminal.board[y * SIZE + x] = (x + 2 * y) % 4 < 2 ? HUMAN : AI;
  }
  terminal.board[0] = 0;
  const ties = terminal.play(0, 0) && terminal.draw && terminal.getState().result === null;

  const openings = STAGES.every((stage, i) => {
    const preview = new Game();
    const distinct = new Set(stage.opening.map(([x, y]) => y * SIZE + x));
    return preview.select(i) && distinct.size === stage.opening.length &&
      stage.opening.filter(([, , side]) => side === HUMAN).length * 2 === stage.opening.length &&
      stage.opening.every(([x, y, side]) => x >= 0 && x < SIZE && y >= 0 && y < SIZE &&
        preview.board[y * SIZE + x] === side && !winningLine(preview.board, x, y, side).length);
  });

  return {
    winningAxes: check(fullAxes, 'Five stones count along both diagonals, rows and columns.'),
    aiTactics: check(tactics, 'AI blocks an imminent loss, takes a win first, and leaves search inputs untouched.'),
    legalTurns: check(turnRules, 'Only one move per turn, on a free whole-number intersection.'),
    simulationClock: check(clock, 'Reads preserve tick and paused frames leave it unchanged.'),
    scoringAndProgression: check(wins && advances, 'A combo and a win award points, and the next stage resets the score.'),
    terminalOutcomes: check(loses && ties, 'An AI five ends in loss and a full board without a five is a draw.'),
    stageOpenings: check(openings, 'All ten stages begin with unique, balanced stones and no completed five.'),
  };
}

function sendAction(action) {
  const { type, x, y, z, level } = typeof action === 'string' ? { type: action } : (action ?? {});
  let changed;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      game.start();
      audio.sound('start');
      changed = true;
      break;
    case 'restart':
      game.start();
      audio.sound('start');
      changed = true;
      break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'next_level': changed = game.next(); break;
    case 'select_stage': changed = game.select(level - 1); break;
    case 'place':
    case 'tap': changed = game.play(x, y ?? z); break;
    case 'title':
      game.title();
      changed = true;
      break;
    default: return false;
  }
  if (changed) refresh();
  return changed;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

for (const [i, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = i + 1;
  option.textContent = `${String(i + 1).padStart(2, '0')} · ${stage.name}`;
  stageSelect.append(option);
}

function refresh() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const wasHidden = overlay.hidden;
  byId('intro').hidden = !title;
  byId('launcher').hidden = !title;
  byId('match').hidden = title;
  byId('match-note').hidden = title;
  pauseButton.hidden = !playing;
  canvas.tabIndex = playing ? 0 : -1;
  canvas.style.pointerEvents = playing ? '' : 'none';
  stageSelect.value = game.level + 1;
  byId('rank').textContent = game.stage.rank;
  byId('match-stage').textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} · ${game.stage.rank.toUpperCase()}`;
  byId('match-name').textContent = game.stage.name;
  byId('score').textContent = game.score.toLocaleString('en-US');
  byId('hint').textContent = game.stage.hint;
  const won = game.phase === 'victory';
  const status = paused ? 'Paused' : playing ? (game.turn === HUMAN ? 'Your turn' : 'AI is thinking…') :
    won ? 'You connected five' : game.draw ? 'Draw' : 'AI connected five';
  if (byId('status').textContent !== status) byId('status').textContent = status;

  overlay.hidden = title || playing || overlayWait > 0;
  if (!overlay.hidden) {
    const next = won && game.level + 1 < STAGES.length;
    byId('overlay-tag').textContent = paused ? 'BETWEEN MOVES' : `STAGE ${game.level + 1} · ${game.score.toLocaleString('en-US')} PTS`;
    byId('overlay-title').textContent = paused ? 'Paused' : won ? 'Five in a row.' : game.draw ? 'Draw.' : 'AI takes the board.';
    byId('overlay-copy').textContent = paused ? 'Your board is right here.' : won && !next ? 'You cleared the final stage.' :
      won ? 'Stage cleared.' : game.draw ? 'Every intersection is filled.' : 'One more game?';
    overlayMain.textContent = paused ? 'Resume' : next ? 'Next stage' : 'Play again';
    overlayMain.dataset.action = paused ? 'resume' : next ? 'next_level' : 'restart';
    overlayAlt.hidden = !next;
    if (wasHidden && document.activeElement === canvas) overlayMain.focus();
  }
  renderer.layout();
}

function activate(action, focus = canvas) {
  const opening = audio.unlock();
  if (!sendAction(action)) return;
  focus.focus({ preventScroll: true });
  if (opening && (action === 'start' || action === 'restart')) opening.then(() => {
    if (game.phase === 'playing') audio.sound('start');
  });
}

stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageSelect.value) }));
playButton.addEventListener('click', () => activate('start'));
pauseButton.addEventListener('click', () => activate('pause', overlayMain));
overlayMain.addEventListener('click', () => activate(overlayMain.dataset.action));
overlayAlt.addEventListener('click', () => activate('restart'));
byId('stages').addEventListener('click', () => activate('title', playButton));
soundButton.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  soundButton.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  soundButton.setAttribute('aria-pressed', String(audio.enabled));
  audio.unlock();
});

canvas.addEventListener('pointerup', (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  const point = renderer.hit(event.clientX, event.clientY);
  if (point) activate({ type: 'place', ...point });
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') renderer.hover = renderer.hit(event.clientX, event.clientY);
});
canvas.addEventListener('pointerleave', () => { renderer.hover = null; });
canvas.addEventListener('blur', () => { renderer.hover = null; });
canvas.addEventListener('keydown', (event) => {
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!delta && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  if (delta) {
    cursor = {
      x: Math.max(0, Math.min(SIZE - 1, cursor.x + delta[0])),
      y: Math.max(0, Math.min(SIZE - 1, cursor.y + delta[1])),
    };
    renderer.hover = cursor;
  } else activate({ type: 'place', ...cursor });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (game.phase === 'playing') activate('pause', overlayMain);
  else if (game.phase === 'paused') activate('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(() => renderer.layout()).observe(byId('app'));
refresh();

let last = performance.now();
function frame(now) {
  const dt = Math.min(MAX_STEP, Math.max(0, (now - last) / 1000));
  last = now;
  const previous = game.last;
  const delayed = overlayWait > 0;
  overlayWait = Math.max(0, overlayWait - dt);
  game.update(dt);
  if (previous !== game.last || (delayed && overlayWait === 0)) refresh();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('gomoku-ai-pro');
