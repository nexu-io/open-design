import { bootstrapGameSdk } from './sdk.js';
import { STAGES, TILES } from './config.js';
import { CubeGame, runSelfTests } from './game.js';
import { CubeRenderer } from './renderer.js';
import { CubeAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const arena = byId('arena');
const tray = byId('tray');
const modal = byId('modal');
const effects = byId('effects');
const select = byId('stage-select');
const gestureHelp = byId('gesture-help');
const game = new CubeGame();
const sound = new CubeAudio();
let renderer;
let pointer;
let keyboardTile;
let resultTimer;
const stageNumber = n => String(n).padStart(2, '0');

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function tileBadge(tile) {
  const type = TILES[tile.kind];
  const badge = document.createElement('span');
  const image = document.createElement('img');
  badge.className = 'tray-tile';
  badge.style.setProperty('--tile-color', type.color);
  image.alt = type.name;
  if (renderer) image.src = renderer.symbols[tile.kind];
  badge.append(image);
  return badge;
}

function updateTray() {
  tray.style.setProperty('--slots', game.stage.slots);
  tray.replaceChildren(...Array.from({ length: game.stage.slots }, (_, index) => {
    const slot = document.createElement('span');
    slot.className = 'slot';
    if (game.tray[index]) slot.append(tileBadge(game.tray[index]));
    return slot;
  }));
  byId('tray-count').textContent = `${game.tray.length} / ${game.stage.slots}`;
  tray.parentElement.dataset.danger = game.tray.length === game.stage.slots - 1;
}

function updateHUD() {
  byId('stage-label').textContent = `Stage ${stageNumber(game.level)} / ${STAGES.length}`;
  byId('stage-name').textContent = game.stage.name;
  byId('score').textContent = game.score.toLocaleString('en-US');
  byId('move-count').textContent = `${game.board.size} / ${game.total} cubes left`;
  byId('progress-fill').style.width = `${100 * (game.total - game.board.size) / game.total}%`;
  updateTray();
}

function updateTitle() {
  select.value = String(game.level);
  byId('stage-number').textContent = stageNumber(game.level);
  byId('stage-pick-name').textContent = game.stage.name;
  byId('stage-note').textContent = game.stage.note;
}

function announce(text) {
  byId('announce').textContent = text;
}

function showModal() {
  const phase = game.phase;
  const paused = phase === 'paused';
  const won = phase === 'win';
  byId('modal-kicker').textContent = `Stage ${stageNumber(game.level)} · ${game.stage.name}`;
  byId('modal-title').textContent = paused ? 'Paused' : won ? 'Stage clear' : 'Tray full';
  byId('modal-detail').textContent = paused ? 'Your stack is right where you left it.'
    : won ? `${game.score.toLocaleString('en-US')} points · ${game.matches} triples`
    : `${game.board.size} cubes left · ${game.score.toLocaleString('en-US')} points`;
  const primary = byId('modal-primary');
  primary.textContent = paused ? 'Resume' : !won ? 'Try again' : game.level < STAGES.length ? 'Next stage' : 'Choose a stage';
  primary.dataset.action = paused ? 'resume' : !won ? 'restart' : game.level < STAGES.length ? 'next_level' : 'title';
  byId('modal-restart').hidden = !paused;
  byId('modal-stages').hidden = primary.dataset.action === 'title';
  if (!modal.open) modal.showModal();
}

function updatePhase() {
  const ready = game.phase === 'ready';
  document.body.dataset.phase = game.phase;
  byId('launch').hidden = !ready;
  byId('hud').hidden = ready;
  byId('dock').hidden = ready;
  byId('pause').hidden = !['playing', 'paused'].includes(game.phase);
  if (game.phase === 'paused') showModal();
  else if (modal.open) modal.close();
  renderer?.resize();
}

function reset(level, phase) {
  clearTimeout(resultTimer);
  effects.replaceChildren();
  pointer = undefined;
  keyboardTile = undefined;
  game.load(level, phase);
  updateTitle();
  updateHUD();
  updatePhase();
  renderer?.load(game.board);
  if (phase === 'playing') canvas.focus({ preventScroll: true, focusVisible: false });
}

function animatePick(origin, result, previousSlots) {
  if (!origin || renderer.reduced) return;
  const end = previousSlots.at(-1);
  const matchedSlots = result.slots.map(index => previousSlots[index]).filter(Boolean);
  const destination = matchedSlots.at(-1) ?? end;
  if (destination) {
    const fly = (tile, from, to, pop) => {
      const badge = tileBadge(tile);
      badge.classList.add('fly-tile');
      const size = to.width * 0.92;
      badge.style.width = badge.style.height = `${size}px`;
      badge.style.left = `${to.x + (to.width - size) / 2}px`;
      badge.style.top = `${to.y + (to.height - size) / 2}px`;
      effects.append(badge);
      const finish = 'translate(0, 0) scale(1)';
      badge.animate([
        { transform: `translate(${from.x - to.x - to.width / 2}px, ${from.y - to.y - to.height / 2}px) scale(.78)`, opacity: .95 },
        { transform: finish, opacity: 1, offset: 0.72 },
        { transform: pop ? 'translate(0, -14px) scale(1.28)' : finish, opacity: 0 },
      ], { duration: pop ? 305 : 230, easing: 'cubic-bezier(.2,.72,.3,1)' }).onfinish = () => badge.remove();
    };
    fly(result.tile, origin, destination, result.points > 0);
    for (const slot of matchedSlots.slice(0, -1)) {
      fly(result.tile, { x: slot.x + slot.width / 2, y: slot.y + slot.height / 2 }, destination, true);
    }
  }
  if (result.points) {
    const popup = document.createElement('span');
    popup.className = 'popup';
    popup.textContent = `+${result.points}${result.combo > 1 ? `  ×${result.combo}` : ''}`;
    popup.style.left = `${Math.max(75, Math.min(innerWidth - 75, origin.x))}px`;
    popup.style.top = `${origin.y}px`;
    effects.append(popup);
    popup.animate([{ translate: '0 0', opacity: 0 }, { opacity: 1, offset: .17 }, { opacity: 1, offset: .65 },
      { translate: '0 -70px', opacity: 0 }], { duration: 780, easing: 'ease-out' }).onfinish = () => popup.remove();
  }
}

function pick(id) {
  const oldSlots = Array.from(tray.children, slot => slot.getBoundingClientRect()).slice(0, game.tray.length + 1);
  const result = game.pick(id);
  if (!result) return false;
  const origin = renderer?.remove(id, Boolean(result.points));
  if (keyboardTile === id) keyboardTile = undefined;
  sound.pick(result.tile.kind);
  if (result.points) sound.chord('match', result.combo);
  animatePick(origin, result, oldSlots);
  updateHUD();
  const name = TILES[result.tile.kind].name;
  announce(result.points ? `${name} triple. ${result.points} points.` : `${name} collected. ${game.tray.length} in tray.`);
  if (game.phase === 'win' || game.phase === 'loss') {
    updatePhase();
    resultTimer = setTimeout(() => {
      sound.chord(game.phase);
      showModal();
    }, game.phase === 'win' && !renderer?.reduced ? 540 : 230);
  }
  return true;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action ?? {};
  switch (data.type ?? data.action) {
    case 'start':
      sound.unlock();
      reset(data.level ?? game.level, 'playing');
      return true;
    case 'restart':
      sound.unlock();
      reset(game.level, 'playing');
      return true;
    case 'title':
    case 'select_level':
      reset(data.level ?? game.level, 'ready');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pointer = undefined;
      updatePhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      updatePhase();
      canvas.focus({ preventScroll: true, focusVisible: false });
      return true;
    case 'next_level':
      if (game.level >= STAGES.length) return false;
      reset(game.level + 1, 'playing');
      return true;
    case 'pick':
    case 'select_tile':
      return pick(String(data.id ?? data.tileId));
    case 'tap':
      if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return false;
      return pick(renderer?.hit(data.x, data.y));
    case 'rotate':
      if (!renderer || !['ready', 'playing'].includes(game.phase)) return false;
      renderer.rotate(Number.isFinite(data.dx) ? data.dx : 0, Number.isFinite(data.dy) ? data.dy : 0);
      return true;
    default:
      return false;
  }
}

select.replaceChildren(...STAGES.map((stage, index) => new Option(`${stageNumber(index + 1)} · ${stage.name}`, String(index + 1))));
select.addEventListener('change', () => sendAction({ type: 'select_level', level: select.value }));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('modal-primary').addEventListener('click', event => {
  const { action } = event.currentTarget.dataset;
  sendAction(action);
  if (action === 'title') select.focus();
});
byId('modal-restart').addEventListener('click', () => sendAction('restart'));
byId('modal-stages').addEventListener('click', () => {
  sendAction('title');
  select.focus();
});
modal.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') sendAction('resume');
});
byId('sound').addEventListener('click', event => {
  sound.setEnabled(!sound.enabled);
  sound.unlock();
  event.currentTarget.setAttribute('aria-pressed', String(sound.enabled));
});

