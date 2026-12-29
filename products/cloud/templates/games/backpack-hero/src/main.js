import { bootstrapGameSdk } from './sdk.js';
import { CLASSES, DIFFICULTIES, ITEMS, RULES, TIERS, UI, VIEW, WAVES } from './config.js';
import { autoBuy, battle, createGame, dropItem, getSource, itemAt, nextWave, priceOf, refreshShop, updateGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const canvas = document.getElementById('board');
const buttons = Object.fromEntries(['sound', 'reset', 'refresh', 'battle'].map(id => [id, document.getElementById(id)]));
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayKicker = document.getElementById('overlay-kicker');
const overlayCopy = document.getElementById('overlay-copy');
const overlayButton = document.getElementById('overlay-button');
const runOptions = document.getElementById('run-options');
const options = document.getElementById('class-options');
const difficultySelect = document.getElementById('difficulty');
const classPerk = document.getElementById('class-perk');
const announcement = document.getElementById('announcement');
const renderer = createRenderer(canvas);
const audio = createAudio();

let game = createGame();
let hudKey = '';
let overlayKey = '';
let messageTime = 0;
let hitstop = 0;
let resultDelay = 0;
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const input = { drag: null, selection: null, cursor: null, keyboard: false, message: '' };

function setMessage(message) {
  input.message = message;
  messageTime = 2.75;
  announcement.textContent = message;
}

function cancelInput() {
  const pointerId = input.drag?.id;
  input.drag = null;
  input.selection = null;
  input.message = '';
  if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}

function resetRun(classId = game.classId, difficulty = game.difficulty) {
  if (!Object.hasOwn(CLASSES, classId) || !Object.hasOwn(DIFFICULTIES, difficulty)) return false;
  hitstop = 0;
  resultDelay = 0;
  cancelInput();
  renderer.clear();
  game = createGame(undefined, 'playing', classId, difficulty);
  return true;
}

function updateHud() {
  const key = [game.state, game.phase, game.coins].join('/');
  if (hudKey !== key) {
    hudKey = key;
    const packing = game.state === 'playing' && game.phase === 'pack';
    buttons.refresh.disabled = !packing || game.coins < RULES.refreshPrice;
    buttons.battle.disabled = !packing;
    buttons.battle.querySelector('span').textContent = game.phase === 'battle' ? 'In Battle' : 'Battle';
    buttons.reset.disabled = game.state === 'title';
  }

  const mode = game.state === 'victory' && game.wave === WAVES.length ? 'final' : game.state;
  const modalKey = `${mode}/${game.wave}`;
  if ((mode === 'final' || mode === 'victory') && resultDelay > 0) return;
  if (overlayKey === modalKey) return;
  overlayKey = modalKey;
  overlay.hidden = mode === 'playing';
  canvas.inert = !overlay.hidden;
  overlay.dataset.mode = mode;
  runOptions.hidden = mode !== 'title';
  if (overlay.hidden) return;
  const cards = {
    title: ['THE RAID TRAIL', 'Backpack Hero', 'Pack, merge and survive 15 raids.', 'Begin Raid', 'start'],
    paused: ['TAKE A BREATHER', 'Paused', `Your pack is ready for wave ${game.wave}.`, 'Resume', 'resume'],
    victory: ['RAID SURVIVED', 'Wave Clear', `Wave ${game.wave} cleared. New gear awaits.`, 'Next Level', 'next_level'],
    final: ['ALL 15 RAIDS CLEARED', 'Trail Conquered', `Final score  ${game.score.toLocaleString('en-US')}`, 'Restart', 'restart'],
    gameover: ['RUN ENDED', 'Out of Hearts', `Wave ${game.wave}  ·  Score ${game.score.toLocaleString('en-US')}`, 'Restart', 'restart'],
  };
  const [kicker, title, copy, button, action] = cards[mode];
  overlayKicker.textContent = kicker;
  overlayTitle.textContent = title;
  overlayCopy.textContent = copy;
  overlayButton.firstChild.textContent = button;
  overlayButton.dataset.action = action;
  if (mode !== 'title') overlayButton.focus({ preventScroll: true });
}

function sendAction(action) {
  const command = typeof action === 'string' ? { type: action } : action;
  if (!command || typeof command.type !== 'string') return false;
  let applied;
  switch (command.type) {
    case 'start':
      applied = game.state === 'title' && resetRun(command.classId, command.difficulty);
      if (applied) setMessage('Match identical gear of the same tier');
      break;
    case 'restart': applied = resetRun(command.classId, command.difficulty); break;
    case 'pause':
      applied = game.state === 'playing';
      if (applied) { game.state = 'paused'; cancelInput(); }
      break;
    case 'resume':
      applied = game.state === 'paused';
      if (applied) game.state = 'playing';
      break;
    case 'next_level': applied = nextWave(game); break;
    case 'refresh':
      applied = refreshShop(game);
      if (applied) cancelInput();
      break;
    case 'battle':
      applied = battle(game);
      if (applied) cancelInput();
      break;
    case 'buy': applied = autoBuy(game, command.index); break;
    case 'buy_1': applied = autoBuy(game, 0); break;
    case 'buy_2': applied = autoBuy(game, 1); break;
    case 'buy_3': applied = autoBuy(game, 2); break;
    case 'drop':
      applied = dropItem(game, command.source, command.x, command.y, command.hoverX, command.hoverY);
      break;
    case 'mute': {
      const muted = audio.toggle();
      buttons.sound.setAttribute('aria-pressed', String(muted));
      buttons.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
      applied = true;
      break;
    }
    default: return false;
  }
  if (applied) updateHud();
  return Boolean(applied);
}

function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message || String(error) };
    }
  }

  check('canvasMounted', 'A mounted Canvas 2D surface has the expected viewport.', () =>
    canvas.isConnected && Boolean(canvas.getContext('2d')) && canvas.clientWidth > 0);
  check('levelSolvableOrInit', 'A fresh 4×3 backpack and seeded shop can clear all 15 waves.', () => {
    const trial = createGame(undefined, 'playing');
    if (trial.unlocked.length !== 12 || trial.offers.length !== 3 || WAVES.length !== 15) return false;
    while (true) {
      // Buy in tray order and reserve a few coins when a full refresh is impossible.
      for (let round = 0; round < 5; round++) {
        for (let index = 0; index < trial.offers.length; index++) autoBuy(trial, index);
        if (round === 4 || trial.coins < RULES.refreshPrice + 3 || !refreshShop(trial)) break;
      }
      battle(trial);
      for (let frame = 0; frame < 4200 && trial.state === 'playing'; frame++) {
        updateGame(trial, 1 / 60);
        trial.events.length = 0;
      }
      if (trial.state !== 'victory') return false;
      if (trial.wave === WAVES.length) return trial.hp > 0;
      if (!nextWave(trial)) return false;
    }
  });
  check('startTransitionsToPlaying', 'A run enters playing and remains there as its first raid spawns.', () => {
    const title = createGame();
    const trial = createGame(undefined, 'playing');
    return title.state === 'title' && battle(trial) && trial.state === 'playing' && trial.enemy?.type === 'slime';
  });
  check('coreActionUpdatesState', 'A merge and adjacent bag unlock spend coins and update the backpack.', () => {
    const trial = createGame(undefined, 'playing');
    const blocked = !dropItem(trial, { kind: 'shop', index: 1 }, 3, 2);
    const merged = dropItem(trial, { kind: 'shop', index: 0 }, 1, 0);
    const expanded = dropItem(trial, { kind: 'shop', index: 2 }, 4, 0);
    return blocked && merged && expanded && itemAt(trial, 1, 0).tier === 2
      && trial.coins === RULES.startingCoins - 5 && trial.unlocked.length === 13;
  });
  check('restartResetsCleanly', 'A fresh run restores full health, starter gear, starting coins and wave one.', () => {
    const trial = createGame(undefined, 'playing');
    trial.hp = 1;
    trial.wave = 11;
    autoBuy(trial, 2);
    const fresh = createGame(undefined, 'playing');
    return fresh.hp === RULES.maxHp && fresh.wave === 1 && fresh.coins === RULES.startingCoins
      && fresh.inventory.length === 2 && fresh.unlocked.length === 12 && fresh.enemy === null;
  });
  return results;
}

