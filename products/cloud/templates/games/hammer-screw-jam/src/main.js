import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, STAGES, STEP_LIMIT, WIDTH } from './config.js';
import { runSelfTests, ScrewGame } from './game.js';
import { Renderer } from './renderer.js';
import { WorkshopAudio } from './audio.js';

const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = new ScrewGame();
const shell = document.querySelector('.game');
const ui = Object.fromEntries(Array.from(shell.querySelectorAll('[id]'), (node) => [node.id, node]));
const renderer = new Renderer(ui.board, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = new WorkshopAudio();

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level + 1, moves: game.moves,
      movesLeft: game.movesLeft, boards: game.remaining, combo: game.combo, bestCombo: game.bestCombo,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = stageLabel(index) + ' · ' + stage.name;
  ui.stages.appendChild(option);
}

let outcomeMain = '';
let outcomeAlt = '';
let notice = '';
let keyboardSocket = null;
let shownPhase = 'title';

function stageLabel(index) {
  return String(index + 1).padStart(2, '0');
}

function openStage(level) {
  game.load(level);
  ui.stages.value = String(level);
  renderer.reset();
  notice = '';
  keyboardSocket = null;
}

function showStages() {
  game.load(game.level, 'title');
  renderer.reset();
  notice = '';
  keyboardSocket = null;
}

function activeLevel(payload) {
  if (payload.level === undefined) return Number(ui.stages.value);
  const level = Number(payload.level);
  return Number.isInteger(level) && level >= 1 && level <= STAGES.length ? level - 1 : null;
}

function sendAction(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  if (!payload || typeof payload !== 'object') return false;
  let handled = true;
  switch (payload.type ?? payload.action) {
    case 'start': {
      const level = activeLevel(payload);
      if (level === null) return false;
      openStage(level);
      break;
    }
    case 'restart':
      openStage(game.level);
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= STAGES.length - 1) return false;
      openStage(game.level + 1);
      break;
    case 'pause':
      if (game.phase !== 'playing' || game.finish) return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'stages':
      showStages();
      break;
    case 'undo':
      handled = game.undo();
      if (handled) notice = '';
      break;
    case 'cancel':
      if (game.phase !== 'playing') return false;
      game.selected = null;
      notice = '';
      break;
    case 'tap': {
      const { x, y } = payload;
      if (payload.id === undefined &&
        (!Number.isFinite(x) || !Number.isFinite(y) || x < 24 || x > 366 || y < 103 || y > 623)) return false;
      handled = game.tap(payload.id ?? game.hit(x, y)?.id);
      if (handled) notice = '';
      break;
    }
    default:
      return false;
  }
  flushEvents();
  syncHud();
  return handled;
}

function flushEvents() {
  const events = game.drainEvents();
  renderer.events(events);
  for (const event of events) {
    if (event.type === 'blocked') {
      notice = game.exposed(event.socket) ? 'Pick up a screw first.' : 'A board covers this hole.';
    }
    audio.play(event);
  }
}

