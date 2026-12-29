import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, SIZE, MOTION } from './config.js';
import { Game, adjacent, findMove, findRuns, validCell } from './game.js';
import { Renderer } from './renderer.js';
import { CandyAudio } from './audio.js';

const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), el => [el.id, el]));
const format = new Intl.NumberFormat('en-US');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directions = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
const audio = new CandyAudio();
const game = new Game(onEvent);
const renderer = new Renderer(ui.stage);

let cursor = null;
let gesture = null;
let message = '';
let messageTime = 0;
let shownPhase;
let lastHud;

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, moves: game.moves,
      goal: game.level.goal, combo: game.combo, bestCombo: game.bestCombo, matches: game.matches,
      stripes: game.stripes, glazeRemaining: game.remainingGlaze,
    };
  },
  sendAction,
  runSelfTests,
};

function indexOf(cell) {
  if (validCell(cell)) return cell;
  if (Array.isArray(cell) && cell.length === 2) return indexOf({ row: cell[0], col: cell[1] });
  if (cell && validCell(cell.row) && cell.row < SIZE && validCell(cell.col) && cell.col < SIZE) return cell.row * SIZE + cell.col;
  return -1;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  if (type === 'select_level') {
    if (game.phase !== 'title' || !Number.isInteger(data.level) || !LEVELS[data.level - 1]) return false;
    load(data.level - 1, 'title');
  } else if (type === 'restart' || (type === 'start' && game.phase === 'title')) {
    load(game.index, 'playing');
  } else if (type === 'next_level' && game.phase === 'victory' && game.index < LEVELS.length - 1) {
    load(game.index + 1, 'playing');
  } else if (type === 'pause' && game.phase === 'playing') {
    gesture = null;
    game.phase = 'paused';
  } else if (type === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
  } else if (type === 'menu') {
    load(game.index, 'title');
  } else if (type === 'swap' || type === 'swipe') {
    return game.attempt(indexOf(data.from), indexOf(data.to));
  } else if (type === 'select') {
    return selectCell(indexOf(data.cell));
  } else if (type === 'hint') {
    if (!game.showHint()) return false;
    showTip('Swap the highlighted pair.');
  } else {
    return false;
  }
  refresh();
  return true;
}

function load(index, phase) {
  gesture = cursor = null;
  message = '';
  messageTime = 0;
  game.load(index, phase);
  renderer.reset();
  if (phase === 'playing') {
    audio.unlock();
    audio.play({ type: 'start' });
    if (index === 0) game.showHint();
  }
}

function showTip(text, seconds = 2.3) {
  message = text;
  messageTime = seconds;
  ui.announce.textContent = text;
}

function onEvent(event) {
  renderer.effect(event);
  audio.play(event);
  if (event.type === 'match') {
    if (event.combo > 1) showTip(`${event.combo}× combo! +${format.format(event.points)}`);
    else if (event.created) showTip('Stripe made! Match it to clear a line.');
    else if (event.glaze) showTip('Sugar glaze cracked!');
    else messageTime = 0;
  }
  if (event.type === 'reject') showTip('Line up three of the same candy.');
  if (event.type === 'shuffle') showTip('No moves left on the grid. Candies shuffled.');
}

