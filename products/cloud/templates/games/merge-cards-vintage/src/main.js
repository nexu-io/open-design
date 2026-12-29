import { bootstrapGameSdk } from './sdk.js';
import { HAND, LEVELS, TABLE } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer, cellAt } from './renderer.js';
import { CardAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('table');
const layout = byId('layout');
const stagePicker = byId('stage');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const resultScreen = byId('result-screen');
const resultPrimary = byId('result-primary');
const status = byId('game-status');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new CardAudio();
const input = { hover: -1, cursor: -1, drag: null };
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let pointer = null;
let clock = 0;
let previous;
let revealAt = null;

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick,
      elapsed: game.elapsed, turns: game.turn, cardsLeft: game.remaining,
      highest: game.highest, target: game.stage.target, bestCombo: game.bestCombo,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, stage] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = index + 1;
  option.textContent = String(index + 1).padStart(2, '0') + '  ·  ' + stage.name;
  stagePicker.append(option);
}

function clearInput() {
  pointer = null;
  input.hover = -1;
  input.cursor = -1;
  input.drag = null;
}

function focus(element) {
  element.focus({ preventScroll: true });
}

function sync() {
  const { phase, level, stage, score, remaining } = game;
  const title = phase === 'title';
  const win = phase === 'victory';
  const loss = phase === 'gameover';
  const paused = phase === 'paused';
  const modal = paused || ((win || loss) && revealAt === null);
  byId('title-screen').hidden = !title;
  byId('hud').hidden = title;
  pause.hidden = phase !== 'playing';
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  resultScreen.hidden = !modal;
  stagePicker.value = level + 1;
  byId('stage-number').textContent = 'Stage ' + String(level + 1).padStart(2, '0') + ' / ' + LEVELS.length;
  byId('stage-name').textContent = stage.name;
  byId('score').textContent = score.toLocaleString('en');
  byId('goal').textContent = stage.target;
  byId('remaining').textContent = remaining;

  if (modal) {
    const finalStage = level === LEVELS.length - 1;
    byId('result-kicker').textContent = stage.name;
    byId('result-title').textContent = paused ? 'Paused' : loss ? 'Deal over' : finalStage ? 'The Grand Table is yours' : 'Stage cleared';
    byId('result-copy').textContent = paused
      ? 'Your cards are right where you left them.'
      : win ? 'You made a ' + stage.target + ' and scored ' + score.toLocaleString('en') + ' points.'
        : (remaining ? 'No space for the next card.' : 'The deck is empty.') + ' Highest card: ' + game.highest + '.';
    resultPrimary.textContent = paused ? 'Resume' : win && !finalStage ? 'Next stage' : 'Play again';
    focus(resultPrimary);
  }
}

function load(level, phase = 'playing') {
  if (!Number.isInteger(level) || level < 0 || level >= LEVELS.length) return false;
  game.load(level, phase);
  clearInput();
  renderer.reset();
  revealAt = null;
  sync();
  if (phase === 'playing') {
    focus(canvas);
    status.textContent = game.stage.name + '. Make a ' + game.stage.target + '. Card in hand: ' + game.card + '.';
    audio.play('deal');
  } else {
    focus(play);
  }
  return true;
}

function place(index) {
  const move = game.place(index);
  if (!move) {
    if (game.phase === 'playing') {
      renderer.reject(index, clock);
      audio.play('invalid');
      status.textContent = 'Choose an open space or a matching card.';
    }
    return false;
  }
  renderer.burst(move, clock);
  audio.play('place', move.merges.length, move.rank);
  if (game.phase === 'victory' || game.phase === 'gameover') {
    revealAt = clock + (game.phase === 'victory' ? .72 : .4);
    clearInput();
  }
  const chain = move.merges.length > 1 ? move.merges.length + ' card combo. ' : '';
  status.textContent = chain + 'Placed a ' + move.rank + '. ' + move.points + ' points.'
    + (game.phase === 'playing' ? ' Card in hand: ' + game.card + '.' : '');
  sync();
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const { phase, level } = game;
  switch (type) {
    case 'start': return phase === 'title' && load(level);
    case 'restart': return load(level);
    case 'next_level': return phase === 'victory' && load(level + 1);
    case 'menu': return load(level, 'title');
    case 'select_level': return phase === 'title' && load(Number(action.level) - 1, 'title');
    case 'pause':
      if (phase !== 'playing') return false;
      game.phase = 'paused';
      clearInput();
      sync();
      return true;
    case 'resume':
      if (phase !== 'paused') return false;
      game.phase = 'playing';
      sync();
      focus(canvas);
      return true;
    case 'place': {
      if (action.index !== undefined) return place(action.index);
      const { row, col } = action;
      if (![row, col].every(value => Number.isInteger(value) && value >= 0 && value < TABLE.size)) return false;
      return place(row * TABLE.size + col);
    }
    default: return false;
  }
}

