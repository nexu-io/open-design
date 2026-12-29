import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, LEVELS, PALETTE, WIDTH, trayBox } from './config.js';
import { runSelfTests, YarnGame } from './game.js';
import { YarnRenderer } from './renderer.js';
import { LoomAudio } from './audio.js';

const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const canvas = elements.loom;
const game = new YarnGame();
const renderer = new YarnRenderer(canvas);
const audio = new LoomAudio();
const defaultInstruction = 'Match three bundles in one tray.';
let now = performance.now() / 1000;
let focus = 0;
let keyboard = false;
let instruction = defaultInstruction;
let resultAction = '';

function renderHud() {
  const { phase, level, levelIndex, score, moves } = game;
  const ready = phase === 'ready';
  const dialog = ['paused', 'win', 'loss'].includes(phase);
  elements['title-screen'].hidden = !ready;
  elements['game-hud'].hidden = ready;
  elements['game-hud'].inert = dialog;
  elements['result-layer'].hidden = !dialog;
  canvas.inert = ready || dialog;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;

  elements.stage.value = String(levelIndex);
  elements.previous.disabled = levelIndex === 0;
  elements.following.disabled = levelIndex === LEVELS.length - 1;
  elements['stage-number'].textContent = `PATTERN ${String(levelIndex + 1).padStart(2, '0')} / ${LEVELS.length}`;
  elements['pattern-name'].textContent = level.name;
  elements.score.textContent = score.toLocaleString('en');
  elements.moves.textContent = level.budget - moves;
  elements.moves.classList.toggle('low', level.budget - moves <= 3);
  if (elements.instruction.textContent !== instruction) elements.instruction.textContent = instruction;
  elements.undo.disabled = !game.history.length;
  elements.sound.setAttribute('aria-pressed', String(!audio.muted));
  elements['sound-label'].textContent = audio.muted ? 'Muted' : 'Sound';
  if (!dialog) return;

  const last = levelIndex === LEVELS.length - 1;
  const exhausted = moves >= level.budget;
  const copy = {
    paused: ['On the loom', 'Paused', 'Your tapestry is right where you left it.', 'Resume', 'resume'],
    win: ['Pattern complete', last ? 'Collection complete' : 'Beautifully woven',
      `${level.name} · ${score.toLocaleString('en')} points`, last ? 'Choose a pattern' : 'Next pattern', last ? 'patterns' : 'next_level'],
    loss: ['Round ended', exhausted ? 'Out of moves' : 'Threads tangled',
      exhausted ? 'Undo a move or start the pattern again.' : 'No trays can take the exposed wool.', 'Try again', 'restart'],
  };
  const [eyebrow, title, caption, button, action] = copy[phase];
  elements['result-stage'].textContent = eyebrow;
  elements['result-title'].textContent = title;
  elements['result-copy'].textContent = caption;
  elements['result-primary'].textContent = button;
  resultAction = action;
  elements['result-undo'].hidden = phase !== 'loss' || !game.history.length;
  elements.patterns.hidden = action === 'patterns';
}

function load(index, phase) {
  game.load(index, phase);
  renderer.clear();
  focus = 0;
  instruction = defaultInstruction;
}

