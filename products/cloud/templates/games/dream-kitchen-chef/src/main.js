import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { HEIGHT, RECIPES, RULES, STAGES, STORAGE_SLOT, THEMES, UPGRADES, WIDTH } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, hitTest } from './renderer.js';
import { createAudio } from './audio.js';

const find = id => document.getElementById(id);
const canvas = find('kitchen');
const shell = find('shell');
const select = find('stage-select');
const title = find('title-panel');
const modal = find('modal-layer');
const playTools = find('play-tools');
const deck = find('touch-deck');
const audio = createAudio();
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);

function load() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); }
  catch { return null; }
}

function save(progress) {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); }
  catch { /* The session still keeps its progress when storage is unavailable. */ }
}

let uiDirty = true;
const game = createGame(load(), (name, data) => {
  uiDirty = true;
  renderer.event(name, data);
  audio.play(name, data);
  if (name === 'reject') find('announcement').textContent = data.message;
  if (name === 'serve') find('announcement').textContent = data.tip ? `Order served. ${data.tip} coin tip.` : 'Order served.';
}, save);

let shopOpen = false;
let muted = false;
let hover = null;
let lastModal = '';
let lastUnlocked = -1;
let returnFocus = null;
let previousHud = '';
let previousDeck = '';

function action(input) {
  const type = typeof input === 'string' ? input : input?.type;
  if (type === 'shop' && ['title', 'victory', 'gameover'].includes(game.state.phase)) {
    if (modal.hidden) returnFocus = document.activeElement;
    shopOpen = true;
    updateUI();
    return true;
  }
  if (type === 'close_shop' && shopOpen) {
    shopOpen = false;
    updateUI();
    return true;
  }
  const accepted = game.action(input);
  if (accepted && ['start', 'restart', 'next_level', 'title', 'select'].includes(type)) {
    shopOpen = false;
    hover = null;
    renderer.clear();
  }
  updateUI();
  return accepted;
}

function snapshot() {
  const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
  const { phase } = game.state;
  const mapped = phases[phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: mapped,
    result: mapped === 'win' || mapped === 'loss' ? mapped : null,
  };
}

window.__omGame = {
  getState: snapshot,
  getStats() {
    const { score, level, tick, served, missed, combo, bestCombo, tips, elapsed } = game.state;
    return { score, level: level + 1, tick, served, missed, combo, bestCombo, tips, elapsed, coins: game.progress.bank };
  },
  sendAction: action,
  runSelfTests,
};

function setText(id, text) {
  const element = find(id);
  if (element.textContent !== String(text)) element.textContent = text;
}

function rebuildSelect() {
  select.replaceChildren();
  THEMES.forEach((theme, index) => {
    const group = document.createElement('optgroup');
    group.label = theme.name;
    STAGES.forEach((stage, level) => {
      if (stage.theme !== index) return;
      const option = document.createElement('option');
      option.value = level;
      option.disabled = level > game.progress.unlocked;
      option.textContent = `${level + 1}. ${stage.name}${option.disabled ? ' · Locked' : ''}`;
      group.append(option);
    });
    select.append(group);
  });
  lastUnlocked = game.progress.unlocked;
}

function button(label, type, options = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.dataset.action = type;
  if (options.primary) el.className = 'primary';
  if (options.id) el.dataset.upgrade = options.id;
  el.disabled = options.disabled ?? false;
  return el;
}

