import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { MAX_FRAME, SIZE, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { GRID, Renderer, TRAY, VIEW } from './renderer.js';
import { Sound } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const title = byId('title');
const hud = byId('hud');
const dialog = byId('status');
const stageSelect = byId('stage');
const nextButton = byId('continue');
const retry = byId('retry');
const hint = byId('hint');
const announcement = byId('announcement');
const game = new Game();
const sound = new Sound();
const renderer = new Renderer(canvas);
const STORAGE_SLOT = 'opengame.block-blast.endless-best';
const number = new Intl.NumberFormat('en-US');
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const stageNumber = index => String(index + 1).padStart(2, '0');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

let best = 0;
try { best = Number(sdkStorage.getItem(STORAGE_SLOT)) || 0; } catch { /* Storage can be unavailable. */ }
let endless = false;
let selection = null;
let pointerId = null;
let resultDelay = 0;
let nextAction = 'resume';

STAGES.forEach((stage, index) => stageSelect.add(new Option(`${stageNumber(index)} / ${stage.name}`, index)));

function updateMenu() {
  const stage = STAGES[Number(stageSelect.value)];
  byId('stages').setAttribute('aria-pressed', String(!endless));
  byId('endless').setAttribute('aria-pressed', String(endless));
  byId('stage-label').hidden = endless;
  byId('brief').textContent = endless
    ? 'Play until no piece fits.' : `Clear ${stage.goal} lines in ${stage.moves} moves.`;
}

function updateHud() {
  const { stage, level, score, lines, moves } = game;
  byId('stage-name').textContent = level < 0 ? 'Endless' : `${stageNumber(level)} / ${stage.name}`;
  byId('score').textContent = number.format(score);
  byId('target-label').textContent = stage.goal ? 'LINES' : 'LINES CLEARED';
  byId('lines').textContent = stage.goal ? `${lines} / ${stage.goal}` : lines;
  byId('moves-label').textContent = stage.moves ? 'MOVES LEFT' : 'BEST';
  byId('moves').textContent = stage.moves ? stage.moves - moves : number.format(best);
  const progress = byId('progress');
  progress.parentElement.hidden = !stage.goal;
  progress.style.width = `${stage.goal ? Math.min(100, lines / stage.goal * 100) : 0}%`;
}

function clearSelection() {
  const captured = pointerId;
  pointerId = null;
  selection = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
}

function showStatus() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const hasNext = won && game.level + 1 < STAGES.length;
  byId('status-label').textContent = paused ? 'INTERMISSION' : won ? 'STAGE COMPLETE' : 'RUN COMPLETE';
  byId('status-title').textContent = paused ? 'Paused' : won ? (hasNext ? 'Stage cleared' : 'Circuit mastered') : game.reason;
  byId('status-copy').textContent = paused ? game.stage.name :
    `${number.format(game.score)} points · ${game.lines} lines cleared`;
  nextAction = paused ? 'resume' : hasNext ? 'next_level' : won ? 'menu' : 'restart';
  nextButton.textContent = paused ? 'Resume' : hasNext ? 'Next stage' : won ? 'Stage select' : 'Try again';
  retry.hidden = nextAction === 'restart';
  byId('menu').hidden = nextAction === 'menu';
  if (!dialog.open) dialog.showModal();
  nextButton.focus({ preventScroll: true });
}

function start(level = game.level) {
  if (!Number.isInteger(level) || level < -1 || level >= STAGES.length) return false;
  clearSelection();
  if (dialog.open) dialog.close();
  endless = level < 0;
  if (!endless) stageSelect.value = String(level);
  game.reset(level);
  resultDelay = 0;
  renderer.clear();
  title.hidden = true;
  hud.hidden = false;
  hint.textContent = 'Drag a piece onto the grid.';
  announcement.textContent = '';
  updateHud();
  canvas.focus({ preventScroll: true });
  return true;
}

function place(slot, x, y) {
  const event = game.place(slot, x, y);
  if (!event) return false;
  clearSelection();
  renderer.addBurst(event);
  sound.place(event);
  if (game.level < 0 && game.score > best) {
    best = game.score;
    try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch { /* Keep the session record. */ }
  }
  const message = event.lines ? `${event.lines} lines cleared. +${event.points} points.` : 'Piece placed.';
  hint.textContent = event.lines
    ? (event.combo > 1 ? `${event.combo}× combo! Keep the chain going.` : 'Clear on your next move to chain a combo.')
    : 'Fill any row or column to clear it.';
  announcement.textContent = message;
  updateHud();
  if (game.phase !== 'playing') resultDelay = 0.48;
  return true;
}

