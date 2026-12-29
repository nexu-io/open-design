import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PALETTES, STORAGE_SLOT, WORLD } from './config.js';
import { Mine, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { MineAudio } from './audio.js';

const mine = new Mine();
const audio = new MineAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let best = 0;
try { best = Math.max(0, Number.parseInt(sdkStorage.getItem(STORAGE_SLOT), 10) || 0); } catch {}

window.__omGame = {
  getState() {
    const phase = phaseNames[mine.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: mine.player.x, z: mine.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({ score: mine.score, level: mine.index + 1, depth: mine.depth, gems: mine.gems, best, tick: mine.tick }),
  sendAction,
  runSelfTests,
};

const byId = id => document.getElementById(id);
const canvas = byId('mine');
const renderer = new Renderer(canvas);
const stage = byId('stage');
const number = new Intl.NumberFormat('en');
const ui = Object.fromEntries([
  'title', 'hud', 'depth', 'gems', 'score', 'hud-best', 'hint', 'overlay', 'overlay-kicker',
  'overlay-title', 'overlay-copy', 'continue', 'return', 'actions', 'footer-right', 'best',
  'stage-brief', 'prev', 'next', 'play', 'pause', 'audio', 'record', 'site-name',
].map(id => [id, byId(id)]));

const labels = {
  paused: ['EXPEDITION ON HOLD', 'Paused', 'Take a breath. The mine can wait.', 'RESUME', 'resume'],
  victory: ['EXTRACTION COMPLETE', 'Site cleared', '', 'NEXT SITE', 'next_level'],
  gameover: ['EXTRACTION INCOMPLETE', 'Gem quota missed', '', 'TRY AGAIN', 'restart'],
};

let pointer = null;
let tap = null;
let keyDirection = null;

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index));
}

function showStats() {
  ui.depth.textContent = `${mine.depth} m`;
  ui.gems.textContent = `${mine.gems} / ${mine.level.quota}`;
  ui.score.textContent = number.format(mine.score);
  ui['hud-best'].textContent = number.format(best);
  ui.best.textContent = number.format(best);
  ui.hint.hidden = mine.phase !== 'playing' || mine.score > 0;
}

function showPhase(focus = false) {
  const { phase, index, level } = mine;
  const atTitle = phase === 'title';
  const label = labels[phase];
  ui.title.hidden = ui['footer-right'].hidden = !atTitle;
  ui.record.hidden = !atTitle;
  ui['site-name'].hidden = atTitle;
  ui['site-name'].textContent = level.name.toUpperCase();
  ui.hud.hidden = atTitle;
  ui.actions.hidden = phase !== 'playing';
  ui.overlay.hidden = !label;
  stage.value = index;
  ui.prev.disabled = index === 0;
  ui.next.disabled = index === LEVELS.length - 1;
  ui['stage-brief'].textContent = `${level.rows.length * WORLD.metersPerRow} m to the lift · ${level.quota} gems required`;
  if (atTitle) positionPreview();

  if (label) {
    const [kicker, title, copy, button, action] = label;
    const final = phase === 'victory' && index === LEVELS.length - 1;
    ui['overlay-kicker'].textContent = kicker;
    ui['overlay-title'].textContent = final ? 'Expedition complete' : title;
    ui['overlay-copy'].textContent = copy || (phase === 'victory'
      ? `${mine.gems} gems recovered · ${number.format(mine.score)} points`
      : `Recovered ${mine.gems} of ${level.quota} required gems. Follow another seam.`);
    ui.continue.textContent = final ? 'PLAY AGAIN' : button;
    ui.continue.dataset.action = final ? 'start' : action;
    if (focus) ui.continue.focus({ preventScroll: true });
  } else if (focus) {
    (atTitle ? ui.play : canvas).focus({ preventScroll: true });
  }
  showStats();
}

function clearInput() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = tap = keyDirection = mine.target = null;
}

