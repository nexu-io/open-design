import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, OBJECTS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TileAudio } from './audio.js';

const byId = id => document.getElementById(id);
const app = byId('app');
const canvas = byId('scene');
const home = byId('home');
const gameUi = byId('game-ui');
const stage = byId('stage');
const board = byId('board-area');
const tray = byId('tray');
const trayPanel = tray.parentElement;
const modal = byId('modal');
const modalPrimary = byId('modal-primary');
const announcement = byId('announcement');
const shuffleButton = gameUi.querySelector('[data-action="shuffle"]');
const undoButton = gameUi.querySelector('[data-action="undo"]');
const pauseButton = gameUi.querySelector('[data-action="pause"]');
const muteButton = gameUi.querySelector('[data-action="mute"]');
const score = byId('score');
const stageNumber = byId('stage-number');
const stageName = byId('stage-name');
const trayCount = byId('tray-count');
const shuffleCount = byId('shuffle-count');
const undoCount = byId('undo-count');
const progress = byId('progress');
const progressFill = progress.firstElementChild;
const visuals = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const SOUND_SLOT = 'quirky-tile-stack.audio';
const PHASES = { title: 'ready', victory: 'win', gameover: 'loss' };
const ICONS = {
  shuffle: 'M3 5h3c4 0 6 10 10 10h3m-4-4 4 4-4 4M3 15h3c1.5 0 2.6-1.3 3.3-2.5M12 8c1-1.7 2-3 4-3h3m-4-4 4 4-4 4',
  undo: 'M8 4 3 9l5 5M3 9h10a5 5 0 0 1 0 10H9',
  pause: 'M8 4v14M14 4v14',
  sound: 'M3 8h4l5-4v14l-5-4H3ZM15 8a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12',
  muted: 'M3 8h4l5-4v14l-5-4H3ZM15 9l5 5m0-5-5 5',
};

function loadMuted() {
  try { return sdkStorage.getItem(SOUND_SLOT) === 'muted'; }
  catch { return false; }
}

const audio = new TileAudio(loadMuted());
const game = new Game(onEvent);
const targets = new Map();
let focusedStage = false;

function bridgeState() {
  const phase = PHASES[game.phase] ?? game.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function sendAction(action) {
  if (typeof action === 'string' && action === 'mute') {
    audio.muted = !audio.muted;
    if (!audio.muted) audio.unlock();
    try { sdkStorage.setItem(SOUND_SLOT, audio.muted ? 'muted' : 'on'); }
    catch { /* A sandboxed player can still mute for the current session. */ }
    updateSound();
    return true;
  }
  if (action?.type === 'mute') return sendAction('mute');
  return game.action(action);
}

window.__omGame = {
  getState: bridgeState,
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, elapsed: game.elapsed,
    tilesRemaining: game.remaining.length, cleared: game.cleared, traySize: game.tray.length,
    combo: game.combo, shuffles: game.shuffles, undos: game.undos,
  }),
  sendAction,
  runSelfTests,
};