window.__omGame = {
  getState: () => game.state,
  getStats: () => ({
    score: game.score, level: game.wave, hp: game.hp, maxHp: RULES.maxHp, coins: game.coins,
    classId: game.classId, difficulty: game.difficulty, guard: game.guard, equipped: game.inventory.length, unlocked: game.unlocked.length,
    enemyHp: game.enemy?.hp ?? 0, monstersDefeated: game.enemyIndex, battling: Number(game.phase === 'battle'),
  }),
  sendAction,
  runSelfTests,
};

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

function gridCell({ x, y }) {
  const column = Math.floor((x - UI.grid.x) / UI.grid.step);
  const row = Math.floor((y - UI.grid.y) / UI.grid.step);
  return column >= 0 && column < RULES.columns && row >= 0 && row < RULES.rows ? { x: column, y: row } : null;
}

function shopSlot({ x, y }) {
  const { x: left, y: top, width, height, step } = UI.shop;
  if (y < top || y >= top + height || x < left) return -1;
  const index = Math.floor((x - left) / step);
  return index < game.offers.length && (x - left) % step < width ? index : -1;
}

function sameSource(a, b) {
  return a?.kind === b?.kind && a?.id === b?.id && a?.index === b?.index;
}

function describeSource(source) {
  const item = getSource(game, source);
  if (!item) return;
  if (item.type === 'tile') setMessage('Place on a locked cell beside your pack');
  else if (source.kind === 'shop' && priceOf(item) > game.coins) setMessage('Not enough coins');
  else setMessage(`${ITEMS[item.type].name} · ${TIERS[item.tier - 1].name}`);
}