function sendAction(action) {
  const { type, level, slot, x, y } = typeof action === 'string' ? { type: action } : (action ?? {});
  switch (type) {
    case 'start': return start(level ?? (endless ? -1 : Number(stageSelect.value)));
    case 'restart': return start();
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearSelection();
      game.phase = 'paused';
      showStatus();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      dialog.close();
      game.phase = 'playing';
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      return game.phase === 'victory' && game.level + 1 < STAGES.length && start(game.level + 1);
    case 'place':
    case 'drop':
      return Number.isInteger(slot) && place(slot, x, y);
    case 'menu':
      clearSelection();
      if (dialog.open) dialog.close();
      resultDelay = 0;
      game.reset(game.level, 'title');
      renderer.clear();
      title.hidden = false;
      hud.hidden = true;
      updateMenu();
      byId('play').focus({ preventScroll: true });
      return true;
    default: return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, lines, combo, bestCombo, moves, tick } = game;
    return { score, level: level + 1, lines, combo, bestCombo, moves, tick };
  },
  sendAction,
  runSelfTests,
};

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

function aim(event) {
  const pointer = point(event);
  const piece = game.tray[selection.slot];
  if (event.pointerType === 'touch') pointer.y -= GRID.cell * 0.94;
  const gx = (pointer.x - GRID.x) / GRID.cell;
  const gy = (pointer.y - GRID.y) / GRID.cell;
  selection.inBounds = gx >= 0 && gx <= SIZE && gy >= 0 && gy <= SIZE;
  selection.x = clamp(Math.round(gx - piece.width / 2), 0, SIZE - piece.width);
  selection.y = clamp(Math.round(gy - piece.height / 2), 0, SIZE - piece.height);
  selection.pointer = pointer;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointerId !== null || event.button !== 0) return;
  const { x, y } = point(event);
  const slot = Math.floor((x - TRAY.x) / (TRAY.width / 3));
  if (y < TRAY.y || y > TRAY.y + TRAY.height || !game.tray[slot]) return;
  event.preventDefault();
  sound.unlock();
  sound.grab();
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  selection = { slot };
  aim(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointerId) aim(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointerId) return;
  aim(event);
  const { slot, x, y, inBounds } = selection;
  clearSelection();
  if (inBounds && !place(slot, x, y)) sound.reject();
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (event.pointerId === pointerId) clearSelection();
  });
}

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointerId !== null) return;
  const slot = ['1', '2', '3'].indexOf(event.key);
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (slot >= 0 && game.tray[slot]) {
    selection = { slot, x: 0, y: 0, inBounds: true };
    announcement.textContent = `Piece ${slot + 1} selected. Move with arrow keys, then press Enter.`;
    sound.unlock();
    sound.grab();
    event.preventDefault();
  } else if (selection && directions[event.key]) {
    event.preventDefault();
    const shape = game.tray[selection.slot];
    const [dx, dy] = directions[event.key];
    selection.x = clamp(selection.x + dx, 0, SIZE - shape.width);
    selection.y = clamp(selection.y + dy, 0, SIZE - shape.height);
    const { x, y } = selection;
    const valid = game.preview(selection.slot, x, y);
    announcement.textContent = `Row ${y + 1}, column ${x + 1}. ${valid ? 'Fits.' : 'Blocked.'}`;
  } else if (selection && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    if (!place(selection.slot, selection.x, selection.y)) sound.reject();
  }
});

const bind = (id, handler) => byId(id).addEventListener('click', handler);
bind('stages', () => { endless = false; updateMenu(); });
bind('endless', () => { endless = true; updateMenu(); });
stageSelect.addEventListener('change', updateMenu);
bind('play', () => { sound.unlock(); sound.grab(); sendAction('start'); });
bind('pause', () => sendAction('pause'));
bind('sound', () => {
  sound.enabled = !sound.enabled;
  if (sound.enabled) { sound.unlock(); sound.grab(); }
  byId('sound').setAttribute('aria-pressed', String(!sound.enabled));
  byId('sound').setAttribute('aria-label', sound.enabled ? 'Mute sound' : 'Unmute sound');
});
nextButton.addEventListener('click', () => sendAction(nextAction));
retry.addEventListener('click', () => sendAction('restart'));
bind('menu', () => sendAction('menu'));
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') sendAction('resume');
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || game.phase !== 'playing') return;
  if (selection) clearSelection();
  else sendAction('pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

updateMenu();
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, MAX_FRAME);
  last = now;
  game.step(dt);
  renderer.draw(dt, game, selection);
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) showStatus();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('block-blast');