function refresh() {
  const { phase, level, index, score, moves, remainingGlaze } = game;
  if (phase !== shownPhase) {
    const wasPhase = shownPhase;
    shownPhase = phase;
    if (phase !== 'playing') gesture = null;
    const active = phase === 'playing', title = phase === 'title';
    ui.title.hidden = !title;
    ui.hud.hidden = ui.tools.hidden = title;
    ui.hud.inert = ui.tools.inert = !active;
    ui.dialog.hidden = title || active;
    if (active) ui.stage.focus({ preventScroll: true, focusVisible: false });
    else if (title && wasPhase) ui.play.focus({ preventScroll: true });
    else if (!title) showDialog();
  }
  const tip = messageTime > 0 ? message : index === 0 && !game.matches
    ? 'Swipe the highlighted candies to get started.'
    : 'Match four in a line to make a striped candy.';
  const hudStamp = [index, score, moves, remainingGlaze, tip].join('|');
  if (hudStamp === lastHud) return;
  lastHud = hudStamp;
  ui.level.value = index + 1;
  ui.brief.textContent = `${level.moves} moves · ${format.format(level.goal)} points${game.glazeTotal ? ' · clear glaze' : ''}`;
  ui['stage-number'].textContent = `STAGE ${String(index + 1).padStart(2, '0')} / ${LEVELS.length}`;
  ui['stage-name'].textContent = level.name;
  ui.score.textContent = format.format(score);
  ui.goal.textContent = format.format(level.goal);
  ui.moves.textContent = moves;
  ui.moves.parentElement.classList.toggle('low', moves <= 4);
  const percent = Math.min(100, Math.floor(100 * score / level.goal));
  ui.fill.style.width = `${percent}%`;
  ui.meter.setAttribute('aria-valuenow', percent);
  ui.objective.textContent = game.glazeTotal
    ? remainingGlaze ? `Clear ${remainingGlaze} glaze ${remainingGlaze === 1 ? 'layer' : 'layers'}` : 'Sugar glaze cleared'
    : 'Reach the score target';
  ui.tip.textContent = tip;
}

function showDialog() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = won && game.index === LEVELS.length - 1;
  ui['dialog-label'].textContent = game.level.name;
  ui['dialog-title'].textContent = paused ? 'On a break' : final ? 'Grand finish!' : won ? 'Stage clear!' : 'Out of moves';
  ui['dialog-copy'].textContent = paused ? 'Your candies are right where you left them.'
    : won ? `${format.format(game.score)} points · Best chain ×${game.bestCombo}`
    : `${format.format(game.score)} points${game.remainingGlaze ? ` · ${game.remainingGlaze} glaze layers left` : ''}`;
  ui.continue.textContent = paused ? 'RESUME' : final ? 'STAGE SELECT' : won ? 'NEXT STAGE' : 'TRY AGAIN';
  ui.continue.dataset.action = paused ? 'resume' : final ? 'menu' : won ? 'next_level' : 'restart';
  ui.retry.hidden = !paused;
  ui.menu.hidden = final;
  ui.continue.focus({ preventScroll: true });
}

function selectCell(cell) {
  if (!game.canMove || !game.board[cell]) return false;
  const current = game.selected;
  if (current !== null && adjacent(current, cell)) return game.attempt(current, cell);
  game.selected = cell === current ? null : cell;
  game.hint = null;
  game.idle = 0;
  return true;
}

function offsetCell(cell, [dy, dx]) {
  const r = Math.floor(cell / SIZE) + dy, c = cell % SIZE + dx;
  return r < 0 || r >= SIZE || c < 0 || c >= SIZE ? -1 : r * SIZE + c;
}

function swipe(event) {
  const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < gesture.threshold) return false;
  const dir = Math.abs(dx) > Math.abs(dy) ? [0, Math.sign(dx)] : [Math.sign(dy), 0];
  game.attempt(gesture.cell, offsetCell(gesture.cell, dir));
  gesture = null;
  return true;
}

ui.stage.addEventListener('pointerdown', event => {
  if (!game.canMove || gesture || !event.isPrimary || event.button !== 0) return;
  const cell = renderer.cellAt(event.clientX, event.clientY);
  if (!game.board[cell]) return;
  audio.unlock();
  cursor = null;
  gesture = { cell, x: event.clientX, y: event.clientY, id: event.pointerId, threshold: ui.stage.clientWidth * .037 };
  ui.stage.setPointerCapture(event.pointerId);
});
ui.stage.addEventListener('pointermove', event => {
  if (gesture?.id === event.pointerId) swipe(event);
});
ui.stage.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  if (!swipe(event)) {
    selectCell(gesture.cell);
    gesture = null;
  }
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  ui.stage.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}
ui.stage.addEventListener('keydown', event => {
  if (!game.canMove) return;
  const direction = directions[event.key];
  if (direction) {
    event.preventDefault();
    if (cursor === null) cursor = game.selected ?? game.available[0];
    else {
      let next = offsetCell(cursor, direction);
      while (next >= 0 && !game.board[next]) next = offsetCell(next, direction);
      if (next >= 0) cursor = next;
    }
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    cursor ??= game.available[0];
    selectCell(cursor);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !ui.dialog.hidden) {
    const buttons = [...ui.dialog.querySelectorAll('button:not([hidden])')];
    const from = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === from) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

for (const [index, stage] of LEVELS.entries()) {
  ui.level.add(new Option(`${String(index + 1).padStart(2, '0')}   ${stage.name}`, index + 1));
}
ui.level.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.level.value) }));
for (const [id, action] of Object.entries({ play: 'start', pause: 'pause', hint: 'hint', retry: 'restart', menu: 'menu' })) {
  ui[id].addEventListener('click', () => sendAction(action));
}
ui.continue.addEventListener('click', () => sendAction(ui.continue.dataset.action));
ui.sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  ui.sound.setAttribute('aria-pressed', enabled);
  ui['sound-label'].textContent = enabled ? 'Sound on' : 'Sound off';
});
window.addEventListener('resize', () => renderer.resize());

