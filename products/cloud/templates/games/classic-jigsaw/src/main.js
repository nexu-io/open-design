import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Puzzle, runSelfTests, tableLayout } from './game.js';
import { Renderer } from './renderer.js';
import { TableAudio } from './audio.js';

const node = id => document.getElementById(id);
const canvas = node('table');
const game = new Puzzle();
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const selfId = 'player-1';

function getState() {
  const phase = phaseMap[game.phase];
  return {
    selfId,
    players: { [selfId]: { connected: true, x: game.player.x, z: game.player.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return { score: game.score, level: game.index + 1, tick: game.tick, elapsed: game.elapsed,
    placed: game.placed, total: game.pieces.length, moves: game.moves, combo: game.combo, bestCombo: game.bestCombo };
}

window.__omGame = Object.freeze({
  getState, state: getState, getStats, sendAction, runSelfTests,
  start: () => sendAction('start'),
  restart: () => sendAction('restart'),
});

const renderer = new Renderer(canvas);
const sound = new TableAudio();
const screens = {
  title: node('title-screen'), play: node('play-screen'),
  pause: node('pause-screen'), win: node('win-screen'),
};
const picker = node('stage-select');
const hero = node('hero-art');
const masthead = document.querySelector('.masthead');
const toolbar = document.querySelector('.toolbar');
const focus = element => element.focus({ preventScroll: true });
let pointer = null;
let keyboard = null;
let heroRect;
let shownPhase;
let last = performance.now();
let clock = 0;

LEVELS.forEach((level, index) => {
  picker.add(new Option(`${index + 1}. ${level.name} · ${level.cols * level.rows} pieces`, index));
});

function syncUI() {
  screens.title.hidden = game.phase !== 'title';
  screens.play.hidden = game.phase !== 'playing' && game.phase !== 'paused';
  screens.play.inert = game.phase !== 'playing';
  screens.pause.hidden = game.phase !== 'paused';
  screens.win.hidden = game.phase !== 'victory';
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  picker.value = game.index;
  const stage = `Stage ${String(game.index + 1).padStart(2, '0')}`;
  const total = game.pieces.length;
  node('stage-meta').textContent = `${stage} / ${LEVELS.length} · ${total} pieces`;
  node('stage-name').textContent = game.level.name;
  node('prev-stage').disabled = game.index === 0;
  node('next-stage').disabled = game.index === LEVELS.length - 1;
  node('hud-stage').textContent = stage;
  node('hud-name').textContent = game.level.name;
  node('piece-count').textContent = `${game.placed} / ${total}`;
  node('progress-fill').style.width = `${game.placed / total * 100}%`;
  node('reference').setAttribute('aria-pressed', game.reference);
  node('sound').setAttribute('aria-pressed', sound.enabled);
  node('sound').textContent = sound.enabled ? 'Sound on' : 'Sound off';
  const pages = game.pageNumbers();
  const pageIndex = pages.indexOf(game.page);
  node('tray').style.top = `${game.layout.tray.y}px`;
  node('tray-pages').hidden = pages.length < 2;
  node('prev-page').disabled = pageIndex <= 0;
  node('next-page').disabled = pageIndex >= pages.length - 1;
  node('page-count').textContent = `${pageIndex + 1} / ${pages.length}`;
  node('win-title').textContent = game.level.name;
  node('win-score').textContent = `${game.score.toLocaleString()} points · ${total} pieces placed`;
  node('continue').hidden = game.index === LEVELS.length - 1;
  heroRect = game.phase === 'title' ? hero.getBoundingClientRect() : null;
  if (shownPhase !== game.phase) {
    if (game.phase === 'playing') focus(canvas);
    if (game.phase === 'paused') focus(node('resume'));
    if (game.phase === 'victory') focus(node(node('continue').hidden ? 'win-gallery' : 'continue'));
    if (game.phase === 'title' && shownPhase) focus(node('play'));
    shownPhase = game.phase;
  }
}

function detachPointer() {
  const active = pointer;
  pointer = null;
  if (active !== null && canvas.hasPointerCapture(active)) canvas.releasePointerCapture(active);
}

function clearInteraction() {
  detachPointer();
  keyboard = null;
}

function resize() {
  clearInteraction();
  const { clientWidth: w, clientHeight: h } = document.documentElement;
  const topInset = masthead.offsetTop - (h <= 460 ? 8 : 15);
  const bottomInset = parseFloat(getComputedStyle(toolbar).bottom) - (h <= 630 ? 6 : 12);
  game.resize(tableLayout(w, h, topInset, bottomInset));
  renderer.resize(w, h);
  renderer.clearEffects();
  syncUI();
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action) return false;
  const type = action.type ?? action.action;
  if (['start', 'restart', 'next_level', 'gallery', 'select_stage'].includes(type)) {
    if (type === 'start' && game.phase !== 'title') return false;
    const changed = type === 'next_level' ? game.next()
      : type === 'gallery' || type === 'select_stage' ? game.select(action.index ?? game.index)
        : game.start(type === 'restart' ? game.index : action.index ?? game.index);
    if (!changed) return false;
    clearInteraction();
    renderer.clearEffects();
    node('announcement').textContent = '';
    sound.unlock();
    syncUI();
    return true;
  }
  if (type === 'pause' || type === 'resume') {
    const changed = type === 'pause' ? game.pause() : game.resume();
    if (changed) {
      clearInteraction();
      syncUI();
    }
    return changed;
  }
  if (type === 'sound') {
    sound.toggle();
    syncUI();
    return true;
  }
  if (game.phase !== 'playing') return false;
  if (type === 'picture') {
    game.reference = !game.reference;
    syncUI();
    return true;
  }
  if (type === 'tray_next' || type === 'tray_previous') {
    if (!game.turnPage(type === 'tray_next' ? 1 : -1)) return false;
    keyboard = null;
    sound.play({ type: 'page' });
    syncUI();
    return true;
  }
  if (type === 'pick' || type === 'drag_start') {
    if (!Number.isFinite(action.x) || !Number.isFinite(action.y)) return false;
    const piece = renderer.hit(game, action.x, action.y);
    if (!game.pick(piece, action.x, action.y)) return false;
    sound.unlock();
    sound.play({ type: 'pick' });
    syncUI();
    return true;
  }
  if (type === 'drag' || type === 'drag_move') return game.move(action.x, action.y);
  if (type === 'drop' || type === 'drag_end') {
    if (!game.drag) return false;
    game.move(action.x, action.y);
    const placed = game.release();
    const events = game.events.splice(0);
    renderer.effect(events, game);
    events.forEach(event => sound.play(event));
    node('announcement').textContent = placed
      ? game.phase === 'victory' ? 'Picture complete.' : `Piece placed. ${game.placed} of ${game.pieces.length}.`
      : 'Piece returned to tray.';
    syncUI();
    return placed;
  }
  if (type === 'cancel') return game.cancel();
  return false;
}

const click = (id, action) => node(id).addEventListener('click', () => sendAction(action));
click('play', 'start');
click('pause', 'pause');
click('resume', 'resume');
click('pause-restart', 'restart');
click('pause-gallery', 'gallery');
click('win-gallery', 'gallery');
click('continue', 'next_level');
click('prev-page', 'tray_previous');
click('next-page', 'tray_next');
click('reference', 'picture');
click('sound', 'sound');
node('prev-stage').addEventListener('click', () => sendAction({ type: 'select_stage', index: game.index - 1 }));
node('next-stage').addEventListener('click', () => sendAction({ type: 'select_stage', index: game.index + 1 }));
picker.addEventListener('change', () => sendAction({ type: 'select_stage', index: Number(picker.value) }));

function pointerAction(type, event) {
  return sendAction({ type, x: event.clientX, y: event.clientY });
}

canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || game.drag) return;
  keyboard = null;
  if (!pointerAction('pick', event)) return;
  pointer = event.pointerId;
  focus(canvas);
  canvas.setPointerCapture(pointer);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) pointerAction('drag', event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  detachPointer();
  pointerAction('drop', event);
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    sendAction('cancel');
  });
}

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer !== null) return;
  const direction = directions[event.key];
  if (!direction && ![' ', 'Enter', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Escape') {
    if (game.drag) sendAction('cancel');
    else sendAction('pause');
    keyboard = null;
    return;
  }
  const pieces = game.trayPieces().sort((a, b) => a.slot - b.slot);
  if (!pieces.length) return;
  if (!keyboard) keyboard = { piece: pieces[0], col: 0, row: 0 };
  if (direction) {
    if (!game.drag) {
      const i = pieces.indexOf(keyboard.piece);
      keyboard.piece = pieces[(i + (direction[0] || direction[1]) + pieces.length) % pieces.length];
    } else {
      keyboard.col = Math.max(0, Math.min(game.level.cols - 1, keyboard.col + direction[0]));
      keyboard.row = Math.max(0, Math.min(game.level.rows - 1, keyboard.row + direction[1]));
      const spot = game.target(keyboard);
      game.move(spot.x, spot.y);
    }
  } else if (game.drag) {
    sendAction('drop');
    keyboard = null;
  } else {
    const { x, y } = game.pose(keyboard.piece);
    if (sendAction({ type: 'pick', x, y })) {
      const spot = game.target(keyboard);
      game.move(spot.x, spot.y);
    }
  }
  if (keyboard) {
    node('announcement').textContent = game.drag
      ? `Board row ${keyboard.row + 1}, column ${keyboard.col + 1}.`
      : `Tray piece ${pieces.indexOf(keyboard.piece) + 1} of ${pieces.length}. Press Space to pick it up.`;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
canvas.setAttribute('aria-describedby', 'keyboard-help');
window.addEventListener('resize', resize);
resize();

function frame(now) {
  const dt = Math.max(0, Math.min((now - last) / 1000, RULES.maxFrameTime));
  last = now;
  clock += dt;
  game.advance(dt);
  renderer.render(game, clock, dt, heroRect, keyboard);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('classic-jigsaw');
