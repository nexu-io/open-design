import { bootstrapGameSdk } from './sdk.js';
import { SIZE, STAGES } from './config.js';
import { ChamberGame, col, inside, row, runSelfTests } from './game.js';
import { ChamberRenderer } from './renderer.js';
import { VaultAudio } from './audio.js';

const get = id => document.getElementById(id);
const canvas = get('scene');
const selector = get('stage');
const game = new ChamberGame();
const audio = new VaultAudio();
const phaseMap = { title: 'ready', victory: 'win', gameover: 'loss' };
let renderer;
let keyboardCell = Math.floor(SIZE * SIZE / 2);
let pointer = null;
let noticeTimer;

STAGES.forEach((stage, index) => {
  const number = String(index + 1).padStart(2, '0');
  selector.add(new Option(`${number} · ${stage.name}`, String(index)));
});

function readPhase() {
  return phaseMap[game.phase] ?? game.phase;
}

function getState() {
  const phase = readPhase();
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    tick: game.tick, score: game.score, level: game.level + 1, moves: game.moves,
    traps: game.remaining, combo: game.combo, bestCombo: game.bestCombo,
  };
}

function notice(text) {
  clearTimeout(noticeTimer);
  get('notice').textContent = text;
  get('notice').hidden = !text;
  if (text && renderer) noticeTimer = setTimeout(() => { get('notice').hidden = true; }, 2000);
}

function load(level, phase, score = 0) {
  game.load(level, phase, score);
  keyboardCell = Math.floor(SIZE * SIZE / 2);
  selector.value = String(level);
  renderer?.reset();
  if (renderer) notice('');
  present();
}

function cell(input, fallback) {
  if (Number.isInteger(input)) return input;
  const [r, c] = Array.isArray(input) ? input : [input?.row ?? fallback?.row, input?.col ?? fallback?.col];
  return inside(r, c) ? r * SIZE + c : null;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start':
    case 'select_level': {
      if (type === 'select_level' && game.phase !== 'title' || type === 'start' && game.phase !== 'title') return false;
      const level = typeof action === 'object' && action.level !== undefined ? action.level - 1 : game.level;
      if (!Number.isInteger(level) || level < 0 || level >= STAGES.length) return false;
      load(level, type === 'start' ? 'playing' : 'title');
      return true;
    }
    case 'restart':
      if (game.phase === 'title') return false;
      load(game.level, 'playing', game.baseScore);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level + 1 >= STAGES.length) return false;
      load(game.level + 1, 'playing', game.score);
      return true;
    case 'menu':
      load(game.level, 'title');
      return true;
    case 'tap':
      return game.tap(cell(action.index ?? action.cell, action));
    case 'swap':
      return game.swap(cell(action.from), cell(action.to));
    case 'hint':
      if (game.phase !== 'playing' || game.pending) return false;
      game.hint = game.findMove();
      game.selected = null;
      if (game.hint?.some(index => game.board[index].power)) notice('Tap the charged gem to detonate it.');
      return Boolean(game.hint);
    case 'mute':
      audio.enabled = !audio.enabled;
      if (audio.enabled) audio.unlock();
      break;
    default:
      return false;
  }
  present();
  return true;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const scoreFormat = new Intl.NumberFormat('en');
const hud = get('hud');
const phasePanel = get('state-panel');
const mainButton = get('state-primary');
let shownPhase = null;
let lastReadout = '';

