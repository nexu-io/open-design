import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ICONS, RULES, STAGES, VIEW } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TileAudio } from './audio.js';

const get = id => document.getElementById(id);
const canvas = get('board');
const game = new Game();
const STORAGE_SLOT = 'opengame.puzzle-tap-triple.v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const standardHint = 'Tap an uncovered tile. Match three of a kind.';
const book = readProgress();
const audio = new TileAudio(book.muted);
const renderer = new Renderer(canvas);
const titlePanel = get('title-panel');
const gamePanel = get('game-panel');
const overlay = get('overlay');
const footer = document.querySelector('.footer');
const select = get('stage-select');
const play = get('play');
const pause = get('pause');
const resultAction = get('overlay-primary');
const resultRetry = get('overlay-retry');
const resultExit = get('overlay-exit');
const sound = get('sound');
let selected = 0;
let focused = null;
let hintUntil = 0;
let revealAt = Infinity;
let primary = 'resume';

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => game.stats,
  sendAction,
  runSelfTests,
};

function readProgress() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return {
      muted: saved?.muted === true,
      best: STAGES.map((_, i) => {
        const score = saved?.best?.[i];
        return Number.isFinite(score) && score > 0 ? score : 0;
      }),
    };
  } catch {
    return { muted: false, best: STAGES.map(() => 0) };
  }
}

function saveProgress() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(book)); } catch {
    // The current session remains playable when storage is unavailable.
  }
}

function chooseStage(index) {
  if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
  selected = index;
  const stage = STAGES[index];
  select.value = String(index);
  get('stage-number').textContent = String(index + 1).padStart(2, '0');
  get('stage-name').textContent = stage.name;
  get('stage-tier').textContent = stage.tier + (book.best[index] ? ' · Cleared' : '');
  get('stage-progress').textContent = book.best.filter(Boolean).length + ' / ' + STAGES.length + ' CLEARED';
  get('stage-back').disabled = index === 0;
  get('stage-forward').disabled = index === STAGES.length - 1;
  return true;
}

function updateHud() {
  const stats = game.stats;
  get('level-label').textContent = 'STAGE ' + String(stats.level).padStart(2, '0');
  get('level-name').textContent = STAGES[game.index].name;
  get('score').textContent = stats.score.toLocaleString();
  get('board-counter').textContent = stats.remaining + (stats.remaining === 1 ? ' TILE LEFT' : ' TILES LEFT');
  get('meter-fill').style.width = (100 * (game.tiles.length - stats.remaining) / game.tiles.length) + '%';
  get('combo').textContent = stats.combo > 1 ? stats.combo + '× COMBO' : '';
  get('tray-count').textContent = stats.tray + ' / ' + RULES.traySize;
  get('tray-count').dataset.full = String(stats.tray >= RULES.traySize - 1);
}

function updateSound() {
  sound.setAttribute('aria-pressed', String(book.muted));
  sound.setAttribute('aria-label', book.muted ? 'Unmute sound' : 'Mute sound');
  get('sound-text').textContent = book.muted ? 'Sound off' : 'Sound on';
}

function setHint(text, duration = 0) {
  const hint = get('hint');
  if (hint.textContent !== text) hint.textContent = text;
  hintUntil = duration ? renderer.age + duration : 0;
}

function setModal(show) {
  overlay.hidden = !show;
  gamePanel.inert = show;
  footer.inert = show;
  canvas.inert = show;
}

function showTitle() {
  game.load(selected, 'title');
  renderer.clear();
  revealAt = Infinity;
  hintUntil = 0;
  titlePanel.hidden = false;
  gamePanel.hidden = true;
  canvas.tabIndex = -1;
  canvas.style.cursor = '';
  setModal(false);
  chooseStage(selected);
  play.focus({ preventScroll: true });
  return true;
}

function start(index) {
  if (!chooseStage(index)) return false;
  audio.wake();
  audio.play('start');
  game.load(index);
  renderer.clear();
  focused = null;
  revealAt = Infinity;
  titlePanel.hidden = true;
  gamePanel.hidden = false;
  canvas.tabIndex = 0;
  setModal(false);
  setHint(standardHint);
  updateHud();
  canvas.focus({ preventScroll: true });
  return true;
}

function showOverlay() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const last = game.index === STAGES.length - 1;
  get('overlay-kicker').textContent = paused ? STAGES[game.index].name : 'STAGE ' + String(game.index + 1).padStart(2, '0');
  get('overlay-title').textContent = paused ? 'Taking a break?' : won ? 'Stage clear!' : 'Tray full';
  get('overlay-text').textContent = paused ? 'Your tiles will be here when you return.' :
    won ? (last ? 'You reached Midnight Summit.' : 'Every tile found its match.') :
      'Match a triple before the seventh slot fills.';
  get('summary').hidden = paused;
  get('result-score').textContent = game.score.toLocaleString();
  get('result-best').textContent = book.best[game.index] ? book.best[game.index].toLocaleString() : '—';
  primary = paused ? 'resume' : won ? (last ? 'title' : 'next_level') : 'restart';
  resultAction.textContent = paused ? 'Resume' : won ? (last ? 'Choose a stage' : 'Next stage') : 'Try again';
  resultRetry.hidden = game.phase === 'gameover';
  resultExit.hidden = primary === 'title';
  setModal(true);
  resultAction.focus({ preventScroll: true });
}

