import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, SYMBOLS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { GardenAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const stage = byId('stage');
const play = byId('play');
const titleScreen = byId('title-screen');
const resultScreen = byId('result-screen');
const resultAction = byId('result-action');
const stages = byId('stages');
const sound = byId('sound');
const announcement = byId('announcement');
const game = new Game();
const renderer = new Renderer(canvas);
const muteSlot = 'zen-tile-triple:muted';

let muted = false;
try {
  muted = sdkStorage.getItem(muteSlot) === '1';
} catch {
  // Settings remain available for the session when storage is unavailable.
}
const audio = new GardenAudio(muted);
let focusedId = null;
let hoveredId = null;
let resultAt = 0;
let resultShown = false;

LEVELS.forEach((level, index) => {
  const option = document.createElement('option');
  option.value = index + 1;
  option.textContent = String(index + 1).padStart(2, '0') + ' · ' + level.name;
  stage.append(option);
});

function syncSound() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function syncHud() {
  const progress = Math.round((1 - game.remaining / game.tiles.length) * 100);
  byId('stage-number').textContent = 'Stage ' + String(game.level + 1).padStart(2, '0') + ' / ' + LEVELS.length;
  byId('stage-name').textContent = LEVELS[game.level].name;
  byId('score').textContent = game.score.toLocaleString('en');
  byId('progress').setAttribute('aria-valuenow', progress);
  byId('progress-fill').style.width = progress + '%';
  byId('round-hint').textContent = game.tray.length === 6 ? 'One slot left. Find a match.' :
    game.moves === 0 ? 'Tap exposed tiles to make triples' :
    game.tray.length >= 4 ? 'Make space with a triple' : 'Match three in the tray';
}

function showResult() {
  resultShown = true;
  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  const finalStage = game.level === LEVELS.length - 1;
  byId('result-stage').textContent = 'Stage ' + (game.level + 1) + ' · ' + LEVELS[game.level].name;
  byId('result-title').textContent = paused ? 'Paused' : won ?
    (finalStage ? 'Garden complete' : 'Stage clear') : 'Tray full';
  byId('result-detail').textContent = paused ? 'Your tiles will be here when you return.' : won ?
    game.matches + ' triples matched · ' + game.score.toLocaleString('en') + ' points' :
    'Make a triple before all seven slots fill.';
  resultAction.textContent = paused ? 'Resume' : won && !finalStage ? 'Next stage' : 'Try again';
  if (won && finalStage) resultAction.textContent = 'Play again';
  byId('controls').hidden = true;
  resultScreen.hidden = false;
  resultAction.focus({ preventScroll: true });
}

function syncRound() {
  titleScreen.hidden = game.phase !== 'ready';
  resultScreen.hidden = true;
  resultShown = false;
  byId('hud').hidden = game.phase === 'ready';
  byId('controls').hidden = game.phase !== 'playing';
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  if (game.phase === 'ready') {
    play.focus({ preventScroll: true });
    return;
  }
  syncHud();
  if (game.phase === 'paused') showResult();
  else canvas.focus({ preventScroll: true });
}

function pickTile(id) {
  if (!Number.isInteger(id)) return false;
  const event = game.pick(id);
  if (!event) return false;
  renderer.feedback(event, game);
  audio.play(event.type, event.tile.kind, event.combo);
  if (event.type === 'blocked') {
    announcement.textContent = SYMBOLS[event.tile.kind].name + ' is covered.';
    return false;
  }

  if (focusedId === id) focusedId = null;
  if (hoveredId === id) hoveredId = null;
  announcement.textContent = event.type === 'match' ? SYMBOLS[event.tile.kind].name + ' triple matched.' :
    SYMBOLS[event.tile.kind].name + ' added. ' + game.tray.length + ' of seven slots filled.';
  syncHud();

  if (game.phase === 'win' || game.phase === 'loss') {
    audio.play(game.phase);
    resultAt = renderer.time + (renderer.reduced ? .20 : .66);
    byId('controls').hidden = true;
    canvas.tabIndex = -1;
  }
  return true;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data) return false;
  // Tile actions accept a tile ID or coordinates in the logical board space.
  if (data.type === 'tap' || data.type === 'pick_tile') {
    const tile = data.tileId == null ? game.hit(data.x, data.y) : null;
    return pickTile(data.tileId ?? tile?.id);
  }
  if (data.type === 'stage_select') {
    game.load(game.level, 'ready');
    stage.value = game.level + 1;
    renderer.reset();
    syncRound();
    return true;
  }

  const level = data.level ?? Number(stage.value);
  if (!game.action(data.type, level)) return false;
  if (data.type === 'start' || data.type === 'restart' || data.type === 'next_level') {
    stage.value = game.level + 1;
    renderer.reset();
    announcement.textContent = LEVELS[game.level].name + ' started.';
    audio.play('start');
  }
  focusedId = null;
  hoveredId = null;
  syncRound();
  return true;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score,
    level: game.level + 1,
    tick: game.tick,
    moves: game.moves,
    matches: game.matches,
    remaining: game.remaining,
    tray: game.tray.length,
    combo: game.combo,
    elapsed: game.elapsed,
  }),
  sendAction,
  runSelfTests,
};

function gesture(action) {
  audio.unlock();
  sendAction(action);
}

play.addEventListener('click', () => gesture('start'));
byId('pause').addEventListener('click', () => gesture('pause'));
stages.addEventListener('click', () => gesture('stage_select'));
resultAction.addEventListener('click', () => {
  if (game.phase === 'paused') gesture('resume');
  else if (game.phase === 'win' && game.level < LEVELS.length - 1) gesture('next_level');
  else gesture('restart');
});
sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  syncSound();
  audio.unlock();
  try {
    sdkStorage.setItem(muteSlot, audio.muted ? '1' : '0');
  } catch {
    // Keep the current sound setting in memory.
  }
});

function tileAtPointer(event) {
  const { x, y } = renderer.coordinates(event.clientX, event.clientY);
  return game.hit(x, y);
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  focusedId = null;
  sendAction({ type: 'tap', ...renderer.coordinates(event.clientX, event.clientY) });
});
canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || event.pointerType === 'touch') return;
  const tile = tileAtPointer(event);
  hoveredId = game.isOpen(tile) ? tile.id : null;
  canvas.style.cursor = hoveredId === null ? '' : 'pointer';
});
canvas.addEventListener('pointerleave', () => {
  hoveredId = null;
  canvas.style.cursor = '';
});

const directions = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = directions[event.key];
  if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const open = game.tiles.filter(tile => game.isOpen(tile));
  if (!open.length) return;
  const focused = game.tiles[focusedId];
  if (!focused) {
    focusedId = open[0].id;
  } else if (direction) {
    const [dx, dy] = direction;
    let best = Infinity;
    open.forEach(tile => {
      const x = tile.x - focused.x;
      const y = tile.y - focused.y;
      const forward = x * dx + y * dy;
      const distance = forward + 2 * Math.abs(x * dy - y * dx);
      if (forward > 1 && distance < best) {
        focusedId = tile.id;
        best = distance;
      }
    });
  } else {
    audio.unlock();
    pickTile(focused.id);
    return;
  }
  announcement.textContent = SYMBOLS[game.tiles[focusedId].kind].name + ' tile selected.';
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
syncSound();
canvas.tabIndex = -1;

let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase === 'playing') game.update(dt);
  if (game.phase !== 'paused') renderer.advance(dt);
  if (!resultShown && (game.phase === 'win' || game.phase === 'loss') && renderer.time >= resultAt) showResult();
  renderer.draw(game, focusedId, hoveredId);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('zen-tile-triple');
