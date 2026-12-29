import { bootstrapGameSdk } from './sdk.js';
import { BOOSTERS, COLORS, LEVELS, SIZE } from './config.js';
import { Game, colOf, rowOf, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { VoyageAudio } from './audio.js';

const get = id => document.getElementById(id);
const canvas = get('field');
const title = get('title-view');
const hud = get('hud');
const modal = get('modal');
const stage = get('stage');
const live = get('live');
const audio = new VoyageAudio();
const renderer = new Renderer(canvas);
const format = new Intl.NumberFormat('en-US');
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
const number = value => String(value + 1).padStart(2, '0');
let cursor = null;
let gesture = null;
let lastPhase = null;
let mainAction = '';
let guide = '';

const game = new Game((type, data) => {
  renderer.effect(type, data);
  audio.play(type, data);
  if (type === 'clear') {
    const boost = data.creations.values().next().value;
    if (boost) {
      guide = BOOSTERS[boost] + ' forged. Swap it with any neighbor to fire.';
    } else if (data.beams.length) {
      guide = 'Booster fired!';
    }
    live.textContent = [
      boost && BOOSTERS[boost] + ' forged.',
      data.combo > 1 && 'Cascade ' + data.combo + '.',
      data.broken.length > 0 && data.broken.length + ' seals shattered.',
      format.format(data.earned) + ' points.',
    ].filter(Boolean).join(' ');
  }
  if (type === 'shuffle') guide = 'Gems reshuffled. Find a new match.';
  if (type === 'reject') live.textContent = 'No match. Try another swap.';
});

LEVELS.forEach((level, index) => {
  stage.add(new Option(number(index) + '  ·  ' + level.name, String(index)));
});

function newStage(index, phase) {
  pointerReset();
  cursor = null;
  guide = index > 2
    ? 'Layered seals take two hits. Use beams to reach them.'
    : 'Swipe gems to match 3 and break the seals.';
  game.load(index, phase);
  live.textContent = phase === 'playing' ? game.level.name + '. ' + game.remaining + ' seals left.' : '';
  if (phase === 'playing') audio.play('start');
  sync();
}

function asCell(value) {
  if (Number.isInteger(value)) return value;
  const [row, col] = Array.isArray(value) ? value : [value?.row, value?.col];
  if (![row, col].every(n => Number.isInteger(n) && n >= 0 && n < SIZE)) return -1;
  return row * SIZE + col;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart':
      newStage(game.index, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      pointerReset();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.index + 1 >= LEVELS.length) return false;
      newStage(game.index + 1, 'playing');
      return true;
    case 'stage': {
      const index = action.level - 1;
      if (!Number.isInteger(index) || !LEVELS[index]) return false;
      newStage(index, 'title');
      return true;
    }
    case 'title':
      newStage(game.index, 'title');
      return true;
    case 'swap':
      return game.swap(asCell(action.from), asCell(action.to));
    case 'select':
      return game.select(asCell(action.cell));
    case 'activate':
      return game.activate(asCell(action.cell));
    case 'hint':
      if (!game.showHint()) return false;
      live.textContent = 'Try swapping ' + game.hint.map(describeCell).join(' and ') + '.';
      return true;
    default:
      return false;
  }
  sync();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, moves: game.moves, seals: game.remaining,
      combo: game.bestCombo, boosters: game.boosters, tick: game.tick,
    };
  },
  sendAction,
  runSelfTests,
};

const region = get('region');
const stageNum = get('stage-num');
const location = get('location');
const moves = get('moves');
const seals = get('seals');
const score = get('score');
const guideText = get('guide');
const hint = get('hint');
const sound = get('sound');
const modalTitle = get('modal-title');
const modalCopy = get('modal-copy');
const modalMain = get('modal-main');
const modalRetry = get('modal-retry');
const modalMap = get('modal-map');
const play = get('play');

function write(node, value) {
  if (node.textContent !== String(value)) node.textContent = value;
}

