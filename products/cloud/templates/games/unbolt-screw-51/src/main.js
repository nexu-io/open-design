import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { HEIGHT, HIT_RADIUS, LEVELS, MAX_STEP, SOCKETS, STAGES, WIDTH } from './config.js';
import { Game, runSelfTests } from './game.js';
import { BenchAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('board');
const title = byId('title');
const hud = byId('hud');
const tools = byId('tools');
const stagePicker = byId('stage');
const scrim = byId('scrim');
const dialogAction = byId('dialog-action');
const dialogBack = byId('dialog-back');
const hint = byId('hint');
const STORAGE_SLOT = 'screw-unbolt-51';
const pad = (value) => String(value).padStart(2, '0');

let saved = {};
try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {}; } catch {}
function saveSound() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ sound: audio.enabled })); } catch {}
}

const renderer = new Renderer(canvas);
const audio = new BenchAudio(saved.sound !== false);
let stage = 0;
let keyboardSocket = null;
let phaseShown;
let terminalTime = 0;
const game = new Game();
game.onEvent = (event) => {
  renderer.effect(event, game);
  audio.play(event);
  if (event.type === 'reset') {
    terminalTime = 0;
    keyboardSocket = null;
  }
  if (event.type === 'empty') hint.textContent = 'Pick a bolt first.';
};

function showStage(index) {
  stage = index;
  const { first, count } = STAGES[index];
  stagePicker.value = index;
  byId('range').textContent = `${pad(first + 1)}–${pad(first + count)}`;
  game.reset(first, 'title');
}

function renderHud() {
  title.hidden = game.phase !== 'title';
  hud.hidden = !title.hidden;
  tools.hidden = game.phase !== 'playing';
  const { score, level, movesLeft, plates } = game.stats();
  byId('chapter').textContent = game.level.name;
  byId('level').textContent = `Puzzle ${pad(level)} / ${LEVELS.length}`;
  byId('moves').textContent = movesLeft;
  byId('plates').textContent = plates;
  byId('score').textContent = score;
  byId('meter').style.width = `${movesLeft / game.level.limit * 100}%`;
  byId('undo').disabled = !game.history.length;
  byId('sound').setAttribute('aria-pressed', String(audio.enabled));
  byId('sound').textContent = audio.enabled ? 'Sound on' : 'Sound off';

  if (game.phase === 'playing') {
    hint.textContent = game.selected === null
      ? (movesLeft <= 3 ? 'Plan your last moves carefully.' : 'Pick a bolt to lift.')
      : 'Tap a glowing empty socket.';
  }
}

function renderDialog() {
  const { phase } = game;
  if (phase === phaseShown) return;
  const terminal = phase === 'victory' || phase === 'gameover';
  if (terminal && terminalTime < (renderer.motion.matches ? 0 : .57)) return;

  phaseShown = phase;
  const modal = terminal || phase === 'paused';
  scrim.hidden = !modal;
  canvas.inert = modal || phase === 'title';
  if (!modal) return;
  const last = game.index === LEVELS.length - 1;
  const win = phase === 'victory';
  byId('dialog-label').textContent = phase === 'paused' ? game.level.name : `Puzzle ${pad(game.index + 1)}`;
  byId('dialog-title').textContent = phase === 'paused' ? 'On hold' :
    win ? (last ? 'Final jig cleared' : 'All clear') : 'Out of moves';
  byId('dialog-copy').textContent = phase === 'paused' ? 'Your puzzle is right where you left it.' :
    win ? `${game.moves} moves · ${game.score} points` :
      `${game.remaining} ${game.remaining === 1 ? 'plate is' : 'plates are'} still pinned.`;
  dialogAction.textContent = phase === 'paused' ? 'Resume' : win ? (last ? 'Play again' : 'Next puzzle') : 'Try again';
  dialogAction.focus({ preventScroll: true });
}

function sync() {
  renderHud();
  renderDialog();
}

