import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FAMILIES, FAMILY_IDS, GRID, HEIGHT, LEVELS, MAX_FRAME, STORAGE_SLOT, WIDTH } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { cellAt, createRenderer, paintTile } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const work = byId('work');
const menu = byId('menu');
const dialog = byId('dialog');
const picker = byId('stage');
const orderIcon = byId('order-icon').getContext('2d');
const game = createGame();
const renderer = createRenderer(canvas);
const audio = createAudio();
let pointer = null;
let keyboardCell = -1;
let pickedCell = -1;
let completed = loadProgress();

function loadProgress() {
  try {
    const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return new Set(Array.isArray(stored) ? stored.filter(i => Number.isInteger(i) && LEVELS[i]) : []);
  } catch {
    return new Set();
  }
}

function saveProgress() {
  completed.add(game.state.level);
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify([...completed]));
  } catch {
    // The game remains playable when embedded storage is unavailable.
  }
  updateChapterOption(game.state.level);
}

function updateChapterOption(i) {
  picker.options[i].textContent = `${String(i+1).padStart(2,'0')} · ${LEVELS[i].name}${completed.has(i) ? ' ✓' : ''}`;
}

LEVELS.forEach((_, i) => {
  picker.add(new Option('', String(i+1)));
  updateChapterOption(i);
});

const supplies = FAMILY_IDS.map(family => {
  const button = document.createElement('button');
  button.className = 'supply';
  button.type = 'button';
  const art = document.createElement('canvas');
  art.width = art.height = 68;
  art.setAttribute('aria-hidden','true');
  paintTile(art.getContext('2d'), { family, tier: 1 }, 1, 1, 66, false);
  const label = document.createElement('span');
  label.textContent = FAMILIES[family].label;
  const count = document.createElement('small');
  button.append(art, label, count);
  byId('supplies').append(button);
  button.addEventListener('click', () => interact({ type:'supply', family }));
  return { button, count };
});

function refresh() {
  const s = game.state;
  const stage = LEVELS[s.level];
  const live = s.phase === 'playing';
  const ready = s.phase === 'ready';
  const modal = !ready && !live;
  byId('game').dataset.phase = s.phase;
  menu.hidden = !ready;
  dialog.hidden = !modal;
  work.hidden = ready;
  work.inert = !live;
  byId('game-tools').hidden = !live;
  canvas.tabIndex = live ? 0 : -1;
  picker.value = String(s.level+1);
  if (ready) return;

  byId('chapter').textContent = `Chapter ${String(s.level+1).padStart(2,'0')} / ${String(LEVELS.length).padStart(2,'0')}`;
  byId('room-name').textContent = stage.name;
  byId('score').textContent = s.score.toLocaleString('en-US');
  const [title, family, tier, count] = game.currentOrder() ?? stage.orders.at(-1);
  const have = Math.min(count, game.available().length);
  byId('order-number').textContent = `Order ${Math.min(s.order+1,stage.orders.length)} of ${stage.orders.length}`;
  byId('order-name').textContent = title;
  byId('order-item').textContent = `${FAMILIES[family].items[tier-1]} · ${s.phase === 'win' ? count : have}/${count}`;
  orderIcon.clearRect(0,0,104,104);
  paintTile(orderIcon,{ family, tier },1,1,102);
  byId('deliver').disabled = have < count || !live;
  const roomOnBoard = s.board.includes(null);
  byId('hint').textContent = have === count ? 'Order ready! Tap Deliver.'
    : !roomOnBoard ? 'Board full · Merge a matching pair'
    : s.merges === 0 ? 'Drag identical items together'
    : `Tap ${FAMILIES[family].label.toLowerCase()} for more materials`;

  supplies.forEach(({button,count: counter}, index) => {
    counter.textContent = s.stock[index];
    button.disabled = !roomOnBoard || !s.stock[index] || !live;
    button.setAttribute('aria-label', `Draw ${FAMILIES[FAMILY_IDS[index]].label.toLowerCase()}, ${s.stock[index]} left`);
  });

  if (!modal) return;
  const end = s.level === LEVELS.length-1;
  const copy = {
    paused: ['Take a breather', 'Renovation paused', 'Your materials are right where you left them.', 'Resume'],
    win: [end ? 'Villa complete' : 'Chapter complete', end ? 'Welcome home' : 'Beautiful work!', `All orders delivered · ${s.score.toLocaleString('en-US')} points`, end ? 'Chapter select' : 'Next chapter'],
    loss: ['Out of moves', 'A fresh start?', 'No matching pairs or orders are available. Try drawing supplies as you need them.', 'Try again'],
  }[s.phase];
  [byId('result-kicker').textContent, byId('result-title').textContent, byId('result-copy').textContent, byId('continue').textContent] = copy;
  byId('retry').hidden = s.phase === 'loss';
  byId('home').hidden = end && s.phase === 'win';
}