function place(source, cell, dx = 0, dy = 0) {
  const placed = cell && sendAction({
    type: 'drop', source, x: cell.x - dx, y: cell.y - dy, hoverX: cell.x, hoverY: cell.y,
  });
  if (placed) {
    input.selection = null;
    return true;
  }
  const item = getSource(game, source);
  if (!item) return false;
  if (source.kind === 'shop' && game.coins < priceOf(item)) setMessage('Not enough coins');
  else if (item.type === 'tile') setMessage('Choose a locked cell beside your pack');
  else setMessage('Gear needs open cells or a matching item');
  return false;
}

function select(source) {
  input.selection = sameSource(source, input.selection) ? null : source;
  if (input.selection) describeSource(input.selection);
}

function packing() {
  return game.state === 'playing' && game.phase === 'pack';
}

canvas.addEventListener('pointerdown', event => {
  if (!packing() || input.drag || event.button !== 0) return;
  const position = pointerPosition(event);
  const cell = gridCell(position);
  const index = shopSlot(position);
  const item = cell && itemAt(game, cell.x, cell.y);
  const source = game.offers[index] ? { kind: 'shop', index } : item ? { kind: 'bag', id: item.id } : null;
  input.keyboard = false;
  input.cursor = cell;
  if (!cell && !source) {
    cancelInput();
    return;
  }
  input.drag = {
    id: event.pointerId, source, cell, ...position, start: position, moved: false,
    offsetX: item ? cell.x - item.x : 0, offsetY: item ? cell.y - item.y : 0,
  };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  const drag = input.drag;
  if (!drag) {
    if (input.selection && !input.keyboard) input.cursor = gridCell(pointerPosition(event));
    return;
  }
  if (drag.id !== event.pointerId) return;
  const position = pointerPosition(event);
  Object.assign(drag, position, { cell: gridCell(position) });
  if (drag.source && Math.hypot(drag.x - drag.start.x, drag.y - drag.start.y) > 5) {
    drag.moved = true;
    input.selection = null;
  }
});

canvas.addEventListener('pointerup', event => {
  const drag = input.drag;
  if (!drag || drag.id !== event.pointerId) return;
  const position = pointerPosition(event);
  const cell = gridCell(position);
  input.drag = null;
  input.cursor = cell;
  if (drag.source && (drag.moved || Math.hypot(position.x - drag.start.x, position.y - drag.start.y) > 5)) {
    place(drag.source, cell, drag.offsetX, drag.offsetY);
    return;
  }
  if (cell && input.selection && !sameSource(input.selection, drag.source)) {
    place(input.selection, cell);
  } else if (drag.source) {
    select(drag.source);
  }
});

