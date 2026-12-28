import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD_SIZE as SIZE, BOOSTERS, CROPS, SOIL, STAGES } from './config.js';
import { Game, selfTests } from './game.js';
import { Renderer, goalIcon } from './renderer.js';
import { HarvestAudio } from './audio.js';

const byId = id => document.getElementById(id);
const shell = byId('shell');
const field = byId('field');
const dialog = byId('modal');
const renderer = new Renderer(byId('scene'));
const audio = new HarvestAudio();
const game = new Game();
game.notify = onGameEvent;
const STORAGE_SLOT = 'farm-match-harvest-v2';
const playerId = 'player-1';
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
const goals = new Map();
const preferences = readPreferences();
let pointer = null;
let keyboardCell = 0;
let calloutUntil = 0;

function readPreferences() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return { muted: saved?.muted === true, best: Array.isArray(saved?.best) ? saved.best : [] };
  } catch {
    return { muted: false, best: [] };
  }
}

function savePreferences() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(preferences));
  } catch {
    // An embedded player can have storage disabled.
  }
}

function getState() {
  const phase = phaseNames[game.phase] ?? game.phase;
  const index = game.selected;
  return {
    selfId: playerId,
    players: { [playerId]: { connected: true, x: index < 0 ? 0 : index % SIZE, z: index < 0 ? 0 : Math.floor(index / SIZE) } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, tick: game.tick, level: game.level + 1, moves: game.moves,
    harvested: game.gathered, combo: game.combo, bestCombo: game.bestCombo,
    remaining: Object.values(game.goals).reduce((sum, count) => sum + count, 0),
    bestScore: Number(preferences.best[game.level]) || 0,
  };
}

function levelIndex(level, fallback = game.level) {
  return Number.isInteger(level) ? Math.min(STAGES.length - 1, Math.max(0, level - 1)) : fallback;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': return start(levelIndex(action?.level));
    case 'restart': return start(game.level);
    case 'pause':
      if (!game.pause()) return false;
      syncPhase();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      syncPhase();
      field.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.level === STAGES.length - 1) return false;
      return start(game.level + 1);
    case 'select_stage': return menu(levelIndex(action?.level));
    case 'menu': return menu();
    case 'swap': return game.swap(action.from ?? action.a, action.to ?? action.b);
    case 'select': return game.pick(action.index);
    case 'activate': return game.activate(action.index);
    default: return false;
  }
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests: selfTests });

function start(level) {
  const ready = audio.unlock();
  game.load(level);
  if (ready) ready.then(() => audio.play({ type: 'start' }));
  else audio.play({ type: 'start' });
  field.focus({ preventScroll: true });
  return true;
}

function menu(level = game.level) {
  game.load(level, 'title');
  return true;
}

function badge(level) {
  return String(level).padStart(2, '0');
}

function onGameEvent(event) {
  renderer.event(event);
  audio.play(event);
  if (event.type === 'load') {
    keyboardCell = game.board.findIndex(Boolean);
    calloutUntil = 0;
    announce('');
    syncPhase();
    buildGoals();
    updateOrder();
  }
  if (event.type === 'harvest') {
    updateOrder();
    if (event.powers.length) announce(BOOSTERS[event.powers[0].boost].name + '!');
    else if (event.upgrades.size) announce(BOOSTERS[event.upgrades.values().next().value.boost].name + ' ready. Swap it or tap twice.');
    else if (event.combo > 1) announce(event.combo + '× harvest combo!');
    else announce('+' + event.points + ' points');
  }
  if (event.type === 'reject') announce('Line up three of the same crop.');
  if (event.type === 'shuffle') announce('The field has been replanted.');
  if (event.type === 'victory' || event.type === 'gameover') {
    preferences.best[game.level] = Math.max(Number(preferences.best[game.level]) || 0, game.score);
    savePreferences();
    syncPhase();
  }
}

function announce(message) {
  byId('callout').textContent = message;
  calloutUntil = message ? renderer.time + 2.2 : 0;
}

function buildGoals() {
  const host = byId('goals');
  host.replaceChildren();
  goals.clear();
  for (const id of Object.keys(game.goals)) {
    const item = document.createElement('div');
    const canvas = document.createElement('canvas');
    const count = document.createElement('strong');
    item.className = 'goal';
    item.append(canvas, count);
    item.setAttribute('role', 'img');
    canvas.setAttribute('aria-hidden', 'true');
    goalIcon(canvas, id);
    goals.set(id, { item, count, label: id === SOIL ? 'Soil patches' : CROPS.find(crop => crop.id === id).name });
    host.append(item);
  }
}

function updateOrder() {
  byId('score').textContent = game.score;
  const moves = byId('moves');
  moves.textContent = game.moves;
  moves.parentElement.dataset.low = game.moves <= 5;
  for (const [id, goal] of goals) {
    const left = game.goals[id];
    goal.count.textContent = left || '✓';
    goal.item.dataset.done = left === 0;
    goal.item.setAttribute('aria-label', left ? goal.label + ' remaining ' + left : goal.label + ' complete');
  }
}

