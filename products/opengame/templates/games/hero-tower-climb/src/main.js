import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES, VIEW } from './config.js';
import { advance, attack, createGame, isOpen, runSelfTests } from './game.js';
import { createRenderer, getBoard, heroPoint, roomAt } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const screen = byId('stage');
const picker = byId('stage-picker');
const primary = byId('result-action');
const resultScreen = byId('result-screen');
const hint = byId('hint');
const audio = createAudio();
const renderer = createRenderer(canvas);
const STORAGE_SLOT = 'hero-tower-climb.v2';
const format = new Intl.NumberFormat('en-US');
const input = { drag: null, target: null };
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };

let scores = {};
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved && typeof saved === 'object') scores = saved;
} catch {
  // The game remains playable in storage-restricted previews.
}

let game = createGame();
let board = getBoard(game);
let notice = '';
let noticeEnds = 0;
let clock = 0;
let endAt = 0;
let pointer = null;

function publicPhase() {
  return phases[game.phase] || game.phase;
}

window.__omGame = {
  getState() {
    const position = input.drag || renderer.hero() || heroPoint(board, game.position);
    const phase = publicPhase();
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: position.x, z: position.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, power: game.power,
      cleared: game.cleared, totalRooms: game.rooms.length, combo: game.combo, elapsed: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

function setPicker() {
  picker.replaceChildren(...LEVELS.map(({ name }, i) => {
    const status = Number(scores[i]) > 0 ? ' · Cleared' : '';
    return new Option(String(i + 1).padStart(2, '0') + '  /  ' + name + status, i);
  }));
  picker.value = game.level;
}

function cancelPointer() {
  const id = pointer?.id;
  pointer = null;
  input.drag = null;
  input.target = null;
  if (id != null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function load(level, phase) {
  cancelPointer();
  game = createGame(level, phase, game.tick);
  board = getBoard(game);
  renderer.reset();
  notice = '';
  endAt = 0;
  picker.value = level;
  sync();
  if (phase === 'playing') canvas.focus({ preventScroll: true });
}

function sync() {
  const title = game.phase === 'title';
  screen.dataset.phase = game.phase;
  canvas.tabIndex = title ? -1 : 0;
  byId('masthead-label').textContent = title ? LEVELS.length + ' STAGES' : 'HERO TOWER CLIMB';
  byId('title-screen').hidden = !title;
  byId('hud').hidden = title;
  byId('game-footer').hidden = title;

  const showResult = game.phase === 'paused' ||
    ((game.phase === 'victory' || game.phase === 'gameover') && clock >= endAt);
  resultScreen.hidden = !showResult;
  canvas.inert = showResult;
  byId('game-footer').inert = showResult;
  if (title) return;

  byId('stage-number').textContent = 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + LEVELS.length;
  byId('stage-name').textContent = LEVELS[game.level].name;
  byId('power').textContent = format.format(game.power);
  byId('progress').textContent = game.cleared + ' / ' + game.rooms.length;
  byId('score').textContent = format.format(game.score);
  syncHint();
  if (showResult) {
    showEnd();
    primary.focus({ preventScroll: true });
  }
}

function syncHint() {
  let copy = notice;
  if (!copy) {
    if (game.cleared === 0) copy = 'Drag your knight to a weaker monster.';
    else if (isOpen(game, game.rooms.at(-1))) copy = 'The boss is open. Compare your power before attacking.';
    else copy = 'Cleared rooms open paths up and across.';
  }
  if (hint.textContent !== copy) hint.textContent = copy;
}

function showEnd() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const last = game.level === LEVELS.length - 1;
  byId('result-kicker').textContent = LEVELS[game.level].name.toUpperCase();
  byId('result-title').textContent = paused ? 'Paused' : won ? (last ? 'Campaign complete' : 'Tower cleared') : 'Knight defeated';
  byId('result-copy').textContent = paused ? 'Take a breath. Your tower will be here.' :
    won ? 'You claimed all ' + game.rooms.length + ' rooms, including the boss.' :
      'Your ' + format.format(game.power) + ' power needed to beat ' + format.format(game.opponent.power) + '.';
  byId('result-score').textContent = paused ? '' :
    format.format(game.score) + ' points' + (won ? ' · Best ' + format.format(scores[game.level]) : '');
  primary.textContent = paused ? 'Resume' : won ? (last ? 'Choose a stage' : 'Next stage') : 'Try again';
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart': {
      const requested = action?.level;
      const level = Number.isInteger(requested) && LEVELS[requested - 1] ? requested - 1 : game.level;
      audio.unlock();
      audio.play('start');
      load(level, 'playing');
      return true;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelPointer();
      game.phase = 'paused';
      sync();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      sync();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      if (game.level < LEVELS.length - 1) return sendAction({ type: 'start', level: game.level + 2 });
      openTitle();
      return true;
    case 'attack':
    case 'move':
      return engage(Number(action.roomId ?? action.target ?? action.room));
    default:
      return false;
  }
}

function engage(id) {
  const event = attack(game, id);
  if (!event) return false;
  audio.unlock();
  renderer.impact(event, board, game.combo);
  audio.play(event.type, game.combo);
  if (event.type === 'locked') {
    notice = event.room.kind === 'dragon' ? 'Defeat every guard to open the boss room.' :
      'Clear the room directly below it or beside it.';
  } else if (event.type === 'loss') {
    notice = 'The enemy must have less power than your knight.';
    endAt = clock + .55;
  } else {
    notice = '+' + format.format(event.room.power) + ' power absorbed' +
      (game.combo > 1 ? '  ·  Chain ×' + game.combo : '');
    if (event.type === 'win') {
      scores[game.level] = Math.max(Number(scores[game.level]) || 0, game.score);
      try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(scores)); } catch {}
      endAt = clock + .75;
    }
  }
  noticeEnds = clock + 2.1;
  sync();
  return event.type === 'strike' || event.type === 'win';
}

