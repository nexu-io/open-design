import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CANDIES, COLUMNS, LEVELS, ROWS, SIZE, goalsFor } from './config.js';
import { Game, blast, column, craftBoosters, findMatches, legalMove, row } from './game.js';
import { Renderer, drawGoal, drawMedal } from './renderer.js';
import { CandyAudio } from './audio.js';

const byId = id => document.getElementById(id);
const shell = byId('game');
const canvas = byId('scene');
const title = byId('title-screen');
const play = byId('play-screen');
const overlay = byId('overlay');
const overlayPrimary = byId('overlay-primary');
const mapRoute = byId('map-route');
const live = byId('live');
const sound = byId('sound');
const number = new Intl.NumberFormat('en-US');
const fmt = value => number.format(value);

function readPreference(key, fallback) {
  try {
    return JSON.parse(sdkStorage.getItem(`candy-island:${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
}

function writePreference(key, value) {
  try {
    sdkStorage.setItem(`candy-island:${key}`, JSON.stringify(value));
  } catch {
    // Embedded previews may disable storage.
  }
}

const storedStages = readPreference('cleared', []);
const clearedStages = new Set(Array.isArray(storedStages)
  ? storedStages.filter(index => Number.isInteger(index) && Boolean(LEVELS[index])) : []);
const audio = new CandyAudio(readPreference('muted', false) === true);
const renderer = new Renderer(canvas, (hud, footer, height) => {
  shell.style.setProperty('--hud-y', `${hud / height * 100}%`);
  shell.style.setProperty('--footer-y', `${footer / height * 100}%`);
});
let selectedLevel = 0;
let keyboardCell = null;
let press = null;
let goalCounters = [];
let resumeFocus = null;
let stageTip = '';

const game = new Game(event => {
  renderer.react(event);
  audio.play(event);
  if (event.type === 'victory') {
    clearedStages.add(game.level);
    writePreference('cleared', [...clearedStages]);
  }
  if (event.type === 'clear' && event.crafted.length) {
    const kind = event.crafted[0][1].special;
    live.textContent = kind === 'rainbow' ? 'Rainbow bomb made.' : kind === 'wrapped' ? 'Wrapped candy made.' : 'Striped candy made.';
  }
  if (event.type === 'shuffle') live.textContent = 'The board was remixed. A move is available.';
});

const stageButtons = LEVELS.map((level, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stage-pill';
  button.dataset.action = 'select_level';
  button.dataset.level = String(index + 1);
  button.textContent = String(index + 1);
  const line = Math.floor(index / 4);
  button.style.gridRow = line + 1;
  button.style.gridColumn = line % 2 ? 4 - index % 4 : index % 4 + 1;
  button.setAttribute('aria-label', `Stage ${index + 1}, ${level.name}`);
  mapRoute.append(button);
  return button;
});

function goalName(goal) {
  if (goal.kind === 'jelly') return 'Clear jelly';
  if (goal.kind === 'score') return 'Reach the target score';
  return `Collect ${CANDIES[goal.color].name.toLowerCase()} candy`;
}

function renderMap() {
  const level = LEVELS[selectedLevel];
  byId('map-progress').textContent = `${clearedStages.size} / ${LEVELS.length} cleared`;
  byId('map-name').textContent = level.name;
  const [first, second] = level.targets;
  if (second) {
    const short = goal => goal.kind === 'jelly' ? 'Clear jelly' : goal.kind === 'score' ? 'Score target' : CANDIES[goal.color].name;
    byId('map-goal').textContent = `${short(first)} · ${short(second)}`;
  } else {
    byId('map-goal').textContent = goalName(first);
  }
  stageButtons.forEach((button, index) => {
    button.setAttribute('aria-pressed', String(index === selectedLevel));
    button.toggleAttribute('data-cleared', clearedStages.has(index));
    button.setAttribute('aria-label', `Stage ${index + 1}, ${LEVELS[index].name}${clearedStages.has(index) ? ', cleared' : ''}`);
  });
}

function renderSound() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function buildHUD() {
  byId('stage-number').textContent = `Stage ${game.level + 1}`;
  byId('stage-name').textContent = LEVELS[game.level].name;
  const goals = byId('goals');
  byId('hud').querySelector('.targets > span').textContent = game.goals.length > 1 ? 'Goals' : 'Goal';
  goals.replaceChildren();
  goalCounters = game.goals.map(goal => {
    const item = document.createElement('span');
    item.className = 'goal-count';
    item.title = goalName(goal);
    const icon = document.createElement('canvas');
    icon.className = 'goal-icon';
    icon.width = icon.height = 64;
    icon.setAttribute('aria-hidden', 'true');
    drawGoal(icon, goal);
    const count = document.createElement('span');
    item.append(icon, count);
    goals.append(item);
    return { item, count, goal, value: null };
  });
  stageTip = game.level === 0 ? 'Swipe two candies to match three.'
    : game.level === 1 ? 'Match over jelly to clear it.'
    : 'Match four or five to make a booster.';
  byId('stage-tip').textContent = stageTip;
  renderHUD();
}

function renderHUD() {
  const moves = byId('moves');
  moves.textContent = game.moves;
  moves.parentElement.toggleAttribute('data-low', game.moves <= 4);
  byId('score').textContent = fmt(game.score);
  for (const counter of goalCounters) {
    const { item, count, goal } = counter;
    const remaining = game.goalRemaining(goal);
    if (counter.value === remaining) continue;
    counter.value = remaining;
    item.toggleAttribute('data-done', remaining === 0);
    count.textContent = remaining === 0 ? '✓' : fmt(goal.kind === 'score' ? goal.count : remaining);
    item.setAttribute('aria-label', `${goalName(goal)}, ${remaining === 0 ? 'complete' : `${fmt(remaining)} remaining`}`);
  }
}

function renderScreen(focus = true) {
  const state = game.state;
  shell.dataset.state = state;
  title.hidden = state !== 'title';
  play.hidden = state === 'title';
  const modal = state === 'paused' || state === 'victory' || state === 'gameover';
  overlay.hidden = !modal;
  play.inert = modal;
  sound.inert = modal;
  canvas.inert = modal;
  canvas.tabIndex = state === 'playing' ? 0 : -1;

  if (state === 'title') {
    renderMap();
    if (focus) stageButtons[selectedLevel].focus();
  }
  if (!modal) return;

  const final = game.level === LEVELS.length - 1;
  const content = {
    paused: ['Taking a break', 'Game Paused', 'Your candies are right where you left them.', 'Resume', 'resume'],
    victory: ['Goals complete', 'Island Cleared!', `${fmt(game.score)} points in ${LEVELS[game.level].name}.`,
      final ? 'Island Map' : 'Next Island', final ? 'map' : 'next_level'],
    gameover: ['Out of moves', 'Give It Another Go', `${fmt(game.score)} points in ${LEVELS[game.level].name}.`, 'Try Again', 'restart'],
  }[state];
  byId('overlay-kicker').textContent = content[0];
  byId('overlay-title').textContent = content[1];
  byId('overlay-description').textContent = content[2];
  overlayPrimary.textContent = content[3];
  overlayPrimary.dataset.action = content[4];
  byId('overlay-restart').hidden = content[4] === 'restart';
  overlay.querySelector('[data-action="map"]:not(#overlay-primary)').hidden = content[4] === 'map';
  drawMedal(byId('medal'), state);
  if (focus) overlayPrimary.focus();
}

function begin(level) {
  if (!game.start(level)) return false;
  selectedLevel = level;
  press = null;
  keyboardCell = null;
  buildHUD();
  renderScreen();
  canvas.focus();
  live.textContent = `Stage ${level + 1}, ${LEVELS[level].name}.`;
  return true;
}

function cellIndex(cell) {
  if (Number.isInteger(cell)) return cell >= 0 && cell < SIZE ? cell : null;
  const y = Array.isArray(cell) ? cell[0] : cell?.row;
  const x = Array.isArray(cell) ? cell[1] : cell?.col ?? cell?.column;
  return Number.isInteger(y) && Number.isInteger(x) && y >= 0 && y < ROWS && x >= 0 && x < COLUMNS ? y * COLUMNS + x : null;
}

const directions = { left: [0, -1], right: [0, 1], up: [-1, 0], down: [1, 0] };
function neighbor(index, direction) {
  const delta = Object.hasOwn(directions, direction) ? directions[direction] : null;
  if (index === null || !delta) return null;
  return cellIndex([row(index) + delta[0], column(index) + delta[1]]);
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const type = input.type ?? input.action;
  switch (type) {
    case 'start': return begin(input.level === undefined ? selectedLevel : input.level - 1);
    case 'restart': return begin(game.state === 'title' ? selectedLevel : game.level);
    case 'select_level':
      if (game.state !== 'title' || !Number.isInteger(input.level) || !LEVELS[input.level - 1]) return false;
      selectedLevel = input.level - 1;
      game.level = selectedLevel;
      renderMap();
      return true;
    case 'next_level':
      if (game.state !== 'victory') return false;
      return game.level + 1 < LEVELS.length ? begin(game.level + 1) : sendAction('map');
    case 'pause':
      if (!game.pause()) return false;
      resumeFocus = document.activeElement;
      press = null;
      renderScreen();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      renderScreen();
      (resumeFocus?.isConnected ? resumeFocus : canvas).focus();
      return true;
    case 'map':
      if (game.state === 'title') return false;
      game.state = 'title';
      selectedLevel = game.level;
      press = null;
      renderScreen();
      return true;
    case 'mute':
      audio.setMuted(typeof input.muted === 'boolean' ? input.muted : !audio.muted);
      if (!audio.muted) audio.unlock();
      writePreference('muted', audio.muted);
      renderSound();
      return true;
    case 'select_cell':
    case 'select':
      return game.select(cellIndex(input.cell ?? input.index));
    case 'swap':
      return game.swap(cellIndex(input.from ?? input.a), cellIndex(input.to ?? input.b));
    case 'swipe': {
      const from = cellIndex(input.from ?? input.cell);
      return game.swap(from, neighbor(from, input.direction));
    }
    default: return false;
  }
}

function runSelfTests() {
  const results = {};
  const test = (name, detail, check) => {
    try {
      results[name] = { pass: Boolean(check()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: `${detail} ${error.message}` };
    }
  };
  const advance = (model, until, limit = 2400) => {
    for (let i = 0; i < limit && !until(); i++) model.update(1 / 60);
  };
  const ready = index => {
    const model = new Game();
    model.start(index);
    advance(model, () => model.phase === 'idle');
    return model;
  };
  const settled = model => model.phase === 'idle' || model.state !== 'playing';
  const pieces = entries => {
    const board = Array(SIZE).fill(null);
    for (const [index, color, special = ''] of entries) board[index] = { color, special };
    return board;
  };

  test('islandOpenings', 'All 12 handcrafted layouts open with a legal move, filled terrain, and zero prematched lines.', () => (
    LEVELS.length === 12 && LEVELS.every((level, index) => {
      const model = ready(index);
      return level.rows.length === ROWS && level.rows.every(line => line.length === COLUMNS)
        && model.phase === 'idle' && model.board.every((piece, cell) => Boolean(piece) === (model.layout[cell] !== '#'))
        && !findMatches(model.board).length && Boolean(legalMove(model.board));
    })
  ));
  test('swapsAndCascades', 'A legal swap uses one move, scores, and settles to a full playable board.', () => (
    LEVELS.every((_, index) => {
      const model = ready(index);
      const before = model.moves;
      const accepted = model.swap(...legalMove(model.board));
      advance(model, () => settled(model));
      return accepted && settled(model) && model.moves === before - 1 && model.score > 0
        && !findMatches(model.board).length
        && model.board.every((piece, cell) => Boolean(piece) === (model.layout[cell] !== '#'))
        && (model.state !== 'playing' || Boolean(legalMove(model.board)));
    })
  ));
  test('invalidSwapReturns', 'An invalid neighboring swap reverses without losing a move or changing the board.', () => {
    const model = ready(0);
    const before = JSON.stringify(model.board);
    const moves = model.moves;
    for (let cell = 0; cell < SIZE; cell++) {
      if (column(cell) === COLUMNS - 1) continue;
      model.swap(cell, cell + 1);
      advance(model, () => settled(model));
      if (model.moves === moves) return JSON.stringify(model.board) === before && model.score === 0;
      return cell === 0 ? searchInvalid() : false;
    }
    return false;

    function searchInvalid() {
      for (let cell = 1; cell < SIZE - 1; cell++) {
        if (column(cell) === COLUMNS - 1) continue;
        const attempt = ready(0);
        attempt.swap(cell, cell + 1);
        advance(attempt, () => settled(attempt));
        if (attempt.moves === moves) return JSON.stringify(attempt.board) === before && attempt.score === 0;
      }
      return false;
    }
  });
  test('boosterRecipes', 'Four in a line, a T junction, and five in a line craft distinct boosters.', () => {
    const patterns = [[[7,8,9,10], 'stripeRow'], [[2,9,16,23], 'stripeColumn'],
      [[9,16,22,23,24], 'wrapped'], [[21,22,23,24,25], 'rainbow']];
    return patterns.every(([cells, kind]) => {
      const board = pieces(cells.map(index => [index, 2]));
      return [...craftBoosters(findMatches(board), board).values()][0]?.special === kind;
    });
  });
  test('boosterCombinations', 'Striped and wrapped candies chain, rainbow takes a color, and double rainbow clears every candy.', () => {
    const board = Array.from({ length: SIZE }, (_, index) => ({ color: index % 6, special: '' }));
    board[23].special = 'wrapped';
    board[24].special = 'stripeRow';
    const chain = blast(board, [23, 24], [23, 24]);
    board[23] = { color: -1, special: 'rainbow' };
    board[24].special = '';
    const sameColor = blast(board, [23, 24], [23, 24]);
    const expected = board.filter(piece => piece.color === board[24].color).length + 1;
    board[24] = { color: -1, special: 'rainbow' };
    const full = blast(board, [23,24], [23,24]);
    return chain.cleared.size === 33 && sameColor.cleared.size === expected && full.cleared.size === SIZE;
  });
  test('islandGoals', 'Jelly loses one layer per hit, and every authored target counts toward victory.', () => {
    const model = ready(11);
    const cell = model.jelly.indexOf(2);
    const before = model.goalRemaining(model.goals[0]);
    model.resolve([{ axis: 'row', cells: [cell] }]);
    if (model.jelly[cell] !== 1 || model.goalRemaining(model.goals[0]) !== before - 1) return false;
    model.jelly.fill(0);
    model.settle();
    if (model.state !== 'playing') return false;
    model.score = model.goals.find(goal => goal.kind === 'score').count;
    model.settle();
    return model.state === 'victory';
  });
  test('pauseAndRetry', 'Pause freezes an active swap, restart resets progress, and an unmet goal with zero moves ends the stage.', () => {
    const model = ready(1);
    model.swap(...legalMove(model.board));
    model.update(.04);
    model.pause();
    const time = model.time;
    model.update(.2);
    if (model.state !== 'paused' || model.time !== time || !model.resume()) return false;
    advance(model, () => settled(model));
    model.start();
    advance(model, () => settled(model));
    if (model.score !== 0 || model.moves !== LEVELS[1].moves || model.goalRemaining(model.goals[0]) !== goalsFor(LEVELS[1])[0].count) return false;
    model.moves = 0;
    model.settle();
    return model.state === 'gameover';
  });
  return results;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(({ ...game.stats(), cleared: clearedStages.size })), tick: ++__omTick }),
  state: () => game.state,
  start: () => sendAction('start'),
  sendAction,
  runSelfTests,
};

shell.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  const { action, level } = button.dataset;
  sendAction({ type: action, level: level ? Number(level) : undefined });
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.state !== 'playing' || game.phase !== 'idle') return;
  const index = renderer.cellAt(event.clientX, event.clientY);
  if (index === null || !game.board[index]) return;
  audio.unlock();
  keyboardCell = null;
  press = { pointer: event.pointerId, index, x: event.clientX, y: event.clientY, moved: false };
  canvas.setPointerCapture(event.pointerId);
});

function trySwipe(event) {
  if (!press || press.pointer !== event.pointerId || press.moved) return;
  const dx = event.clientX - press.x;
  const dy = event.clientY - press.y;
  const threshold = Math.max(11, canvas.clientWidth * .043);
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return;
  const direction = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
  press.moved = true;
  sendAction({ type: 'swipe', cell: press.index, direction });
}
canvas.addEventListener('pointermove', trySwipe);
canvas.addEventListener('pointerup', event => {
  if (!press || press.pointer !== event.pointerId) return;
  trySwipe(event);
  if (!press.moved) game.select(press.index);
  press = null;
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (press?.pointer === event.pointerId) press = null;
  });
}

function announceCell(index) {
  const piece = game.board[index];
  const label = piece.color < 0 ? 'Rainbow bomb' : CANDIES[piece.color].name;
  live.textContent = `${label}, row ${row(index) + 1}, column ${column(index) + 1}.`;
}

shell.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.state === 'playing' || game.state === 'paused')) {
    event.preventDefault();
    sendAction(game.state === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const limit = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === limit) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
  if (event.target !== canvas || game.state !== 'playing' || game.phase !== 'idle') return;
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    const direction = event.key.slice(5).toLowerCase();
    if (keyboardCell === null) keyboardCell = game.board.findIndex(Boolean);
    else {
      let candidate = neighbor(keyboardCell, direction);
      while (candidate !== null && !game.board[candidate]) candidate = neighbor(candidate, direction);
      if (candidate !== null) keyboardCell = candidate;
    }
    announceCell(keyboardCell);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (keyboardCell === null) keyboardCell = game.board.findIndex(Boolean);
    game.select(keyboardCell);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') sendAction('pause');
});

renderSound();
renderScreen(false);
let last = performance.now();
let previousScore = -1;
let previousMoves = -1;
function frame(now) {
  const dt = Math.max(0, Math.min(.045, (now - last) / 1000));
  last = now;
  game.update(dt);
  if (game.score !== previousScore || game.moves !== previousMoves) {
    previousScore = game.score;
    previousMoves = game.moves;
    if (game.state !== 'title') renderHUD();
  }
  if (shell.dataset.state !== game.state) renderScreen();
  renderer.draw(game, dt, document.activeElement === canvas ? keyboardCell : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('candy-match');
