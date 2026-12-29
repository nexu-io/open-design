import { bootstrapGameSdk } from './sdk.js';
import { ECONOMY, LEVELS, SHOPS, money } from './config.js';
import { BusinessGame, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer, drawShopIcon } from './renderer.js';

const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
const game = new BusinessGame();
const audio = createAudio();
const renderer = createRenderer(ui.scene, ui.effects);
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let cards = [];
let cardLevel = -1;
let shownPhase;
let hero = { x: 0, y: 0, width: 0, height: 0 };
let lastFrame;
let dialogAction = 'resume';
let previousFocus;

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.revenue,
      level: game.level + 1,
      tick: game.tick,
      cash: game.cash,
      shops: game.opened,
      managers: game.shops.filter(shop => shop.manager).length,
      incomePerSecond: game.rate,
      target: game.target,
      elapsed: game.elapsed,
      combo: game.combo,
    };
  },
  sendAction: act,
  runSelfTests,
};

function changeText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function measure() {
  const bounds = ui.cabinet.getBoundingClientRect();
  const art = ui.showcase.getBoundingClientRect();
  renderer.size(ui.cabinet.clientWidth, ui.cabinet.clientHeight);
  hero = { x: art.left - bounds.left, y: art.top - bounds.top, width: art.width, height: art.height };
}

function setChoice() {
  game.preview(Number(ui.district.value), ui.mode.value);
  changeText(ui.brief, game.mode === 'rush'
    ? 'Open every shop and reach ' + money(game.target) + ' in ' + game.district.rush + 's.'
    : 'Open every shop and reach ' + money(game.target) + ' in sales.');
  renderer.invalidate();
}

function newTrade(index, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'trade ' + className;
  const label = document.createElement('span');
  const caption = document.createElement('small');
  button.append(label, caption);
  button.addEventListener('click', () => {
    void audio.unlock().catch(() => {});
    act({ type: button.dataset.action, index });
  });
  return { button, label, caption };
}

function buildShops() {
  cards = game.shops.map((shop, index) => {
    const spec = SHOPS[shop.id];
    const card = document.createElement('article');
    card.className = 'shop';
    card.style.setProperty('--shop', spec.color);
    const art = document.createElement('canvas');
    art.className = 'shop-art';
    art.width = art.height = 116;
    art.setAttribute('aria-hidden', 'true');
    drawShopIcon(art, spec);
    const info = document.createElement('div');
    info.className = 'shop-info';
    const name = document.createElement('h4');
    name.textContent = spec.name;
    const meta = document.createElement('div');
    meta.className = 'shop-meta';
    const rank = document.createElement('span');
    const status = document.createElement('span');
    meta.append(rank, status);
    const bar = document.createElement('div');
    bar.className = 'shop-bar';
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('i');
    bar.append(fill);
    info.append(name, meta, bar);
    const actions = document.createElement('div');
    actions.className = 'shop-actions';
    const sale = newTrade(index, 'sale');
    const upgrade = newTrade(index, 'upgrade');
    const hire = newTrade(index, 'hire');
    actions.append(sale.button, upgrade.button, hire.button);
    card.append(art, info, actions);
    return { card, rank, status, fill, sale, upgrade, hire, spec };
  });
  ui.shops.replaceChildren(...cards.map(({ card }) => card));
  ui.shops.scrollTop = 0;
  cardLevel = game.level;
}

function trade(control, action, label, detail, enabled, name) {
  if (control.button.dataset.action !== action) control.button.dataset.action = action;
  if (control.button.disabled !== !enabled) control.button.disabled = !enabled;
  changeText(control.label, label);
  changeText(control.caption, detail);
  control.caption.hidden = !detail;
  const accessible = label + ' · ' + name + (detail ? ' · ' + detail : '');
  if (control.button.getAttribute('aria-label') !== accessible) control.button.setAttribute('aria-label', accessible);
}