stagePicker.addEventListener('change', () => {
  if (game.phase === 'title') {
    game.load(Number(stagePicker.value) - 1, 'title');
    status.textContent = game.stage.name + '. Goal: ' + game.stage.target + '.';
  }
});
play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
pause.addEventListener('click', () => sendAction('pause'));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  audio.unlock();
  audio.play('deal');
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});
resultPrimary.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});
byId('result-secondary').addEventListener('click', () => sendAction('menu'));

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  const { x, y } = renderer.point(event);
  const origin = cellAt(x, y);
  const fromHand = x >= HAND.x - 38 && x <= HAND.x + 40 && y >= HAND.y - 4 && y <= HAND.y + HAND.height + 8;
  input.cursor = -1;
  if (!fromHand && origin < 0) return;
  pointer = { id: event.pointerId, origin, fromHand };
  canvas.setPointerCapture(event.pointerId);
  input.hover = origin;
  input.drag = fromHand ? { x, y } : null;
});
canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || (pointer && pointer.id !== event.pointerId)) return;
  const point = renderer.point(event);
  input.hover = cellAt(point.x, point.y);
  if (pointer?.fromHand) input.drag = point;
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer?.id) return;
  const { x, y } = renderer.point(event);
  const index = cellAt(x, y);
  const shouldPlace = index >= 0 && (pointer.fromHand || index === pointer.origin);
  clearInput();
  if (shouldPlace) place(index);
});
canvas.addEventListener('lostpointercapture', event => {
  if (event.pointerId === pointer?.id) clearInput();
});
canvas.addEventListener('pointerleave', () => { if (!pointer) input.hover = -1; });
canvas.addEventListener('pointercancel', event => {
  if (event.pointerId === pointer?.id) clearInput();
});

const arrows = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const shift = arrows[event.key];
  if (Array.isArray(shift)) {
    event.preventDefault();
    const edge = TABLE.size - 1;
    const current = Math.max(0, input.cursor);
    const row = Math.max(0, Math.min(edge, Math.floor(current / TABLE.size) + shift[0]));
    const col = Math.max(0, Math.min(edge, current % TABLE.size + shift[1]));
    input.cursor = input.cursor < 0 ? 0 : row * TABLE.size + col;
    const rank = game.board[input.cursor];
    status.textContent = 'Row ' + (Math.floor(input.cursor / TABLE.size) + 1) + ', column ' + (input.cursor % TABLE.size + 1)
      + '. ' + (rank < 0 ? 'Blocked.' : rank ? 'Card ' + rank + '.' : 'Empty.');
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    place(Math.max(0, input.cursor));
  }
});
canvas.addEventListener('blur', () => { input.cursor = -1; });
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  previous = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function resize() {
  renderer.resize(canvas.clientWidth, canvas.clientHeight);
  layout.style.setProperty('--scale', renderer.scale);
}
new ResizeObserver(resize).observe(canvas);
resize();
sync();
renderer.draw(game, clock, input, false);

function frame(timestamp) {
  const dt = previous === undefined ? 0 : Math.min(.05, Math.max(0, (timestamp - previous) / 1000));
  previous = timestamp;
  clock += dt;
  game.update(dt);
  if (revealAt !== null && clock >= revealAt) {
    revealAt = null;
    audio.play(game.phase === 'victory' ? 'win' : 'loss');
    sync();
  }
  renderer.draw(game, clock, input, !resultScreen.hidden);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('merge-cards-vintage');
