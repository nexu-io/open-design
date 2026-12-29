import { bootstrapGameSdk } from './sdk.js';
import { RULES, SCENES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { PostcardAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const title = byId('title');
const playfield = byId('playfield');
const overlay = byId('overlay');
const stage = byId('stage');
const mode = byId('mode');
const board = byId('board');
const showcase = byId('showcase');
const sound = byId('sound');
const actionButton = byId('continue');
const game = new Game();
const audio = new PostcardAudio();
const renderer = new Renderer(canvas);
let terminalAt = 0;
let cursor = 0;
let hover = -1;
let keyboard = false;

window.__omGame = {
  getState() {
    const { phase } = game;
    const result = phase === 'win' || phase === 'loss' ? phase : null;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result };
  },
  getStats() {
    const { score, tick, pairs, turns, combo, elapsed, remaining } = game;
    return { score, level: game.stage + 1, tick, pairs, turns, combo, elapsed, remaining, deckSize: game.cards.length };
  },
  sendAction,
  runSelfTests,
};

STAGES.forEach((level, index) => {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index));
});

function area(element) {
  const r = element.getBoundingClientRect();
  const origin = canvas.getBoundingClientRect();
  return { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height };
}

let heroArea;
function layout() {
  if (!title.hidden) heroArea = area(showcase);
  if (!playfield.hidden) renderer.layout(game, area(board));
}

function setText(id, text) {
  const el = byId(id);
  const value = String(text);
  if (el.textContent !== value) el.textContent = value;
}

function describeCard() {
  const card = game.cards[cursor];
  if (!card) return;
  const status = card.matched ? 'paired' : card.shown ? SCENES[card.scene][0] : 'face down';
  setText('announcement', `Card ${cursor + 1} of ${game.cards.length}, ${status}.`);
}

function hud() {
  if (game.phase === 'ready') return;
  const count = game.level.scenes.length;
  const timed = game.mode === 'timed';
  setText('pairs', `${game.pairs}/${count}`);
  setText('score', game.score.toLocaleString());
  setText('third-value', timed ? `${Math.ceil(game.remaining)}s` : game.turns);
  byId('third-value').classList.toggle('urgent', timed && game.remaining <= 10);
  const progress = byId('progress');
  progress.style.width = `${100 * (timed ? game.remaining / game.level.seconds : game.pairs / count)}%`;
  setText('hint', game.pending ? 'Checking pair…' : game.open.length ? 'Find its twin' : 'Tap two postcards');
}

function showDialog() {
  if (!overlay.hidden) return;
  const { phase, stage: index, score, turns, pairs, level } = game;
  const paused = phase === 'paused';
  const won = phase === 'win';
  const finale = won && index === STAGES.length - 1;
  setText('result-label', paused ? 'TAKE A BREATHER' : won ? 'POSTMARK COLLECTED' : 'TIMED JOURNEY');
  setText('result-title', paused ? 'Journey paused' : finale ? 'Grand tour complete' : won ? 'Stage complete' : 'Time is up');
  setText('result-detail', paused ? level.name : won ? `${score.toLocaleString()} points · ${turns} turns` : `${pairs} of ${level.scenes.length} pairs found`);
  actionButton.textContent = paused ? 'Resume' : finale ? 'Back to destinations' : won ? 'Next destination' : 'Try again';
  actionButton.dataset.action = paused ? 'resume' : finale ? 'title' : won ? 'next_level' : 'restart';
  byId('retry').hidden = phase === 'loss';
  byId('menu').hidden = finale;
  canvas.inert = true;
  playfield.inert = true;
  overlay.hidden = false;
  actionButton.focus({ preventScroll: true });
}

function showTitle() {
  game.title(game.stage, game.mode);
  renderer.reset();
  title.hidden = false;
  playfield.hidden = true;
  canvas.inert = false;
  overlay.hidden = true;
  stage.value = game.stage;
  mode.value = game.mode;
  layout();
  byId('play').focus({ preventScroll: true });
}