function updateHUD() {
  changeText(ui['stage-number'], 'District ' + String(game.level + 1).padStart(2, '0') + ' / ' + LEVELS.length);
  changeText(ui['stage-name'], game.district.name);
  changeText(ui.cash, money(game.cash));
  changeText(ui.revenue, money(game.revenue) + ' / ' + money(game.target));
  ui.progress.value = Math.min(game.revenue / game.target, 1);
  ui.clock.hidden = game.mode !== 'rush';
  if (game.mode === 'rush') {
    const seconds = Math.max(0, Math.ceil(game.district.rush - game.elapsed));
    changeText(ui.clock, Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
    ui.clock.classList.toggle('urgent', seconds <= 12);
  }
  const opened = game.opened;
  changeText(ui['store-count'], opened + ' / ' + game.shops.length + ' open');
  changeText(ui.income, money(game.rate) + '/s');
  changeText(ui.hint, !opened ? 'Open a shop to start selling' : game.rate ? 'Managers collect for you' : 'Hire to automate sales');

  cards.forEach(({ card, rank, status, fill, sale, upgrade, hire, spec }, index) => {
    const shop = game.shops[index];
    const open = shop.rank > 0;
    const isReady = shop.bank > 0;
    const cost = game.opening(shop);
    card.classList.toggle('locked', !open);
    card.classList.toggle('open', open);
    card.classList.toggle('auto', shop.manager);
    card.classList.toggle('ready', isReady);
    changeText(rank, open ? 'Lv ' + shop.rank + ' · ' + money(game.sale(shop)) + ' / sale' : 'Closed');
    changeText(status, shop.manager ? 'Automated' : isReady ? 'Cash ready' : shop.running ? 'Selling' : '');
    fill.style.transform = 'scaleX(' + (isReady ? 1 : shop.progress) + ')';
    upgrade.button.hidden = hire.button.hidden = !open;
    if (!open) {
      trade(sale, 'open', 'Open shop', cost ? money(cost) : 'Free', game.cash >= cost, spec.name);
      return;
    }
    const atMax = shop.rank >= ECONOMY.maxRank;
    const upgradeCost = game.upgrade(shop);
    const hireCost = game.hiring(shop);
    trade(sale, isReady ? 'collect' : 'sell',
      isReady ? 'Collect' : shop.manager ? 'Selling' : shop.running ? 'Selling…' : 'Sell',
      isReady ? money(shop.bank) : '', isReady || !shop.running, spec.name);
    trade(upgrade, 'upgrade', atMax ? 'Max level' : 'Upgrade', atMax ? '' : money(upgradeCost), !atMax && game.cash >= upgradeCost, spec.name);
    trade(hire, 'hire', shop.manager ? 'Managed' : 'Hire manager', shop.manager ? '' : money(hireCost), !shop.manager && game.cash >= hireCost, spec.name);
    hire.button.classList.toggle('managed', shop.manager);
  });
}

function showPhase() {
  if (shownPhase === game.phase) return;
  const oldPhase = shownPhase;
  const title = game.phase === 'title';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const modal = paused || won || game.phase === 'gameover';
  const finalLevel = game.level + 1 === LEVELS.length;
  if (modal) previousFocus = document.activeElement;
  shownPhase = game.phase;
  ui.cabinet.dataset.phase = shownPhase;
  ui.title.hidden = !title;
  ui.dashboard.hidden = title;
  ui.dashboard.inert = modal;
  ui.scrim.hidden = !modal;
  if (title) {
    ui.district.value = String(game.level);
    ui.mode.value = game.mode;
    setChoice();
    if (oldPhase) ui.play.focus({ preventScroll: true });
  } else if (modal) {
    dialogAction = paused ? 'resume' : won ? (finalLevel ? 'title' : 'next_level') : 'restart';
    changeText(ui['dialog-kicker'], paused ? game.district.name : won ? 'District cleared' : 'Rush mode');
    changeText(ui['dialog-title'], paused ? 'On a break' : won ? (finalLevel ? 'An empire built' : 'Business is booming') : 'Closing time');
    changeText(ui['dialog-copy'], paused ? 'Sales resume when you return.' : won
      ? 'Every shop is open and you made ' + money(game.revenue) + ' in sales.'
      : 'You made ' + money(game.revenue) + ' of the ' + money(game.target) + ' sales goal.');
    changeText(ui.continue, paused ? 'Resume' : won ? (finalLevel ? 'Choose district' : 'Next district') : 'Try again');
    ui.restart.hidden = game.phase === 'gameover';
    ui.exit.hidden = won && finalLevel;
    if (!paused) audio.play(shownPhase);
    if (won) renderer.burst('victory', ui.cabinet.clientWidth / 2, ui.cabinet.clientHeight / 2 - 85);
    ui.continue.focus({ preventScroll: true });
  } else if (oldPhase === 'paused') {
    if (previousFocus && ui.dashboard.contains(previousFocus)) previousFocus.focus({ preventScroll: true });
    else ui.pause.focus({ preventScroll: true });
  } else if (oldPhase) {
    cards[0]?.sale.button.focus({ preventScroll: true });
  }
  measure();
}

function present() {
  if (game.phase !== 'title') {
    if (cardLevel !== game.level) buildShops();
    updateHUD();
  }
  for (const event of game.events.splice(0)) {
    audio.play(event.type, event.combo);
    if (event.type === 'collect' || event.type === 'deposit' || event.type === 'open' || event.type === 'hire' || event.type === 'upgrade') {
      const bounds = ui.cabinet.getBoundingClientRect();
      const tradeButton = cards[event.index].sale.button.getBoundingClientRect();
      const shops = ui.shops.getBoundingClientRect();
      if (tradeButton.top < shops.top || tradeButton.bottom > shops.bottom) continue;
      renderer.burst(event.type, tradeButton.left - bounds.left + tradeButton.width / 2, tradeButton.top - bounds.top,
        event.amount, event.combo);
    }
  }
  showPhase();
}

function act(action) {
  const previous = game.phase;
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.dispatch(action)) return false;
  if (previous !== game.phase) lastFrame = undefined;
  if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'title') renderer.clear();
  present();
  return true;
}