function perform(action) {
  const before = game.state;
  const phase = before.phase;
  if (!game.action(action)) return false;
  const after = game.state;
  const changedPhase = phase !== after.phase;
  if (before !== after || changedPhase) {
    pointer = null;
    keyboardCell = pickedCell = -1;
    if (before !== after) renderer.reset();
  }
  if (changedPhase && after.phase === 'win') saveProgress();
  const events = game.drain();
  renderer.effects(events);
  for (const event of events) {
    audio.play(event);
    if (event.type === 'merge') {
      byId('announcement').textContent = `${FAMILIES[event.family].items[event.tier-1]} made. +${event.points} points.`;
    }
    if (event.type === 'order') byId('announcement').textContent = 'Order delivered.';
  }
  refresh();
  if (changedPhase || (before !== after && after.phase !== 'ready')) {
    if (after.phase === 'ready') byId('play').focus({ preventScroll: true });
    else if (after.phase === 'playing') canvas.focus({ preventScroll: true });
    else byId('continue').focus({ preventScroll: true });
  }
  return true;
}

function interact(action) {
  audio.unlock();
  return perform(action);
}

byId('play').addEventListener('click', () => interact('start'));
byId('pause').addEventListener('click', () => interact('pause'));
byId('deliver').addEventListener('click', () => interact('deliver'));
byId('home').addEventListener('click', () => interact('title'));
byId('retry').addEventListener('click', () => interact('restart'));
byId('continue').addEventListener('click', () => {
  const { phase, level } = game.state;
  if (phase === 'paused') interact('resume');
  if (phase === 'loss') interact('restart');
  if (phase === 'win') interact(level < LEVELS.length-1 ? 'next_level' : 'title');
});
byId('sound').addEventListener('click', event => {
  const muted = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
picker.addEventListener('change', () => perform({ type:'select_level', level:Number(picker.value) }));

function position(event) {
  const rect = canvas.getBoundingClientRect();
  return { x:(event.clientX-rect.left)*WIDTH/rect.width, y:(event.clientY-rect.top)*HEIGHT/rect.height };
}

canvas.addEventListener('pointerdown', event => {
  if (pointer || game.state.phase !== 'playing' || event.button !== 0) return;
  const pt = position(event);
  const from = cellAt(pt.x,pt.y);
  if (!game.state.board[from]) return;
  audio.unlock();
  keyboardCell = pickedCell = -1;
  pointer = { ...pt, id:event.pointerId, from };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id === event.pointerId) Object.assign(pointer, position(event));
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { x, y } = position(event);
  const from = pointer.from;
  pointer = null;
  perform({ type:'drop', from, to:cellAt(x,y) });
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

const arrows = { ArrowUp:[0,-1], ArrowDown:[0,1], ArrowLeft:[-1,0], ArrowRight:[1,0] };
canvas.addEventListener('keydown', event => {
  if (game.state.phase !== 'playing') return;
  const direction = arrows[event.key];
  const select = event.key === 'Enter' || event.key === ' ';
  if (!direction && !select) return;
  event.preventDefault();
  if (keyboardCell < 0) {
    keyboardCell = game.state.board.findIndex(Boolean);
    if (keyboardCell < 0) keyboardCell = 0;
    if (direction) return;
  }
  if (direction) {
    const x = Math.max(0, Math.min(GRID.columns-1, keyboardCell%GRID.columns+direction[0]));
    const y = Math.max(0, Math.min(GRID.rows-1, Math.floor(keyboardCell/GRID.columns)+direction[1]));
    keyboardCell = y*GRID.columns+x;
    const item = game.state.board[keyboardCell];
    byId('announcement').textContent = `Row ${y+1}, column ${x+1}. ${item ? FAMILIES[item.family].items[item.tier-1] : 'Empty'}.`;
  } else if (pickedCell >= 0) {
    interact({ type:'drop', from:pickedCell, to:keyboardCell });
    pickedCell = -1;
  } else if (game.state.board[keyboardCell]) {
    pickedCell = keyboardCell;
    byId('announcement').textContent = 'Item picked up.';
  }
});
canvas.addEventListener('blur', () => { keyboardCell = pickedCell = -1; });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.state.phase === 'playing' || game.state.phase === 'paused')) {
    if (pickedCell >= 0) {
      pickedCell = -1;
      return;
    }
    perform(game.state.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key !== 'Tab' || dialog.hidden) return;
  const controls = [...dialog.querySelectorAll('button:not([hidden])')];
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (document.activeElement === edge) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0]).focus();
  }
});

window.__omGame = {
  getState() {
    const { phase } = game.state;
    return { selfId:'player-1', players:{ 'player-1':{ connected:true, x:0, z:0 } },
      phase, result:phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    const { score, level, order, merges, moves, tick, elapsed, stock } = game.state;
    return { score, level:level+1, orders:order, merges, moves, tick, elapsed, supplies:stock.reduce((a,b) => a+b,0), chaptersCompleted:completed.size };
  },
  sendAction: perform,
  runSelfTests,
};

let previous = performance.now();
function frame(now) {
  const dt = Math.min(MAX_FRAME, Math.max(0, (now-previous)/1000));
  previous = now;
  game.step(dt);
  renderer.draw(game.state, pointer, dt, keyboardCell, pickedCell);
  requestAnimationFrame(frame);
}
new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
refresh();
renderer.draw(game.state,null,0,-1);
requestAnimationFrame(frame);
bootstrapGameSdk('merge-dream-home');
