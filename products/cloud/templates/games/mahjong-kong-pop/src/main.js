import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, SUITS, TABLE } from './config.js';
import { MahjongGame, runSelfTests } from './game.js';
import { Renderer, hitTile } from './renderer.js';
import { MahjongAudio } from './audio.js';

const get = id => document.getElementById(id);
const game = new MahjongGame();
const canvas = get('table');
const audio = new MahjongAudio();
const stageSelect = get('stage-select');
const live = get('live');
const picked = [...get('picked').children];
const timer = get('timer-fill');
const overlay = get('overlay');
const overlayMain = get('overlay-main');
const overlayExtra = get('overlay-extra');
let renderer;
let keyboardTile = null;
let previousPhase;
let previousSecond = -1;

function state() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  };
}

function stats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick,
    timeRemaining: game.time, tilesRemaining: game.tiles.length,
    combo: game.combo, hintsRemaining: game.hints, selected: game.selected.length,
  };
}

function announce(message) {
  live.textContent = message;
}

function tileName(face) {
  return (face % 9 + 1) + ' ' + SUITS[Math.floor(face / 9)];
}

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  let changed = true;
  switch (type) {
    case 'start':
    case 'restart':
      game.start();
      renderer.reset();
      keyboardTile = null;
      audio.strike('start');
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
      if (game.level + 1 >= LEVELS.length) return false;
      game.choose(game.level + 1);
      return sendAction('start');
    case 'menu':
      game.choose(game.level);
      renderer.reset();
      break;
    case 'select_level':
      if (!game.choose(input.level - 1)) return false;
      renderer.reset();
      break;
    case 'tap':
    case 'select_tile': {
      const x = input?.x;
      const y = input?.y;
      const tile = Number.isFinite(x) && Number.isFinite(y)
        ? hitTile(game.tiles, x, y, game.selected)
        : game.tiles.find(candidate => candidate.id === (input?.id ?? input?.tileId));
      if (!tile || !game.select(tile.id)) return false;
      audio.strike('tile', tile.face);
      announce(tileName(tile.face) + (game.selected.includes(tile.id) ? ' selected.' : ' deselected.'));
      break;
    }
    case 'commit': {
      const result = game.commit();
      if (!result) return false;
      renderer.burst(result);
      audio.strike(result.type, result.combo - 1);
      announce(result.type + ', plus ' + result.points + ' points.');
      break;
    }
    case 'clear':
      if (game.phase !== 'playing') return false;
      game.clear();
      announce('Selection cleared.');
      break;
    case 'hint':
      changed = game.hint();
      if (changed) {
        audio.strike('hint');
        announce('Suggested meld: ' + game.highlight.map(id => tileName(game.tiles.find(tile => tile.id === id).face)).join(', '));
      }
      break;
    case 'undo':
      changed = game.undo();
      if (changed) {
        audio.strike('undo');
        announce('Previous meld restored.');
      }
      break;
    case 'mute': {
      const muted = audio.mute();
      if (!muted) audio.unlock();
      get('sound').firstElementChild.textContent = muted ? 'Muted' : 'Sound';
      get('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
      get('sound').setAttribute('aria-pressed', String(muted));
      break;
    }
    default:
      return false;
  }
  if (changed) refresh();
  return changed;
}

// Programmatic taps use current tile IDs or coordinates in the 420 × 746 table.
function getTiles() {
  return game.tiles.map(({ id, face, slot }) => ({ id, suit: SUITS[Math.floor(face / 9)], rank: face % 9 + 1, slot }));
}

window.__omGame = { getState: state, getStats: stats, sendAction, runSelfTests, getTiles };

function updateClock() {
  const second = Math.ceil(game.time);
  if (second !== previousSecond) {
    const minutes = Math.floor(second / 60);
    get('time').textContent = minutes + ':' + String(second % 60).padStart(2, '0');
    timer.classList.toggle('urgent', second <= 12);
    previousSecond = second;
  }
  timer.style.transform = 'scaleX(' + game.time / LEVELS[game.level].seconds + ')';
  const combo = '×' + Math.max(game.combo, 1);
  if (get('combo').textContent !== combo) get('combo').textContent = combo;
}

function updateOverlay() {
  overlay.hidden = game.phase === 'ready' || game.phase === 'playing';
  if (overlay.hidden) return;
  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  const complete = won && game.level === LEVELS.length - 1;
  overlay.dataset.phase = game.phase;
  get('overlay-seal').textContent = paused ? '息' : won ? '勝' : '再';
  get('overlay-title').textContent = paused ? 'Table paused' : complete ? 'Imperial clear' : won ? 'Table cleared' : 'Time’s up';
  get('overlay-detail').textContent = paused
    ? LEVELS[game.level].name
    : game.score.toLocaleString() + ' points · ' + (won ? Math.ceil(game.time) + 's time bonus' : game.tiles.length + ' tiles left');
  overlayMain.dataset.action = paused ? 'resume' : won && !complete ? 'next_level' : 'restart';
  overlayMain.textContent = paused ? 'Resume' : won && !complete ? 'Next stage' : 'Play again';
  overlayExtra.hidden = overlayMain.dataset.action === 'restart';
  overlayExtra.dataset.action = 'restart';
  overlayExtra.textContent = 'Restart stage';
}

