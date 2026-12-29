import { bootstrapGameSdk } from './sdk.js';
import { BOARD, STAGES } from './config.js';
import { advance, createGame, hint, isOpen, runSelfTests, tap, undo } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const el = id => document.getElementById(id);
const canvas = el('scene');
const intro = el('intro');
const hud = el('hud');
const overlay = el('overlay');
const overlayAction = el('overlay-action');
const overlayRestart = el('overlay-restart');
const stageSelect = el('stage-select');
const announcement = el('announcement');
const number = new Intl.NumberFormat('en');
let game = createGame();
let renderer;
let audio;
let previousTime = null;
let feedback = '';
let feedbackTime = 0;
let endDelay = 0;
let overlayCommand = '';

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.result,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves,
    stageCount: STAGES.length, remaining: game.tiles.length - game.completed.length * 4 - game.tray.length,
    matches: game.completed.length, tray: game.tray.length, elapsed: game.elapsed,
    combo: game.combo, bestCombo: game.bestCombo, hints: game.hints, undos: game.undos,
  }),
  sendAction,
  runSelfTests,
};

renderer = createRenderer(canvas);
audio = createAudio();

STAGES.forEach((stage, index) => {
  const option = document.createElement('option');
  option.value = String(index + 1);
  option.textContent = `${String(index + 1).padStart(2, '0')}  ·  ${stage.name}  ·  ${stage.chinese}`;
  stageSelect.append(option);
});

function announce(message) {
  announcement.textContent = message;
}

function focusedTile() {
  return game.tiles[game.focus];
}

