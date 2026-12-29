import { bootstrapGameSdk } from './sdk.js';
import { DIRECTIONS, MODES, SETTINGS, STAGES } from './config.js';
import { PipeGame, runSelfTests } from './game.js';
import { PipeRenderer } from './renderer.js';
import { PipeAudio } from './audio.js';

const game = new PipeGame();
const audio = new PipeAudio();
const ids = [
  'board', 'backdrop', 'moves', 'score', 'supply-label', 'supply', 'meter', 'sound', 'pause',
  'stage-number', 'stage-count', 'stage-name', 'status', 'overlay', 'sheet-title', 'sheet-copy',
  'selectors', 'stage-picker', 'mode-picker', 'primary', 'secondary', 'tip',
];
const ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const view = new PipeRenderer(ui.board, ui.backdrop);
const pad = (number, length = 2) => String(number).padStart(length, '0');
let keyboardCell = -1;
let lastPhase = '';

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

const panels = {
  title: { title: 'Start a circuit', action: 'start', button: 'Play' },
  paused: { title: 'Flow paused', action: 'resume', button: 'Resume', copy: 'Your circuit is held in place.' },
  gameover: { title: 'Pressure lost', action: 'restart', button: 'Try again', copy: 'The timer ran out before the circuit sealed.' },
};

function updatePanel() {
  const playing = game.phase === 'playing';
  const title = game.phase === 'title';
  ui.pause.hidden = !playing;
  ui.overlay.hidden = playing;
  ui.board.tabIndex = playing ? 0 : -1;
  ui.selectors.hidden = !title;
  ui.secondary.hidden = title;
  ui.secondary.firstElementChild.hidden = game.phase === 'gameover';
  if (playing) return;

  const finalStage = game.level === STAGES.length - 1;
  const panel = game.phase === 'victory' ? {
    title: finalStage ? 'Waterworks online' : 'Circuit sealed',
    action: finalStage ? 'menu' : 'next_level',
    button: finalStage ? 'Choose a stage' : 'Next stage',
    copy: `${game.moves} ${game.moves === 1 ? 'turn' : 'turns'} · ${game.score.toLocaleString('en-US')} points`,
  } : panels[game.phase];
  setText(ui['sheet-title'], panel.title);
  ui['sheet-copy'].hidden = !panel.copy;
  setText(ui['sheet-copy'], panel.copy ?? '');
  ui.primary.dataset.action = panel.action;
  setText(ui.primary.firstElementChild, panel.button);
  ui.secondary.lastElementChild.hidden = panel.action === 'menu';
}

function updateHud() {
  if (game.phase !== lastPhase) {
    lastPhase = game.phase;
    updatePanel();
  }
  const stats = game.stats();
  const pressure = game.mode === 'pressure';
  const flowPercent = Math.round((stats.connected - 1) / (stats.total - 1) * 100);
  const meter = pressure ? Math.ceil(game.remaining / SETTINGS.pressureSeconds[game.level] * 100) : flowPercent;
  setText(ui.moves, pad(stats.moves));
  setText(ui.score, pad(stats.score, 4));
  setText(ui['supply-label'], pressure ? 'Time left' : 'Flow');
  setText(ui.supply, pressure ? `${stats.secondsLeft}s` : `${pad(flowPercent)}%`);
  if (ui.meter.style.width !== `${meter}%`) ui.meter.style.width = `${meter}%`;
  setText(ui['stage-number'], pad(stats.level));
  setText(ui['stage-name'], STAGES[game.level].name);

  const [status, label] = {
    title: ['idle', 'Standby'],
    paused: ['idle', 'Paused'],
    victory: ['flow', 'Flowing'],
    gameover: ['loss', 'Pressure lost'],
  }[game.phase] ?? (game.flow.sealed
    ? ['flow', 'Pressurizing']
    : ['leak', `${stats.leaks} ${stats.leaks === 1 ? 'leak' : 'leaks'}`]);
  if (ui.status.dataset.status !== status) ui.status.dataset.status = status;
  setText(ui.status, label);
  setText(ui.tip, game.phase === 'victory' ? 'All joints sealed' : 'Tap to turn 90°');
}

