import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, TOPICS, VIEW } from './config.js';
import { Solitaire, runSelfTests } from './game.js';
import { Renderer, contains, deckRect, zones } from './renderer.js';
import { TableAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('game');
const frame = byId('frame');
const picker = byId('stage');
const menu = byId('menu');
const dialog = byId('dialog');
const audio = new TableAudio();
const game = new Solitaire();
const renderer = new Renderer(canvas.getContext('2d'), matchMedia('(prefers-reduced-motion: reduce)').matches);
const input = { drag: null, selected: null, hover: null };
const viewport = {};
let notice = '';
let noticeTime = 0;

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, sorted: game.sorted,
    total: game.total, streak: game.streak, bestStreak: game.best, flips: game.flips, guesses: game.hearts,
  }),
  sendAction,
  runSelfTests,
};

LEVELS.forEach(({ name }, index) => {
  picker.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, String(index + 1)));
});

function announce(text) {
  byId('announcement').textContent = text;
}

function hint(text) {
  notice = text;
  noticeTime = 3;
  announce(text);
}

function clearSelection() {
  input.drag = input.selected = input.hover = null;
}

function syncUI() {
  const { phase, level } = game;
  const playing = phase === 'playing';
  const ready = phase === 'ready';
  menu.hidden = !ready;
  dialog.hidden = playing || ready;
  byId('utility').hidden = !playing;
  canvas.tabIndex = playing ? 0 : -1;
  if (ready) {
    picker.focus({ preventScroll: true });
    return;
  }
  if (playing) {
    canvas.focus({ preventScroll: true });
    return;
  }
  byId('chapter').textContent = `Stage ${level + 1} · ${LEVELS[level].name}`;
  const last = level === LEVELS.length - 1;
  const paused = phase === 'paused';
  const won = phase === 'win';
  byId('result').textContent = paused ? 'Take a breath' : won ? (last ? 'All sorted!' : 'Stage clear!') : 'Fresh start?';
  byId('summary').textContent = paused ? 'Your cards will be here when you return.' : won ? `${game.score.toLocaleString('en')} points · Best streak ×${game.best}` : game.reason;
  byId('continue').textContent = paused ? 'Resume' : won ? (last ? 'Choose a stage' : 'Next stage') : 'Try again';
  byId('retry').hidden = !paused;
  byId('home').hidden = won && last;
  byId('continue').focus({ preventScroll: true });
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const before = game.phase;
  if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'title') {
    const level = type === 'start' ? (action.level ?? Number(picker.value)) - 1
      : type === 'next_level' ? game.level + 1 : game.level;
    if (!Number.isInteger(level) || !LEVELS[level] || (type === 'next_level' && before !== 'win')) return false;
    game.load(level, type === 'title' ? 'ready' : 'playing');
    picker.value = String(level + 1);
    renderer.reset();
    clearSelection();
    notice = '';
    syncUI();
    if (game.phase === 'playing') {
      hint(`Sort the cards in ${LEVELS[level].name}.`);
      audio.play('start');
    }
    return true;
  }
  if ((type === 'pause' && before === 'playing') || (type === 'resume' && before === 'paused')) {
    clearSelection();
    game.phase = type === 'pause' ? 'paused' : 'playing';
    syncUI();
    return true;
  }
  if (before !== 'playing') return false;
  const layout = zones(game.groups.length);
  if (type === 'flip') {
    const event = game.flip();
    if (!event) {
      hint(game.stock.length ? 'No flips left. Sort the cards still in play.' : 'Deck empty. Sort the cards still in play.');
      return false;
    }
    clearSelection();
    renderer.react(event);
    hint(`${game.flips} flips left. Card dealt to position ${event.index + 1}.`);
    audio.play(event.type);
    return true;
  }
  if (type !== 'move' && type !== 'sort') return false;
  const event = game.move(action.from, action.to);
  clearSelection();
  if (!event) return false;
  const rect = layout[action.to.zone][action.to.index];
  renderer.react(event, rect);
  if (event.type === 'match') {
    const topic = TOPICS[event.card.topic].label;
    hint(event.complete ? `${topic} set complete. +${event.points} points.` : `${topic} · +${event.points} points`);
  } else if (event.type === 'miss') {
    hint(`Try another topic. ${game.hearts} guesses left.`);
  } else {
    hint('Card held for later.');
  }
  audio.play(game.phase === 'win' ? 'win' : event.complete ? 'complete' : event.type, event.streak);
  if (game.phase !== before) syncUI();
  return true;
}

