import { bootstrapGameSdk } from './sdk.js';
import { COINS, LEVELS, MAX_FRAME_SECONDS } from './config.js';
import { CoinGame, runSelfTests } from './game.js';
import { MintRenderer } from './renderer.js';
import { MintAudio } from './audio.js';

const nodes = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const canvas = nodes.scene;
const game = new CoinGame();
const renderer = new MintRenderer(canvas);
const audio = new MintAudio();
const defaultHint = 'Tap a stack, then a matching or empty well.';
let hint = defaultHint;
let focused = 0;
let keyboard = false;
let hover = -1;
let revealAt = 0;
let resultAction = '';
let secondaryAction = '';

function ui() {
  const ready = game.phase === 'ready';
  const result = ['paused', 'win', 'loss'].includes(game.phase);
  const showResult = result && renderer.clock >= revealAt;
  const wasHidden = nodes['result-screen'].hidden;
  nodes['title-screen'].hidden = !ready;
  nodes.hud.hidden = ready;
  nodes.hud.inert = result;
  nodes['result-screen'].hidden = !showResult;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  nodes.stage.value = game.index;
  nodes['stage-label'].textContent = `${String(game.index + 1).padStart(2, '0')} / ${String(LEVELS.length).padStart(2, '0')} · ${game.level.name}`;
  nodes.score.textContent = game.score.toLocaleString('en');
  nodes.minted.textContent = `${game.merges} / ${game.goal}`;
  nodes.moves.textContent = game.moves;
  if (nodes.guidance.textContent !== hint) nodes.guidance.textContent = hint;
  nodes.undo.disabled = !game.history.length;
  nodes.sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  nodes.sound.setAttribute('aria-pressed', String(!audio.muted));
  if (!showResult) return;

  const last = game.index === LEVELS.length - 1;
  const [label, title, copy, primary, action, secondary, secondAction] = {
    paused: ['ROUND ON HOLD', 'Paused', 'Your tray is right where you left it.', 'Resume', 'resume', 'Restart', 'restart'],
    win: [game.level.name, last ? 'Collection complete' : 'Freshly minted',
      `${game.merges} mints in ${game.moves} moves · ${game.score.toLocaleString('en')} points`,
      last ? 'Play again' : 'Next stage', last ? 'restart' : 'next_level', 'Replay', 'restart'],
    loss: [game.level.name, 'No room left', 'Undo your last move to free a well, or start the tray again.',
      'Try again', 'restart', 'Undo', 'undo'],
  }[game.phase];
  nodes['result-label'].textContent = label;
  nodes['result-title'].textContent = title;
  nodes['result-copy'].textContent = copy;
  nodes['result-primary'].textContent = primary;
  nodes['result-secondary'].textContent = secondary;
  nodes['result-secondary'].hidden = (game.phase === 'win' && last) || (game.phase === 'loss' && !game.history.length);
  resultAction = action;
  secondaryAction = secondAction;
  if (wasHidden) nodes['result-primary'].focus({ preventScroll: true });
}

function load(index, phase) {
  game.load(index, phase);
  renderer.clear();
  revealAt = 0;
  focused = 0;
  hover = -1;
  hint = defaultHint;
  if (phase === 'playing') audio.play({ type: 'start' });
}

function feedback(event) {
  if (!event) return false;
  const duration = renderer.event(event, game);
  audio.play(event, duration);
  if (event.type === 'pick') hint = `${COINS[event.color].name} selected. Choose a lit well.`;
  if (event.type === 'blocked') hint = 'Choose an empty well or a matching one with room.';
  if (event.type === 'cancel' || event.type === 'undo' || event.type === 'move') hint = defaultHint;
  if (event.type === 'undo') revealAt = 0;
  if (event.merged) {
    const tier = game.vault[event.color] === 1 ? 'II' : 'III';
    hint = `${COINS[event.color].name} tier ${tier} minted${event.combo > 1 ? ` · ×${event.combo} combo` : ''}.`;
  }
  if (game.phase === 'win') {
    revealAt = renderer.clock + duration + .53;
    audio.play({ type: 'win' }, duration + .12);
  }
  if (game.phase === 'loss') revealAt = renderer.clock + duration;
  return event.type !== 'blocked';
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const previous = game.phase;
  let accepted = true;
  switch (input.type ?? input.action) {
    case 'start':
      if (game.phase !== 'ready') return false;
      load(game.index, 'playing');
      break;
    case 'restart':
      load(game.index, 'playing');
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      revealAt = 0;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'win' || game.index + 1 >= LEVELS.length) return false;
      load(game.index + 1, 'playing');
      break;
    case 'stages':
      load(game.index, 'ready');
      break;
    case 'select_level': {
      const index = input.index ?? (input.level - 1);
      if (game.phase !== 'ready' || !Number.isInteger(index) || !LEVELS[index]) return false;
      load(index, 'ready');
      break;
    }
    case 'tap':
    case 'select':
      accepted = feedback(game.choose(input.index ?? input.slot ?? focused));
      break;
    case 'move':
    case 'transfer':
      accepted = feedback(game.move(input.from, input.to));
      break;
    case 'undo':
      accepted = feedback(game.undo());
      break;
    case 'mute':
      audio.toggle(typeof input.muted === 'boolean' ? input.muted : !audio.muted);
      break;
    default:
      return false;
  }
  ui();
  if (game.phase === 'playing' && (previous !== game.phase || input.type === 'restart')) canvas.focus({ preventScroll: true });
  if (game.phase === 'ready' && previous !== game.phase) nodes.play.focus({ preventScroll: true });
  return accepted;
}

window.__omGame = {
  getState() {
    const { phase } = game;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, moves: game.moves,
      merges: game.merges, goal: game.goal, combo: game.combo, elapsed: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

function activate(action) {
  audio.unlock();
  return sendAction(action);
}

LEVELS.forEach(({ name }, index) => {
  nodes.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index));
});
nodes.stage.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(nodes.stage.value) }));
for (const [id, action] of Object.entries({ play: 'start', undo: 'undo', sound: 'mute', pause: 'pause', stages: 'stages' })) {
  nodes[id].addEventListener('click', () => activate(action));
}
nodes['result-primary'].addEventListener('click', () => activate(resultAction));
nodes['result-secondary'].addEventListener('click', () => activate(secondaryAction));

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  const index = renderer.hit(event.clientX, event.clientY, game.wells.length);
  if (index < 0) return;
  keyboard = false;
  focused = index;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  activate({ type: 'tap', index });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || game.phase !== 'playing') return;
  hover = renderer.hit(event.clientX, event.clientY, game.wells.length);
  canvas.style.cursor = hover >= 0 ? 'pointer' : 'default';
});
canvas.addEventListener('pointerleave', () => { hover = -1; });
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const delta = { ArrowUp: -3, ArrowDown: 3, ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (delta) {
    event.preventDefault();
    keyboard = true;
    focused = (focused + delta + game.wells.length) % game.wells.length;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    keyboard = true;
    if (!event.repeat) activate({ type: 'tap', index: focused });
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && game.phase === 'playing') activate('pause');
  else if (event.key === 'Escape' && game.phase === 'paused') activate('resume');
  if (event.key === 'Tab' && !nodes['result-screen'].hidden) {
    const controls = [...nodes['result-screen'].querySelectorAll('button:not([hidden])')];
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
ui();
let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.step(dt);
  renderer.render(game, dt, keyboard && document.activeElement === canvas ? focused : -1, game.phase === 'playing' ? hover : -1);
  if (revealAt && renderer.clock >= revealAt) {
    revealAt = 0;
    ui();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('coin-sort-chill');
