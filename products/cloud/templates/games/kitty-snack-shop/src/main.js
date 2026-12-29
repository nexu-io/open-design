import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RECIPES, UPGRADES, MAX_UPGRADE, MODES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'honeybell-kitty-shop-v2';
const $ = id => document.getElementById(id);
const viewport = $('viewport');
const title = $('title');
const playfield = $('playfield');
const stagePicker = $('stages');
const outcome = $('outcome');
const hint = $('hint');

function readSave() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {}; }
  catch { return {}; }
}

const save = readSave();
const game = createGame(save.profile);
const audio = createAudio(save.sound !== false);
const renderer = createRenderer($('scene'), viewport, matchMedia('(prefers-reduced-motion: reduce)').matches);
let tick = 0;
let last = null;
let hintTime = 0;

function store() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ profile: game.profile, sound: audio.enabled })); }
  catch { /* Progress still works for the current session when storage is unavailable. */ }
}

const stageNumber = index => String(index + 1).padStart(2, '0');
const button = (className, action, index, markup) => {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.dataset.action = action;
  if (index !== undefined) node.dataset.index = index;
  node.innerHTML = markup;
  return node;
};

const meter = '<span class="meter" aria-hidden="true"><i></i></span>';
const tickets = Array.from({ length: 3 }, (_, i) => {
  const node = button('ticket', 'serve', i, `<small></small><strong></strong>${meter}`);
  $('tickets').append(node);
  return node;
});
const stations = RECIPES.map((recipe, i) => {
  const node = button('station', 'cook', i, `<strong></strong><small></small>${meter}`);
  node.querySelector('strong').textContent = recipe.short;
  $('stations').append(node);
  return node;
});
const upgrades = UPGRADES.map((upgrade, i) => {
  const node = button('upgrade', 'upgrade', i, '<strong></strong><small></small><b></b>');
  node.querySelector('strong').textContent = upgrade.name;
  node.title = upgrade.description;
  $('upgrades').append(node);
  return node;
});
const modeButtons = Object.entries(MODES).map(([mode, info]) => {
  const node = button('', 'select_mode', mode, '');
  node.textContent = info.name;
  $('modes').append(node);
  return node;
});
const stageButtons = LEVELS.map((stage, i) => {
  const node = button('', 'select_level', i, '<small></small><span></span>');
  node.querySelector('span').textContent = stage.name;
  $('stage-list').append(node);
  return node;
});
const strikeDots = Array.from({ length: 3 }, () => {
  const node = document.createElement('i');
  node.setAttribute('aria-hidden', 'true');
  $('misses').append(node);
  return node;
});

const setText = (node, value) => {
  const copy = String(value);
  if (node.textContent !== copy) node.textContent = copy;
};
const setMeter = (node, fraction) => {
  node.querySelector('.meter i').style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;
};

function showHint(copy, duration = 3) {
  setText(hint, copy);
  hintTime = duration;
}

function defaultHint() {
  const { served, seats, stations: cooking } = game.shift;
  const match = seats.some(guest => guest && cooking[guest.recipe].status === 'ready');
  if (match) return 'Dish ready! Tap the matching guest order to serve.';
  if (served === 0) return 'Tap a station to cook, then tap the matching order.';
  if (seats.some(Boolean)) return 'Watch the patience bars and cook the dishes on order.';
  return 'Next guests are on their way. You can cook ahead.';
}

