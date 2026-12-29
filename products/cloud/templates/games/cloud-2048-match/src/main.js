import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES, TIMING, palette } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { CloudAudio } from './audio.js';

const find = id => document.getElementById(id);
const dom = Object.fromEntries([
  'sky', 'hud', 'pause', 'sound', 'stage-name', 'score', 'goal', 'drops',
  'current-piece', 'next-piece', 'columns', 'hint', 'title-screen', 'stages', 'play',
  'overlay', 'overlay-title', 'overlay-detail', 'continue', 'restart', 'menu', 'announcement'
].map(id => [id, find(id)]));

const STORAGE_SLOT = 'cloud-2048-match/preferences-v2';
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = new Game();
const audio = new CloudAudio();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = new Renderer(dom.sky, reduced.matches);
let hover = -1;
let previousFrame = 0;
let displayedPhase = game.phase;
const preferences = readPreferences();
let best = Number.isFinite(preferences.best) ? Math.max(0, preferences.best) : 0;
audio.muted = preferences.muted === true;

function readPreferences() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function storePreferences() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ best, muted: audio.muted }));
  } catch {
    // Storage may be disabled in embedded previews.
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const stage = action?.level === undefined ? game.level : action.level - 1;
  let accepted;
  switch (type) {
    case 'start': accepted = game.start(stage); break;
    case 'restart': accepted = game.start(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level':
      accepted = game.phase === 'victory' && game.level + 1 < STAGES.length && game.start(game.level + 1);
      break;
    case 'drop':
      accepted = game.drop(action.column);
      if (accepted) dom.announcement.textContent = `Dropped ${game.active} into column ${action.column + 1}.`;
      break;
    case 'select_level': accepted = game.phase === 'title' && game.select(stage); break;
    case 'title': accepted = game.title(); break;
    default: return false;
  }
  if (accepted && type !== 'drop') hover = -1;
  syncHud();
  return Boolean(accepted);
}

// Host actions are synchronous. Drop columns are zero-based and level numbers are one-based.
window.__omGame = {
  getState() {
    const phase = PHASES[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: game.score ?? 0, best, level: game.level + 1, stageCount: STAGES.length,
      tick: game.tick, moves: game.moves ?? 0, movesLeft: game.stage.moves - (game.moves ?? 0),
      goal: game.stage.goal, highestTile: game.peak ?? 0, bestChain: game.bestChain ?? 0
    };
  },
  sendAction,
  runSelfTests
};

function setupControls() {
  STAGES.forEach((stage, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = `${index + 1}. ${stage.name} · ${stage.goal}`;
    dom.stages.append(option);
  });
  for (let column = 0; column < FIELD.columns; column++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = String(column + 1);
    button.setAttribute('aria-label', `Drop into column ${column + 1}`);
    button.addEventListener('click', () => drop(column));
    button.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') hover = column; });
    button.addEventListener('pointerleave', () => { hover = -1; });
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) hover = column; });
    button.addEventListener('blur', () => { hover = -1; });
    dom.columns.append(button);
  }
  dom.stages.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(dom.stages.value) + 1 }));
  dom.play.addEventListener('click', () => input('start'));
  dom.pause.addEventListener('click', () => input('pause'));
  dom.restart.addEventListener('click', () => input('restart'));
  dom.menu.addEventListener('click', () => input('title'));
  dom.continue.addEventListener('click', () => {
    input(({ paused: 'resume', gameover: 'restart' })[game.phase]
      ?? (game.level + 1 < STAGES.length ? 'next_level' : 'title'));
  });
  dom.sound.addEventListener('click', () => {
    audio.muted = !audio.muted;
    audio.unlock();
    storePreferences();
    syncSound();
  });
  dom.sky.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse' && game.phase === 'playing') hover = renderer.columnAt(event.clientX, event.clientY);
  });
  dom.sky.addEventListener('pointerleave', () => { hover = -1; });
  dom.sky.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    const column = renderer.columnAt(event.clientX, event.clientY);
    if (column >= 0) drop(column);
  });
  window.addEventListener('keydown', event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === dom.stages) return;
    if (event.key === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
      event.preventDefault();
      input(game.phase === 'paused' ? 'resume' : 'pause');
    } else if (game.phase === 'playing' && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      drop(Number(event.key) - 1);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sendAction('pause');
    previousFrame = 0;
  });
  window.addEventListener('resize', () => renderer.refreshSize());
  reduced.addEventListener('change', event => { renderer.reduced = event.matches; });
}

