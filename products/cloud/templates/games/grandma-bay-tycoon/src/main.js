import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ACTION_POINTS, DECOR, ECONOMY, GOODS, PALETTE, PLOTS, RECIPES, STAGES, VILLAGERS } from './config.js';
import { BayGame, runSelfTests } from './game.js';
import { BayRenderer, drawGlyph, drawPortrait } from './renderer.js';
import { BayAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = document.querySelector('.game');
const canvas = byId('bay');
const game = new BayGame();
const SLOT = 'grandma-bay-v2';
let profile = { cleared: [], muted: false };
try {
  const saved = JSON.parse(sdkStorage.getItem(SLOT));
  if (Array.isArray(saved?.cleared)) profile.cleared = saved.cleared.filter(index => Number.isInteger(index) && STAGES[index]);
  profile.muted = saved?.muted === true;
} catch {
  // The game remains playable in previews with storage disabled.
}
const audio = new BayAudio(profile.muted);
const renderer = new BayRenderer(canvas);
const hud = byId('hud');
const journal = byId('journal');
const hotspots = byId('hotspots');
const modal = byId('modal');
const page = byId('page');
const stage = byId('stage');
const sound = byId('sound');
const tabs = [...byId('tabs').querySelectorAll('button')];
let activeTab = 'orders';
let pageStamp = '';
let lastModal = '';
let lastFocus = null;

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: action => {
    const args = typeof action === 'string' ? { type: action } : action;
    if (!args || typeof args !== 'object') return false;
    return dispatch(args.type ?? args.action, args);
  },
  runSelfTests,
});

function save() {
  try {
    sdkStorage.setItem(SLOT, JSON.stringify(profile));
  } catch {
    // Storage is optional for an embedded play session.
  }
}

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function glyph(id, size = 48, ink) {
  const icon = element('canvas', id === 'shell' ? 'shell' : '');
  icon.width = icon.height = size;
  icon.setAttribute('aria-hidden', 'true');
  drawGlyph(icon.getContext('2d'), id, size / 2, size / 2, size / 32, ink);
  return icon;
}

function actionButton(text, type, disabled, className = 'action') {
  const button = element('button', className, text);
  button.type = 'button';
  button.disabled = disabled;
  button.dataset.type = type;
  return button;
}

const inventory = new Map([...Object.keys(GOODS), 'shell'].map(id => {
  const counter = element('span', '', '0');
  const slot = element('div', 'stock');
  slot.append(glyph(id), counter);
  byId('inventory').append(slot);
  return [id, { counter, slot }];
}));

function fillStageMenu() {
  const entries = STAGES.map((chapter, index) => {
    const label = String(index + 1).padStart(2, '0') + ' · ' + chapter.title + (profile.cleared.includes(index) ? ' · Complete' : '');
    return new Option(label, String(index));
  });
  stage.replaceChildren(...entries);
}

const spots = [
  ...PLOTS.map((point, index) => ({ type: 'plot', index, point, size: [70, 48] })),
  { type: 'cook', point: ACTION_POINTS.cook, size: [84, 54] },
  { type: 'decorate', point: ACTION_POINTS.decorate, size: [47, 47] },
  { type: 'fish', point: { x: 320, y: 346 }, size: [77, 53] },
  { type: 'deliver', point: ACTION_POINTS.deliver, size: [65, 49] },
];
for (const spot of spots) {
  spot.button = actionButton('', spot.type, false, 'spot');
  if (spot.type === 'plot') spot.button.dataset.index = spot.index;
  hotspots.append(spot.button);
}

function placeSpots() {
  const { scale, x, y } = renderer.view;
  for (const spot of spots) {
    spot.button.style.left = x + spot.point.x * scale + 'px';
    spot.button.style.top = y + spot.point.y * scale + 'px';
    spot.button.style.width = spot.size[0] * scale + 'px';
    spot.button.style.height = spot.size[1] * scale + 'px';
  }
}

function resize() {
  const titleMode = game.phase === 'ready';
  const top = titleMode ? root.clientHeight * .21 : 98;
  const bottom = titleMode ? byId('play').closest('.title-card').offsetHeight + 28 : journal.offsetHeight + 5;
  renderer.resize(top, bottom);
  placeSpots();
}