function nearestSocket(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
  let nearest = -1, distance = HIT_RADIUS ** 2;
  for (const id of game.level.sockets) {
    const socket = SOCKETS[id];
    const squared = (x - socket.x) ** 2 + (y - socket.y) ** 2;
    if (squared <= distance) {
      distance = squared;
      nearest = id;
    }
  }
  return nearest;
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  const type = action.type ?? action.action;
  let handled = true;
  switch (type) {
    case 'start': {
      const level = Number.isInteger(action.level) ? action.level - 1 : game.index;
      if (!LEVELS[level]) return false;
      game.reset(level);
      break;
    }
    case 'restart': game.reset(game.index); break;
    case 'pause': handled = game.pause(); break;
    case 'resume': handled = game.resume(); break;
    case 'next_level': handled = game.next(); break;
    case 'undo': handled = game.undo(); break;
    case 'select_stage':
      if (!Number.isInteger(action.stage) || !STAGES[action.stage]) return false;
      showStage(action.stage);
      break;
    case 'menu':
      showStage(game.level.stage);
      break;
    case 'move':
    case 'relocate': handled = game.relocate(action.from, action.to); break;
    case 'tap':
    case 'select': {
      const socket = Number.isInteger(action.socket) ? action.socket : nearestSocket(action.x, action.y ?? action.z);
      handled = game.tap(socket);
      if (handled) sync();
      return handled;
    }
    case 'primary':
      return sendAction(game.phase === 'title' ? 'start' : game.phase === 'paused' ? 'resume' :
        game.phase === 'victory' && game.index < LEVELS.length - 1 ? 'next_level' :
        game.phase === 'victory' || game.phase === 'gameover' ? 'restart' :
        { type: 'tap', socket: keyboardSocket ?? game.level.sockets[0] });
    default: return false;
  }

  sync();
  return handled;
}

// All bridge methods are available before the first frame or any asset load.
window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

for (const [index, { name }] of STAGES.entries()) {
  stagePicker.add(new Option(`${pad(index + 1)} · ${name}`, index));
}
stagePicker.addEventListener('change', () => sendAction({ type: 'select_stage', stage: Number(stagePicker.value) }));

function activate(type) {
  audio.unlock();
  const handled = sendAction(type);
  if (handled && game.phase === 'playing' && !['undo', 'tap'].includes(type)) {
    canvas.focus({ preventScroll: true });
  }
  if (handled && game.phase === 'title') byId('play').focus({ preventScroll: true });
}

for (const [id, type] of [['play', 'start'], ['pause', 'pause'], ['restart', 'restart'], ['undo', 'undo'],
  ['dialog-action', 'primary'], ['dialog-back', 'menu']]) {
  byId(id).addEventListener('click', () => activate(type));
}
byId('sound').addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  if (audio.enabled) {
    audio.unlock();
    audio.play({ type: 'select' });
  }
  saveSound();
  renderHud();
});
canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  keyboardSocket = null;
  canvas.focus({ preventScroll: true });
  audio.unlock();
  const rect = canvas.getBoundingClientRect();
  sendAction({
    type: 'tap',
    x: (event.clientX - rect.left) / rect.width * WIDTH,
    y: (event.clientY - rect.top) / rect.height * HEIGHT,
  });
});
canvas.addEventListener('blur', () => { keyboardSocket = null; });

const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};
canvas.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    sendAction('primary');
    return;
  }
  if (!Object.hasOwn(directions, event.key)) return;
  event.preventDefault();
  const [axisX, axisY] = directions[event.key];
  if (keyboardSocket === null) {
    keyboardSocket = game.level.sockets.find((id) => game.hasBolt(id)) ?? game.level.sockets[0];
  } else {
    const origin = SOCKETS[keyboardSocket];
    let best = Infinity;
    let next = keyboardSocket;
    for (const id of game.level.sockets) {
      const { x, y } = SOCKETS[id];
      const dx = x - origin.x, dy = y - origin.y;
      const forward = dx * axisX + dy * axisY;
      const across = dx * axisY + dy * axisX;
      const cost = forward + Math.abs(across) * 2.4;
      if (forward > 0 && cost < best) {
        best = cost;
        next = id;
      }
    }
    keyboardSocket = next;
  }
  hint.textContent = `${game.hasBolt(keyboardSocket) ? 'Bolt' : 'Empty socket'} selected by cursor. Enter to use.`;
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    activate(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !scrim.hidden) {
    event.preventDefault();
    (document.activeElement === dialogAction ? dialogBack : dialogAction).focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

showStage(stage);
sync();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(MAX_STEP, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  const terminal = game.phase === 'victory' || game.phase === 'gameover';
  if (terminal) {
    terminalTime += dt;
    renderDialog();
  }
  renderer.update(dt, game.phase === 'paused');
  renderer.draw(game, keyboardSocket);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('unbolt-screw-51');