function input(action) {
  audio.unlock();
  sendAction(action);
}

function drop(column) {
  audio.unlock();
  sendAction({ type: 'drop', column });
}

function syncSound() {
  dom.sound.setAttribute('aria-pressed', String(audio.muted));
  dom.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function paintPiece(element, value) {
  if (element.textContent === String(value)) return;
  element.textContent = value;
  const colors = palette(value);
  ['--light', '--mid', '--deep', '--ink'].forEach((name, index) => element.style.setProperty(name, colors[index]));
}

function syncHud() {
  const { phase, stage, level, active, next } = game;
  const isTitle = phase === 'title';
  const isPlaying = phase === 'playing';
  dom['title-screen'].hidden = !isTitle;
  dom.hud.hidden = isTitle;
  dom.hud.inert = !isPlaying;
  dom.columns.hidden = !isPlaying;
  dom.hint.hidden = isTitle;
  dom.overlay.hidden = isTitle || isPlaying;
  if (isTitle) dom.stages.value = level;
  else {
    dom['stage-name'].textContent = stage.name;
    dom.score.textContent = game.score.toLocaleString('en-US');
    dom.goal.textContent = stage.goal;
    dom.drops.textContent = Math.max(0, stage.moves - game.moves);
    paintPiece(dom['current-piece'], active);
    paintPiece(dom['next-piece'], next);
    dom.hint.textContent = game.motion ? 'Clouds in motion…' : 'Tap a column or press 1–5';
  }
  if (!dom.overlay.hidden) {
    const won = phase === 'victory';
    const paused = phase === 'paused';
    const final = level === STAGES.length - 1;
    dom['overlay-title'].textContent = paused ? 'Paused' : won ? (final ? 'Cloud crown claimed' : 'Stage clear') : 'Clouded out';
    dom['overlay-detail'].textContent = paused ? 'Your clouds will be here when you return.'
      : won ? `You made ${game.peak}. Score ${game.score.toLocaleString('en-US')}.`
      : game.moves >= stage.moves ? 'You ran out of drops.' : 'Every column is full for this tile.';
    dom.continue.textContent = paused ? 'Resume' : won ? (final ? 'Stage select' : 'Next stage') : 'Try again';
    dom.restart.hidden = !paused;
    dom.menu.hidden = won && final;
  }
  if (phase !== displayedPhase) {
    if (dom.overlay.hidden) {
      if (isTitle) dom.play.focus({ preventScroll: true });
      if (isPlaying) dom.pause.focus({ preventScroll: true });
    } else dom.continue.focus({ preventScroll: true });
    displayedPhase = phase;
  }
}

function frame(now) {
  const dt = previousFrame ? Math.min(TIMING.maxFrame, (now - previousFrame) / 1000) : 0;
  previousFrame = now;
  const previousMotion = game.motion;
  game.advance(dt);
  if (game.events.length || previousMotion !== game.motion) {
    for (const event of game.events.splice(0)) {
      renderer.receive(event);
      audio.play(event);
      if (event.type === 'merge') {
        dom.announcement.textContent = `Merged ${event.value}. ${event.chain > 1 ? `Chain of ${event.chain}. ` : ''}Score ${game.score}.`;
      }
    }
    if (game.score > best) {
      best = game.score;
      storePreferences();
    }
    syncHud();
  }
  renderer.update(dt, game.phase === 'paused');
  renderer.render(game, hover);
  requestAnimationFrame(frame);
}

setupControls();
syncSound();
syncHud();
renderer.render(game, hover);
requestAnimationFrame(frame);
bootstrapGameSdk('cloud-2048-match');