function pick(id) {
  if (!Number.isInteger(id) || game.phase !== 'playing') return false;
  audio.wake();
  const accepted = game.pick(id);
  const events = game.drainEvents();
  renderer.use(events);
  for (const event of events) {
    audio.play(event.type, event.tile?.kind ?? event.entries?.[0].tile.kind, event.streak);
    if (event.type === 'blocked') {
      setHint('That tile is covered. Pick a tile above it.', 1.7);
    } else if (event.type === 'pick') {
      const count = game.tray.filter(tile => tile.kind === event.tile.kind).length;
      if (count) setHint(ICONS[event.tile.kind].name + ' · ' + count + ' of 3', 1.45);
    } else if (event.type === 'match') {
      setHint(event.streak > 1 ? event.streak + '× combo!' : 'Triple matched!', 1.5);
    } else if (event.type === 'victory') {
      book.best[game.index] = Math.max(game.score, book.best[game.index]);
      saveProgress();
    }
  }
  if (accepted) {
    updateHud();
    if (game.phase !== 'playing') {
      revealAt = renderer.age + (renderer.reduced.matches ? 0 : 0.71);
      gamePanel.inert = true;
      canvas.inert = true;
    } else if (game.tray.length === RULES.traySize - 1) {
      setHint('One slot left. Finish a triple!', 1.85);
    }
  }
  return accepted;
}

function sendAction(action) {
  if (typeof action === 'string') action = { type: action };
  if (!action || typeof action !== 'object') return false;
  switch (action.type ?? action.action) {
    case 'start':
      return game.phase === 'title' && start(selected);
    case 'restart':
      return start(game.phase === 'title' ? selected : game.index);
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      showOverlay();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      setModal(false);
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      return game.phase === 'victory' && start(game.index + 1);
    case 'title':
      return showTitle();
    case 'select_stage':
      return game.phase === 'title' && chooseStage(action.level - 1);
    case 'tap':
    case 'select_tile': {
      const id = action.tileId ?? action.id ?? game.tileAt(action.x, action.y)?.id;
      return pick(id);
    }
    default:
      return false;
  }
}

function tileFromPointer(event) {
  const bounds = canvas.getBoundingClientRect();
  return game.tileAt((event.clientX - bounds.left) * VIEW.width / bounds.width,
    (event.clientY - bounds.top) * VIEW.height / bounds.height);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  focused = null;
  const tile = tileFromPointer(event);
  if (tile) pick(tile.id);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse') return;
  const tile = game.phase === 'playing' ? tileFromPointer(event) : null;
  canvas.style.cursor = tile ? (game.available(tile) ? 'pointer' : 'not-allowed') : '';
});

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const candidates = game.tiles.filter(tile => game.available(tile));
  const current = candidates.find(tile => tile.id === focused);
  const direction = arrows[event.key];
  if (direction) {
    event.preventDefault();
    const [dx, dy] = direction;
    if (!current) {
      focused = candidates.reduce((first, tile) => !first || tile.y < first.y ? tile : first, null)?.id;
      return;
    }
    let nearest = Infinity;
    for (const tile of candidates) {
      const x = tile.x - current.x;
      const y = tile.y - current.y;
      if (x * dx + y * dy <= 0) continue;
      const distance = Math.hypot(x, y) + 1.5 * Math.abs(x * dy - y * dx);
      if (distance < nearest) {
        nearest = distance;
        focused = tile.id;
      }
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (!event.repeat) {
      const tile = current ?? candidates[0];
      if (tile && pick(tile.id)) focused = game.tiles.find(candidate => game.available(candidate))?.id;
    }
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  } else if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [resultAction, resultRetry, resultExit].filter(button => !button.hidden);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

select.replaceChildren(...STAGES.map((stage, index) =>
  new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name, index)));
select.addEventListener('change', () => chooseStage(Number(select.value)));
get('stage-back').addEventListener('click', () => chooseStage(selected - 1));
get('stage-forward').addEventListener('click', () => chooseStage(selected + 1));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
resultAction.addEventListener('click', () => sendAction(primary));
resultRetry.addEventListener('click', () => sendAction('restart'));
resultExit.addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  book.muted = !book.muted;
  audio.mute(book.muted);
  updateSound();
  saveProgress();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

chooseStage(selected);
updateSound();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.max(0, Math.min(RULES.maxStep, (now - previousTime) / 1000));
  previousTime = now;
  game.step(dt);
  renderer.draw(game, dt, document.activeElement === canvas ? focused : null);
  if (hintUntil && renderer.age >= hintUntil) setHint(standardHint);
  if (renderer.age >= revealAt) {
    revealAt = Infinity;
    showOverlay();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('puzzle-tap-sheep');