function act(action) {
  audio.wake();
  return sendAction(action);
}

byId('play').onclick = () => act('start');
byId('pause').onclick = () => act('pause');
byId('retry').onclick = () => act('restart');
byId('home').onclick = () => act('title');
byId('continue').onclick = () => {
  if (game.phase === 'paused') act('resume');
  else if (game.phase === 'win') act(game.level === LEVELS.length - 1 ? 'title' : 'next_level');
  else act('restart');
};
byId('sound').onclick = () => {
  audio.setOn(!audio.on);
  byId('sound').textContent = audio.on ? 'Sound on' : 'Sound off';
  byId('sound').setAttribute('aria-pressed', String(audio.on));
};

function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  const scale = Math.min(width / VIEW.width, height / VIEW.height);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const x = (width - VIEW.width * scale) / 2;
  const y = (height - VIEW.height * scale) / 2;
  Object.assign(viewport, { width, height, dpr, scale, x, y });
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  frame.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}
window.addEventListener('resize', resize);
resize();

function locate(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left - viewport.x) / viewport.scale,
    y: (event.clientY - bounds.top - viewport.y) / viewport.scale,
  };
}

function hit(point, candidates) {
  const layout = zones(game.groups.length);
  for (const zone of candidates) {
    const index = layout[zone].findIndex(r => contains(r, point.x, point.y));
    if (index >= 0) return { zone, index };
  }
  return null;
}

function select(source) {
  input.selected = source;
  const card = game.card(source);
  if (card) hint(`${card.name} selected. Pick a topic or empty slot.`);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || input.drag || event.button !== 0) return;
  const point = locate(event);
  if (contains(deckRect, point.x, point.y)) {
    act('flip');
    return;
  }
  const source = hit(point, ['hand', 'tray']);
  if (!game.card(source)) {
    const target = hit(point, ['group', 'tray']);
    if (input.selected && target) act({ type: 'move', from: input.selected, to: target });
    else clearSelection();
    return;
  }
  audio.wake();
  canvas.setPointerCapture(event.pointerId);
  input.drag = { source, id: event.pointerId, ...point, original: point, moved: false };
});

canvas.addEventListener('pointermove', event => {
  if (input.drag?.id !== event.pointerId) return;
  const point = locate(event);
  const { original } = input.drag;
  Object.assign(input.drag, point);
  if (Math.hypot(point.x - original.x, point.y - original.y) >= 5) input.drag.moved = true;
  if (input.drag.moved) input.hover = hit(point, ['group', 'tray']);
});

canvas.addEventListener('pointerup', event => {
  if (input.drag?.id !== event.pointerId) return;
  const { source, moved } = input.drag;
  const target = hit(locate(event), ['group', 'tray']);
  input.drag = input.hover = null;
  if (!moved) select(source);
  else if (target) act({ type: 'move', from: source, to: target });
  else clearSelection();
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (input.drag?.id === event.pointerId) clearSelection();
  });
}

document.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing') act('pause');
    else if (game.phase === 'paused') act('resume');
    return;
  }
  if (event.key === 'Tab' && !dialog.hidden) {
    const controls = [...dialog.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === controls[0]) {
      event.preventDefault();
      controls.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
      event.preventDefault();
      controls[0].focus();
    }
  }
  if (game.phase !== 'playing' || canvas !== document.activeElement || event.repeat) return;
  const index = ['Digit1', 'Digit2', 'Digit3'].indexOf(event.code);
  const tray = ['KeyA', 'KeyS'].indexOf(event.code);
  const group = ['KeyQ', 'KeyW', 'KeyE', 'KeyR'].indexOf(event.code);
  if (event.code === 'Space') {
    event.preventDefault();
    act('flip');
  } else if (index >= 0) {
    select({ zone: 'hand', index });
  } else if (group >= 0 && input.selected) {
    act({ type: 'move', from: input.selected, to: { zone: 'group', index: group } });
  } else if (tray >= 0) {
    const to = { zone: 'tray', index: tray };
    if (game.card(to)) select(to);
    else if (input.selected) act({ type: 'move', from: input.selected, to });
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let before;
function loop(now) {
  const dt = before === undefined ? 0 : Math.min(RULES.maxDt, Math.max(0, (now - before) / 1000));
  before = now;
  game.step(dt);
  noticeTime = Math.max(0, noticeTime - dt);
  renderer.draw(game, viewport, input, dt, noticeTime ? notice : '');
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
bootstrapGameSdk('word-card-sort');