canvas.addEventListener('pointerdown', event => {
  if (pointer || event.button !== 0 || !['ready', 'playing'].includes(game.phase)) return;
  sound.unlock();
  canvas.setPointerCapture(event.pointerId);
  renderer?.rotate(0, 0);
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY,
    startX: event.clientX, startY: event.clientY, moved: false, lastMove: event.timeStamp };
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id === event.pointerId) {
    const { clientX: x, clientY: y } = event;
    if (!pointer.moved && Math.hypot(x - pointer.startX, y - pointer.startY) < 7) return;
    renderer?.highlight(null);
    renderer?.rotate(x - pointer.x, y - pointer.y, true);
    Object.assign(pointer, { x, y, moved: true, lastMove: event.timeStamp });
  } else if (!pointer && event.pointerType === 'mouse' && game.phase === 'playing') {
    renderer?.highlight(renderer.hit(event.clientX, event.clientY));
  }
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  if (!pointer.moved && game.phase === 'playing') sendAction({ type: 'tap', x: event.clientX, y: event.clientY });
  else if (event.timeStamp - pointer.lastMove > 80) renderer?.rotate(0, 0);
  pointer = undefined;
});
const cancelPointer = event => {
  if (pointer?.id === event.pointerId) {
    pointer = undefined;
    renderer?.rotate(0, 0);
  }
};
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);
canvas.addEventListener('pointerleave', () => {
  if (!pointer) renderer?.highlight(null);
});
function showKeyboardHelp() {
  gestureHelp.textContent = 'Arrows rotate · [ and ] browse · Enter collects';
}

