import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD, COSTUMES, HEIGHT, LEVELS, RANKS, STORAGE_SLOT, WIDTH } from './config.js';
import { Palace, runSelfTests } from './game.js';
import { CourtRenderer, cellAt, paintPortrait } from './renderer.js';
import { PalaceAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('court');
const stagePicker = byId('chapter');
const modal = byId('modal');
const screen = byId('palace');
const hud = byId('hud');
const summonButton = hud.querySelector('[data-action="summon"]');
const game = new Palace();
const audio = new PalaceAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const number = new Intl.NumberFormat();
const hudText = new Map();
let profile = loadProfile();
let chapter = 0;
let wardrobe = false;
let drag = null;
let selected = null;
let keyboard = null;
let resultDelay = 0;
let returnFocus = null;
let renderer;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: (game.phase === 'title' ? chapter : game.level) + 1,
      tribute: profile.coins, earnedTribute: game.tribute, merges: game.merges, combo: game.combo,
      highestRank: game.highest + 1, goalRank: LEVELS[game.phase === 'title' ? chapter : game.level].goal + 1,
      remaining: game.remaining, occupied: game.board.filter(rank => rank !== null).length,
      elapsed: game.elapsed, completed: profile.completed.length, costumes: profile.owned.length,
    };
  },
  sendAction,
  runSelfTests,
};

function loadProfile() {
  let stored;
  try { stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); } catch { stored = null; }
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const list = (values, catalog) => Array.isArray(values)
    ? [...new Set(values.filter(value => integer(value) && catalog[value]))] : [];
  const owned = list(stored?.owned, COSTUMES);
  if (!owned.includes(0)) owned.unshift(0);
  return {
    coins: integer(stored?.coins) ? stored.coins : 0,
    highest: integer(stored?.highest) && RANKS[stored.highest] ? stored.highest : 0,
    completed: list(stored?.completed, LEVELS),
    owned,
    equipped: owned.includes(stored?.equipped) ? stored.equipped : 0,
  };
}

function saveProfile() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(profile)); } catch { /* Embedded storage may be unavailable. */ }
}

function announce(message) {
  byId('announcement').textContent = message;
}

function updatePicker() {
  Array.from(stagePicker.options).forEach((option, index) => {
    const level = LEVELS[index];
    option.textContent = level.numeral + ' · ' + level.name + (profile.completed.includes(index) ? ' · Cleared' : '');
  });
  stagePicker.value = String(chapter);
}

function hudValue(id, value) {
  if (hudText.get(id) === value) return;
  hudText.set(id, value);
  byId(id).textContent = value;
}

function updateHUD() {
  const level = LEVELS[game.level];
  const remainingTime = Math.max(0, Math.ceil(game.time - game.elapsed));
  const seconds = String(remainingTime % 60).padStart(2, '0');
  hudValue('chapter-label', 'Chapter ' + level.numeral);
  hudValue('chapter-name', level.name);
  hudValue('goal', 'Promote to ' + RANKS[game.goal].name);
  hudValue('score', number.format(game.score));
  hudValue('tribute', number.format(profile.coins));
  hudValue('timer-label', game.time ? 'Bell' : 'Promotions');
  hudValue('timer', game.time ? Math.floor(remainingTime / 60) + ':' + seconds : String(game.merges));
  byId('timer').classList.toggle('urgent', Boolean(game.time && remainingTime <= 15));
  hudValue('next-rank', game.remaining ? 'Next · ' + RANKS[game.draw[game.cursor]].name : 'No attendants left');
  hudValue('remaining', String(game.remaining));
  hudValue('instruction', game.combo > 1 ? 'Promotion streak ×' + game.combo
    : game.remaining ? 'Tap an empty space to summon. Drag matching ranks together.' : 'Merge matching courtiers to fulfill the edict.');
  summonButton.disabled = game.phase !== 'playing' || !game.remaining || !game.board.includes(null);
}

function button(text, action, primary = false) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = primary ? 'gold' : 'secondary';
  element.dataset.action = action;
  element.textContent = text;
  return element;
}

function syncScreen() {
  const title = game.phase === 'title';
  const paused = game.phase === 'paused';
  const ended = game.phase === 'victory' || game.phase === 'gameover';
  const showDialog = wardrobe || paused || (ended && resultDelay <= 0);
  byId('title').hidden = !title;
  hud.hidden = title;
  byId('title').inert = showDialog;
  hud.inert = showDialog || ended;
  modal.hidden = !showDialog;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  screen.dataset.screen = phaseNames[game.phase];
  if (title) updatePicker();
  else updateHUD();
  if (showDialog) renderDialog();
}

