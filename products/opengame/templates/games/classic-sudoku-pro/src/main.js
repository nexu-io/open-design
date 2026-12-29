import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { colOf, rowOf, runSelfTests, Sudoku } from './game.js';
import { Renderer } from './renderer.js';
import { SudokuAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const ui = Object.fromEntries([
  'scene', 'table', 'board', 'difficulty', 'stage-name', 'stage-count', 'time', 'score', 'mistakes',
  'feedback', 'digits', 'hint-label', 'overlay', 'overlay-kicker', 'overlay-title', 'overlay-copy',
  'stage-picker', 'stage', 'primary', 'secondary',
].map((id) => [id.replace(/-([a-z])/g, (_, char) => char.toUpperCase()), byId(id)]));
const controls = Object.fromEntries(Array.from(ui.table.querySelectorAll('[data-action]'), (node) => [node.dataset.action, node]));
const game = new Sudoku();
const renderer = new Renderer(ui.scene, ui.board);
const audio = new SudokuAudio();
const numbers = new Intl.NumberFormat('en');
const reducedPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let shownPhase;
let feedback = '';
let feedbackUntil = 0;
let feedbackTone = '';

function text(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function formatTime(seconds) {
  const time = Math.floor(seconds);
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
}

function activeLevel(action) {
  const level = action.level === undefined ? game.level : action.level - 1;
  return Number.isInteger(level) && level >= 0 && level < STAGES.length ? level : game.level;
}

function load(level, phase) {
  game.load(level, phase);
  renderer.reset();
  feedback = '';
  feedbackTone = '';
  if (phase === 'playing') audio.play({ type: 'start' });
}

function announce(message, tone = '') {
  feedback = message;
  feedbackTone = tone;
  feedbackUntil = game.elapsed + 2.6;
}

function report(event) {
  if (!event) return;
  const won = game.phase === 'victory';
  renderer.react(event, won);
  audio.play(event);
  if (won) audio.play({ type: 'victory' });
  switch (event.type) {
    case 'correct':
      announce(event.combo > 1 ? `+${event.points} points · ${event.combo}× combo` : 'Correct placement');
      break;
    case 'error':
      announce(event.duplicate ? 'Conflict in a row, column, or box' : 'That digit does not fit here', 'error');
      break;
    case 'hint': announce('Hint placed'); break;
    case 'notes': announce(game.pencil ? 'Pencil notes on' : 'Pencil notes off'); break;
    case 'undo': announce('Last edit undone'); break;
    case 'erase': announce('Cell cleared'); break;
  }
}

function updateStats() {
  text(ui.time, formatTime(game.elapsed));
  text(ui.score, numbers.format(game.score));
  text(ui.mistakes, `${game.mistakes} / ${RULES.mistakeLimit}`);
  if (feedback && game.elapsed >= feedbackUntil) {
    feedback = '';
    feedbackTone = '';
    updateFeedback();
  }
}

function updateFeedback() {
  text(ui.feedback, feedback || (game.pencil ? 'Select a digit to toggle a note' : game.canEdit() ? 'Choose a digit' : 'Select an empty cell'));
  ui.feedback.dataset.tone = feedbackTone;
}

function updateUI() {
  const stage = STAGES[game.level];
  text(ui.difficulty, stage.tier);
  text(ui.stageName, stage.name);
  text(ui.stageCount, `Stage ${game.level + 1} / ${STAGES.length}`);
  text(ui.hintLabel, `Hint · ${game.hints}`);
  controls.notes.setAttribute('aria-pressed', String(game.pencil));
  controls.sound.setAttribute('aria-pressed', String(audio.enabled));
  text(controls.sound, audio.enabled ? 'Sound on' : 'Sound off');
  controls.hint.disabled = !game.hints;
  controls.undo.disabled = !game.history.length;
  controls.erase.disabled = !game.canEdit() || !(game.values[game.selected] || game.notes[game.selected]);

  const counts = Array(10).fill(0);
  game.values.forEach((value, index) => {
    if (value && value === game.solution[index]) counts[value]++;
  });
  for (const button of ui.digits.children) button.dataset.complete = String(counts[Number(button.dataset.digit)] === 9);

  const index = game.selected;
  if (index >= 0) {
    const notes = Array.from({ length: 9 }, (_, i) => i + 1).filter((digit) => game.notes[index] & (1 << digit));
    const content = game.values[index] || (notes.length ? `notes ${notes.join(', ')}` : 'empty');
    const kind = game.givens[index] ? ', given' : game.dupes.has(index) ? ', conflict' : '';
    ui.board.setAttribute('aria-label', `Sudoku board. Row ${rowOf(index) + 1}, column ${colOf(index) + 1}, ${content}${kind}`);
  }
  ui.stage.value = String(game.level + 1);
  updateFeedback();
  updateStats();
  if (shownPhase !== game.phase) updateOverlay(stage);
}

function updateOverlay(stage) {
  const previous = shownPhase;
  shownPhase = game.phase;
  document.body.dataset.phase = game.phase;
  ui.overlay.hidden = game.phase === 'playing';
  ui.table.inert = game.phase !== 'playing';
  if (ui.overlay.hidden) {
    if (previous) ui.board.focus({ preventScroll: true });
    return;
  }

  const title = game.phase === 'title';
  const last = game.level === STAGES.length - 1;
  const overlay = {
    title: ['', 'Sudoku', 'Ten puzzles from breezy to expert.', 'Play', 'start'],
    paused: [stage.name, 'On pause', 'Your time and board are right where you left them.', 'Resume', 'resume'],
    victory: [last ? 'Final stage cleared' : 'Stage cleared', last ? 'Expert finish' : 'Nicely solved',
      `${numbers.format(game.score)} points in ${formatTime(game.elapsed)}`, last ? 'Play again' : 'Next stage', last ? 'restart' : 'next_level'],
    gameover: [stage.name, 'Out of tries', `You reached ${RULES.mistakeLimit} mistakes. Give this grid another go.`, 'Try again', 'restart'],
  }[game.phase];
  const [kicker, heading, copy, label, action] = overlay;
  text(ui.overlayKicker, kicker);
  ui.overlayKicker.hidden = !kicker;
  const period = document.createElement('span');
  period.textContent = '.';
  period.setAttribute('aria-hidden', 'true');
  ui.overlayTitle.replaceChildren(heading, period);
  text(ui.overlayCopy, copy);
  ui.primary.firstChild.textContent = label + ' ';
  ui.primary.dataset.action = action;
  ui.stagePicker.hidden = !title;
  ui.secondary.hidden = title;
  if (previous) ui.primary.focus({ preventScroll: true });
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  const type = action.type ?? action.action;
  switch (type) {
    case 'start': load(activeLevel(action), 'playing'); break;
    case 'restart': load(game.level, 'playing'); break;
    case 'menu': load(game.level, 'title'); break;
    case 'select_stage':
      if (game.phase !== 'title') return false;
      load(activeLevel(action), 'title');
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.level >= STAGES.length - 1) return false;
      load(game.level + 1, 'playing');
      break;
    case 'sound': audio.toggle(); break;
    default: {
      if (game.phase !== 'playing') return false;
      const index = action.index ?? (Number.isInteger(action.row) && Number.isInteger(action.col) &&
        action.row >= 0 && action.row < 9 && action.col >= 0 && action.col < 9 ? action.row * 9 + action.col : -1);
      const commands = {
        select: () => game.select(index),
        move: () => game.move(action.x, action.z),
        digit: () => game.write(action.digit ?? action.value),
        notes: () => game.toggleNotes(),
        erase: () => game.erase(),
        undo: () => game.undo(),
        hint: () => game.hint(),
      };
      if (!Object.hasOwn(commands, type)) return false;
      const event = commands[type]();
      if (!event) return false;
      report(event);
    }
  }
  updateUI();
  return true;
}

window.__omGame = {
  getState() {
    const index = game.selected;
    const phase = reducedPhase[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: index < 0 ? 0 : colOf(index), z: index < 0 ? 0 : rowOf(index) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.level + 1, tick: game.tick, time: game.elapsed,
      mistakes: game.mistakes, hints: game.hints, combo: game.combo, filled: game.countFilled() };
  },
  sendAction,
  runSelfTests,
};

for (let digit = 1; digit <= 9; digit++) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.digit = digit;
  button.textContent = digit;
  ui.digits.append(button);
}
for (const [index, stage] of STAGES.entries()) {
  ui.stage.add(new Option(`${index + 1}. ${stage.name} · ${stage.tier}`, index + 1));
}
ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stage.value) }));
document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action], button[data-digit]');
  if (!button) return;
  audio.unlock();
  if (button.dataset.digit) sendAction({ type: 'digit', digit: Number(button.dataset.digit) });
  else sendAction(button.dataset.action);
});
ui.board.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
  const rect = ui.board.getBoundingClientRect();
  const col = Math.floor((event.clientX - rect.left) * 9 / rect.width);
  const row = Math.floor((event.clientY - rect.top) * 9 / rect.height);
  audio.unlock();
  sendAction({ type: 'select', row, col });
  ui.board.focus({ preventScroll: true });
});

const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !ui.overlay.hidden) {
    const items = Array.from(ui.overlay.querySelectorAll('select, button')).filter((node) => !node.closest('[hidden]'));
    const first = items[0];
    const last = items.at(-1);
    const current = document.activeElement;
    if (!items.includes(current) || (event.shiftKey ? current === first : current === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
    return;
  }
  if (event.altKey || event.metaKey || event.ctrlKey || event.target === ui.stage) return;
  const key = event.key;
  const direction = arrows[key];
  let action;
  if (key === 'Escape' && game.phase === 'paused') action = 'resume';
  else if (game.phase !== 'playing') return;
  else if (direction) action = { type: 'move', x: direction[0], z: direction[1] };
  else if (/^[1-9]$/.test(key)) action = { type: 'digit', digit: Number(key) };
  else if (key === 'Backspace' || key === 'Delete' || key === '0') action = 'erase';
  else if (key.toLowerCase() === 'n') action = 'notes';
  else if (key === 'Escape') action = 'pause';
  if (!action) return;
  event.preventDefault();
  audio.unlock();
  if (!event.repeat || direction) sendAction(action);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

updateUI();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(ui.table);
window.addEventListener('resize', () => renderer.resize());

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  updateStats();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('classic-sudoku-pro');
