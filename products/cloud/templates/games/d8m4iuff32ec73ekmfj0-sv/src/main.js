import { bootstrapGameSdk } from './sdk.js';
import { DIFFICULTIES, PIECE_NAMES, STAGES, TIMING } from './config.js';
import {
  ChessGame, applyMove, colorOf, forcedMate, inCheck, legalMoves, opponentMove, parseSquare, readFen, squareName
} from './game.js';
import { BoardRenderer } from './renderer.js';
import { ChessAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const game = new ChessGame();
const audio = new ChessAudio();
const renderer = new BoardRenderer(canvas);
const modes = [...document.querySelectorAll('[data-mode]')];
const option = byId('option');
const modal = byId('overlay');
const modalMain = byId('dialog-main');
const modalMenu = byId('dialog-menu');
const promotion = byId('promotion');
const match = byId('match');
let worker;
let revision = 0;
let reply = null;
let dialog = '';
let pointer = null;
let selfSquare = -1;

function buildWorker() {
  try {
    worker = new Worker(new URL('./opponent.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      if (data.id === revision) reply = data.move;
    });
    worker.addEventListener('error', event => {
      event.preventDefault();
      worker?.terminate();
      worker = null;
      if (game.thinking) game.thinking = false;
    });
  } catch {
    worker = null;
  }
}
buildWorker();

const focusBoard = () => canvas.focus({ preventScroll: true });
const capturedBy = side => game.captured
  .filter(piece => colorOf(piece) !== side)
  .map(piece => piece.toUpperCase())
  .join(' ');

function syncSetup(rebuild = false) {
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
  const stage = game.mode === 'stage';
  byId('option-row').hidden = game.mode === 'local';
  byId('option-label').textContent = stage ? 'Stage' : 'Difficulty';
  if (rebuild) {
    const choices = stage ? STAGES : DIFFICULTIES;
    option.replaceChildren(...choices.map((item, index) => new Option(
      stage ? String(index + 1).padStart(2, '0') + ' · ' + item.name : item.name, index
    )));
  }
  option.value = String(stage ? game.level : game.difficulty);
  byId('setup-note').textContent = stage ? 'Find checkmate in ' + STAGES[game.level].moves +
    (STAGES[game.level].moves === 1 ? ' move.' : ' moves.') :
    game.mode === 'ai' ? 'Play Ivory against the computer.' : 'Take turns on this device.';
}

function showDialog(kind) {
  const changed = dialog !== kind;
  dialog = kind;
  modal.hidden = !kind;
  match.inert = Boolean(kind);
  canvas.tabIndex = game.phase === 'playing' && !kind ? 0 : -1;
  if (!kind) {
    if (changed && game.phase === 'playing') focusBoard();
    return;
  }
  const promoting = kind === 'promotion';
  promotion.hidden = !promoting;
  modalMain.hidden = promoting;
  modalMenu.hidden = promoting;
  const level = STAGES[game.level];
  const next = game.mode === 'stage' && game.result === 'win' && game.level < STAGES.length - 1;
  const copy = {
    promotion: ['Pawn promotion', 'Choose a piece', 'Your pawn reached the final rank.', ''],
    pause: ['Game paused', 'Take a moment', 'Your board is ready when you are.', 'Resume'],
    win: [game.mode === 'stage' ? 'Stage cleared' : 'Match complete', game.mode === 'stage' ? level.name : 'Checkmate',
      game.reason + ' ' + game.score + ' points.', next ? 'Next stage' : 'Play again'],
    loss: ['Stage or match ended', game.mode === 'stage' ? 'Try again' : 'Checkmate',
      game.reason + (game.mode === 'stage' ? ' ' + level.hint : ''), 'Restart'],
    draw: ['Match complete', 'Draw', game.reason, 'Play again']
  }[kind];
  byId('dialog-tag').textContent = copy[0];
  byId('dialog-title').textContent = copy[1];
  byId('dialog-copy').textContent = copy[2];
  modalMain.textContent = copy[3];
  if (changed) (promoting ? promotion.querySelector('button') : modalMain).focus({ preventScroll: true });
}

function syncMatch() {
  const stage = game.mode === 'stage';
  const ai = game.mode === 'ai';
  const ivory = game.position.turn === 'w';
  const level = STAGES[game.level];
  const remaining = level.moves - game.whiteMoves;
  byId('match-mode').textContent = stage ? 'Challenge ' + (game.level + 1) + ' / ' + STAGES.length : ai ? 'Versus AI' : 'Local match';
  byId('match-name').textContent = stage ? level.name : ai ? DIFFICULTIES[game.difficulty].name : 'Two players';
  byId('objective').textContent = stage ? 'Mate in ' + remaining + (remaining === 1 ? ' move' : ' moves') :
    'Select a piece to see its legal moves.';
  byId('jade-name').textContent = game.mode === 'local' ? 'Jade' : 'Jade · AI';
  byId('ivory-captures').textContent = capturedBy('w');
  byId('jade-captures').textContent = capturedBy('b');
  const active = game.phase === 'playing';
  byId('ivory-turn').textContent = active && ivory ? 'To move' : '';
  byId('jade-turn').textContent = active && !ivory ? (game.botTurn ? 'Thinking' : 'To move') : '';
  const side = ivory ? 'Ivory' : 'Jade';
  const status = game.reason || (game.check ? side + ' is in check.' :
    game.selected >= 0 ? (game.available.length ? 'Choose a destination.' : 'That piece has no legal moves.') :
    game.botTurn ? 'Jade is thinking…' : side + ' to move.');
  if (byId('status').textContent !== status) byId('status').textContent = status;
  byId('score').textContent = game.score + ' pts';
  const history = [];
  for (let index = Math.max(0, game.history.length - 6); index < game.history.length; index++) {
    history.push((index % 2 === 0 ? Math.floor(index / 2) + 1 + '.' : '') + game.history[index]);
  }
  byId('history').textContent = history.join('  ') || 'No moves yet';
  const selected = game.position.board[game.selected];
  canvas.setAttribute('aria-label', selected ? PIECE_NAMES[selected.toLowerCase()] + ' on ' + squareName(game.selected) +
    '. Legal destinations: ' + ([...new Set(game.available.map(move => squareName(move.to)))].join(', ') || 'none') :
    'Chessboard. ' + status + ' Use arrow keys and Enter to move.');
  const resultDialog = game.phase === 'win' || game.phase === 'loss' ? game.phase : game.reason ? 'draw' : '';
  showDialog(resultDialog || (game.phase === 'paused' ? 'pause' : game.promotion ? 'promotion' : ''));
}

function sync() {
  const ready = game.phase === 'ready';
  byId('title').hidden = !ready;
  match.hidden = ready;
  if (ready) showDialog('');
  else syncMatch();
}

function start(phase = 'playing') {
  revision++;
  reply = null;
  pointer = null;
  selfSquare = -1;
  // Discard a long-running search when its position is abandoned.
  if (game.thinking && worker) {
    worker.terminate();
    buildWorker();
  }
  game.setup(phase);
  syncSetup(true);
  if (phase === 'playing') {
    audio.play({ type: 'start' });
    focusBoard();
  } else byId('play').focus({ preventScroll: true });
}

function action(input) {
  const data = typeof input === 'string' ? { type: input } : input;
  if (!data || typeof data !== 'object') return false;
  const type = data.type ?? data.action;
  let accepted = true;
  switch (type) {
    case 'start':
    case 'restart': {
      if (modes.some(button => button.dataset.mode === data.mode)) game.mode = data.mode;
      if (Number.isInteger(data.level)) game.level = Math.max(0, Math.min(STAGES.length - 1, data.level - 1));
      if (Number.isInteger(data.difficulty)) game.difficulty = Math.max(0, Math.min(DIFFICULTIES.length - 1, data.difficulty - 1));
      start();
      break;
    }
    case 'menu': start('ready'); break;
    case 'pause':
      if (game.phase !== 'playing' || game.promotion) return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused' || game.reason) return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.mode !== 'stage' || game.level >= STAGES.length - 1) return false;
      game.level++;
      start();
      break;
    case 'select':
    case 'tap':
      accepted = game.pick(parseSquare(data.square));
      break;
    case 'move':
      accepted = game.play(parseSquare(data.from), parseSquare(data.to), data.promotion);
      break;
    case 'promote':
      accepted = game.promote(data.piece);
      break;
    default: return false;
  }
  if (accepted) {
    drainEvents();
    sync();
    if (type === 'start' || type === 'restart' || type === 'next_level') focusBoard();
  }
  return accepted;
}

function drainEvents() {
  for (const event of game.events.splice(0)) {
    if (event.type === 'think') {
      if (worker) worker.postMessage({ ...event, id: revision });
      else reply = opponentMove(event);
      continue;
    }
    if (event.type === 'move' && (game.mode === 'local' || colorOf(event.move.piece) === 'w')) selfSquare = event.move.to;
    renderer.event(event);
    audio.play(event);
  }
}

function runSelfTests() {
  const checks = [
    ['Opening move tree', () => {
      const moves = legalMoves(readFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
      const startPosition = new ChessGame();
      startPosition.mode = 'local';
      startPosition.setup();
      const replies = moves.reduce((sum, move) => sum + legalMoves(applyMove(startPosition.position, move)).length, 0);
      return moves.length === 20 && replies === 400;
    }, '20 legal opening moves and 400 two-ply positions.'],
    ['Castling and king safety', () => {
      const open = readFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
      const blocked = readFen('r3kr1r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
      const castle = legalMoves(open).find(move => move.to === 62 && move.rookTo === 61);
      return castle && applyMove(open, castle).board[61] === 'R' &&
        legalMoves(blocked).filter(move => move.rookFrom !== undefined).length === 1;
    }, 'Clear castling works and crossing an attacked square is blocked.'],
    ['En passant and pins', () => {
      const open = readFen('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
      const pinned = readFen('k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
      const capture = legalMoves(open).find(move => move.epCapture !== undefined);
      return capture && !applyMove(open, capture).board[parseSquare('d5')] &&
        !legalMoves(pinned).some(move => move.epCapture !== undefined);
    }, 'En passant removes the correct pawn and respects discovered check.'],
    ['Promotion choices', () => {
      const position = readFen('7k/P7/8/8/8/8/8/7K w - - 0 1');
      const choices = legalMoves(position).filter(move => move.promotion);
      return choices.map(move => applyMove(position, move).board[0]).join('') === 'QRBN';
    }, 'Queen, rook, bishop and knight promotions are all legal.'],
    ['Checkmate and stalemate', () => {
      const mate = readFen('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
      const draw = readFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
      return !legalMoves(mate).length && inCheck(mate) && !legalMoves(draw).length && !inCheck(draw);
    }, 'The engine distinguishes the two terminal positions.'],
    ['Challenge ladder', () => STAGES.every(level => {
      const position = readFen(level.fen);
      return !inCheck(position, 'b') && forcedMate(position, level.moves * 2 - 1) &&
        !forcedMate(position, level.moves * 2 - 3 < 0 ? 0 : level.moves * 2 - 3);
    }), 'All ten positions have a forced mate at their listed move limit.'],
    ['Simulation clock and AI reply', () => {
      const sample = new ChessGame();
      sample.mode = 'ai';
      sample.setup();
      sample.play(parseSquare('e2'), parseSquare('e4'));
      sample.update(.5);
      const thinking = sample.events.find(event => event.type === 'think');
      const moved = thinking && sample.acceptReply(opponentMove(thinking));
      sample.phase = 'paused';
      sample.update(.05);
      return moved && sample.tick === 1 && sample.history.length === 2 && sample.position.turn === 'w';
    }, 'AI makes a legal reply and paused simulation leaves tick unchanged.']
  ];
  return Object.fromEntries(checks.map(([name, verify, detail]) => {
    try {
      const pass = Boolean(verify());
      return [name, { pass, detail: pass ? detail : 'Unexpected result. ' + detail }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: selfSquare < 0 ? 0 : selfSquare % 8, z: selfSquare < 0 ? 0 : selfSquare >> 3 } },
      phase: game.phase, result: game.result
    };
  },
  getStats: () => ({
    tick: game.tick, score: game.score, level: game.level + 1, difficulty: game.difficulty + 1,
    moves: game.history.length, captures: game.captured.length, combo: game.combo, seconds: Math.floor(game.elapsed)
  }),
  sendAction: action,
  runSelfTests
};

for (const button of modes) button.addEventListener('click', () => {
  audio.unlock();
  game.mode = button.dataset.mode;
  syncSetup(true);
});
option.addEventListener('change', () => {
  if (game.mode === 'stage') game.level = Number(option.value);
  else if (game.mode === 'ai') game.difficulty = Number(option.value);
  syncSetup();
});
byId('play').addEventListener('click', () => {
  audio.unlock();
  action('start');
});
byId('pause').addEventListener('click', () => action('pause'));
byId('menu').addEventListener('click', () => action('menu'));
byId('sound').addEventListener('click', event => {
  audio.toggle();
  event.currentTarget.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  event.currentTarget.setAttribute('aria-pressed', String(audio.enabled));
});
modalMain.addEventListener('click', () => {
  if (dialog === 'pause') action('resume');
  else if (dialog === 'win' && game.mode === 'stage' && game.level < STAGES.length - 1) action('next_level');
  else action('restart');
});
modalMenu.addEventListener('click', () => action('menu'));
promotion.addEventListener('click', event => {
  if (event.target.dataset.piece) action({ type: 'promote', piece: event.target.dataset.piece });
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing' || game.botTurn || game.promotion) return;
  const from = renderer.hit(event.clientX, event.clientY);
  if (from < 0) return;
  audio.unlock();
  renderer.keyboard = -1;
  pointer = { id: event.pointerId, from };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { from } = pointer;
  pointer = null;
  const to = renderer.hit(event.clientX, event.clientY);
  if (to < 0) return;
  if (from !== to) {
    if (!action({ type: 'move', from, to })) action({ type: 'select', square: to });
  } else action({ type: 'select', square: to });
});
canvas.addEventListener('lostpointercapture', () => { pointer = null; });
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (step) {
    event.preventDefault();
    const square = renderer.keyboard < 0 ? (game.selected >= 0 ? game.selected : 60) : renderer.keyboard;
    const x = Math.max(0, Math.min(7, square % 8 + step[0]));
    const y = Math.max(0, Math.min(7, (square >> 3) + step[1]));
    renderer.keyboard = y * 8 + x;
    const piece = game.position.board[renderer.keyboard];
    canvas.setAttribute('aria-label', squareName(renderer.keyboard) + (piece ? ' ' + PIECE_NAMES[piece.toLowerCase()] : ' empty'));
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (renderer.keyboard < 0) renderer.keyboard = 60;
    action({ type: 'select', square: renderer.keyboard });
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing' && !game.promotion) action('pause');
    else if (dialog === 'pause') action('resume');
  }
  if (event.key !== 'Tab' || !dialog) return;
  const buttons = [...modal.querySelectorAll('button')].filter(button => button.getClientRects().length);
  if (event.shiftKey && document.activeElement === buttons[0]) {
    event.preventDefault();
    buttons.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
    event.preventDefault();
    buttons[0].focus();
  }
});

syncSetup(true);
sync();
addEventListener('resize', () => renderer.resize());
let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(TIMING.maxFrame, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  game.update(dt);
  if (reply && game.phase === 'playing') {
    game.acceptReply(reply);
    reply = null;
    sync();
  }
  drainEvents();
  renderer.frame(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('d8m4iuff32ec73ekmfj0-sv');