function syncHud() {
  const title = game.phase === 'title';
  const dialog = ['paused', 'victory', 'gameover'].includes(game.phase);
  const changed = shownPhase !== game.phase;
  shownPhase = game.phase;
  shell.dataset.phase = shownPhase;
  ui.title.hidden = !title;
  ui.hud.hidden = title;
  ui.controls.hidden = title;
  ui.pause.hidden = shownPhase !== 'playing';
  ui.pause.disabled = Boolean(game.finish);
  ui.scrim.hidden = !dialog;
  ui.board.tabIndex = shownPhase === 'playing' ? 0 : -1;
  shell.querySelector('.masthead').inert = dialog;
  ui.controls.inert = dialog;
  ui.undo.disabled = !game.history.length || game.finish?.phase === 'victory';
  ui['stage-number'].textContent = 'Stage ' + stageLabel(game.level) + ' / ' + STAGES.length;
  ui['stage-name'].textContent = game.stage.name;
  ui.moves.textContent = game.movesLeft;
  ui.moves.classList.toggle('low', game.movesLeft <= 2);
  ui.boards.textContent = game.remaining;
  ui.score.textContent = game.score.toLocaleString();
  ui.hint.textContent = game.finish?.phase === 'victory' ? 'All boards released.' :
    notice || (game.selected ? 'Tap a glowing hole to seat the screw.' : 'Tap a screw to lift it.');

  if (dialog) {
    const final = game.level === STAGES.length - 1;
    const details = {
      paused: [
        'Take a breather', 'Paused', 'Your workbench is ready when you are.',
        'Resume', 'resume', 'Restart stage', 'restart',
      ],
      victory: [
        'Stage ' + stageLabel(game.level) + ' cleared', final ? 'Workshop complete' : 'Nice work!',
        game.score.toLocaleString() + ' points · ' + game.moves + ' moves used',
        final ? 'Stage select' : 'Next stage', final ? 'stages' : 'next_level', 'Replay stage', 'restart',
      ],
      gameover: [
        'Stage ' + stageLabel(game.level), game.movesLeft ? 'Workbench jammed' : 'Out of moves',
        'Undo your last move or start the stage again.',
        'Undo last move', 'undo', 'Restart stage', 'restart',
      ],
    }[game.phase];
    [ui['result-tag'].textContent, ui['result-title'].textContent, ui['result-copy'].textContent,
      ui['result-main'].textContent, outcomeMain, ui['result-alt'].textContent, outcomeAlt] = details;
    if (changed) ui['result-main'].focus({ preventScroll: true });
  } else if (changed) {
    (title ? ui.play : ui.board).focus({ preventScroll: true });
  }
}

function click(id, action) {
  ui[id].addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}

click('play', 'start');
click('pause', 'pause');
click('undo', 'undo');
click('restart', 'restart');
click('stages-button', 'stages');
click('result-main', () => outcomeMain);
click('result-alt', () => outcomeAlt);

ui.stages.addEventListener('change', () => {
  game.load(Number(ui.stages.value), 'title');
});

ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) audio.unlock();
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

ui.board.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const rect = ui.board.getBoundingClientRect();
  audio.unlock();
  keyboardSocket = null;
  sendAction({
    type: 'tap',
    x: (event.clientX - rect.left) * WIDTH / rect.width,
    y: (event.clientY - rect.top) * HEIGHT / rect.height,
  });
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'paused') sendAction('resume');
    else if (game.selected) sendAction('cancel');
    else sendAction('pause');
    return;
  }
  if (event.key === 'Tab' && !ui.scrim.hidden) {
    event.preventDefault();
    (document.activeElement === ui['result-main'] ? ui['result-alt'] : ui['result-main']).focus();
    return;
  }
  if (event.target !== ui.board || game.phase !== 'playing') return;
  const arrows = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
  if (arrows.includes(event.key)) {
    event.preventDefault();
    const options = game.sockets.filter((socket) => game.exposed(socket));
    options.sort((a, b) => a.y - b.y || a.x - b.x);
    if (!options.length) return;
    const index = options.findIndex(({ id }) => id === keyboardSocket);
    const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
    keyboardSocket = options[index < 0 ? 0 : (index + step + options.length) % options.length].id;
    notice = game.occupied.has(keyboardSocket) ? 'Screw focused. Press Enter to lift it.' :
      game.selected ? 'Open hole focused. Press Enter to seat the screw.' : 'Open hole focused.';
    syncHud();
  } else if (keyboardSocket && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    audio.unlock();
    sendAction({ type: 'tap', id: keyboardSocket });
  }
});

new ResizeObserver(([{ contentRect }]) => {
  renderer.resize(contentRect.width, contentRect.height);
}).observe(shell);

let previous = null;
function frame(now) {
  const dt = previous === null ? 0 : Math.max(0, Math.min(STEP_LIMIT, (now - previous) / 1000));
  previous = now;
  if (document.hidden) {
    requestAnimationFrame(frame);
    return;
  }
  game.update(dt);
  if (game.events.length) {
    flushEvents();
    syncHud();
  }
  const focus = document.activeElement === ui.board ? game.sockets.find(({ id }) => id === keyboardSocket) : null;
  renderer.frame(game, dt, focus);
  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => {
  previous = null;
  audio.setBackgrounded(document.hidden);
});

syncHud();
requestAnimationFrame(frame);
bootstrapGameSdk('hammer-screw-jam');