function present() {
  const { phase, level, stage, moves, remaining, score } = game;
  const stamp = `${phase}/${level}/${moves}/${remaining}/${score}`;
  get('hint').disabled = Boolean(game.pending) || phase !== 'playing';
  get('sound').textContent = audio.enabled ? 'Sound on' : 'Sound off';
  get('sound').setAttribute('aria-pressed', String(audio.enabled));
  if (stamp === lastReadout) return;
  lastReadout = stamp;
  const changingPhase = phase !== shownPhase;
  shownPhase = phase;
  const title = phase === 'title', playing = phase === 'playing';
  const won = phase === 'victory', paused = phase === 'paused';
  const complete = won && level === STAGES.length - 1;
  const total = stage.traps.length;
  get('chamber-number').textContent = `Chamber ${String(level + 1).padStart(2, '0')} / ${STAGES.length}`;
  get('title-panel').hidden = !title;
  hud.hidden = !playing;
  phasePanel.hidden = title || playing;
  canvas.tabIndex = playing ? 0 : -1;
  get('traps').textContent = `${total - remaining} / ${total}`;
  get('progress').style.width = `${(total - remaining) / total * 100}%`;
  get('moves').textContent = String(moves);
  get('moves').parentElement.classList.toggle('urgent', moves <= 3);
  get('score').textContent = scoreFormat.format(score);
  if (title || playing) {
    if (changingPhase && document.activeElement !== document.body) {
      (title ? get('play') : canvas).focus({ preventScroll: true });
    }
    return;
  }
  get('state-kicker').textContent = stage.name;
  get('state-title').textContent = paused ? 'Paused' : complete ? 'Vault conquered' : won ? 'King rescued' : 'Out of moves';
  get('state-description').textContent = paused ? `${moves} moves left · ${remaining} traps still armed` :
    won ? `Every trap disarmed · Score ${scoreFormat.format(score)}` :
      `${remaining} ${remaining === 1 ? 'trap remains' : 'traps remain'}. Try another route through the gems.`;
  mainButton.textContent = paused ? 'Resume' : complete ? 'Choose a chamber' : won ? 'Next chamber' : 'Try again';
  mainButton.dataset.action = paused ? 'resume' : complete ? 'menu' : won ? 'next_level' : 'restart';
  if (changingPhase) mainButton.focus({ preventScroll: true });
}

selector.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(selector.value) + 1 }));
get('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
get('pause').addEventListener('click', () => sendAction('pause'));
get('hint').addEventListener('click', () => sendAction('hint'));
get('menu').addEventListener('click', () => sendAction('menu'));
get('sound').addEventListener('click', () => sendAction('mute'));
mainButton.addEventListener('click', () => {
  audio.unlock();
  sendAction(mainButton.dataset.action);
});

canvas.addEventListener('pointerdown', event => {
  if (!renderer || game.phase !== 'playing' || game.pending || event.button !== 0 || pointer) return;
  const index = renderer.hit(event.clientX, event.clientY);
  if (index === null) return;
  audio.unlock();
  pointer = { id: event.pointerId, index, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { index, x, y } = pointer;
  pointer = null;
  const dx = event.clientX - x, dy = event.clientY - y;
  if (Math.hypot(dx, dy) < Math.max(10, canvas.clientWidth * 0.033)) {
    sendAction({ type: 'tap', index });
    return;
  }
  const horizontal = Math.abs(dx) > Math.abs(dy);
  const c = col(index) + (horizontal ? Math.sign(dx) : 0);
  const r = row(index) + (horizontal ? 0 : Math.sign(dy));
  if (inside(r, c)) sendAction({ type: 'swap', from: index, to: r * SIZE + c });
});
canvas.addEventListener('lostpointercapture', () => { pointer = null; });
canvas.addEventListener('pointercancel', () => { pointer = null; });

const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = arrows[event.key];
  if (direction && !game.pending) {
    event.preventDefault();
    const r = row(keyboardCell) + direction[0], c = col(keyboardCell) + direction[1];
    if (!inside(r, c)) return;
    const next = r * SIZE + c;
    game.hint = [next, next];
    keyboardCell = next;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (sendAction({ type: 'tap', index: keyboardCell }) && !game.pending) game.hint = [keyboardCell, keyboardCell];
  }
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (game.phase === 'playing' || game.phase === 'paused') sendAction(game.phase === 'playing' ? 'pause' : 'resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  renderer = new ChamberRenderer(canvas, get('effects'));
} catch (error) {
  console.error(error);
  notice('3D graphics are unavailable. Open this chamber in a browser with WebGL enabled.');
  get('play').disabled = true;
}
present();
let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  game.update(dt);
  let origins;
  for (const event of game.events.splice(0)) {
    if (event.type === 'drop') origins = event.origins;
    renderer?.event(event);
    audio.play(event);
  }
  renderer?.draw(game, dt, origins);
  present();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('escape-match');