function handleEvent(event) {
  if (!event) return false;
  renderer.event(event, game, now);
  audio.play(event);
  const messages = {
    pick: () => `${PALETTE[event.color].name} picked up. Choose a matching or empty tray.`,
    cancel: () => defaultInstruction,
    blocked: () => 'Choose a matching tray with room, or an empty one.',
    move: () => defaultInstruction,
    stitch: () => `${PALETTE[event.color].name} patch woven.${event.combo > 1 ? `  ×${event.combo} combo.` : ''}`,
    undo: () => 'Move undone. Choose a tray.',
  };
  instruction = messages[event.type]();
  if (game.phase === 'win') audio.play({ type: 'win' });
  return event.type !== 'blocked';
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const previousPhase = game.phase;
  const name = input.type ?? input.action;
  let accepted = false;
  switch (name) {
    case 'start':
      if (game.phase !== 'ready') return false;
      load(game.levelIndex, 'playing');
      accepted = true;
      break;
    case 'restart':
      load(game.levelIndex, 'playing');
      accepted = true;
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      accepted = true;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      accepted = true;
      break;
    case 'next_level':
      if (game.phase !== 'win' || game.levelIndex === LEVELS.length - 1) return false;
      load(game.levelIndex + 1, 'playing');
      accepted = true;
      break;
    case 'patterns':
      load(game.levelIndex, 'ready');
      accepted = true;
      break;
    case 'select_level': {
      const index = input.index ?? (Number.isInteger(input.level) ? input.level - 1 : -1);
      if (game.phase !== 'ready' || !Number.isInteger(index) || !LEVELS[index]) return false;
      load(index, 'ready');
      accepted = true;
      break;
    }
    case 'select':
    case 'tap':
      accepted = handleEvent(game.choose(input.index ?? input.tray ?? focus));
      break;
    case 'move':
    case 'transfer':
      accepted = handleEvent(game.move(input.from, input.to));
      break;
    case 'undo':
      accepted = handleEvent(game.undo());
      break;
    case 'mute':
      audio.setMuted(typeof input.muted === 'boolean' ? input.muted : !audio.muted);
      if (!audio.muted) audio.unlock();
      accepted = true;
      break;
    default:
      return false;
  }
  renderHud();
  if (previousPhase !== game.phase) {
    if (game.phase === 'playing') canvas.focus({ preventScroll: true });
    else if (game.phase === 'ready') elements.play.focus({ preventScroll: true });
    else elements['result-primary'].focus({ preventScroll: true });
  }
  return accepted;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: game.phase,
      result: ['win', 'loss'].includes(game.phase) ? game.phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.levelIndex + 1, tick: game.tick, moves: game.moves,
      movesLeft: game.level.budget - game.moves, stitches: game.stitches,
      totalStitches: game.total, filledPixels: game.cells.size, combo: game.combo, elapsed: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

LEVELS.forEach(({ name }, index) => {
  elements.stage.add(new Option(`${String(index + 1).padStart(2, '0')}  ·  ${name}`, index));
});

function activate(action) {
  audio.unlock();
  return sendAction(action);
}

['restart', 'undo', 'pause', 'patterns'].forEach(action => {
  elements[action].addEventListener('click', () => activate(action));
});
elements.play.addEventListener('click', () => activate('start'));
elements.sound.addEventListener('click', () => sendAction('mute'));
elements['result-primary'].addEventListener('click', () => activate(resultAction));
elements['result-undo'].addEventListener('click', () => activate('undo'));
elements.stage.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(elements.stage.value) }));
elements.previous.addEventListener('click', () => sendAction({ type: 'select_level', index: game.levelIndex - 1 }));
elements.following.addEventListener('click', () => sendAction({ type: 'select_level', index: game.levelIndex + 1 }));

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  keyboard = false;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * WIDTH / rect.width;
  const y = (event.clientY - rect.top) * HEIGHT / rect.height;
  const index = game.trays.findIndex((_, position) => {
    const box = trayBox(position, game.trays.length);
    return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
  });
  if (index >= 0) {
    focus = index;
    activate({ type: 'tap', index });
  }
});

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const columns = game.trays.length <= 6 ? 3 : 4;
  const distance = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
  if (distance !== undefined) {
    event.preventDefault();
    keyboard = true;
    focus = (focus + distance + game.trays.length) % game.trays.length;
    const tray = game.trays[focus];
    instruction = tray.length
      ? `Tray ${focus + 1}, ${tray.length} bundles, ${PALETTE[tray.at(-1)].name} on top.`
      : `Tray ${focus + 1}, empty.`;
    renderHud();
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    keyboard = true;
    activate({ type: 'tap', index: focus });
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key !== 'Tab' || elements['result-layer'].hidden) return;
  const buttons = [...elements['result-layer'].querySelectorAll('button:not([hidden])')];
  const first = buttons.at(0);
  const last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

function sizeCanvas() {
  const { width, height } = canvas.getBoundingClientRect();
  const scale = Math.min(devicePixelRatio || 1, 2.5);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  renderer.draw(game, now, keyboard && document.activeElement === canvas ? focus : -1);
}

function frame(timestamp) {
  const time = timestamp / 1000;
  const dt = Math.max(0, Math.min(.05, time - now));
  now = time;
  game.update(dt);
  renderer.draw(game, now, keyboard && document.activeElement === canvas ? focus : -1);
  requestAnimationFrame(frame);
}

renderHud();
new ResizeObserver(sizeCanvas).observe(canvas);
sizeCanvas();
requestAnimationFrame(frame);
bootstrapGameSdk('yarn-sort-color');
