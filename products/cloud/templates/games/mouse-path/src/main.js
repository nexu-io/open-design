import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { MousePath, runSelfTests } from './game.js';
import { PantryRenderer } from './renderer.js';
import { PantryAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const board = byId('board');
const title = byId('title-screen');
const play = byId('play-screen');
const stageDialog = byId('stage-dialog');
const statusDialog = byId('status-dialog');
const stageGrid = byId('stage-grid');
const STORAGE_SLOT = 'mouse-path-v2';
const renderer = new PantryRenderer(canvas, byId('hero'), board);

function readProgress() {
  try {
    const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
    return {
      selected: Number.isInteger(data.selected) && LEVELS[data.selected] ? data.selected : 0,
      cleared: Array.isArray(data.cleared) ? data.cleared.filter(i => Number.isInteger(i) && LEVELS[i]) : [],
      sound: data.sound !== false,
    };
  } catch {
    return { selected: 0, cleared: [], sound: true };
  }
}

const progress = readProgress();
const audio = new PantryAudio(progress.sound);
const game = new MousePath(onGameEvent);
let pointer = null;
let revealTimer = 0;
let keyboardCell = 0;
let bumpTime = -Infinity;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function saveProgress() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress));
  } catch {
    // Private browsing or an embedded sandbox may prevent saving.
  }
}

function onGameEvent(event, data) {
  if (event === 'load') {
    clearTimeout(revealTimer);
    revealTimer = 0;
    renderer.clear();
    pointer = null;
    keyboardCell = game.level.pairs[0][0];
    progress.selected = game.levelIndex;
    saveProgress();
    return;
  }
  renderer.burst(event, data, game.level.size);
  audio.play(event, data);
  if (event === 'link') {
    byId('announcement').textContent = `Route linked. ${game.linked} of ${game.routes.length}.`;
  } else if (event === 'win') {
    if (!progress.cleared.includes(game.levelIndex)) progress.cleared.push(game.levelIndex);
    saveProgress();
    revealTimer = setTimeout(() => {
      revealTimer = 0;
      syncScreen();
    }, RULES.clearRevealMs);
  }
}

function syncHud() {
  const { routes, totalRoutes, filled, totalCells, score, level } = game.getStats();
  const percent = Math.round(filled * 100 / totalCells);
  byId('stage-label').textContent = `STAGE ${String(level).padStart(2, '0')} / ${LEVELS.length}`;
  byId('stage-name').textContent = game.level.name;
  byId('routes').textContent = `${routes} / ${totalRoutes}`;
  byId('coverage').textContent = `${percent}%`;
  byId('progress').value = percent;
  byId('score').textContent = String(score);
  byId('instruction').textContent = routes === totalRoutes && filled < totalCells
    ? 'Reroute a trail to fill the empty squares.' : 'Guide each mouse to its matching cheese.';
  byId('undo').disabled = game.history.length === 0;
  const sound = byId('sound');
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', audio.enabled);
}

function syncScreen() {
  const ready = game.phase === 'ready';
  title.hidden = !ready;
  play.hidden = ready;
  byId('selection').textContent = `${String(game.levelIndex + 1).padStart(2, '0')} · ${game.level.name}`;
  if (!ready) syncHud();
  if (!ready && stageDialog.open) stageDialog.close();

  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  if (!paused && (!won || revealTimer)) {
    if (statusDialog.open) statusDialog.close();
    return;
  }

  const lastStage = game.levelIndex === LEVELS.length - 1;
  byId('status-kicker').textContent = paused ? 'TAKE A BREATHER' : `STAGE ${String(game.levelIndex + 1).padStart(2, '0')} COMPLETE`;
  byId('status-title').textContent = paused ? 'Paused' : lastStage ? 'A grand feast!' : 'Cheese secured!';
  byId('status-detail').textContent = paused ? 'Your trails will be here when you return.' : `${game.score} points · Every square filled`;
  byId('status-primary').textContent = paused ? 'RESUME' : lastStage ? 'PLAY AGAIN' : 'NEXT STAGE';
  if (!statusDialog.open) statusDialog.showModal();
}

function sendAction(action) {
  const phase = game.phase;
  if (!game.action(action)) return false;
  syncScreen();
  if (game.phase === 'paused') pointer = null;
  if (game.phase === 'ready' && phase !== 'ready') byId('start').focus();
  if (phase === 'ready' && game.phase === 'playing' && action === 'start' && document.activeElement?.id === 'start') {
    board.focus({ preventScroll: true });
  }
  return true;
}

function stagePicker() {
  const buttons = LEVELS.map((stage, index) => {
    const button = document.createElement('button');
    const number = document.createElement('span');
    number.className = 'stage-number';
    number.textContent = String(index + 1).padStart(2, '0');
    button.type = 'button';
    button.append(number, document.createTextNode(stage.name));
    if (index === game.levelIndex) button.setAttribute('aria-current', 'true');
    if (progress.cleared.includes(index)) {
      button.append(document.createTextNode(' ✓'));
      button.setAttribute('aria-label', `${index + 1}, ${stage.name}, cleared`);
    }
    button.addEventListener('click', () => {
      sendAction({ type: 'select_stage', level: index + 1 });
      stageDialog.close();
    });
    return button;
  });
  stageGrid.replaceChildren(...buttons);
  stageDialog.showModal();
  buttons[game.levelIndex].focus();
}