function renderHud() {
  const { shift } = game;
  const stage = LEVELS[game.level];
  setText($('served'), `${shift.served} / ${stage.goal}`);
  setText($('clock'), `${Math.ceil(shift.time)}s`);
  setText($('wallet'), shift.coins);
  $('clock').toggleAttribute('data-urgent', shift.time <= 10);
  $('misses').setAttribute('aria-label', `${shift.missed} of 3 guests missed`);
  strikeDots.forEach((dot, i) => dot.toggleAttribute('data-missed', i >= 3 - shift.missed));

  tickets.forEach((node, i) => {
    const guest = shift.seats[i];
    const ready = guest && shift.stations[guest.recipe].status === 'ready';
    node.disabled = !guest;
    node.toggleAttribute('data-empty', !guest);
    node.toggleAttribute('data-ready', Boolean(ready));
    node.toggleAttribute('data-urgent', Boolean(guest && guest.left / guest.patience < .3));
    setText(node.querySelector('small'), guest ? (ready ? 'Tap to serve' : `Order ${guest.serial + 1}`) : 'Seat open');
    setText(node.querySelector('strong'), guest ? RECIPES[guest.recipe].name : '');
    node.querySelector('strong').hidden = !guest;
    node.querySelector('.meter').hidden = !guest;
    if (guest) setMeter(node, guest.left / guest.patience);
  });

  stations.forEach((node, i) => {
    const recipe = RECIPES[i];
    const station = shift.stations[i];
    const locked = i >= stage.menuSize;
    const opens = locked ? LEVELS.findIndex(level => level.menuSize > i) : -1;
    node.disabled = locked || station.status !== 'idle';
    node.toggleAttribute('data-locked', locked);
    node.dataset.status = station.status;
    let copy = recipe.tool;
    let fill = 0;
    if (locked) copy = `Opens shift ${opens + 1}`;
    else if (station.status === 'cooking') {
      copy = 'Cooking…';
      fill = 1 - station.left / station.duration;
    } else if (station.status === 'ready') {
      copy = 'Ready to serve';
      fill = station.left / station.duration;
    }
    setText(node.querySelector('small'), copy);
    setMeter(node, fill);
  });

  upgrades.forEach((node, i) => {
    const tier = shift.upgrades[i];
    const cost = UPGRADES[i].cost * (tier + 1);
    node.disabled = tier === MAX_UPGRADE;
    node.toggleAttribute('data-expensive', shift.coins < cost);
    setText(node.querySelector('small'), i === 0 ? 'Faster batches' : 'More patience');
    setText(node.querySelector('b'), node.disabled ? 'Max' : `${cost} coins`);
  });
  if (hintTime <= 0) showHint(defaultHint(), 0);
}

function renderPicker() {
  const { unlocked } = game.profile;
  modeButtons.forEach(node => node.setAttribute('aria-pressed', String(node.dataset.index === game.mode)));
  setText($('mode-description'), game.mode === 'cozy' ? 'Regular arrivals and more time to serve.' : 'Faster arrivals, less patience, bigger tips.');
  stageButtons.forEach((node, i) => {
    node.disabled = i > unlocked;
    node.setAttribute('aria-current', String(i === game.level));
    setText(node.querySelector('small'), `Shift ${stageNumber(i)}${node.disabled ? ' · Locked' : ''}`);
  });
}

function openPicker() {
  renderPicker();
  stagePicker.hidden = false;
  title.inert = true;
  $('close-stages').focus();
}

function closePicker(restoreFocus = true) {
  stagePicker.hidden = true;
  title.inert = false;
  if (restoreFocus) $('open-stages').focus();
}

function renderOutcome() {
  const { phase, level, shift } = game;
  const won = phase === 'win';
  const lost = phase === 'loss';
  const final = level === LEVELS.length - 1;
  const unlocksRecipe = won && !final && LEVELS[level + 1].menuSize > LEVELS[level].menuSize;
  setText($('outcome-tag'), `Shift ${stageNumber(level)} · ${MODES[game.mode].name}`);
  setText($('outcome-heading'), won ? (final ? 'Festival complete!' : 'Shift complete!') : lost ? 'Shop closed' : 'Taking a break');
  let copy = 'The kitchen will be ready when you are.';
  if (won) {
    copy = final ? 'You served every shift at Honeybell Market.' : `Next up: ${LEVELS[level + 1].name}.`;
    if (unlocksRecipe) copy += ` New recipe: ${RECIPES[LEVELS[level + 1].menuSize - 1].name}.`;
  } else if (lost) copy = shift.time <= 0 ? 'Time ran out before you reached the serving goal.' : 'Three guests left before their orders were ready.';
  setText($('outcome-copy'), copy);
  const summary = $('summary');
  summary.replaceChildren();
  if (won || lost) {
    for (const [name, value] of [['Served', shift.served], ['Score', shift.score], ['Coins earned', shift.earned]]) {
      const item = document.createElement('div');
      item.innerHTML = '<dt></dt><dd></dd>';
      setText(item.firstElementChild, name);
      setText(item.lastElementChild, value);
      summary.append(item);
    }
  }
  const action = $('outcome-action');
  action.dataset.action = won ? (final ? 'menu' : 'next_level') : lost ? 'restart' : 'resume';
  setText(action, won ? (final ? 'Back to market' : 'Next shift') : lost ? 'Try again' : 'Resume shift');
  outcome.hidden = false;
  action.focus();
}

function renderSound() {
  for (const id of ['title-sound', 'play-sound']) {
    const node = $(id);
    setText(node, audio.enabled ? 'Sound on' : 'Sound off');
    node.setAttribute('aria-pressed', String(audio.enabled));
  }
}