function renderDialog() {
  const closet = byId('closet');
  const actions = byId('modal-actions');
  closet.hidden = !wardrobe;
  closet.replaceChildren();
  const won = game.phase === 'victory';
  const final = game.level === LEVELS.length - 1;
  const timedOut = game.time > 0 && game.elapsed >= game.time;
  const values = wardrobe ? ['Royal Wardrobe', 'Silks of the Court', number.format(profile.coins) + ' tribute • Promote courtiers to unlock new silks.']
    : game.phase === 'paused' ? ['Court in Recess', 'Paused', 'The court will wait for your return.']
    : won ? ['Edict Fulfilled', final ? 'The Empress Reigns' : 'Imperial Favor', RANKS[game.goal].name + ' attained. You earned ' + game.tribute + ' tribute this chapter.']
    : ['Edict Unfulfilled', timedOut ? 'The Bell Has Rung' : 'The Court Is In Stalemate', timedOut
      ? 'Promote matching courtiers before the next court bell.' : 'No matching courtiers remain.'];
  ['modal-label', 'modal-title', 'modal-copy'].forEach((id, i) => { byId(id).textContent = values[i]; });

  if (wardrobe) {
    COSTUMES.forEach((costume, index) => {
      const unlocked = profile.highest >= costume.rank;
      const owned = profile.owned.includes(index);
      const equipped = index === profile.equipped;
      const option = button('', 'costume');
      option.className = 'costume';
      option.dataset.costume = String(index);
      option.disabled = equipped || !unlocked || (!owned && profile.coins < costume.cost);
      const preview = document.createElement('canvas');
      preview.width = preview.height = 100;
      preview.setAttribute('aria-hidden', 'true');
      paintPortrait(preview.getContext('2d'), 3, 2, 94, Math.max(2, costume.rank), costume);
      const name = document.createElement('strong');
      name.textContent = costume.name;
      const cost = document.createElement('small');
      cost.textContent = equipped ? 'Wearing' : owned ? 'Wear' : unlocked ? costume.cost + ' tribute' : 'Reach ' + RANKS[costume.rank].name;
      option.append(preview, name, cost);
      closet.append(option);
    });
    actions.replaceChildren(button('Back', 'close_wardrobe', true));
  } else if (game.phase === 'paused') {
    actions.replaceChildren(button('Resume', 'resume', true), button('Restart chapter', 'restart'),
      button('Royal Wardrobe', 'wardrobe'), button('Chapters', 'title'));
  } else if (won && !final) {
    actions.replaceChildren(button('Next chapter', 'next_level', true), button('Chapters', 'title'));
  } else {
    actions.replaceChildren(button(final && won ? 'Play again' : 'Retry chapter', 'restart', true), button('Chapters', 'title'));
  }
  actions.firstElementChild?.focus({ preventScroll: true });
}

function clearInput() {
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  drag = null;
  selected = null;
  keyboard = null;
}

function begin(level) {
  clearInput();
  wardrobe = false;
  game.reset(level);
  chapter = game.level;
  resultDelay = 0;
  renderer.clearEffects();
  audio.play('start');
  syncScreen();
  canvas.focus({ preventScroll: true });
  return true;
}

function finish() {
  clearInput();
  if (game.phase === 'victory' && !profile.completed.includes(game.level)) {
    profile.completed.push(game.level);
    saveProfile();
  }
  audio.play(game.phase === 'victory' ? 'win' : 'loss');
  resultDelay = game.phase === 'victory' ? .67 : 0;
  syncScreen();
}

