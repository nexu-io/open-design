import { bootstrapGameSdk } from './sdk.js';
import { BOARD, LEVELS, RULES, VIEW, number } from './config.js';
import { Puzzle, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { GlassAudio } from './audio.js';

const game = new Puzzle();
const $ = id => document.getElementById(id);
const canvas = $('canvas');
const audio = new GlassAudio();
let renderer;
let pointer = null;
let selection = null;
let keyboardCell = null;

function releaseInput() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = selection = keyboardCell = null;
}

function updateHUD() {
  const { phase, levelIndex, level, placed, total, score, preview } = game;
  const playing = phase === 'playing';
  const title = phase === 'ready';
  $('title-screen').hidden = !title;
  $('hud').hidden = title;
  $('tray').hidden = !playing;
  $('intermission').hidden = title || playing;
  $('stage').value = String(levelIndex + 1);
  $('stage-number').textContent = 'Painting ' + number(levelIndex + 1) + ' / ' + LEVELS.length;
  $('stage-name').textContent = level.name;
  $('score').textContent = score.toLocaleString();
  $('progress').max = total;
  $('progress').value = placed;
  $('piece-count').textContent = placed + ' / ' + total;
  $('preview').setAttribute('aria-pressed', String(preview));
  $('preview').textContent = preview ? 'Hide art' : 'Show art';
  $('preview').hidden = !playing;
  $('pause').hidden = !playing;

  const pages = game.pages;
  const current = pages.indexOf(game.page);
  $('remaining').textContent = (total - placed) + ' left';
  $('page').textContent = (current + 1) + ' / ' + pages.length;
  $('previous').parentElement.hidden = pages.length <= 1;
  $('previous').disabled = current <= 0;
  $('next').disabled = current >= pages.length - 1;

  if (phase === 'paused') {
    $('outcome-label').textContent = 'Paused';
    $('outcome').textContent = level.name;
    $('summary').textContent = placed + ' of ' + total + ' pieces placed';
    $('continue').textContent = 'Resume';
    $('restart').hidden = false;
  } else if (phase === 'win') {
    $('outcome-label').textContent = levelIndex === LEVELS.length - 1 ? 'Final painting restored' : 'Painting restored';
    $('outcome').textContent = level.name;
    $('summary').textContent = score.toLocaleString() + ' points · ' + total + ' pieces';
    $('continue').textContent = levelIndex === LEVELS.length - 1 ? 'Back to gallery' : 'Next painting';
    $('restart').hidden = true;
    $('gallery').hidden = levelIndex === LEVELS.length - 1;
  }
  if (phase !== 'win') $('gallery').hidden = false;
  canvas.tabIndex = playing ? 0 : -1;
  canvas.inert = !playing;
}

function completeDrop(x, y) {
  const event = game.drop(x, y);
  if (!event) return false;
  renderer.feedback(event, game.level.light);
  audio.drop(event, game.levelIndex);
  selection = keyboardCell = null;
  const won = event.type === 'win';
  updateHUD();
  if (won) $('continue').focus();
  $('announcement').textContent = won ? game.level.name + ' restored.' : event.type === 'snap'
    ? game.placed + ' of ' + game.total + ' pieces placed.' : 'Piece returned to the tray.';
  return true;
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action) return false;
  let changed = false;
  switch (action.type) {
    case 'start':
      if (game.phase !== 'ready') return false;
      if (action.level !== undefined && !game.select(action.level - 1)) return false;
      changed = game.start();
      break;
    case 'restart': changed = game.start(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'next_level': changed = game.next(); break;
    case 'gallery': changed = game.gallery(); break;
    case 'select_level': changed = game.select(action.level - 1); break;
    case 'next_tray': changed = game.changePage(1); break;
    case 'previous_tray': changed = game.changePage(-1); break;
    case 'preview':
      if (game.phase !== 'playing') return false;
      game.preview = !game.preview;
      updateHUD();
      return true;
    case 'pick':
    case 'drag_start': {
      const piece = Number.isInteger(action.pieceId) ? game.pieces[action.pieceId]
        : renderer.hit(game.visiblePieces, action.x, action.y);
      if (!piece || !game.pick(piece.id, action.x ?? piece.homeX, action.y ?? piece.homeY)) return false;
      audio.pick();
      return true;
    }
    case 'drag':
    case 'drag_move': return game.move(action.x, action.y);
    case 'drop':
    case 'drag_end': return completeDrop(action.x, action.y);
    case 'cancel':
    case 'drag_cancel':
      if (!game.cancel()) return false;
      releaseInput();
      return true;
    default: return false;
  }
  if (!changed) return false;
  releaseInput();
  if (['start', 'restart', 'gallery', 'next_level', 'select_level'].includes(action.type)) {
    renderer.reset();
  }
  updateHUD();
  return true;
}