function load(index, phase = 'playing', focus = false) {
  clearInput();
  mine.load(index, phase);
  renderer.reset(mine);
  if (phase === 'playing') audio.play({ type: 'start' });
  showPhase(focus);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      load(mine.phase === 'victory' && mine.index === LEVELS.length - 1 ? 0 : mine.index, 'playing', true);
      return true;
    case 'restart':
      load(mine.index, 'playing', true);
      return true;
    case 'select_level': {
      const index = action.level - 1;
      if (!Number.isInteger(index) || !LEVELS[index]) return false;
      load(index, 'title');
      return true;
    }
    case 'next_level':
      if (mine.index >= LEVELS.length - 1) return false;
      load(mine.index + 1, 'playing', true);
      return true;
    case 'pause':
    case 'resume':
      if (mine.phase !== (type === 'pause' ? 'playing' : 'paused')) return false;
      clearInput();
      mine.phase = type === 'pause' ? 'paused' : 'playing';
      showPhase(true);
      return true;
    case 'dig':
    case 'tap':
    case 'swipe': {
      if (mine.phase !== 'playing') return false;
      if (Number.isFinite(action.x) && Number.isFinite(action.z)) {
        mine.aim(action.x, action.z);
        tap = mine.target;
        mine.target = null;
      } else {
        tap = {
          col: Number.isInteger(action.col) ? action.col : mine.player.col,
          row: Number.isInteger(action.row) ? action.row : Math.round(mine.player.y / WORLD.tile),
        };
      }
      return true;
    }
    default:
      return false;
  }
}

function gesture(event) {
  audio.unlock();
  sendAction(event.currentTarget.dataset.action || event.currentTarget.id);
}

ui.play.dataset.action = 'start';
ui.return.addEventListener('click', () => load(mine.index, 'title', true));
for (const id of ['play', 'pause', 'continue']) ui[id].addEventListener('click', gesture);
ui.overlay.addEventListener('click', event => {
  if (event.target === ui.overlay && mine.phase === 'gameover') {
    audio.unlock();
    sendAction('restart');
  }
});
ui.audio.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  ui.audio.textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON';
  ui.audio.setAttribute('aria-pressed', String(audio.muted));
});
stage.addEventListener('change', () => load(Number(stage.value), 'title'));
for (const [id, offset] of [['prev', -1], ['next', 1]]) {
  ui[id].addEventListener('click', () => {
    load(mine.index + offset, 'title');
    if (ui[id].disabled) stage.focus({ preventScroll: true });
  });
}

function aimPointer(event) {
  const { x, y } = renderer.pointer(event);
  mine.aim(x, y);
  return mine.target;
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (mine.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  tap = null;
  pointer = { id: event.pointerId, event, used: false };
  canvas.setPointerCapture(event.pointerId);
  aimPointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  pointer.event = event;
  aimPointer(event);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  if (!pointer.used) tap = aimPointer(event);
  pointer = mine.target = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) clearInput();
  });
}

const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 0, ' ': 0 };
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!event.repeat) sendAction(mine.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (mine.phase !== 'playing' || !(event.key in directions) ||
      event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement) return;
  event.preventDefault();
  audio.unlock();
  keyDirection = event.key;
  if (!event.repeat) tap = keyboardTarget();
});
window.addEventListener('keyup', event => {
  if (keyDirection === event.key) keyDirection = null;
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function keyboardTarget() {
  const direction = directions[keyDirection];
  const row = Math.round(mine.player.y / WORLD.tile);
  return { col: mine.player.col + direction, row: row - (direction === 0 ? 0 : 1) };
}

function saveBest() {
  if (mine.score <= best) return;
  best = mine.score;
  try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch {}
}

function simulate(dt) {
  const { phase, cooldown } = mine;
  mine.target = pointer ? aimPointer(pointer.event) : tap ?? (keyDirection ? keyboardTarget() : null);
  mine.step(dt);
  if (mine.cooldown > cooldown) {
    tap = null;
    if (pointer) pointer.used = true;
  }
  for (const event of mine.events.splice(0)) {
    if (event.type === 'hit') renderer.impact(event, PALETTES[mine.level.palette]);
    if (event.type === 'land') renderer.burst(event.x, event.y, PALETTES[mine.level.palette].rim, 8);
    audio.play(event);
  }
  saveBest();
  if (mine.phase !== phase) {
    clearInput();
    showPhase(true);
  }
}

let previous = performance.now();
let previousStats = '';
function frame(now) {
  const dt = Math.min(.033, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (mine.phase === 'playing') {
    simulate(dt);
    const stats = `${mine.score}/${mine.depth}/${mine.gems}`;
    if (stats !== previousStats) {
      previousStats = stats;
      showStats();
    }
  }
  renderer.draw(mine, now, dt);
  requestAnimationFrame(frame);
}

function positionPreview() {
  const rect = canvas.getBoundingClientRect();
  const edge = ui['stage-brief'].getBoundingClientRect().bottom;
  if (rect.width) renderer.previewTop = (edge - rect.top) * WORLD.width / rect.width + 62;
}

new ResizeObserver(() => {
  renderer.resize();
  if (mine.phase === 'title') positionPreview();
}).observe(canvas);
renderer.resize();
renderer.reset(mine);
showPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('i5ehxmqmnywnsz6n4io7eg-sv');
