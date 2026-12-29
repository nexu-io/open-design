import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { GOODS, RULES, STAGES } from './config.js';
import { ShelfGame, runSelfTests } from './game.js';
import { ShelfRenderer, hitSlot } from './renderer.js';
import { MarketAudio } from './audio.js';

const game = new ShelfGame();
const get = id => document.getElementById(id);
const canvas = get('board');
const renderer = new ShelfRenderer(canvas, get('merch'));
const audio = new MarketAudio();
const stageSelect = get('stage');
const footer = get('footer');
const title = get('title-panel');
const status = get('status-panel');
const mainAction = get('status-main');
const tip = get('round-tip');
const hintButton = get('hint');
const soundButton = get('sound');
const clockFill = get('timer-fill');
const STORAGE_SLOT = 'shelf-match-master.best.v2';
const number = new Intl.NumberFormat();
const defaultTip = 'Drag goods into empty slots to make trios.';
const input = { drag: null, hover: null, selected: null, cursor: null, hint: null };
let gesture = null;
let last = null;
let hintTime = 0;
let shownPhase;
let shownIndex;
let shownHud = '';
let personalBest = 0;

try {
  const saved = Number(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(saved) && saved >= 0) personalBest = saved;
} catch {
  // Scores still work when site storage is unavailable.
}

function announce(text) {
  get('announcement').textContent = text;
}

function showBest() {
  const label = get('personal-best');
  label.hidden = personalBest === 0;
  label.textContent = `Personal best  ·  ${number.format(personalBest)}`;
}

function clearInput() {
  const pointerId = gesture?.id;
  gesture = null;
  if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  Object.assign(input, { drag: null, hover: null, selected: null, cursor: null, hint: null });
  hintTime = 0;
}

function setHint() {
  input.hint = game.hint();
  if (!input.hint) return false;
  hintTime = RULES.hintSeconds;
  const { from, to } = input.hint;
  announce(`Move ${GOODS[game.board[from.shelf][from.slot]].name} from shelf ${from.shelf + 1} to shelf ${to.shelf + 1}.`);
  syncUI();
  return true;
}

function setMuted(value) {
  audio.setMuted(value);
  if (!value) audio.unlock();
  soundButton.textContent = value ? 'Unmute' : 'Mute';
  soundButton.setAttribute('aria-pressed', String(value));
}

function dispatch(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const type = data.type ?? data.action;
  let ok;
  switch (type) {
    case 'start': ok = game.start(data.level === undefined ? game.index : data.level - 1); break;
    case 'restart': ok = game.start(); break;
    case 'pause': ok = game.pause(); break;
    case 'resume': ok = game.resume(); break;
    case 'next_level': ok = game.next(); break;
    case 'select_level': ok = game.select(data.level - 1); break;
    case 'menu': game.setup(game.index, 'title'); ok = true; break;
    case 'move':
    case 'drag':
    case 'drop':
      ok = game.move(data.from, data.to);
      break;
    case 'hint': return setHint();
    case 'mute': setMuted(typeof data.value === 'boolean' ? data.value : !audio.muted); return true;
    default: return false;
  }
  if (!ok) return false;
  if (type === 'move' || type === 'drag' || type === 'drop') {
    input.hint = null;
  } else {
    clearInput();
    if (type !== 'pause' && type !== 'resume') renderer.reset();
    if (type === 'start' || type === 'restart' || type === 'next_level') audio.unlock();
    shownPhase = undefined;
  }
  readEvents();
  syncUI();
  return true;
}

// The host can send a one-based level or a move with zero-based shelf and slot coordinates.
window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests,
};

function readEvents() {
  for (const event of game.drainEvents()) {
    renderer.event(event, game.board);
    audio.play(event.type, event.combo);
    if (event.type === 'match') {
      announce(`${GOODS[event.item].name} matched. ${event.points} points.`);
    } else if (event.type === 'restock') {
      announce(`Delivery ${game.wave + 1} is on the shelves.`);
    } else if (event.type === 'win') {
      if (game.score > personalBest) {
        personalBest = game.score;
        try {
          sdkStorage.setItem(STORAGE_SLOT, String(personalBest));
        } catch {
          // The best score stays visible for the current session.
        }
        showBest();
      }
    }
  }
}