function applyEvent(event) {
  if (!event) return false;
  renderer.react(event);
  audio.play(event.type, event.rank, event.combo);
  if (event.type === 'reject') announce('Only courtiers of the same rank can merge.');
  if (event.type === 'summon') announce(RANKS[event.rank].name + ' summoned.');
  if (event.type === 'merge') {
    profile.coins = Math.min(Number.MAX_SAFE_INTEGER, profile.coins + event.coins);
    profile.highest = Math.max(profile.highest, event.rank);
    saveProfile();
    announce(RANKS[event.rank].name + ' promoted. ' + event.coins + ' tribute earned.');
  }
  if (game.phase === 'victory' || game.phase === 'gameover') finish();
  else updateHUD();
  return event.type !== 'reject';
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data) return false;
  switch (data.type ?? data.action) {
    case 'start':
      return begin(Number.isInteger(data.level) ? data.level - 1 : chapter);
    case 'restart':
      return begin(game.phase === 'title' ? chapter : game.level);
    case 'next_level':
      return game.phase === 'victory' && game.level + 1 < LEVELS.length ? begin(game.level + 1) : false;
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      syncScreen();
      return true;
    case 'resume':
      if (game.phase !== 'paused' || wardrobe) return false;
      game.phase = 'playing';
      syncScreen();
      canvas.focus({ preventScroll: true });
      return true;
    case 'summon':
      selected = null;
      return applyEvent(game.summon(data.index));
    case 'move':
    case 'merge':
      selected = null;
      return applyEvent(game.move(data.from, data.to));
    case 'title':
      clearInput();
      wardrobe = false;
      game.phase = 'title';
      syncScreen();
      byId('title').querySelector('[data-action="start"]').focus({ preventScroll: true });
      return true;
    case 'wardrobe':
      if (game.phase !== 'title' && game.phase !== 'paused') return false;
      returnFocus = document.activeElement;
      wardrobe = true;
      syncScreen();
      return true;
    case 'close_wardrobe':
      if (!wardrobe) return false;
      wardrobe = false;
      syncScreen();
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      return true;
    case 'costume': {
      const costume = COSTUMES[data.index];
      if (!wardrobe || !Number.isInteger(data.index) || !costume || profile.highest < costume.rank) return false;
      if (!profile.owned.includes(data.index)) {
        if (profile.coins < costume.cost) return false;
        profile.coins -= costume.cost;
        profile.owned.push(data.index);
      }
      profile.equipped = data.index;
      renderer.costume = costume;
      saveProfile();
      audio.play('costume');
      announce('Wearing ' + costume.name + '.');
      syncScreen();
      return true;
    }
    default:
      return false;
  }
}

function point(event) {
  const box = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - box.left) * WIDTH / box.width,
    y: (event.clientY - box.top) * HEIGHT / box.height,
  };
}

function tapCell(index) {
  if (selected === index) {
    selected = null;
    return;
  }
  if (selected !== null) {
    const from = selected;
    selected = null;
    if (!applyEvent(game.move(from, index)) && game.board[index] !== null) selected = index;
  } else if (game.board[index] === null) {
    applyEvent(game.summon(index));
  } else {
    selected = index;
    announce(RANKS[game.board[index]].name + ' selected.');
  }
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || drag) return;
  audio.unlock();
  keyboard = null;
  const { x, y } = point(event);
  const from = cellAt(x, y);
  if (from < 0) return;
  drag = { id: event.pointerId, from, rank: game.board[from], x, y, startX: x, startY: y, moved: false, over: from };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const { x, y } = point(event);
  drag.x = x;
  drag.y = y;
  drag.over = cellAt(x, y);
  drag.moved ||= Math.hypot(x - drag.startX, y - drag.startY) > 7;
});

canvas.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  const { x, y } = point(event);
  const to = cellAt(x, y);
  const { from, moved, rank } = drag;
  drag = null;
  if (to < 0) return;
  if (moved || to !== from) {
    selected = null;
    if (rank !== null) applyEvent(game.move(from, to));
    return;
  }
  tapCell(to);
});

function cancelPointer(event) {
  if (drag?.id === event.pointerId) drag = null;
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = arrows[event.key];
  const columns = BOARD.columns;
  if (direction) {
    event.preventDefault();
    const base = keyboard ?? 0;
    const clamp = value => Math.max(0, Math.min(columns - 1, value));
    keyboard = clamp(Math.floor(base / columns) + direction[1]) * columns + clamp(base % columns + direction[0]);
    const rank = game.board[keyboard];
    announce('Space ' + (keyboard + 1) + '. ' + (rank === null ? 'Empty.' : RANKS[rank].name + '.'));
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    audio.unlock();
    keyboard ??= 0;
    tapCell(keyboard);
  }
});

screen.addEventListener('click', event => {
  const control = event.target.closest('button[data-action]');
  if (!control) return;
  audio.unlock();
  sendAction({ type: control.dataset.action, index: control.dataset.costume === undefined ? undefined : Number(control.dataset.costume) });
});
stagePicker.addEventListener('change', () => { chapter = Number(stagePicker.value); });

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (wardrobe) sendAction('close_wardrobe');
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || modal.hidden) return;
  const controls = [...modal.querySelectorAll('button:not(:disabled)')];
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

renderer = new CourtRenderer(canvas);
renderer.costume = COSTUMES[profile.equipped];
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(screen);
LEVELS.forEach((_, index) => stagePicker.add(new Option('', String(index))));
syncScreen();

let previous;
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - (previous ?? now)) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    game.step(dt);
    if (game.phase === 'gameover') finish();
    else updateHUD();
  }
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) syncScreen();
  }
  renderer.draw(dt, game, {
    title: game.phase === 'title', level: chapter, drag: drag?.moved && drag.rank !== null ? drag : null,
    selected, keyboard, reduced: reduced.matches,
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('imperial-palace-merge');