function syncPhase(focus = true) {
  const { phase, level } = game;
  const inTitle = phase === 'ready';
  const dialog = !inTitle && phase !== 'playing';
  title.hidden = !inTitle;
  playfield.hidden = inTitle;
  playfield.inert = dialog;
  outcome.hidden = !dialog;
  if (!inTitle && !stagePicker.hidden) closePicker(false);
  if (inTitle) {
    setText($('title-stage-label'), `Shift ${stageNumber(level)} / ${LEVELS.length} · ${MODES[game.mode].name}`);
    setText($('title-stage'), LEVELS[level].name);
    if (focus && stagePicker.hidden) title.querySelector('.primary').focus();
  } else {
    setText($('shift-label'), `Honeybell Market · Shift ${stageNumber(level)}`);
    setText($('shift-name'), LEVELS[level].name);
    renderHud();
    if (dialog) renderOutcome();
    else if (focus) $('pause-button').focus();
  }
}

function applyEvents() {
  for (const event of game.drain()) {
    renderer.react(event);
    audio.play(event);
    if (event.type === 'hint') showHint(event.cooking ? 'Still cooking. Wait for the ready bell.' : `Tap the ${RECIPES[event.recipe].short} station to start cooking.`);
    if (event.type === 'broke') showHint(`This upgrade costs ${event.cost} coins.`);
    if (event.type === 'stale') showHint(`${RECIPES[event.recipe].short} cooled off. Cook a fresh batch.`);
    if (event.type === 'upgrade') showHint(`${UPGRADES[event.upgrade].name} upgraded!`);
    if (event.type === 'miss') showHint('A guest left. Three missed guests end the shift.');
    if (event.type === 'ready' || event.type === 'serve') hintTime = 0;
    if (event.type === 'win') store();
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : (action?.type ?? action?.action);
  const index = typeof action === 'object' && action ? (action.index ?? action.recipe ?? action.seat ?? action.upgrade ?? action.level ?? action.mode) : undefined;
  if (type === 'sound') {
    audio.toggle();
    renderSound();
    store();
    return true;
  }
  const previous = game.phase;
  const accepted = game.act(type, index);
  if (accepted && ['start', 'restart', 'next_level', 'menu'].includes(type)) {
    renderer.clear();
    hintTime = 0;
  }
  applyEvents();
  if (accepted && (previous !== game.phase || ['restart', 'select_level', 'select_mode'].includes(type))) {
    syncPhase(previous !== game.phase);
    if (!stagePicker.hidden) renderPicker();
  } else if (game.phase === 'playing') renderHud();
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = game.phase;
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { shift } = game;
    return {
      score: shift.score, level: game.level + 1, tick, coins: shift.coins, served: shift.served,
      missed: shift.missed, combo: shift.combo, time: shift.time, best: game.profile.best,
    };
  },
  sendAction,
  runSelfTests,
};

viewport.addEventListener('click', event => {
  const node = event.target.closest('button');
  if (!node || node.disabled) return;
  audio.unlock();
  if (node.id === 'open-stages') return openPicker();
  if (node.id === 'close-stages') return closePicker();
  const { action, index } = node.dataset;
  if (!action) return;
  const accepted = sendAction({ type: action, index: index === undefined || action === 'select_mode' ? index : Number(index) });
  if (action === 'select_level' && accepted) closePicker();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!stagePicker.hidden) closePicker();
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab') return;
  const modal = !stagePicker.hidden ? stagePicker : !outcome.hidden ? outcome : null;
  if (!modal) return;
  const controls = [...modal.querySelectorAll('button:not(:disabled)')];
  const edge = event.shiftKey ? controls.at(0) : controls.at(-1);
  if (document.activeElement === edge || !modal.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls.at(0)).focus();
  }
});

document.addEventListener('visibilitychange', () => {
  last = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function renderFrame(now) {
  const dt = last === null ? 0 : Math.max(0, Math.min(.05, (now - last) / 1000));
  last = now;
  if (game.phase === 'playing' && dt > 0) {
    tick++;
    game.update(dt);
    hintTime -= dt;
    applyEvents();
    renderHud();
    if (game.phase !== 'playing') syncPhase();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(renderFrame);
}

addEventListener('resize', renderer.fit);
renderer.fit();
renderSound();
syncPhase(false);
renderer.draw(game, 0);
requestAnimationFrame(renderFrame);
bootstrapGameSdk('kitty-snack-shop');