function updateModal() {
  const { phase, level, reward, served, missed, bestCombo } = game.state;
  const mode = shopOpen ? 'shop' : phase;
  const open = shopOpen || ['paused', 'victory', 'gameover'].includes(phase);
  modal.hidden = !open;
  title.inert = open;
  playTools.inert = open;
  deck.inert = open;
  if (!open) {
    if (lastModal && returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus();
    lastModal = '';
    return;
  }
  const key = `${mode}:${level}:${game.progress.bank}:${Object.values(game.progress.upgrades).join(',')}`;
  if (key === lastModal) return;
  if (!lastModal && mode !== 'shop') returnFocus = document.activeElement;
  const changedMode = !lastModal.startsWith(mode + ':');
  lastModal = key;
  const actions = find('modal-actions');
  const shop = find('shop-list');
  actions.replaceChildren();
  shop.hidden = mode !== 'shop';
  shop.replaceChildren();

  if (mode === 'shop') {
    setText('modal-kicker', 'KITCHEN EQUIPMENT');
    setText('modal-title', 'Upgrades');
    setText('modal-copy', `${game.progress.bank} coins available`);
    Object.entries(UPGRADES).forEach(([id, upgrade]) => {
      const rank = game.progress.upgrades[id];
      const cost = upgrade.costs[rank];
      const row = document.createElement('div');
      row.className = 'shop-row';
      const text = document.createElement('div');
      const name = document.createElement('strong');
      const note = document.createElement('small');
      name.textContent = upgrade.name;
      note.textContent = upgrade.notes[rank] ?? 'Fully upgraded';
      text.append(name, note);
      const buy = button(cost === undefined ? 'Maxed' : `${cost} coins`, 'upgrade', {
        id, disabled: cost === undefined || game.progress.bank < cost,
      });
      buy.setAttribute('aria-label', cost === undefined ? `${upgrade.name} fully upgraded` : `Upgrade ${upgrade.name} for ${cost} coins`);
      row.append(text, buy);
      shop.append(row);
    });
    actions.append(button('Back', 'close_shop', { primary: true }));
  } else if (mode === 'paused') {
    setText('modal-kicker', 'SERVICE ON HOLD');
    setText('modal-title', 'Paused');
    setText('modal-copy', 'Your burners and guests will wait.');
    actions.append(button('Resume', 'resume', { primary: true }), button('Restart shift', 'restart'), button('Shift menu', 'title'));
  } else if (mode === 'victory') {
    const next = STAGES[level + 1];
    const newKitchen = next && next.theme !== STAGES[level].theme;
    setText('modal-kicker', next ? 'SHIFT COMPLETE' : 'ALL KITCHENS COMPLETE');
    setText('modal-title', newKitchen ? `${THEMES[next.theme].name} unlocked` : 'Beautiful service!');
    setText('modal-copy', `${reward} coins banked · ${served} served · Best combo ×${bestCombo}`);
    if (next) actions.append(button('Next shift', 'next_level', { primary: true }));
    actions.append(button('Upgrades', 'shop', { primary: !next }), button('Shift menu', 'title'));
  } else {
    setText('modal-kicker', 'KITCHEN CLOSED');
    setText('modal-title', 'Shift ended');
    setText('modal-copy', `${served} served · ${missed} guests left. Serve dishes while the patience bars are still green for bigger tips.`);
    actions.append(button('Retry shift', 'restart', { primary: true }), button('Shift menu', 'title'));
  }
  if (changedMode || !modal.contains(document.activeElement)) actions.querySelector('button')?.focus();
}

const touchRows = [
  ['touch-ingredients', 'cook', 3],
  ['touch-grill', 'plate', 2],
  ['touch-guests', 'serve', 3],
].map(([id, type, count]) => Array.from({ length: count }, (_, index) => {
  const el = button('', type);
  el.dataset.index = index;
  el.append(document.createElement('span'), document.createElement('small'));
  find(id).append(el);
  return el;
}));

function updateTouch(state) {
  const data = [
    state.theme.menu.map(id => [RECIPES[id].raw, 'Start cooking', '', false]),
    state.grill.map((dish, i) => [`Burner ${i + 1}`, { cooking: 'Cooking', ready: 'Tap to plate', burnt: 'Clear burnt dish' }[dish?.status] ?? 'Empty', dish?.status ?? '', !dish || dish.status === 'cooking']),
    state.guests.map((guest, i) => [
      `Table ${i + 1}`, guest ? guest.order.map(id => RECIPES[id].raw).join(' · ') : 'Available',
      guest?.order.some(recipe => state.pass.includes(recipe)) ? 'ready' : '', !guest,
    ]),
  ];
  const signature = JSON.stringify(data);
  if (signature === previousDeck) return;
  previousDeck = signature;
  touchRows.forEach((row, i) => row.forEach((el, j) => {
    const [name, detail, status, disabled] = data[i][j];
    el.firstElementChild.textContent = name;
    el.lastElementChild.textContent = detail;
    el.dataset.status = status;
    el.disabled = disabled;
  }));
}

function updateUI() {
  uiDirty = false;
  const state = game.state;
  const atTitle = state.phase === 'title';
  if (shell.dataset.phase !== state.phase) shell.dataset.phase = state.phase;
  title.hidden = atTitle ? shopOpen : true;
  find('hud').hidden = atTitle;
  playTools.hidden = atTitle;
  deck.hidden = atTitle;
  if (atTitle) {
    if (lastUnlocked !== game.progress.unlocked) rebuildSelect();
    select.value = state.level;
    setText('region-name', state.theme.name);
    setText('title-bank', `${game.progress.bank} coins`);
  } else {
    const signature = [state.level, state.score, state.combo, state.served, state.missed].join(',');
    if (signature !== previousHud) {
      previousHud = signature;
      setText('shift-number', `SHIFT ${state.level + 1} / ${STAGES.length}`);
      setText('shift-name', state.stage.name);
      setText('served', `${state.served} / ${state.stage.orders.length} served`);
      setText('missed', `${state.missed} / ${state.stage.misses} left`);
      setText('score', state.score);
      setText('combo', state.combo > 1 ? `×${state.combo} combo` : '');
    }
    updateTouch(state);
  }
  updateModal();
}

function toggleSound() {
  muted = !muted;
  audio.setMuted(muted);
  for (const id of ['sound', 'mobile-sound']) {
    const el = find(id);
    el.setAttribute('aria-pressed', String(muted));
    el.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    el.textContent = muted ? 'Sound off' : 'Sound on';
  }
}

shell.addEventListener('click', event => {
  const el = event.target.closest('button');
  if (!el || el.disabled) return;
  if (el.id === 'sound' || el.id === 'mobile-sound') { toggleSound(); return; }
  audio.unlock();
  if (el.id === 'pause') action('pause');
  else if (el.dataset.action) action({ type: el.dataset.action, index: Number(el.dataset.index), id: el.dataset.upgrade });
});

select.addEventListener('change', () => action({ type: 'select', level: Number(select.value) }));

function canvasAction(event) {
  const r = canvas.getBoundingClientRect();
  return hitTest((event.clientX - r.left) * WIDTH / r.width, (event.clientY - r.top) * HEIGHT / r.height, game.state);
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.state.phase !== 'playing' || shopOpen) return;
  const input = canvasAction(event);
  if (!input) return;
  event.preventDefault();
  audio.unlock();
  action(input);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse' && game.state.phase === 'playing') {
    hover = canvasAction(event);
    canvas.style.cursor = hover ? 'pointer' : '';
  }
});
canvas.addEventListener('pointerleave', () => { hover = null; canvas.style.cursor = ''; });