function openTitle() {
  load(game.level, 'title');
  setPicker();
  byId('play').focus({ preventScroll: true });
}

function resize() {
  const viewport = byId('viewport');
  const scale = Math.min(viewport.clientWidth / VIEW.width, viewport.clientHeight / VIEW.height);
  const frame = byId('frame');
  frame.style.width = VIEW.width * scale + 'px';
  frame.style.height = VIEW.height * scale + 'px';
  screen.style.transform = 'scale(' + scale + ')';
  const resolution = Math.min(devicePixelRatio, VIEW.maxDpr) * scale;
  canvas.width = Math.max(1, Math.round(VIEW.width * resolution));
  canvas.height = Math.max(1, Math.round(VIEW.height * resolution));
}

function coordinates(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

function overHero(point) {
  const hero = renderer.hero() || heroPoint(board, game.position);
  return Math.abs(point.x - hero.x) <= 33 && point.y >= hero.y - 76 && point.y <= hero.y + 12;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  const point = coordinates(event);
  pointer = { id: event.pointerId, point, fromHero: overHero(point) };
  if (pointer.fromHero) input.drag = point;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || (pointer && pointer.id !== event.pointerId)) return;
  const point = coordinates(event);
  const box = roomAt(board, point.x, point.y);
  if (input.drag) input.drag = point;
  input.target = box?.room.id ?? null;
  canvas.style.cursor = input.drag ? 'grabbing' : overHero(point) ? 'grab' : box ? 'pointer' : '';
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = coordinates(event);
  const distance = Math.hypot(point.x - pointer.point.x, point.y - pointer.point.y);
  const box = roomAt(board, point.x, point.y);
  const shouldAttack = box && ((pointer.fromHero && distance > 7) || (!pointer.fromHero && distance <= 9));
  cancelPointer();
  if (shouldAttack) engage(box.room.id);
});

canvas.addEventListener('pointerleave', () => { if (!pointer) input.target = null; });
canvas.addEventListener('pointercancel', event => { if (pointer?.id === event.pointerId) cancelPointer(); });
canvas.addEventListener('lostpointercapture', event => { if (pointer?.id === event.pointerId) cancelPointer(); });

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (event.key === 'Tab' && !resultScreen.hidden) {
    const back = byId('return');
    if (event.shiftKey && document.activeElement === primary) {
      event.preventDefault();
      back.focus();
    } else if (!event.shiftKey && document.activeElement === back) {
      event.preventDefault();
      primary.focus();
    }
  } else if (game.phase === 'playing' && !event.repeat && /^[1-9]$/.test(event.key)) {
    engage(Number(event.key));
  }
});

picker.addEventListener('change', () => load(Number(picker.value), 'title'));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('sound').addEventListener('click', event => {
  const enabled = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
  byId('sound-label').textContent = enabled ? 'Sound on' : 'Sound off';
  if (enabled) audio.play('start');
});
primary.addEventListener('click', () => sendAction({
  paused: 'resume', victory: 'next_level', gameover: 'restart',
}[game.phase]));
byId('return').addEventListener('click', openTitle);
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

setPicker();
resize();
sync();
let previous;
function frame(now) {
  const dt = Math.min(RULES.maxDelta, Math.max(0, (now - (previous ?? now)) / 1000));
  previous = now;
  clock += dt;
  advance(game, dt);
  if (notice && clock >= noticeEnds) {
    notice = '';
    if (game.phase === 'playing') syncHint();
  }
  if (endAt && clock >= endAt) {
    endAt = 0;
    sync();
  }
  renderer.draw(game, board, input, clock, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('hero-tower-climb');
