import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { SPECIES, STAGES, TUNING } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('ocean');
const renderer = new Renderer(canvas);
const audio = new ReefAudio();
const STORAGE_SLOT = 'onet-fish:sound';
const game = new Game(onGameEvent);
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

const stageSelect = byId('stage');
const screen = byId('title-screen');
const hud = byId('hud');
const tools = byId('tools');
const dialog = byId('dialog');
const dialogButton = byId('dialog-main');
const pauseButton = byId('pause');
const soundButton = byId('sound');
const feedback = byId('feedback');
const clock = byId('clock');
const air = byId('air');
const modes = Array.from(document.querySelectorAll('[data-mode]'));
let drawnPhase = '';
let previousTime;
let noticeUntil = 0;
let victoryUntil = 0;
let pauseFocus = null;
let keyboardCell = null;

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.selected?.x ?? 0, z: game.selected?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score,
      level: game.stage + 1,
      pairs: game.pairs,
      totalPairs: game.total,
      combo: game.combo,
      timeLeft: game.mode === 'timed' ? game.remaining : 0,
      elapsed: game.elapsed,
      tick: game.tick,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function showNotice(text, duration = 2) {
  setText(feedback, text);
  noticeUntil = renderer.elapsed + duration;
}

function onGameEvent(event) {
  renderer.event(event);
  audio.play(event);
  switch (event.type) {
    case 'start':
      keyboardCell = null;
      renderer.cursor = null;
      victoryUntil = 0;
      showNotice('Connect identical fish in two turns or fewer.', 6);
      break;
    case 'select':
      showNotice(SPECIES[game.board[event.cell.y][event.cell.x]].name + ' selected.');
      break;
    case 'miss': {
      const [first, second] = event.cells;
      showNotice(game.board[first.y][first.x] === game.board[second.y][second.x]
        ? 'That route is blocked.' : 'Find another fish of the same kind.');
      break;
    }
    case 'hint':
      showNotice('The glowing fish can connect.');
      break;
    case 'shuffle':
      showNotice(event.automatic ? 'No open pairs. The current reshuffled the reef.' : 'The current reshuffled the fish.');
      break;
    case 'match':
      showNotice(event.combo > 1 ? `×${event.combo} combo · +${event.points} points` : `+${event.points} points`, 1.3);
      break;
    case 'win':
      victoryUntil = renderer.elapsed + (renderer.reduced ? 0 : .55);
      break;
  }
}

function dispatch(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const name = data.type ?? data.action;
  if (name === 'toggle_sound') {
    setSound(!audio.muted);
    return true;
  }
  const changed = game.action(name, data);
  if (changed) sync();
  return changed;
}

function setSound(muted) {
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  soundButton.setAttribute('aria-pressed', String(muted));
  soundButton.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  soundButton.title = muted ? 'Unmute sound' : 'Mute sound';
  byId('sound-wave').setAttribute('d', muted ? 'm16 9 5 6m0-6-5 6' : 'M16 9a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12');
  try { sdkStorage.setItem(STORAGE_SLOT, muted ? 'off' : 'on'); } catch {}
}

function renderDialog() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = game.stage === STAGES.length - 1;
  setText(byId('dialog-label'), paused ? 'DIVE PAUSED' : won ? 'DIVE COMPLETE' : 'OUT OF AIR');
  setText(byId('dialog-title'), paused ? 'Take a breath' : won ? (final ? 'The reef is clear!' : 'Reef cleared!') : 'Back to the surface');
  setText(byId('dialog-copy'), paused ? 'Your fish and progress are right here.' : won
    ? `${game.pairs} pairs cleared · ${game.score.toLocaleString()} points`
    : `You found ${game.pairs} of ${game.total} pairs.`);
  const action = paused ? 'resume' : won && !final ? 'next_level' : won ? 'menu' : 'restart';
  dialogButton.dataset.action = action;
  setText(dialogButton, paused ? 'RESUME' : won ? (final ? 'STAGE SELECT' : 'NEXT STAGE') : 'TRY AGAIN');
  byId('retry').hidden = action === 'restart';
  byId('menu').hidden = action === 'menu';
}