refresh();
renderer.draw(game, 0, cursor);
let previous;
function frame(now) {
  const dt = Math.min(MOTION.maxStep, Math.max(0, (now - (previous ?? now)) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    game.step(dt);
    messageTime = Math.max(0, messageTime - dt);
  }
  refresh();
  renderer.draw(game, dt, cursor);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function runSelfTests() {
  const tests = {
    'Ten playable stage openings': () => LEVELS.every((level, i) => {
      const test = new Game();
      test.load(i, 'playing');
      return level.pattern?.every(line => line.length === SIZE) !== false &&
        findRuns(test.board).length === 0 && !!findMove(test.board) && !!test.available;
    }),
    'Adjacent swaps and boundaries': () => {
      const test = new Game();
      test.load(0, 'playing');
      return !test.attempt(7, 8) && !test.attempt(-1, 0) && !test.attempt(0, 16) && test.attempt(...test.available);
    },
    'Non-matching swaps return without using a move': () => {
      const test = new Game();
      test.load(0, 'playing');
      const original = test.board.slice();
      for (let i = 0; i < SIZE * SIZE - 1; i++) {
        if (!adjacent(i, i + 1)) continue;
        const probe = original.slice();
        [probe[i], probe[i + 1]] = [probe[i + 1], probe[i]];
        if (findRuns(probe).length) continue;
        test.attempt(i, i + 1);
        finish(test);
        return original.every((tile, j) => tile === test.board[j]) && test.moves === test.level.moves && test.score === 0;
      }
      return false;
    },
    'Valid swap scores and refills': () => {
      const test = new Game();
      test.load(0, 'playing');
      test.attempt(...test.available);
      finish(test);
      return test.score >= 180 && test.moves === test.level.moves - 1 && test.board.every(Boolean) && !findRuns(test.board).length;
    },
    'Four creates a stripe and its blast cracks glaze': () => {
      const test = new Game();
      test.load(1, 'playing');
      const cells = [8, 9, 10, 11];
      cells.forEach(i => { test.board[i] = test.piece(0); });
      test.clear([{ cells, axis: 'row' }], [9]);
      const made = test.anim.created.get(9) === 'row';
      test.board[9].stripe = 'row';
      test.glaze[15] = 2;
      const prior = test.score;
      test.clear([{ cells: [8, 9, 10], axis: 'row' }]);
      return made && test.anim.removed.has(15) && test.glaze[15] === 1 && test.combo === 2 && test.score > prior;
    },
    'Pause freezes live simulation': () => {
      const test = new Game();
      test.load(0, 'playing');
      test.attempt(...test.available);
      test.step(.04);
      const { tick, anim } = test;
      const time = anim.time;
      test.phase = 'paused';
      test.step(.04);
      return tick === 1 && test.tick === tick && anim.time === time;
    },
    'Win takes priority on the last move and glaze is required': () => {
      const test = new Game();
      test.load(1, 'playing');
      test.moves = 0;
      test.score = test.level.goal;
      test.settle();
      const loss = test.phase === 'gameover';
      test.glaze.fill(0);
      test.settle();
      return loss && test.phase === 'victory';
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? 'Verified on an isolated board.' : 'Simulation did not meet the expected result.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}

function finish(test) {
  for (let step = 0; test.anim && step < 1200; step++) test.step(MOTION.maxStep);
}
bootstrapGameSdk('candy-match3-engine');