window.__omGame = {
  getState() {
    const { phase, cursor } = game;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: cursor.x, z: cursor.y } },
      phase,
      result: phase === 'win' ? 'win' : null,
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

renderer = new Renderer(canvas);

function click(id, action, focus) {
  $(id).addEventListener('click', () => {
    audio.unlock();
    if (sendAction(typeof action === 'function' ? action() : action) && focus) {
      $(typeof focus === 'function' ? focus() : focus).focus();
    }
  });
}

for (const [i, level] of LEVELS.entries()) {
  $('stage').add(new Option(number(i + 1) + ' · ' + level.name + ' · ' + level.cols * level.rows + ' pieces', i + 1));
}
$('stage').addEventListener('change', event => sendAction({ type: 'select_level', level: Number(event.target.value) }));
$('sound').addEventListener('click', () => {
  const enabled = audio.toggle();
  $('sound').setAttribute('aria-pressed', String(enabled));
  $('sound').textContent = enabled ? 'Sound on' : 'Sound off';
});
click('play', 'start', 'canvas');
click('preview', 'preview');
click('pause', 'pause', 'continue');
click('previous', 'previous_tray');
click('next', 'next_tray');
click('continue', () => game.phase === 'paused' ? 'resume' : 'next_level', () => game.phase === 'ready' ? 'play' : 'canvas');
click('restart', 'restart', 'canvas');
click('gallery', 'gallery', 'play');

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * VIEW.width,
    y: (event.clientY - rect.top) / rect.height * VIEW.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || game.phase !== 'playing') return;
  const point = canvasPoint(event);
  audio.unlock();
  if (sendAction({ type: 'pick', ...point })) {
    selection = keyboardCell = null;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    event.preventDefault();
  }
});
canvas.addEventListener('pointermove', event => {
  if (pointer === event.pointerId) sendAction({ type: 'drag', ...canvasPoint(event) });
});
canvas.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  const { x, y } = canvasPoint(event);
  completeDrop(x, y);
  releaseInput();
});
for (const type of ['lostpointercapture', 'pointercancel']) {
  canvas.addEventListener(type, event => {
    if (pointer === event.pointerId) sendAction('cancel');
  });
}

function positionKeyboardPiece() {
  const { w, h } = game.drag.piece;
  game.move(BOARD.x + (keyboardCell.col + .5) * w, BOARD.y + (keyboardCell.row + .5) * h);
}

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer !== null) return;
  const direction = arrows[event.key];
  const confirm = event.key === 'Enter' || event.key === ' ';
  if (!direction && !confirm) return;
  event.preventDefault();
  audio.unlock();
  if (confirm && game.drag && keyboardCell) {
    completeDrop(game.drag.x, game.drag.y);
    selection = game.visiblePieces[0]?.id ?? null;
  } else if (confirm && !game.drag) {
    const pieces = game.visiblePieces;
    const pieceId = selection ?? pieces[0]?.id;
    if (sendAction({ type: 'pick', pieceId })) {
      keyboardCell = { col: 0, row: 0 };
      positionKeyboardPiece();
    }
  } else if (direction && keyboardCell) {
    keyboardCell.col = Math.max(0, Math.min(game.level.cols - 1, keyboardCell.col + direction[0]));
    keyboardCell.row = Math.max(0, Math.min(game.level.rows - 1, keyboardCell.row + direction[1]));
    positionKeyboardPiece();
  } else if (direction && !game.drag) {
    const pieces = game.visiblePieces;
    const index = pieces.findIndex(piece => piece.id === selection);
    const shift = direction[0] || direction[1];
    const next = index < 0 ? 0 : (index + shift + pieces.length) % pieces.length;
    selection = pieces[next]?.id ?? null;
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (game.drag) sendAction('cancel');
  else if (game.phase === 'playing' && sendAction('pause')) $('continue').focus();
  else if (game.phase === 'paused' && sendAction('resume')) canvas.focus();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && sendAction('pause')) $('continue').focus();
});

updateHUD();
renderer.render(game, 0, null);
let previousTime = null;
function frame(now) {
  const dt = previousTime === null ? 0 : Math.min(RULES.maxDelta, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  game.step(dt);
  renderer.render(game, dt, selection);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('shader-jigsaw-art');