function fromButton(action) {
  const unlocked = audio.unlock().catch(() => {});
  if (act(action) && ['start', 'restart', 'next_level'].includes(action)) {
    void unlocked.then(() => audio.play('start'));
  }
}

ui.district.replaceChildren(...LEVELS.map((level, index) =>
  new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, String(index))));
ui.district.addEventListener('change', setChoice);
ui.mode.addEventListener('change', setChoice);
ui.play.addEventListener('click', () => fromButton('start'));
ui.pause.addEventListener('click', () => act('pause'));
ui.restart.addEventListener('click', () => fromButton('restart'));
ui.exit.addEventListener('click', () => act('title'));
ui.continue.addEventListener('click', () => fromButton(dialogAction));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  void audio.unlock().catch(() => {});
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  ui.sound.title = muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.firstElementChild.textContent = muted ? '×' : '♪';
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') act('pause');
    else if (game.phase === 'paused') act('resume');
  }
  if (event.key !== 'Tab' || ui.scrim.hidden) return;
  const buttons = [...ui.scrim.querySelectorAll('button')].filter(button => !button.hidden);
  if (event.shiftKey && document.activeElement === buttons[0]) {
    event.preventDefault();
    buttons.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
    event.preventDefault();
    buttons[0].focus();
  }
});
document.addEventListener('visibilitychange', () => { lastFrame = undefined; });
new ResizeObserver(measure).observe(ui.cabinet);

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(ECONOMY.maxStep, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase === 'playing') {
    game.step(dt);
    present();
  }
  renderer.render(dt, game.phase === 'title', hero, game.district.palette);
  requestAnimationFrame(frame);
}

present();
requestAnimationFrame(frame);
bootstrapGameSdk('idle-big-boss');