function updateSound() {
  sound.replaceChildren(glyph(profile.muted ? 'muted' : 'sound', 48, PALETTE.cream));
  sound.setAttribute('aria-label', profile.muted ? 'Unmute sound' : 'Mute sound');
  sound.setAttribute('aria-pressed', String(profile.muted));
}

function ingredientList(needs) {
  const list = element('div', 'needs');
  for (const [id, count] of Object.entries(needs)) {
    const row = element('span', 'need');
    const held = Math.min(game.stock[id], count);
    row.append(glyph(id), element('span', '', held + '/' + count));
    row.toggleAttribute('data-ready', held === count);
    row.setAttribute('aria-label', GOODS[id].name + ' ' + held + ' of ' + count);
    list.append(row);
  }
  return list;
}

function portrait(who) {
  const face = element('canvas', 'avatar');
  face.width = face.height = 96;
  face.setAttribute('aria-hidden', 'true');
  drawPortrait(face.getContext('2d'), who, 48, 48, 2);
  return face;
}

function showOrder() {
  const order = game.order;
  if (!order) {
    const block = element('div', 'order-top');
    const text = element('div', 'order-text');
    text.append(element('h2', '', 'Everyone’s fed'), element('p', '', 'Finish decorating to welcome the next ferry.'));
    block.append(portrait('nana'), text);
    page.append(block, actionButton('Open decor', 'open_decor', false));
    return;
  }
  const top = element('div', 'order-top');
  const text = element('div', 'order-text');
  const message = element('p');
  message.append(element('q', '', order.note));
  text.append(element('h2', '', VILLAGERS[order.who].name), message);
  top.append(portrait(order.who), text);
  const bottom = element('div', 'order-bottom');
  const ready = game.has(order.needs);
  bottom.append(ingredientList(order.needs), actionButton('Serve · +' + order.pay, 'deliver', !ready));
  const missing = Object.keys(order.needs).filter(id => game.stock[id] < order.needs[id]);
  const tips = {
    mango: 'Tap a mango plot to plant or harvest.',
    coconut: 'Tap a coconut plot to plant or harvest.',
    fish: 'Tap the boat to collect a fresh catch.',
  };
  const hint = ready ? 'This order is ready to serve.' : tips[missing[0]] ?? 'Open Kitchen to cook ' + GOODS[missing[0]].name.toLowerCase() + '.';
  page.append(top, bottom, element('p', 'hint', hint));
}

function showKitchen() {
  const list = element('div', 'recipe-list');
  for (const id of RECIPES) {
    const { name, needs } = GOODS[id];
    const cooking = game.kitchen?.item === id;
    const cook = actionButton('', 'cook', Boolean(game.kitchen) || !game.has(needs), 'recipe');
    cook.dataset.recipe = id;
    cook.setAttribute('aria-label', (cooking ? 'Cooking ' : 'Cook ') + name + ', ' + Object.keys(needs).map(item => GOODS[item].name).join(', '));
    cook.append(glyph(id), element('strong', '', cooking ? 'Cooking…' : name), ingredientList(needs));
    list.append(cook);
  }
  page.append(list, element('p', 'hint', game.kitchen ? 'The dish goes into your inventory when it’s ready.' : 'Choose a dish when you have the ingredients.'));
}

function showDecor() {
  const next = DECOR[game.decor];
  const block = element('div', 'decoration');
  const detail = element('div');
  detail.append(element('h2', '', next || 'The bay is blooming'), element('p', '', next ? 'Costs ' + ECONOMY.decorCost + ' shells' : 'All three decorations are in place.'));
  const icon = glyph('decor', 72);
  icon.className = 'avatar';
  block.append(icon, detail);
  if (next) block.append(actionButton('Place', 'decorate', game.coins < ECONOMY.decorCost));
  page.append(block, element('p', 'hint', game.decor < game.stage.decor ? 'Place ' + (game.stage.decor - game.decor) + ' more to finish this chapter.' : 'Serve orders to earn shells for the bay.'));
}

function updatePage() {
  const stamp = [activeTab, game.index, game.delivered, game.decor, game.coins, game.kitchen?.item, ...Object.values(game.stock)].join('/');
  if (stamp === pageStamp) return;
  const active = page.contains(document.activeElement) ? document.activeElement : null;
  pageStamp = stamp;
  page.replaceChildren();
  const render = { orders: showOrder, kitchen: showKitchen, decor: showDecor };
  render[activeTab]();
  if (active) {
    const matching = [...page.querySelectorAll('button')].find(button => button.dataset.type === active.dataset.type && button.dataset.recipe === active.dataset.recipe && !button.disabled);
    (matching || tabs.find(tab => tab.dataset.tab === activeTab)).focus({ preventScroll: true });
  }
}