function selectPreview(level, mode) {
  if (game.phase !== 'title' || !Number.isInteger(level) || !STAGES[level] || !Object.hasOwn(MODES, mode)) return false;
  game.load(level, mode, 'title');
  ui['stage-picker'].value = level;
  ui['mode-picker'].value = mode;
  return true;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  switch (input?.type) {
    case 'start':
    case 'restart': {
      const start = input.type === 'start';
      if (!game.start(start ? input.level ?? game.level : game.level, start ? input.mode ?? game.mode : game.mode)) return false;
      break;
    }
    case 'pick_stage':
      if (!selectPreview(input.level ?? game.level, input.mode ?? game.mode)) return false;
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
      if (game.phase !== 'victory' || !game.start(game.level + 1)) return false;
      break;
    case 'menu':
      game.load(game.level, game.mode, 'title');
      ui['stage-picker'].value = game.level;
      ui['mode-picker'].value = game.mode;
      break;
    case 'rotate':
    case 'tap': {
      const { x, z } = input;
      const { width, height } = game.board;
      const coordinates = Number.isInteger(x) && Number.isInteger(z) && x >= 0 && x < width && z >= 0 && z < height;
      const turned = game.rotate(input.index ?? (coordinates ? z * width + x : -1));
      if (!turned) return false;
      if (view.board !== game.board) view.reset(game.board);
      view.turn(turned);
      audio.turn(turned.combo);
      updateHud();
      return true;
    }
    default:
      return false;
  }
  keyboardCell = -1;
  updateHud();
  return true;
}

window.__omGame = Object.freeze({
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
});

STAGES.forEach((stage, index) => ui['stage-picker'].add(new Option(`${pad(index + 1)} · ${stage.name}`, index)));
Object.entries(MODES).forEach(([id, name]) => ui['mode-picker'].add(new Option(name, id)));
setText(ui['stage-count'], pad(STAGES.length));
updateHud();
view.draw(game, 0);

for (const picker of [ui['stage-picker'], ui['mode-picker']]) {
  picker.addEventListener('change', () => sendAction({
    type: 'pick_stage', level: Number(ui['stage-picker'].value), mode: ui['mode-picker'].value,
  }));
}

function activate(type) {
  audio.unlock();
  if (!sendAction(type)) return;
  (game.phase === 'playing' ? ui.board : ui.primary).focus({ preventScroll: true });
}

ui.primary.addEventListener('click', () => activate(ui.primary.dataset.action));
ui.pause.addEventListener('click', () => activate('pause'));
ui.secondary.addEventListener('click', event => {
  const { action } = event.target.dataset;
  if (action) activate(action);
});
ui.sound.addEventListener('click', () => {
  audio.mute(!audio.muted);
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  setText(ui.sound.lastElementChild, audio.muted ? 'Sound off' : 'Sound on');
});

ui.board.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const rect = ui.board.getBoundingClientRect();
  keyboardCell = -1;
  audio.unlock();
  sendAction({ type: 'rotate', index: view.hit(event.clientX - rect.left, event.clientY - rect.top) });
});

const arrows = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
ui.board.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = arrows.indexOf(event.key);
  if (direction !== -1) {
    event.preventDefault();
    const { width, height, tiles } = game.board;
    const tile = tiles[keyboardCell] ?? tiles[game.board.source];
    const [dx, dy] = DIRECTIONS[direction];
    const x = Math.max(0, Math.min(width - 1, tile.x + dx));
    const y = Math.max(0, Math.min(height - 1, tile.y + dy));
    keyboardCell = y * width + x;
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    sendAction({ type: 'rotate', index: keyboardCell });
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (game.phase === 'playing') activate('pause');
  else if (game.phase === 'paused') activate('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && sendAction('pause')) audio.pressure(0, 0, false);
});

const resize = new ResizeObserver(() => view.resize());
resize.observe(ui.board);
resize.observe(ui.backdrop);

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, SETTINGS.maxStep));
  previous = now;
  const result = game.step(dt);
  if (result === 'victory') {
    view.clear();
    audio.clear();
  } else if (result === 'gameover') {
    audio.runDry();
  }
  const focusResult = result && document.activeElement === ui.board;
  const playing = game.phase === 'playing';
  audio.pressure(playing ? game.flow.distance.size / game.board.total : 0, playing ? game.flow.leaks.length : 0, playing && game.flow.sealed);
  updateHud();
  if (focusResult) ui.primary.focus({ preventScroll: true });
  view.draw(game, dt, document.activeElement === ui.board ? keyboardCell : -1);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('pipe-twist-flow');