function icon(name) {
  return `<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
}

function updateSound() {
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  muteButton.querySelector('.tool-icon').innerHTML = icon(audio.muted ? 'muted' : 'sound');
  muteButton.setAttribute('aria-label', label);
  muteButton.title = label;
}

function rect(element) {
  const { x, y, width: w, height: h } = element.getBoundingClientRect();
  return { x, y, w, h };
}

function layout() {
  visuals.resize({ width: canvas.clientWidth, height: canvas.clientHeight, hero: rect(byId('hero')),
    board: rect(board), tray: rect(tray), trayPanel: rect(trayPanel) });
  if (game.phase === 'title') return;
  for (const tile of game.tiles) {
    const target = targets.get(tile.id);
    if (!target) continue;
    const { x, y, size } = visuals.position(tile);
    target.style.left = `${x - visuals.board.x - size / 2}px`;
    target.style.top = `${y - visuals.board.y - size / 2}px`;
    target.style.width = target.style.height = `${size}px`;
  }
}

function createTargets() {
  const fragment = document.createDocumentFragment();
  targets.clear();
  for (const tile of game.tiles) {
    const target = document.createElement('button');
    target.type = 'button';
    target.className = 'tile-target';
    target.dataset.tile = tile.id;
    targets.set(tile.id, target);
    fragment.append(target);
  }
  board.replaceChildren(fragment);
}

function updateTargets() {
  for (const tile of game.tiles) {
    const target = targets.get(tile.id);
    target.hidden = !game.isExposed(tile);
    target.setAttribute('aria-label', OBJECTS[tile.kind].name);
  }
}

function updateHud() {
  stage.value = game.level;
  if (game.phase === 'title') return;
  const level = LEVELS[game.level];
  const cleared = game.cleared;
  stageNumber.textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  stageName.textContent = level.name;
  score.textContent = game.score.toLocaleString('en-US');
  trayCount.textContent = `${game.tray.length} / ${RULES.traySize}`;
  trayPanel.toggleAttribute('data-danger', game.tray.length >= RULES.traySize - 1);
  shuffleCount.textContent = game.shuffles;
  undoCount.textContent = game.undos;
  shuffleButton.disabled = !game.shuffles;
  undoButton.disabled = !game.undos || !game.history.length;
  progress.setAttribute('aria-valuemax', game.total);
  progress.setAttribute('aria-valuenow', cleared);
  progressFill.style.transform = `scaleX(${cleared / game.total})`;
}

function showModal() {
  const paused = game.phase === 'paused';
  const victory = game.phase === 'victory';
  const last = game.level === LEVELS.length - 1;
  const menu = paused ? ['TAKE A BREATHER', 'Paused', LEVELS[game.level].name, 'Resume', 'resume']
    : victory ? ['STAGE CLEARED', last ? 'Certified weird!' : 'Stack smashed!',
      `${game.score.toLocaleString('en-US')} points · ${game.total} tiles cleared`, last ? 'Play again' : 'Next stage', last ? 'restart' : 'next_level']
      : ['OUT OF ROOM', 'Tray jammed!', 'Match a triple before the seventh slot fills.', 'Try again', 'restart'];
  [byId('modal-kicker').textContent, byId('modal-title').textContent, byId('modal-copy').textContent,
    modalPrimary.textContent, modalPrimary.dataset.action] = menu;
  byId('modal-retry').hidden = !paused;
  modal.toggleAttribute('data-result', !paused);
}

function onEvent(type, data) {
  visuals.feedback(type, data);
  audio.play(type, data);
  app.dataset.phase = game.phase;
  home.hidden = game.phase !== 'title';
  gameUi.hidden = game.phase === 'title';
  modal.hidden = !['paused', 'victory', 'gameover'].includes(game.phase);
  gameUi.inert = !modal.hidden;
  if (type === 'start') {
    createTargets();
  }
  const tileHadFocus = type === 'pick' && document.activeElement === targets.get(data.tile.id);
  updateHud();
  if (game.phase !== 'title') updateTargets();
  if (type === 'pick') {
    announcement.textContent = data.points
      ? `Triple! ${data.points} points. ${game.tray.length} of ${RULES.traySize} slots used.`
      : `${OBJECTS[data.tile.kind].name}. ${game.tray.length} of ${RULES.traySize} slots used.`;
    if (tileHadFocus) {
      const next = game.tiles.find(tile => tile.id > data.tile.id && game.isExposed(tile))
        ?? game.tiles.find(tile => game.isExposed(tile));
      targets.get(next?.id)?.focus({ preventScroll: true });
    }
  }
  if (type === 'blocked') announcement.textContent = 'A higher tile is in the way.';
  if (type === 'shuffle') announcement.textContent = 'Tiles shuffled.';
  if (type === 'undo') announcement.textContent = 'Last move undone.';
  if (!modal.hidden && ['paused', 'victory', 'gameover'].includes(type)) {
    showModal();
    modalPrimary.focus({ preventScroll: true });
  }
  if (type === 'title') stage.focus({ preventScroll: true });
  if (type === 'playing') pauseButton.focus({ preventScroll: true });
  if (type === 'start' || type === 'title') {
    layout();
    if (type === 'start' && focusedStage) stageName.focus({ preventScroll: true });
    focusedStage = false;
  }
}

stageName.tabIndex = -1;
LEVELS.forEach((level, i) => stage.add(new Option(`${String(i + 1).padStart(2, '0')}  ·  ${level.name}`, i)));
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
document.querySelectorAll('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });
updateSound();

app.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
app.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  audio.unlock();
  if (button.dataset.tile !== undefined) {
    sendAction({ type: 'pick', id: Number(button.dataset.tile) });
  } else {
    focusedStage = event.detail === 0 && ['start', 'restart', 'next_level'].includes(button.dataset.action);
    sendAction(button.dataset.action);
  }
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing') return;
  const tile = visuals.tileAt(game.tiles, event.clientX, event.clientY);
  if (tile) sendAction({ type: 'pick', id: tile.id });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    const end = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === end) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

window.addEventListener('resize', layout);
if (window.ResizeObserver) new ResizeObserver(layout).observe(app);
layout();

let last = 0;
function frame(now) {
  const dt = last ? Math.min((now - last) / 1000, RULES.maxDelta) : 0;
  last = now;
  game.update(dt);
  visuals.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('quirky-tile-match');