function updateModal() {
  const phase = game.phase;
  const open = ['paused', 'win', 'loss'].includes(phase);
  modal.hidden = !open;
  hud.inert = journal.inert = hotspots.inert = open;
  if (phase === lastModal) return;
  const wasOpen = ['paused', 'win', 'loss'].includes(lastModal);
  lastModal = phase;
  if (!open) {
    if (wasOpen && phase === 'playing') {
      const target = lastFocus?.isConnected && !lastFocus.disabled ? lastFocus : byId('pause');
      target.focus({ preventScroll: true });
    }
    return;
  }
  lastFocus = document.activeElement;
  const paused = phase === 'paused';
  const won = phase === 'win';
  const final = game.index === STAGES.length - 1;
  byId('modal-label').textContent = paused ? 'Taking a break' : 'Chapter ' + (game.index + 1);
  byId('modal-title').textContent = paused ? 'Bay on pause' : won ? (final ? 'Welcome home' : 'Chapter complete') : 'The ferry has left';
  byId('modal-copy').textContent = paused ? 'Your crops and the ferry will wait.' : won
    ? (final ? 'Grandma’s table is full, and the whole village is home.' : 'The bay feels a little more like home.')
    : 'The bay will be here for another try.';
  const stats = byId('result-stats');
  stats.replaceChildren();
  if (!paused) {
    for (const [label, value] of [['Score', game.score], ['Orders', game.delivered + '/' + game.stage.orders.length], ['Decor', game.decor]]) {
      const stat = element('span', '', label);
      stat.prepend(element('b', '', String(value)));
      stats.append(stat);
    }
  }
  const main = byId('modal-main');
  main.textContent = paused ? 'Resume' : won ? (final ? 'Back to chapters' : 'Next chapter') : 'Try again';
  main.dataset.type = paused ? 'resume' : won ? (final ? 'title' : 'next_level') : 'restart';
  byId('modal-replay').hidden = !paused;
  main.focus({ preventScroll: true });
}