byId('start').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
byId('stages').addEventListener('click', stagePicker);
byId('undo').addEventListener('click', () => sendAction('undo'));
byId('restart').addEventListener('click', () => sendAction('restart'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('sound').addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  progress.sound = audio.enabled;
  saveProgress();
  syncHud();
});
byId('status-home').addEventListener('click', () => sendAction('home'));
byId('status-primary').addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction({ type: 'start', level: 1 });
});
statusDialog.addEventListener('cancel', event => {
  event.preventDefault();
  sendAction(game.phase === 'paused' ? 'resume' : 'home');
});

function gridPoint(event, grid) {
  const bounds = canvas.getBoundingClientRect();
  const clamp = value => Math.max(-.75, Math.min(grid.size + .75, value));
  return {
    x: clamp((event.clientX - bounds.left - grid.x) / grid.step),
    y: clamp((event.clientY - bounds.top - grid.y) / grid.step),
  };
}

function cellAt(x, y, size) {
  return x >= 0 && y >= 0 && x < size && y < size ? y * size + x : -1;
}

function bump(cell) {
  if (cell < 0 || game.active < 0 || performance.now() - bumpTime < 105) return;
  bumpTime = performance.now();
  onGameEvent('bump', { cell });
}

// Walk each crossed grid edge so a fast swipe can still fill every intermediate tile.
function traverse(from, to, size) {
  let x = Math.floor(from.x), y = Math.floor(from.y);
  const endX = Math.floor(to.x), endY = Math.floor(to.y);
  const dx = to.x - from.x, dy = to.y - from.y;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const strideX = dx === 0 ? Infinity : 1 / Math.abs(dx);
  const strideY = dy === 0 ? Infinity : 1 / Math.abs(dy);
  let edgeX = dx === 0 ? Infinity : Math.abs((x + (sx > 0 ? 1 : 0) - from.x) / dx);
  let edgeY = dy === 0 ? Infinity : Math.abs((y + (sy > 0 ? 1 : 0) - from.y) / dy);
  while ((x !== endX || y !== endY) && game.active >= 0) {
    if (y === endY || (x !== endX && edgeX <= edgeY)) {
      x += sx;
      edgeX += strideX;
    } else {
      y += sy;
      edgeY += strideY;
    }
    const cell = cellAt(x, y, size);
    if (cell >= 0 && !game.trace(cell)) bump(cell);
  }
}

canvas.addEventListener('pointerdown', event => {
  if (pointer || event.button !== 0 || game.phase !== 'playing') return;
  const grid = renderer.layout(game.level.size);
  if (!grid.step) return;
  const point = gridPoint(event, grid);
  const cell = cellAt(Math.floor(point.x), Math.floor(point.y), grid.size);
  if (cell < 0) return;
  event.preventDefault();
  audio.unlock();
  if (document.activeElement === board) board.blur();
  if (!sendAction({ type: 'begin_path', cell })) {
    bump(cell);
    return;
  }
  pointer = { id: event.pointerId, point };
  canvas.setPointerCapture(event.pointerId);
});

function followPointer(event) {
  if (pointer?.id !== event.pointerId || game.phase !== 'playing') return;
  const grid = renderer.layout(game.level.size);
  if (!grid.step) return;
  const points = event.getCoalescedEvents?.();
  for (const sample of points?.length ? points : [event]) {
    const point = gridPoint(sample, grid);
    traverse(pointer.point, point, grid.size);
    pointer.point = point;
  }
  syncScreen();
}

canvas.addEventListener('pointermove', followPointer);
canvas.addEventListener('pointerup', event => {
  followPointer(event);
  if (pointer?.id === event.pointerId) pointer = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

board.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (!sendAction({ type: 'begin_path', cell: keyboardCell })) bump(keyboardCell);
    return;
  }
  const direction = {
    ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1],
  }[event.key];
  if (!direction) return;
  event.preventDefault();
  const size = game.level.size;
  const cell = cellAt(keyboardCell % size + direction[0], Math.floor(keyboardCell / size) + direction[1], size);
  if (cell < 0) return;
  keyboardCell = cell;
  const owner = game.owners[cell];
  const kind = game.level.pairs[owner]?.indexOf(cell) ?? -1;
  const names = ['Pink', 'Gold', 'Mint', 'Violet', 'Blue', 'Orange', 'Lime'];
  const content = kind === 0 ? `${names[owner]} mouse` : kind === 1 ? `${names[owner]} cheese` :
    owner >= 0 ? `${names[owner]} trail` : 'Empty square';
  byId('announcement').textContent = `${content}, row ${Math.floor(cell / size) + 1}, column ${cell % size + 1}.`;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && game.phase === 'playing') sendAction('pause');
});

game.load(progress.selected, 'ready');
syncScreen();
renderer.resize();
window.addEventListener('resize', () => {
  pointer = null;
  renderer.resize();
});

let lastFrame;
function frame(now) {
  const dt = Math.min(RULES.maxFrameSeconds, Math.max(0, (now - (lastFrame ?? now)) / 1000));
  lastFrame = now;
  game.step(dt);
  renderer.keyboardCell = document.activeElement === board ? keyboardCell : -1;
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mouse-path');
