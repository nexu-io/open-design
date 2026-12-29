import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTE, PROTOCOL_PHASES, STEP_LIMIT } from './config.js';
import { Game, pure, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { LabAudio } from './audio.js';

const find = id => document.getElementById(id);
const setText = (id, value) => { find(id).textContent = value; };
const number = value => String(value).padStart(2, '0');
const game = new Game();
const canvas = find('scene');
const renderer = new Renderer(canvas);
const audio = new LabAudio();
const shell = find('game');
const stagePicker = find('stage');
const modal = find('modal');
const undoButton = document.querySelector('[data-action="undo"]');
const extraButton = document.querySelector('[data-action="extra_tube"]');
let keyboardIndex = 0;
let keyboardActive = false;
let notice = '';
let previousPhase = null;
let layoutDirty = true;
let heroRect;

window.__omGame = {
  getState() {
    const phase = PROTOCOL_PHASES[game.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

LEVELS.forEach(({ name, grade }, index) => {
  stagePicker.add(new Option(`${number(index + 1)} · ${name} / ${grade}`, index + 1));
});

function describeVial(index) {
  const tube = game.board[index];
  if (!tube) return '';
  const contents = tube.slice().reverse().map(hue => PALETTE[hue].name).join(', ');
  return `Vial ${index + 1}, ${tube.length ? `${pure(tube) ? 'pure, ' : ''}top to bottom: ${contents}` : 'empty'}`;
}

function updateHint() {
  const guidance = game.pour ? 'Pouring…'
    : game.blocked && game.extra ? 'No useful pours left. Try Undo or a spare vial.'
    : game.selected >= 0 ? 'Pick an empty vial or match the top color.'
    : 'Tap a vial to lift it.';
  const description = keyboardActive && game.phase === 'playing' ? describeVial(keyboardIndex) : '';
  const text = [description, notice || guidance].filter(Boolean).join('. ');
  if (find('hint').textContent !== text) setText('hint', text);
}

function modalButton(id, type, label) {
  const button = find(id);
  button.hidden = !type;
  button.dataset.action = type ?? '';
  button.textContent = label ?? '';
}

function updateModal() {
  const { phase } = game;
  if (phase === 'paused') {
    setText('modal-kicker', 'PAUSED');
    setText('modal-title', 'Take a breather');
    setText('modal-copy', 'Your vials will be here when you resume.');
    modalButton('modal-primary', 'resume', 'Resume');
    modalButton('modal-secondary', 'restart', 'Restart stage');
  } else if (phase === 'victory') {
    const hasNext = game.level < LEVELS.length - 1;
    setText('modal-kicker', hasNext ? 'STAGE COMPLETE' : 'FINAL STAGE COMPLETE');
    setText('modal-title', hasNext ? 'Perfectly pure' : 'Full spectrum');
    setText('modal-copy', `${game.moves} pours · ${game.score} points · Best combo ×${game.bestCombo}`);
    modalButton('modal-primary', hasNext ? 'next_level' : 'restart', hasNext ? 'Next stage' : 'Replay stage');
    modalButton('modal-secondary');
  } else if (phase === 'gameover') {
    setText('modal-kicker', 'OUT OF MOVES');
    setText('modal-title', 'A tricky blend');
    setText('modal-copy', 'Undo your last pour or start this stage over.');
    modalButton('modal-primary', 'undo', 'Undo last pour');
    modalButton('modal-secondary', 'restart', 'Restart stage');
  } else {
    if (modal.open) modal.close();
    return;
  }
  if (!modal.open) modal.showModal();
}

function updateUI() {
  const { phase, level, moves, score, extra, pour } = game;
  const stage = LEVELS[level];
  if (phase !== previousPhase) {
    shell.dataset.phase = phase;
    find('title').hidden = phase !== 'title';
    find('play').hidden = phase === 'title';
    canvas.tabIndex = phase === 'playing' ? 0 : -1;
    find('footer-caption').textContent = phase === 'title' ? 'A COLOR SORT PUZZLE' : 'CHROMA POUR LAB';
    updateModal();
    if (phase === 'title' && previousPhase !== null) document.querySelector('[data-action="start"]').focus({ preventScroll: true });
    previousPhase = phase;
    layoutDirty = true;
  }
  if (phase === 'title') {
    stagePicker.value = level + 1;
    return;
  }
  const { pure: sealed, colors } = game.stats();
  setText('stage-number', `STAGE ${number(level + 1)} / ${number(LEVELS.length)}`);
  setText('stage-name', stage.name);
  setText('grade', stage.grade);
  setText('pure', `${sealed} / ${colors}`);
  setText('moves', number(moves));
  setText('score', score);
  setText('extra-label', extra ? 'Spare vial' : 'Spare used');
  undoButton.disabled = !moves || !!pour;
  extraButton.disabled = !extra || !!pour;
  updateHint();
}

function measureLayout() {
  if (!layoutDirty) return;
  layoutDirty = false;
  renderer.resize();
  if (game.phase === 'title') heroRect = find('hero').getBoundingClientRect();
  else renderer.layout(find('board').getBoundingClientRect(), game.board.length);
}

function collectEvents() {
  if (!game.events.length) return false;
  for (const event of game.events.splice(0)) {
    if (event.reason) notice = event.reason;
    renderer.handle(event);
    audio.play(event);
  }
  return true;
}

function sendAction(action) {
  const { type } = typeof action === 'string' ? { type: action } : action ?? {};
  notice = '';
  const accepted = game.dispatch(action);
  if (accepted && ['start', 'restart', 'title', 'next_level', 'select_stage'].includes(type)) {
    renderer.clearEffects();
    keyboardIndex = 0;
    layoutDirty = true;
  }
  if (accepted && type === 'extra_tube') layoutDirty = true;
  if (accepted && type === 'resume') audio.unlock();
  collectEvents();
  updateUI();
  return accepted;
}

shell.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  const type = button.dataset.action;
  if (sendAction(type) && game.phase === 'playing' && ['start', 'restart', 'resume', 'next_level'].includes(type)) {
    keyboardActive = button.matches(':focus-visible');
    canvas.focus({ preventScroll: true });
    updateHint();
  }
});
stagePicker.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stagePicker.value) }));
find('sound').addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  audio.unlock();
  const button = find('sound');
  button.setAttribute('aria-pressed', String(audio.enabled));
  button.lastChild.textContent = audio.enabled ? ' Sound on' : ' Sound off';
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  keyboardActive = false;
  canvas.focus({ preventScroll: true });
  audio.unlock();
  measureLayout();
  const rect = canvas.getBoundingClientRect();
  const index = renderer.hit(event.clientX - rect.left, event.clientY - rect.top);
  if (index >= 0) {
    keyboardIndex = index;
    sendAction({ type: 'tap', index });
  } else if (game.selected >= 0) sendAction({ type: 'tap', index: game.selected });
  else updateHint();
});