function showBoard(reset) {
  overlay.hidden = true;
  title.hidden = true;
  playfield.hidden = false;
  playfield.inert = false;
  canvas.inert = false;
  canvas.tabIndex = 0;
  terminalAt = 0;
  if (reset) {
    cursor = 0;
    hover = -1;
    renderer.reset();
    setText('stage-number', `STAGE ${String(game.stage + 1).padStart(2, '0')} / ${STAGES.length}`);
    setText('stage-name', game.level.name);
    setText('third-label', game.mode === 'timed' ? 'TIME' : 'TURNS');
  }
  hud();
  if (reset) layout();
  canvas.focus({ preventScroll: true });
  describeCard();
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start': {
      if (!game.start(action?.level == null ? Number(stage.value) : action.level - 1, action?.mode ?? mode.value)) return false;
      audio.unlock();
      showBoard(true);
      return true;
    }
    case 'restart':
      if (!game.restart()) return false;
      audio.unlock();
      showBoard(true);
      return true;
    case 'next_level':
      if (!game.next()) return false;
      showBoard(true);
      return true;
    case 'pause':
      if (!game.pause()) return false;
      showDialog();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      audio.unlock();
      showBoard(false);
      return true;
    case 'flip':
    case 'flip_card': {
      const index = action?.index ?? cursor;
      if (!game.flip(index)) return false;
      cursor = index;
      processEvents();
      hud();
      return true;
    }
    case 'title':
      canvas.tabIndex = -1;
      showTitle();
      return true;
    default:
      return false;
  }
}

function processEvents() {
  for (const event of game.events.splice(0)) {
    audio.play(event);
    renderer.react(event);
    if (event.type === 'flip') describeCard();
    if (event.type === 'match') setText('announcement', `Pair found. ${game.pairs} of ${game.level.scenes.length} paired.`);
    if (event.type === 'miss') setText('announcement', 'Different postcards. Try another pair.');
    if (event.type === 'win') terminalAt = renderer.clock + (renderer.motion.matches ? .18 : .70);
    if (event.type === 'loss') terminalAt = renderer.clock + .18;
  }
}

byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('menu').addEventListener('click', () => sendAction('title'));
actionButton.addEventListener('click', () => sendAction(actionButton.dataset.action));
for (const selector of [stage, mode]) {
  selector.addEventListener('change', () => game.title(Number(stage.value), mode.value));
}

sound.setAttribute('aria-pressed', 'true');
sound.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  sound.setAttribute('aria-pressed', String(audio.enabled));
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  audio.unlock();
});

function hit(event) {
  const bounds = canvas.getBoundingClientRect();
  return renderer.hit(event.clientX - bounds.x, event.clientY - bounds.y);
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  keyboard = false;
  audio.unlock();
  sendAction({ type: 'flip', index: hit(event) });
});
canvas.addEventListener('pointermove', event => {
  const index = event.pointerType === 'mouse' && game.phase === 'playing' ? hit(event) : -1;
  const card = game.cards[index];
  hover = card && !card.shown && !card.matched && !game.pending ? index : -1;
  canvas.style.cursor = hover < 0 ? '' : 'pointer';
});
canvas.addEventListener('pointerleave', () => {
  hover = -1;
  canvas.style.cursor = '';
});

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -game.level.cols, ArrowDown: game.level.cols };
  if (!(event.key in offsets) && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  keyboard = true;
  hover = -1;
  if (event.key === 'Enter' || event.key === ' ') {
    audio.unlock();
    sendAction('flip');
  } else {
    const count = game.cards.length;
    cursor = (cursor + offsets[event.key] + count) % count;
    describeCard();
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const index = buttons.indexOf(document.activeElement);
    event.preventDefault();
    const next = index < 0 ? (event.shiftKey ? buttons.length - 1 : 0)
      : (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus();
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) sendAction('pause'); });

new ResizeObserver(() => {
  renderer.resize();
  layout();
}).observe(canvas);
const resizeLayout = new ResizeObserver(layout);
resizeLayout.observe(board);
resizeLayout.observe(showcase);

renderer.resize();
layout();
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(RULES.maxFrameTime, (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    game.update(dt);
    processEvents();
    hud();
  }
  const focus = document.activeElement === canvas && (keyboard || canvas.matches(':focus-visible')) ? cursor : -1;
  renderer.draw(game, dt, heroArea, focus, hover);
  if ((game.phase === 'win' || game.phase === 'loss') && renderer.clock >= terminalAt) showDialog();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('memory-journey-card');