function abandonPointer(event) {
  if (input.drag?.id === event.pointerId) input.drag = null;
}
canvas.addEventListener('pointercancel', abandonPointer);
canvas.addEventListener('lostpointercapture', abandonPointer);
canvas.addEventListener('keydown', event => {
  if (!packing()) return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  input.cursor ??= { x: 0, y: 0 };
  input.keyboard = true;
  if (direction) {
    event.preventDefault();
    input.cursor.x = Math.max(0, Math.min(RULES.columns - 1, input.cursor.x + direction[0]));
    input.cursor.y = Math.max(0, Math.min(RULES.rows - 1, input.cursor.y + direction[1]));
    const item = itemAt(game, input.cursor.x, input.cursor.y);
    announcement.textContent = `Column ${input.cursor.x + 1}, row ${input.cursor.y + 1}${item ? `, ${ITEMS[item.type].name} tier ${item.tier}` : ''}`;
  } else if (/^[1-3]$/.test(event.key)) {
    const index = Number(event.key) - 1;
    if (game.offers[index]) select({ kind: 'shop', index });
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    const item = itemAt(game, input.cursor.x, input.cursor.y);
    const source = item ? { kind: 'bag', id: item.id } : null;
    if (input.selection && !sameSource(source, input.selection)) place(input.selection, input.cursor);
    else if (source) select(source);
  } else if (event.key === 'Escape' && input.selection) {
    event.stopPropagation();
    cancelInput();
  }
});

window.addEventListener('keydown', event => {
  audio.unlock();
  if (event.key === 'Escape') {
    if (game.state === 'paused') sendAction('resume');
    else if (game.state === 'playing') sendAction('pause');
  }
});
window.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
buttons.refresh.querySelector('small').textContent = RULES.refreshPrice;
buttons.sound.addEventListener('click', () => sendAction('mute'));
buttons.reset.addEventListener('click', () => sendAction('restart'));
buttons.refresh.addEventListener('click', () => sendAction('refresh'));
buttons.battle.addEventListener('click', () => sendAction('battle'));
for (const [id, profile] of Object.entries(CLASSES)) {
  const label = document.createElement('label');
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'class';
  radio.value = id;
  radio.checked = game.classId === id;
  const name = document.createElement('span');
  name.textContent = profile.name;
  label.append(radio, name);
  options.append(label);
  radio.addEventListener('change', () => {
    if (!radio.checked || game.state !== 'title') return;
    game = createGame(undefined, 'title', id, game.difficulty);
    classPerk.textContent = profile.description;
  });
}
classPerk.textContent = CLASSES[game.classId].description;
for (const [id, profile] of Object.entries(DIFFICULTIES)) {
  difficultySelect.add(new Option(profile.name, id));
}
difficultySelect.addEventListener('change', () => {
  if (game.state === 'title') game = createGame(undefined, 'title', game.classId, difficultySelect.value);
});
overlayButton.addEventListener('click', () => {
  audio.unlock();
  if (sendAction(overlayButton.dataset.action)) canvas.focus({ preventScroll: true });
});

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - lastFrame) / 1000, 0.05));
  lastFrame = now;
  if (messageTime > 0) {
    messageTime -= dt;
    if (messageTime <= 0) input.message = '';
  }
  const stalled = Math.min(dt, hitstop);
  hitstop -= stalled;
  resultDelay = Math.max(0, resultDelay - dt);
  updateGame(game, dt - stalled);
  for (const event of game.events) {
    renderer.event(event);
    audio.effect(event);
    if (!motion.matches && event.crit) hitstop = Math.max(hitstop, .065);
    if (!motion.matches && event.boss) {
      hitstop = .145;
      if (game.state === 'victory') resultDelay = .64;
    }
    if (event.kind === 'merge') setMessage(`${event.name} · ${TIERS[event.tier - 1].name}`);
    if (event.kind === 'unlock') setMessage('Backpack cell unlocked');
  }
  game.events.length = 0;
  updateHud();
  audio.tick(game.state === 'playing');
  renderer.draw(game, input, dt - stalled, hitstop > 0);
  requestAnimationFrame(frame);
}

updateHud();
renderer.draw(game, input, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('backpack-hero');