function refresh() {
  const playing = game.phase === 'playing';
  const ready = game.phase === 'ready';
  const phaseChanged = previousPhase !== game.phase;
  get('title').hidden = !ready;
  get('hud').hidden = ready;
  get('hud').inert = !playing;
  canvas.tabIndex = playing ? 0 : -1;
  stageSelect.value = String(game.level + 1);
  get('stage-name').textContent = (game.level + 1) + ' · ' + LEVELS[game.level].name;
  get('score').textContent = game.score.toLocaleString();
  const type = game.type;
  const meld = get('meld');
  meld.textContent = type || 'Meld';
  meld.disabled = !type;
  get('guide').textContent = !game.solution
    ? 'No complete path. Undo the last meld.'
    : type
      ? type === 'Pong' ? 'Pong ready. A fourth match makes Kong.' : type + ' ready to clear.'
      : game.selected.length >= 3 ? 'Try a same-suit run or identical tiles.'
      : game.highlight.length ? 'Tap the outlined tiles to build the meld.'
      : 'Same-suit run or 3–4 identical tiles.';
  get('hint').textContent = 'Hint · ' + game.hints;
  get('hint').disabled = !game.hints || !game.solution?.length || Boolean(game.highlight.length);
  get('undo').disabled = !game.history.length;
  get('clear').disabled = !game.selected.length && !game.highlight.length;
  picked.forEach((slot, index) => {
    const tile = game.tiles.find(tile => tile.id === game.selected[index]);
    slot.classList.toggle('occupied', Boolean(tile));
    slot.textContent = tile ? (tile.face % 9 + 1) + ['D', 'B', 'C'][Math.floor(tile.face / 9)] : '';
    slot.title = tile ? tileName(tile.face) : '';
  });
  updateClock();
  updateOverlay();
  if (phaseChanged && previousPhase !== undefined) {
    if (playing) canvas.focus({ preventScroll: true });
    else if (ready) stageSelect.focus({ preventScroll: true });
    else overlayMain.focus({ preventScroll: true });
    if (game.phase === 'win' || game.phase === 'loss') audio.strike(game.phase);
  }
  previousPhase = game.phase;
}

function moveFocus(direction) {
  const current = game.tiles.find(tile => tile.id === keyboardTile);
  if (!current) {
    keyboardTile = game.tiles[0]?.id ?? null;
  } else {
    const horizontal = Math.abs(direction) === 1;
    const position = horizontal ? current.slot % TABLE.cols : Math.floor(current.slot / TABLE.cols);
    const distance = tile => (horizontal ? tile.slot % TABLE.cols : Math.floor(tile.slot / TABLE.cols)) - position;
    const candidates = game.tiles.filter(tile => Math.sign(distance(tile)) === Math.sign(direction));
    const rank = tile => {
      const offset = horizontal ? Math.abs(Math.floor(tile.slot / TABLE.cols) - Math.floor(current.slot / TABLE.cols))
        : Math.abs(tile.slot % TABLE.cols - current.slot % TABLE.cols);
      return Math.abs(distance(tile)) + offset * 2;
    };
    candidates.sort((a, b) => rank(a) - rank(b));
    if (candidates.length) keyboardTile = candidates[0].id;
  }
  const tile = game.tiles.find(candidate => candidate.id === keyboardTile);
  if (tile) announce(tileName(tile.face) + (game.selected.includes(tile.id) ? ', selected.' : '.'));
}

renderer = new Renderer(canvas);
LEVELS.forEach((stage, index) => {
  const option = new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name, index + 1);
  stageSelect.add(option);
});
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  audio.unlock();
  sendAction(button.dataset.action);
});
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || !event.isPrimary) return;
  audio.unlock();
  keyboardTile = null;
  const rect = canvas.getBoundingClientRect();
  sendAction({
    type: 'tap',
    x: (event.clientX - rect.left) / rect.width * TABLE.width,
    y: (event.clientY - rect.top) / rect.height * TABLE.height,
  });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.target !== canvas) return;
  audio.unlock();
  const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -TABLE.cols, ArrowDown: TABLE.cols }[event.key];
  if (direction) moveFocus(direction);
  else if (event.key === ' ' || event.key === 'Enter') {
    if (keyboardTile === null || !game.tiles.some(tile => tile.id === keyboardTile)) moveFocus(1);
    sendAction({ type: 'tap', id: keyboardTile });
  } else if (event.key.toLowerCase() === 'c') sendAction('commit');
  else if (event.key.toLowerCase() === 'h') sendAction('hint');
  else return;
  event.preventDefault();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game, 0, keyboardTile);
}).observe(canvas);

refresh();
let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.update(dt);
  if (previousPhase !== game.phase) refresh();
  else if (game.phase === 'playing') updateClock();
  renderer.draw(game, dt, document.activeElement === canvas ? keyboardTile : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mahjong-kong-pop');