function updateHud() {
  const word = game.stage.words.find(word => !game.completed.includes(word));
  el('stage-label').textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${STAGES.length}`;
  el('stage-name').textContent = game.stage.name;
  el('score').textContent = number.format(game.score);
  el('progress').textContent = `${game.completed.length} OF ${game.stage.words.length} IDIOMS`;
  const goal = el('goal');
  const guided = game.level === 0 && word;
  goal.textContent = guided ? word.text : 'Build an idiom';
  goal.lang = guided ? 'zh-Hans' : 'en';
  el('message').textContent = feedback || (guided ? 'Pick these four characters in order.' : 'Pick four characters in order.');
  el('undo-count').textContent = game.undos;
  el('hint-count').textContent = game.hints;
  el('undo').disabled = game.phase !== 'playing' || !game.undos || !game.tray.length;
  el('hint').disabled = game.phase !== 'playing' || !game.hints;
}

function updatePhase() {
  const { phase } = game;
  intro.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  const show = phase === 'paused' || ((phase === 'win' || phase === 'loss') && endDelay <= 0);
  const wasHidden = overlay.hidden;
  overlay.hidden = !show;
  hud.inert = show;
  canvas.inert = show || phase === 'ready';
  if (!show) return;

  const finalStage = game.level === STAGES.length - 1;
  const content = {
    paused: ['歇', 'Paused', 'Take a breath. Your tiles will be here.', 'Resume', 'resume'],
    win: ['成', finalStage ? 'Summit cleared!' : 'Stage cleared!',
      `${game.completed.length} idioms complete · ${number.format(game.score)} points`,
      finalStage ? 'Stage select' : 'Next stage', finalStage ? 'stage_select' : 'next_level'],
    loss: ['满', 'Tray full', 'Try a different picking order to keep a slot free.', 'Try again', 'restart'],
  }[phase];
  const [mark, title, copy, action, command] = content;
  el('overlay-mark').textContent = mark;
  el('overlay-title').textContent = title;
  el('overlay-copy').textContent = copy;
  overlayAction.textContent = action;
  overlayCommand = command;
  overlayRestart.hidden = phase !== 'paused';
  el('stages').hidden = command === 'stage_select';
  if (wasHidden) overlayAction.focus({ preventScroll: true });
}

function load(level, phase) {
  if (!Number.isInteger(level) || !STAGES[level]) return false;
  game = createGame(level, phase);
  previousTime = null;
  feedback = '';
  feedbackTime = endDelay = 0;
  stageSelect.value = String(level + 1);
  renderer.reset();
  updatePhase();
  updateHud();
  renderer.render(game, 0);
  if (phase === 'playing') {
    canvas.focus({ preventScroll: true });
    announce(`Stage ${level + 1}, ${game.stage.name}. ${game.stage.words.length} idioms.`);
    audio.play('start');
  } else announce('');
  return true;
}

function note(message, duration = 2.4) {
  feedback = message;
  feedbackTime = duration;
  announce(message);
}

function findTile(x, y) {
  return game.tiles.findLast(tile => tile.status === 'board' &&
    Math.abs(x - tile.x) <= BOARD.tileWidth / 2 &&
    y >= tile.y - BOARD.tileHeight / 2 && y <= tile.y + BOARD.tileHeight / 2 + 6);
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  const level = request?.level === undefined ? game.level : request.level - 1;
  switch (request?.type) {
    case 'start': return load(level, 'playing');
    case 'restart': return load(game.level, 'playing');
    case 'stage_select': return load(level, 'ready');
    case 'next_level':
      return game.phase === 'win' && load(game.level + 1, 'playing');
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      updatePhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      previousTime = null;
      updatePhase();
      canvas.focus({ preventScroll: true });
      return true;
    case 'tap':
    case 'pick':
    case 'tap_tile': {
      const y = request.y ?? request.z;
      const target = request.tileId ?? request.id ??
        (Number.isFinite(request.x) && Number.isFinite(y) ? findTile(request.x, y)?.id :
          typeof request.char === 'string' ? game.tiles.find(tile => tile.char === request.char && isOpen(game, tile))?.id :
            (focusedTile() ?? game.tiles.find(tile => isOpen(game, tile)))?.id);
      const outcome = tap(game, target);
      if (!outcome) return false;
      if (outcome.type === 'blocked') {
        renderer.reject(outcome.tile);
        audio.play('blocked');
        note('Remove the overlapping tiles first.');
        updateHud();
        return false;
      }
      for (const effect of outcome.effects) {
        if (effect.type === 'pick') {
          renderer.launch(effect.tile, effect.index);
          audio.play('pick', effect.index);
          announce(`${effect.tile.char} picked. ${game.tray.length} in tray.`);
        } else {
          renderer.burst(effect, game);
          audio.play('match', effect.combo);
          note(`${effect.word.text} · ${effect.word.meaning}`, 4);
        }
      }
      if (game.result) {
        endDelay = game.result === 'win' ? .85 : .27;
        audio.play(game.result);
        updatePhase();
      }
      updateHud();
      return true;
    }
    case 'undo': {
      const effect = undo(game);
      if (!effect) return false;
      renderer.clearFlight(effect.tile.id);
      audio.play('undo');
      note(`${effect.tile.char} returned to the board.`);
      updateHud();
      return true;
    }
    case 'hint': {
      const effect = hint(game);
      if (!effect) return false;
      if (effect.type === 'hint') {
        note(`Try ${effect.tile.char} for ${effect.word.text}.`);
        audio.play('hint');
      } else note('Undo a pick to open up more options.');
      updateHud();
      return effect.type === 'hint';
    }
    default: return false;
  }
}

function moveFocus(dx, dy) {
  const exposed = game.tiles.filter(tile => isOpen(game, tile));
  const origin = focusedTile();
  let tile = exposed[0];
  if (origin) {
    const choices = exposed.map(candidate => {
      const x = candidate.x - origin.x;
      const y = candidate.y - origin.y;
      return { candidate, along: x * dx + y * dy, across: Math.abs(x * dy - y * dx) };
    }).filter(entry => entry.along > 0);
    choices.sort((a, b) => (a.along + a.across * 2) - (b.along + b.across * 2));
    tile = choices[0]?.candidate ?? origin;
  }
  if (tile) {
    game.focus = tile.id;
    announce(`Tile ${tile.char}`);
  }
}

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = arrows[event.key];
  if (direction) {
    event.preventDefault();
    moveFocus(...direction);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    sendAction('tap');
  }
});
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const { x, y } = renderer.toBoard(event.clientX, event.clientY);
  const tile = findTile(x, y);
  if (!tile) return;
  event.preventDefault();
  audio.unlock();
  sendAction({ type: 'tap', id: tile.id });
});

function bind(id, action) {
  el(id).addEventListener('click', () => {
    audio.unlock();
    if (sendAction(typeof action === 'function' ? action() : action) && game.phase === 'ready') {
      stageSelect.focus({ preventScroll: true });
    }
  });
}

bind('play', 'start');
bind('pause', 'pause');
bind('undo', 'undo');
bind('hint', 'hint');
bind('stages', 'stage_select');
bind('overlay-restart', 'restart');
bind('overlay-action', () => overlayCommand);
stageSelect.addEventListener('change', () => sendAction({ type: 'stage_select', level: Number(stageSelect.value) }));

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
  if ((event.shiftKey && document.activeElement === buttons[0]) ||
      (!event.shiftKey && document.activeElement === buttons.at(-1))) {
    event.preventDefault();
    buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
  }
});
document.addEventListener('visibilitychange', () => {
  previousTime = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousTime === null ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  advance(game, dt);
  if (feedbackTime > 0 && game.phase === 'playing') {
    feedbackTime -= dt;
    if (feedbackTime <= 0) {
      feedback = '';
      updateHud();
    }
  }
  if (endDelay > 0) {
    endDelay -= dt;
    if (endDelay <= 0) updatePhase();
  }
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}

load(0, 'ready');
requestAnimationFrame(frame);
bootstrapGameSdk('idiom-sheep-match');