canvas.addEventListener('focus', () => {
  if (canvas.matches(':focus-visible')) keyboardActive = true;
  if (game.phase === 'playing') updateHint();
});
canvas.addEventListener('blur', () => {
  keyboardActive = false;
  if (game.phase === 'playing') updateHint();
});
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    measureLayout();
    keyboardActive = true;
    const current = renderer.geometry[keyboardIndex];
    const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key);
    const sign = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
    let best = Infinity;
    renderer.geometry.forEach((vial, index) => {
      const dx = vial.x - current.x, dy = vial.y - current.y;
      const primary = (horizontal ? dx : dy) * sign;
      const secondary = Math.abs(horizontal ? dy : dx);
      if (primary <= 1 || (horizontal && secondary > 1)) return;
      const distance = primary + secondary * .85;
      if (distance < best) {
        best = distance;
        keyboardIndex = index;
      }
    });
    notice = '';
    updateHint();
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    keyboardActive = true;
    audio.unlock();
    sendAction({ type: 'tap', index: keyboardIndex });
  } else if (event.key === 'Escape') sendAction('pause');
});
modal.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(() => { layoutDirty = true; }).observe(shell);
window.addEventListener('resize', () => { layoutDirty = true; });
updateUI();
measureLayout();

let last = performance.now();
let clock = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(STEP_LIMIT, (now - last) / 1000));
  last = now;
  if (game.phase !== 'paused') clock += dt;
  game.step(dt);
  if (collectEvents() || previousPhase !== game.phase) updateUI();
  measureLayout();
  renderer.draw(game, dt, clock, heroRect, keyboardActive ? keyboardIndex : -1);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('water-sort-puzzle');