const keys = new Map([
  ['1', { type: 'cook', index: 0 }], ['2', { type: 'cook', index: 1 }], ['3', { type: 'cook', index: 2 }],
  ['q', { type: 'plate', index: 0 }], ['w', { type: 'plate', index: 1 }],
  ['a', { type: 'serve', index: 0 }], ['s', { type: 'serve', index: 1 }], ['d', { type: 'serve', index: 2 }],
]);

document.addEventListener('keydown', event => {
  if (!modal.hidden && event.key === 'Tab') {
    const focus = [...modal.querySelectorAll('button:not(:disabled)')];
    if (!focus.length) return;
    if (event.shiftKey && document.activeElement === focus[0]) { event.preventDefault(); focus.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === focus.at(-1)) { event.preventDefault(); focus[0].focus(); }
    return;
  }
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === select) return;
  let input;
  if (event.key === 'Escape') {
    if (shopOpen) input = 'close_shop';
    else if (game.state.phase === 'playing') input = 'pause';
    else if (game.state.phase === 'paused') input = 'resume';
  } else if (game.state.phase === 'playing') {
    input = keys.get(event.key.toLowerCase());
  } else if (game.state.phase === 'title' && !shopOpen && event.key === 'Enter' && event.target === document.body) {
    input = 'start';
  }
  if (!input) return;
  event.preventDefault();
  audio.unlock();
  action(input);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state.phase === 'playing') action('pause');
});

let lastFrame;
function frame(timestamp) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, (timestamp - lastFrame) / 1000);
  lastFrame = timestamp;
  const combo = game.state.combo;
  if (game.state.phase === 'playing') game.step(dt);
  renderer.draw(game.state, dt, hover);
  if (uiDirty || game.state.combo !== combo) updateUI();
  requestAnimationFrame(frame);
}

updateUI();
requestAnimationFrame(frame);
bootstrapGameSdk('dream-kitchen-chef');