function sync() {
  const phase = game.phase;
  if (phase === 'title') {
    stage.value = String(game.index);
    write(region, game.level.region);
  } else {
    write(stageNum, 'Stage ' + number(game.index) + ' / ' + LEVELS.length);
    write(location, game.level.name);
    write(moves, game.moves);
    moves.dataset.low = String(game.moves <= 4);
    write(seals, game.remaining);
    write(score, format.format(game.score));
    write(guideText, guide);
    hint.disabled = !game.canMove;
  }

  if (lastPhase === phase) return;
  const previous = lastPhase;
  lastPhase = phase;
  const showModal = phase !== 'title' && phase !== 'playing';
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  hud.inert = showModal;
  canvas.inert = phase !== 'playing';
  modal.hidden = !showModal;
  if (phase === 'playing') canvas.focus({ preventScroll: true });
  if (phase === 'title' && previous !== null && previous !== 'title') play.focus();
  if (!showModal) return;

  const final = game.index === LEVELS.length - 1;
  if (phase === 'paused') {
    modalTitle.textContent = 'Expedition paused';
    modalCopy.textContent = 'Resume from your current board.';
    modalMain.textContent = 'Resume';
    mainAction = 'resume';
  } else if (phase === 'victory') {
    modalTitle.textContent = final ? 'Voyage complete' : 'Stage cleared';
    modalCopy.textContent = 'All seals shattered · ' + format.format(game.score) + ' points';
    modalMain.textContent = final ? 'Stage map' : 'Next stage';
    mainAction = final ? 'title' : 'next_level';
  } else {
    modalTitle.textContent = 'Out of moves';
    modalCopy.textContent = game.remaining + (game.remaining === 1 ? ' seal remains' : ' seals remain')
      + ' · ' + format.format(game.score) + ' points';
    modalMain.textContent = 'Try again';
    mainAction = 'restart';
  }
  modalRetry.hidden = phase === 'gameover';
  modalMap.hidden = mainAction === 'title';
  modalMain.focus();
}

function describeCell(cell) {
  const gem = game.board[cell];
  return (gem.boost ? BOOSTERS[gem.boost] : COLORS[gem.color].name) + ' at row '
    + (rowOf(cell) + 1) + ', column ' + (colOf(cell) + 1)
    + (game.seals[cell] ? ', seal with ' + game.seals[cell] + ' layers' : '');
}

function invoke(action) {
  audio.unlock();
  return sendAction(action);
}

stage.addEventListener('change', () => invoke({ type: 'stage', level: Number(stage.value) + 1 }));
play.onclick = () => invoke('start');
get('pause').onclick = () => invoke('pause');
hint.onclick = () => invoke('hint');
modalMain.onclick = () => invoke(mainAction);
modalRetry.onclick = () => invoke('restart');
modalMap.onclick = () => invoke('title');
sound.onclick = () => {
  audio.mute(!audio.muted);
  if (!audio.muted) { audio.unlock(); audio.play('select'); }
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.textContent = audio.muted ? 'Unmute' : 'Mute';
};

function pointerReset() {
  if (gesture && canvas.hasPointerCapture(gesture.id)) canvas.releasePointerCapture(gesture.id);
  gesture = null;
}

canvas.addEventListener('pointerdown', event => {
  if (gesture || event.button !== 0 || !game.canMove) return;
  const cell = renderer.cellAt(event.clientX, event.clientY);
  if (cell === null) return;
  cursor = null;
  gesture = { id: event.pointerId, cell, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});

canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const { cell, x, y } = gesture;
  pointerReset();
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  const distance = Math.max(Math.abs(dx), Math.abs(dy));
  if (distance < canvas.clientWidth * .042) {
    game.select(cell);
    return;
  }
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const row = rowOf(cell) + (horizontal ? 0 : Math.sign(dy));
  const col = colOf(cell) + (horizontal ? Math.sign(dx) : 0);
  game.swap(cell, asCell([row, col]));
});
canvas.addEventListener('pointercancel', pointerReset);
canvas.addEventListener('lostpointercapture', event => {
  if (gesture?.id === event.pointerId) gesture = null;
});

canvas.addEventListener('keydown', event => {
  if (!game.canMove || event.altKey || event.ctrlKey || event.metaKey) return;
  const arrows = { ArrowLeft: [0,-1], ArrowRight: [0,1], ArrowUp: [-1,0], ArrowDown: [1,0] };
  if (arrows[event.key]) {
    event.preventDefault();
    const [dy, dx] = arrows[event.key];
    if (cursor === null) cursor = Math.floor(SIZE * SIZE / 2 + SIZE / 2);
    else {
      const target = asCell([rowOf(cursor) + dy, colOf(cursor) + dx]);
      if (target >= 0) cursor = target;
    }
    live.textContent = describeCell(cursor);
  }
  if (cursor !== null && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    audio.unlock();
    if (event.key !== ' ' || !game.activate(cursor)) game.select(cursor);
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') invoke('pause');
    else if (game.phase === 'paused') invoke('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [modalMain, modalRetry, modalMap].filter(button => !button.hidden);
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
newStage(0, 'title');

let previous = performance.now();
let ambient = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  ambient += dt;
  if (game.phase === 'playing') {
    renderer.update(dt);
    game.update(dt);
  }
  sync();
  renderer.draw(game, ambient, document.activeElement === canvas ? cursor : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('gem-voyage-match3');