function sync() {
  const titleMode = game.phase === 'ready';
  root.dataset.phase = game.phase;
  byId('title').hidden = !titleMode;
  hud.hidden = journal.hidden = hotspots.hidden = titleMode;
  if (titleMode) {
    stage.value = String(game.index);
    byId('story').textContent = game.stage.story;
  } else {
    byId('chapter-number').textContent = 'Chapter ' + String(game.index + 1).padStart(2, '0');
    byId('chapter-title').textContent = game.stage.title;
    byId('order-count').textContent = game.delivered + '/' + game.stage.orders.length;
    byId('decor-count').textContent = game.stage.decor ? Math.min(game.decor, game.stage.decor) + '/' + game.stage.decor : '';
    for (const [id, { counter, slot }] of inventory) {
      counter.textContent = id === 'shell' ? game.coins : game.stock[id];
      slot.setAttribute('aria-label', counter.textContent + ' ' + (GOODS[id]?.name ?? 'Shells'));
      slot.title = GOODS[id]?.name ?? 'Shells';
    }
    for (const spot of spots) {
      const plot = game.plots[spot.index];
      spot.button.hidden = (plot && spot.index >= game.stage.plots) || (spot.type === 'deliver' && !game.order);
      const name = plot ? (plot.left === 0 ? 'Harvest ' : plot.left > 0 ? 'Growing ' : 'Plant ') + GOODS[plot.crop].name
        : ({ cook: 'Open kitchen', fish: game.fishLeft ? 'Boat is fishing' : 'Collect fresh catch', decorate: 'Open decorations', deliver: 'Open visitor order' })[spot.type];
      spot.button.setAttribute('aria-label', name);
    }
    for (const tab of tabs) {
      if (tab.dataset.tab === activeTab) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    updatePage();
    clock();
  }
  updateModal();
}

function setTab(tab) {
  activeTab = tab;
  sync();
}

function clock() {
  const seconds = Math.ceil(game.time);
  const countdown = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const time = byId('clock');
  if (time.textContent !== countdown) {
    time.textContent = countdown;
    time.setAttribute('aria-label', seconds + ' seconds until the last ferry');
  }
  byId('tide-fill').style.transform = 'scaleX(' + game.time / game.stage.time + ')';
  hud.toggleAttribute('data-urgent', seconds <= 15);
}

function processEvents() {
  for (const event of game.takeEvents()) {
    renderer.effect(event);
    audio.play(event.kind);
    byId('announcement').textContent = event.message;
    if (event.kind === 'win' && !profile.cleared.includes(game.index)) {
      profile.cleared.push(game.index);
      fillStageMenu();
      save();
    }
  }
}

function dispatch(type, args = {}) {
  const oldPhase = game.phase;
  const ok = game.act(type, args);
  if (ok && ['start', 'restart', 'next_level', 'title', 'select_level'].includes(type)) {
    activeTab = 'orders';
    renderer.resetEffects();
    if (game.phase === 'playing') audio.play('start');
  }
  processEvents();
  if (ok) sync();
  if ((oldPhase === 'ready') !== (game.phase === 'ready')) resize();
  if (ok && type === 'title') stage.focus({ preventScroll: true });
  if (ok && ['start', 'restart', 'next_level'].includes(type)) {
    spots[0].button.focus({ preventScroll: true });
  }
  return ok;
}

fillStageMenu();
updateSound();
byId('pause').append(glyph('pause', 48, PALETTE.cream));
for (const id of ['sunrise', 'modal-icon']) {
  const icon = byId(id);
  drawGlyph(icon.getContext('2d'), 'sunrise', 44, 36, 2, id === 'sunrise' ? PALETTE.ink : PALETTE.gold);
}
stage.addEventListener('change', () => dispatch('select_level', { index: Number(stage.value) }));
byId('play').addEventListener('click', () => {
  audio.unlock();
  dispatch('start');
});
sound.addEventListener('click', () => {
  audio.unlock();
  profile.muted = !profile.muted;
  audio.setMuted(profile.muted);
  updateSound();
  save();
});
byId('pause').addEventListener('click', () => dispatch('pause'));
byId('modal-main').addEventListener('click', event => {
  if (game.phase !== 'paused') audio.unlock();
  dispatch(event.currentTarget.dataset.type);
});
byId('modal-replay').addEventListener('click', () => dispatch('restart'));
byId('modal-menu').addEventListener('click', () => dispatch('title'));
byId('tabs').addEventListener('click', event => {
  const tab = event.target.closest('button[data-tab]');
  if (tab) setTab(tab.dataset.tab);
});
page.addEventListener('click', event => {
  const button = event.target.closest('button[data-type]');
  if (!button || game.phase !== 'playing') return;
  if (button.dataset.type === 'open_decor') setTab('decor');
  else dispatch(button.dataset.type, { recipe: button.dataset.recipe });
});
hotspots.addEventListener('click', event => {
  const spot = event.target.closest('button[data-type]');
  if (!spot || game.phase !== 'playing') return;
  const type = spot.dataset.type;
  if (type === 'cook') setTab('kitchen');
  else if (type === 'decorate') setTab('decor');
  else if (type === 'deliver') {
    setTab('orders');
    if (game.order && game.has(game.order.needs)) dispatch('deliver');
  } else dispatch(type, { index: Number(spot.dataset.index) });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' || event.code === 'KeyP' && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && event.target !== stage) {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      dispatch(game.phase === 'playing' ? 'pause' : 'resume');
    }
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const visible = [...modal.querySelectorAll('button:not([hidden])')];
    const boundary = event.shiftKey ? visible[0] : visible.at(-1);
    if (document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? visible.at(-1) : visible[0]).focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

sync();
resize();
new ResizeObserver(resize).observe(root);
let prev = 0;
function frame(now) {
  const dt = prev ? Math.min(Math.max((now - prev) / 1000, 0), .05) : 0;
  prev = now;
  if (game.phase === 'playing' && dt > 0) {
    const oldKitchen = game.kitchen;
    const oldFish = game.fishLeft;
    const oldPlots = game.plots.map(plot => plot.left);
    game.advance(dt);
    clock();
    if (game.phase !== 'playing' || oldKitchen !== game.kitchen || (oldFish > 0 && game.fishLeft === 0) ||
        oldPlots.some((left, index) => left > 0 && game.plots[index].left === 0)) sync();
    if (game.events.length) processEvents();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('grandma-bay-tycoon');