canvas.addEventListener('focus', () => {
  if (canvas.matches(':focus-visible') && game.phase === 'playing') showKeyboardHelp();
});
canvas.addEventListener('blur', () => {
  gestureHelp.textContent = 'Drag to rotate · Tap to collect';
  renderer?.highlight(null);
});
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  showKeyboardHelp();
  const directions = { ArrowLeft: [-32, 0], ArrowRight: [32, 0], ArrowUp: [0, -32], ArrowDown: [0, 32] };
  if (Object.hasOwn(directions, event.key)) {
    event.preventDefault();
    renderer?.rotate(...directions[event.key]);
  } else if (event.key === '[' || event.key === ']') {
    event.preventDefault();
    const exposed = Array.from(game.board.keys()).filter(id => game.exposed(id));
    const index = exposed.indexOf(keyboardTile);
    const offset = event.key === '[' ? -1 : 1;
    keyboardTile = exposed[index < 0 ? (offset < 0 ? exposed.length - 1 : 0) : (index + offset + exposed.length) % exposed.length];
    renderer?.highlight(keyboardTile);
    announce(TILES[game.board.get(keyboardTile).kind].name);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    sound.unlock();
    if (keyboardTile) pick(keyboardTile);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    sendAction('pause');
  }
});

try {
  renderer = new CubeRenderer(canvas, arena);
} catch {
  byId('play').disabled = true;
  byId('play').textContent = 'WebGL unavailable';
}
reset(1, 'ready');

let previousTime = 0;
function frame(now) {
  const dt = previousTime ? Math.max(0, Math.min(0.05, (now - previousTime) / 1000)) : 0;
  previousTime = now;
  game.step(dt);
  renderer?.render(dt, game.phase, Boolean(pointer?.moved));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('cube-match-3d');