function sync() {
  const stage = STAGES[game.stage];
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const modal = !title && !playing && (game.phase !== 'victory' || renderer.elapsed >= victoryUntil);
  const wasModal = !dialog.hidden;
  screen.hidden = !title;
  hud.hidden = title;
  tools.hidden = title;
  pauseButton.hidden = !playing;
  soundButton.inert = modal;
  tools.inert = !playing;
  dialog.hidden = !modal;
  canvas.tabIndex = playing ? 0 : -1;
  canvas.setAttribute('aria-hidden', String(!playing));

  if (title) {
    stageSelect.value = String(game.stage);
    setText(byId('stage-count'), `${String(game.stage + 1).padStart(2, '0')} / ${STAGES.length}`);
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
  } else {
    setText(byId('stage-name'), stage.name);
    setText(byId('depth'), `STAGE ${String(game.stage + 1).padStart(2, '0')} · ${stage.depth} M BELOW`);
    setText(byId('score'), game.score.toLocaleString());
    setText(byId('pairs'), `${game.pairs} / ${game.total}`);
    setText(byId('clock-label'), game.mode === 'timed' ? 'AIR LEFT' : 'MODE');
    updateMeter();
  }

  if (modal && (!wasModal || drawnPhase !== game.phase)) {
    pauseFocus = document.activeElement;
    renderDialog();
    dialogButton.focus({ preventScroll: true });
  } else if (wasModal && !modal) {
    const target = playing ? (pauseFocus === pauseButton ? pauseButton : canvas) : byId('play');
    target.focus({ preventScroll: true });
  }
  drawnPhase = game.phase;
}

function updateMeter() {
  const timed = game.mode === 'timed';
  const seconds = Math.ceil(game.remaining);
  setText(clock, timed ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Relaxed');
  const fraction = timed ? game.remaining / STAGES[game.stage].seconds : game.pairs / game.total;
  air.style.transform = `scaleX(${fraction})`;
  air.classList.toggle('low', timed && fraction < .22);
}

function initiate(action) {
  audio.unlock();
  dispatch(action);
}

try {
  if (sdkStorage.getItem(STORAGE_SLOT) === 'off') setSound(true);
} catch {}

STAGES.forEach((stage, index) => {
  stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, String(index)));
});
stageSelect.addEventListener('change', () => dispatch({ type: 'select_stage', stage: Number(stageSelect.value) }));
for (const button of modes) button.addEventListener('click', () => dispatch({ type: 'set_mode', mode: button.dataset.mode }));
byId('play').addEventListener('click', () => initiate('start'));
pauseButton.addEventListener('click', () => dispatch('pause'));
soundButton.addEventListener('click', () => dispatch('toggle_sound'));
dialogButton.addEventListener('click', () => initiate(dialogButton.dataset.action));
byId('retry').addEventListener('click', () => initiate('restart'));
byId('menu').addEventListener('click', () => dispatch('menu'));
byId('hint').addEventListener('click', () => initiate('hint'));
byId('shuffle').addEventListener('click', () => initiate('shuffle'));

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const bounds = canvas.getBoundingClientRect();
  const cell = renderer.cellAt(event.clientX - bounds.left, event.clientY - bounds.top, game.board);
  if (!cell) return;
  event.preventDefault();
  renderer.cursor = null;
  initiate({ type: 'tap', ...cell });
});
canvas.addEventListener('focus', () => {
  if (game.phase !== 'playing') return;
  const firstRow = game.board.findIndex(row => row.some(type => type !== null));
  keyboardCell ??= { x: game.board[firstRow].findIndex(type => type !== null), y: firstRow };
  renderer.cursor = keyboardCell;
});
canvas.addEventListener('blur', () => { renderer.cursor = null; });
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || !keyboardCell) return;
  const directions = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] };
  const move = directions[event.key];
  if (move) {
    event.preventDefault();
    const x = Math.max(0, Math.min(game.board[0].length - 1, keyboardCell.x + move[0]));
    const y = Math.max(0, Math.min(game.board.length - 1, keyboardCell.y + move[1]));
    keyboardCell = renderer.cursor = { x, y };
    const type = game.board[y][x];
    showNotice(`Row ${y + 1}, column ${x + 1} · ${SPECIES[type]?.name ?? 'Open water'}`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    initiate({ type: 'tap', ...keyboardCell });
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') initiate('resume');
    return;
  }
  if (event.key === 'Tab' && !dialog.hidden) {
    const buttons = Array.from(dialog.querySelectorAll('button:not([hidden])'));
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(TUNING.maxStep, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  game.update(dt);
  renderer.draw(game, dt);
  if (renderer.elapsed >= noticeUntil && game.phase === 'playing') setText(feedback, 'Clear every pair to finish the dive.');
  if (game.phase !== drawnPhase || (game.phase === 'victory' && dialog.hidden && renderer.elapsed >= victoryUntil)) sync();
  else if (game.phase === 'playing' && game.mode === 'timed') updateMeter();
  requestAnimationFrame(frame);
}

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('onet-fish');