function syncPhase() {
  const title = game.phase === 'title';
  shell.dataset.phase = game.phase;
  byId('hero').hidden = byId('stage-dock').hidden = !title;
  byId('orders').hidden = byId('play-footer').hidden = title;
  field.tabIndex = game.phase === 'playing' ? 0 : -1;
  byId('picker-count').textContent = 'STAGE ' + badge(game.level + 1) + ' / ' + STAGES.length;
  byId('picker-name').textContent = game.stage.name;
  byId('stage-choice').value = game.level;
  byId('previous').disabled = game.level === 0;
  byId('following').disabled = game.level === STAGES.length - 1;
  byId('stage-number').textContent = 'STAGE ' + badge(game.level + 1) + '  ·  ' + game.stage.field.toUpperCase();
  byId('stage-name').textContent = game.stage.name;
  byId('guide').textContent = game.stage.goals[SOIL]
    ? 'Match crops on brown beds to till the soil.'
    : 'Swipe or tap two neighbors to match 3.';
  resize();

  if (title || game.phase === 'playing') {
    if (dialog.open) dialog.close();
    return;
  }
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = game.level === STAGES.length - 1;
  byId('modal-kicker').textContent = paused ? 'TAKE A BREATHER' : won ? 'ORDER COMPLETE' : 'FIELD CLOSED';
  byId('modal-title').textContent = paused ? 'Garden break' : won ? (final ? 'Harvest champion!' : 'Baskets full!') : 'Out of moves';
  byId('modal-copy').textContent = paused ? 'Your crops will be here when you’re ready.' :
    won ? game.score.toLocaleString() + ' points · Best combo ' + game.bestCombo + '×' :
    Object.values(game.goals).reduce((sum, count) => sum + count, 0) + ' left to collect for this order.';
  const primary = byId('modal-primary');
  primary.textContent = paused ? 'Keep playing' : won ? (final ? 'Stage select' : 'Next stage') : 'Try again';
  primary.dataset.action = paused ? 'resume' : won ? (final ? 'menu' : 'next_level') : 'restart';
  byId('modal-retry').hidden = !paused && !won;
  byId('modal-menu').hidden = won && final;
  if (!dialog.open) dialog.showModal();
  primary.focus();
}

function resize() {
  renderer.resize(field.getBoundingClientRect());
}

function point(event) {
  const rect = renderer.canvas.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function describeCell(index) {
  const tile = game.board[index];
  if (!tile) return;
  const detail = [CROPS[tile.kind].name, tile.boost && BOOSTERS[tile.boost].name, game.soil[index] && 'soil'];
  announce(detail.filter(Boolean).join(' · ') + ' · Row ' + (Math.floor(index / SIZE) + 1) + ', column ' + (index % SIZE + 1));
}

function setSound(value) {
  preferences.muted = value;
  audio.mute(value);
  byId('sound').setAttribute('aria-pressed', String(value));
  byId('sound').setAttribute('aria-label', value ? 'Unmute sound' : 'Mute sound');
}

for (const [level, stage] of STAGES.entries()) {
  byId('stage-choice').add(new Option(badge(level + 1) + ' · ' + stage.name, level));
}
byId('stage-choice').addEventListener('change', event => menu(Number(event.target.value)));
byId('previous').addEventListener('click', () => menu(game.level - 1));
byId('following').addEventListener('click', () => menu(game.level + 1));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('sound').addEventListener('click', () => {
  setSound(!audio.muted);
  audio.unlock();
  if (!audio.muted) audio.play({ type: 'select' });
  savePreferences();
});
byId('modal-primary').addEventListener('click', event => {
  const action = event.currentTarget.dataset.action;
  sendAction(action);
  if (action === 'menu') byId('play').focus();
});
byId('modal-retry').addEventListener('click', () => sendAction('restart'));
byId('modal-menu').addEventListener('click', () => {
  menu();
  byId('play').focus();
});
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') sendAction('resume');
});

field.addEventListener('pointerdown', event => {
  if (!game.available || pointer || event.button !== 0) return;
  const [x, y] = point(event);
  const index = renderer.hit(x, y);
  if (!game.board[index]) return;
  audio.unlock();
  renderer.cursor = -1;
  pointer = { id: event.pointerId, index, x, y };
  field.setPointerCapture(event.pointerId);
});

field.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { index, x, y } = pointer;
  pointer = null;
  const [endX, endY] = point(event);
  const dx = endX - x;
  const dy = endY - y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < Math.max(8, renderer.box.step * .26)) {
    game.pick(index);
    return;
  }
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const target = index + (horizontal ? Math.sign(dx) : Math.sign(dy) * SIZE);
  game.swap(index, target);
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  field.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

field.addEventListener('blur', () => { renderer.cursor = -1; });
field.addEventListener('keydown', event => {
  const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE }[event.key];
  if (direction) {
    event.preventDefault();
    let next = keyboardCell + direction;
    const horizontal = Math.abs(direction) === 1;
    while (next >= 0 && next < game.board.length && (!horizontal || Math.floor(next / SIZE) === Math.floor(keyboardCell / SIZE))) {
      if (game.board[next]) {
        keyboardCell = next;
        break;
      }
      next += direction;
    }
    renderer.cursor = keyboardCell;
    describeCell(keyboardCell);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    renderer.cursor = keyboardCell;
    game.pick(keyboardCell);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(resize).observe(shell);
window.addEventListener('resize', resize);
setSound(preferences.muted);
syncPhase();
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  game.update(dt);
  renderer.render(game, dt);
  if (calloutUntil && renderer.time >= calloutUntil) announce('');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('farm-match-harvest');