function syncUI() {
  const { phase, index } = game;
  const playing = phase === 'playing';
  if (index !== shownIndex || phase !== shownPhase) {
    const hadFocus = shownPhase !== undefined || document.activeElement !== document.body;
    shownPhase = phase;
    shownIndex = index;
    stageSelect.value = String(index + 1);
    title.hidden = phase !== 'title';
    footer.hidden = !playing;
    get('hud').hidden = phase === 'title';
    status.hidden = phase === 'title' || playing;
    canvas.tabIndex = playing ? 0 : -1;
    get('round-name').textContent = `${String(index + 1).padStart(2, '0')}  /  ${game.stage.name}`;
    if (!status.hidden) {
      const paused = phase === 'paused';
      const won = phase === 'victory';
      const finalStage = index === STAGES.length - 1;
      get('status-label').textContent = paused ? 'ON A BREAK' : game.stage.name.toUpperCase();
      get('status-title').textContent = paused ? 'Paused' : won ? (finalStage ? 'Market Master!' : 'Shelves clear!') : 'Time’s up';
      get('status-description').textContent = paused ? 'Your shelves will be here when you’re ready.'
        : won ? (finalStage ? 'You cleared the final delivery.' : `Time bonus +${Math.ceil(game.time) * RULES.timeBonus}`)
        : `You cleared ${game.cleared} of ${game.total} trios.`;
      get('result').hidden = paused;
      get('result-score').textContent = number.format(game.score);
      get('result-combo').textContent = `×${game.bestCombo}`;
      mainAction.textContent = paused ? 'Resume' : won ? (finalStage ? 'Choose a stage' : 'Next stage') : 'Try again';
      mainAction.dataset.action = paused ? 'resume' : won ? (finalStage ? 'menu' : 'next_level') : 'restart';
      get('restart').hidden = phase === 'gameover';
      get('menu').hidden = won && finalStage;
      mainAction.focus({ preventScroll: true });
    } else if (playing) {
      canvas.focus({ preventScroll: true });
    } else if (hadFocus) {
      get('play').focus({ preventScroll: true });
    }
    shownHud = '';
  }
  if (phase === 'title') return;

  const roundedTime = Math.ceil(game.time);
  const label = `${Math.floor(roundedTime / 60)}:${String(roundedTime % 60).padStart(2, '0')}`;
  const hud = `${label}/${game.score}/${game.cleared}/${game.wave}`;
  if (hud !== shownHud) {
    shownHud = hud;
    get('clock').textContent = label;
    get('score').textContent = number.format(game.score);
    get('progress').textContent = `${game.cleared} / ${game.total}`;
    get('wave-name').textContent = game.stage.waves.length > 1 ? `DELIVERY ${game.wave + 1}/${game.stage.waves.length}` : '';
    clockFill.classList.toggle('urgent', roundedTime <= 10);
  }
  clockFill.style.transform = `scaleX(${game.time / game.stage.seconds})`;
  hintButton.disabled = !playing || game.restock > 0;
  const message = game.restock ? 'The next delivery is arriving…'
    : input.hint ? 'Move the highlighted item to the highlighted slot.'
    : game.combo > 1 ? `×${game.combo} combo · Keep matching!` : defaultTip;
  if (tip.textContent !== message) tip.textContent = message;
}

function same(a, b) {
  return a?.shelf === b?.shelf && a?.slot === b?.slot;
}

function pointerCell(event) {
  const point = renderer.point(event, canvas.getBoundingClientRect());
  return { point, cell: hitSlot(game.board, point.x, point.y) };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || game.restock || gesture || event.button !== 0) return;
  const { point, cell } = pointerCell(event);
  if (!cell) { input.selected = null; return; }
  const item = game.board[cell.shelf][cell.slot];
  if (!item && !input.selected) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  input.cursor = null;
  gesture = { id: event.pointerId, cell, point, item, moved: false };
  if (item) {
    audio.play('pickup');
    input.drag = { from: cell, item, ...point };
  }
});

canvas.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId || !input.drag) return;
  const { point, cell } = pointerCell(event);
  gesture.moved ||= Math.hypot(point.x - gesture.point.x, point.y - gesture.point.y) > 5;
  Object.assign(input.drag, point);
  input.hover = cell;
});

canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const { cell } = pointerCell(event);
  const active = gesture;
  gesture = null;
  input.drag = null;
  input.hover = null;
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  if (active.item && !active.moved && same(active.cell, cell)) {
    input.selected = same(input.selected, cell) ? null : cell;
  } else {
    const from = active.item ? active.cell : input.selected;
    const placed = dispatch({ type: 'move', from, to: cell });
    input.selected = placed ? null : from;
    if (!placed) audio.play('reject');
  }
});

function cancelPointer(event) {
  if (gesture?.id === event.pointerId) clearInput();
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || game.restock) return;
  const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 };
  const move = directions[event.key];
  if (move) {
    event.preventDefault();
    const cursor = input.cursor;
    const index = cursor ? cursor.shelf * 3 + cursor.slot + move : 0;
    const count = game.board.length * 3;
    const next = (index + count) % count;
    input.cursor = { shelf: Math.floor(next / 3), slot: next % 3 };
    const item = game.board[input.cursor.shelf][input.cursor.slot];
    announce(`Shelf ${input.cursor.shelf + 1}, slot ${input.cursor.slot + 1}: ${item ? GOODS[item].name : 'empty'}.`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    const cell = input.cursor ??= { shelf: 0, slot: 0 };
    const item = game.board[cell.shelf][cell.slot];
    if (item) {
      input.selected = same(input.selected, cell) ? null : cell;
      audio.play('pickup');
    } else if (input.selected && dispatch({ type: 'move', from: input.selected, to: cell })) {
      input.selected = null;
    }
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (gesture || input.selected) clearInput();
    else if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') dispatch('resume');
  } else if (event.key === 'Tab' && !status.hidden) {
    const buttons = [...status.querySelectorAll('button')].filter(button => !button.hidden);
    const first = buttons[0];
    const lastButton = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      lastButton.focus();
    } else if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      first.focus();
    }
  }
});

STAGES.forEach((stage, i) => {
  stageSelect.add(new Option(`${String(i + 1).padStart(2, '0')}  ·  ${stage.name}`, String(i + 1)));
});
stageSelect.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageSelect.value) }));
get('play').addEventListener('click', () => dispatch('start'));
get('pause').addEventListener('click', () => dispatch('pause'));
hintButton.addEventListener('click', () => dispatch('hint'));
soundButton.addEventListener('click', () => dispatch('mute'));
mainAction.addEventListener('click', () => dispatch(mainAction.dataset.action));
get('restart').addEventListener('click', () => dispatch('restart'));
get('menu').addEventListener('click', () => dispatch('menu'));

function frame(timestamp) {
  const dt = last === null ? 0 : Math.min(.05, Math.max(0, (timestamp - last) / 1000));
  last = timestamp;
  game.update(dt);
  if (input.hint) {
    hintTime -= dt;
    if (hintTime <= 0) input.hint = null;
  }
  if (game.phase !== 'playing' && gesture) clearInput();
  readEvents();
  syncUI();
  renderer.draw(game, input, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
showBest();
syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('goods-sort-master');
