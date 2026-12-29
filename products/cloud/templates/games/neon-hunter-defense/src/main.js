import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES, STORAGE_SLOT, TREE, TUNING } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const canvas = $('arena');
const shell = $('game');
const compact = matchMedia('(max-aspect-ratio: 4/3)');
const format = new Intl.NumberFormat('en');
const sectorNumber = n => String(n + 1).padStart(2, '0');
let renderer, audio, menu = null, pointer = null, keyboardFire = false, panelSignature = '', returnFocus;
let walletDirty = false;

function load() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); }
  catch { return null; }
}

function save(profile) {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(profile));
    walletDirty = false;
  } catch {
    walletDirty = true;
  }
}

const game = createGame(load(), save, (type, item) => {
  renderer?.event(type, item);
  audio?.event(type, item);
});

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

renderer = createRenderer(canvas);
audio = createAudio();

function sendAction(action, payload = {}) {
  const data = typeof action === 'string' ? { ...payload, type: action } : action ?? {};
  const type = data.type ?? data.action;
  const x = data.x ?? FIELD.x + Math.cos(game.heading) * 200;
  const z = data.z ?? data.y ?? FIELD.y + Math.sin(game.heading) * 200;
  let accepted = false;
  switch (type) {
    case 'start':
    case 'restart':
      if (type === 'start' && !['title', 'victory', 'gameover'].includes(game.phase)) return false;
      if (game.phase === 'title' && data.level != null && !game.select(data.level - 1)) return false;
      renderer?.clear();
      cancelInput();
      menu = null;
      accepted = game.start();
      break;
    case 'pause':
      accepted = game.pause();
      if (accepted) cancelInput();
      break;
    case 'resume':
      accepted = game.resume();
      break;
    case 'next_level':
      accepted = game.next();
      if (accepted) renderer?.clear();
      break;
    case 'select_level':
      accepted = game.select(data.level - 1);
      if (accepted) menu = null;
      break;
    case 'aim':
      return game.aim(x, z);
    case 'shoot':
    case 'fire':
    case 'tap':
      return game.shoot(x, z);
    case 'hold':
    case 'swipe':
      return game.hold(x, z);
    case 'release':
      cancelInput();
      return true;
    case 'choose_upgrade':
      accepted = game.choose(data.id);
      break;
    case 'buy_upgrade':
      accepted = game.buy(data.id);
      break;
    case 'title':
      cancelInput();
      renderer?.clear();
      menu = null;
      accepted = game.title();
      break;
    default:
      return false;
  }
  if (accepted) refresh();
  return accepted;
}

function cancelInput() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  keyboardFire = false;
  game.stopFire();
}

function gameplayPoint(event) {
  const box = canvas.getBoundingClientRect();
  return [(event.clientX - box.left) * FIELD.width / box.width, (event.clientY - box.top) * FIELD.height / box.height];
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  game.hold(...gameplayPoint(event));
});

canvas.addEventListener('pointermove', event => {
  if (pointer === event.pointerId || (pointer === null && event.pointerType === 'mouse')) game.aim(...gameplayPoint(event));
});

canvas.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  game.aim(...gameplayPoint(event));
  pointer = null;
  game.firing = keyboardFire;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer === event.pointerId) cancelInput();
  });
}

const aimKeys = { ArrowRight: 0, ArrowDown: Math.PI / 2, ArrowLeft: Math.PI, ArrowUp: -Math.PI / 2 };
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    if (menu) closeMenu();
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused' && !game.draft) sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || event.altKey || event.ctrlKey || event.metaKey) return;
  if (Object.hasOwn(aimKeys, event.key)) {
    const angle = aimKeys[event.key];
    event.preventDefault();
    game.aim(FIELD.x + Math.cos(angle) * 200, FIELD.y + Math.sin(angle) * 200);
  }
  if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    keyboardFire = true;
    sendAction('hold');
  }
});
window.addEventListener('keyup', event => {
  if (event.code !== 'Space' || !keyboardFire) return;
  keyboardFire = false;
  game.firing = pointer !== null;
});
window.addEventListener('blur', cancelInput);
document.addEventListener('visibilitychange', () => {
  previous = 0;
  if (document.hidden) sendAction('pause');
});

const text = (id, value) => {
  const element = $(id);
  if (element.textContent !== String(value)) element.textContent = value;
};

function button(label, style, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = style;
  element.textContent = label;
  element.addEventListener('click', () => {
    audio.unlock();
    action();
  });
  return element;
}

function tile(name, detail, action, disabled = false) {
  const element = button('', 'tile', action);
  const heading = document.createElement('span');
  const note = document.createElement('small');
  heading.textContent = name;
  note.textContent = detail;
  element.append(heading, note);
  element.disabled = disabled;
  $('panel-items').append(element);
  return element;
}

function panelAction(label, isPrimary, type) {
  $('panel-actions').append(button(label, isPrimary ? 'primary' : 'secondary', () => sendAction(type)));
}

function openMenu(view) {
  audio.unlock();
  menu = view;
  refresh();
}
function closeMenu() {
  menu = null;
  refresh();
}

$('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
$('sectors').addEventListener('click', () => openMenu('sectors'));
$('talents').addEventListener('click', () => openMenu('talents'));
$('close').addEventListener('click', closeMenu);
$('pause').addEventListener('click', () => sendAction('pause'));
$('sound').addEventListener('click', () => {
  const muted = audio.toggle();
  $('sound').setAttribute('aria-pressed', String(muted));
  text('sound', muted ? 'Unmute' : 'Mute');
});

$('overlay').addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  const buttons = Array.from($('overlay').querySelectorAll('button:not([disabled]):not([hidden])'));
  const index = buttons.indexOf(document.activeElement);
  if (index < 0 || (event.shiftKey ? index === 0 : index === buttons.length - 1)) {
    event.preventDefault();
    buttons[event.shiftKey ? buttons.length - 1 : 0]?.focus();
  }
});

function showPanel(kind) {
  const overlay = $('overlay');
  const signature = kind ? [kind, game.selected, game.wave, game.profile.shards, game.score].join('/') : '';
  if (signature === panelSignature) return;
  panelSignature = signature;
  const wasHidden = overlay.hidden;
  if (kind && wasHidden) returnFocus = document.activeElement;
  const layer = [$('title-screen'), $('hud'), canvas, document.querySelector('.footer')];
  overlay.hidden = !kind;
  for (const node of layer) node.inert = Boolean(kind);
  if (!kind) {
    if (returnFocus && !returnFocus.closest('[hidden]')) returnFocus.focus();
    returnFocus = null;
    return;
  }
  $('close').hidden = !menu;
  $('panel-items').replaceChildren();
  $('panel-items').dataset.layout = kind;
  $('panel-actions').replaceChildren();

  const currentStage = STAGES[game.selected];
  const reports = {
    sectors: ['Campaign', 'Choose a sector', 'Clear each sector to unlock the next.'],
    talents: [game.profile.shards + ' shards available', 'Talent tree',
      walletDirty ? 'Upgrades apply this session. Browser storage is unavailable.' : 'Spend shards earned in any run on permanent upgrades.'],
    draft: ['Wave ' + (game.wave + 1) + ' cleared', 'Choose a field upgrade', 'Your choice lasts until the end of this run.'],
    paused: ['Sector ' + sectorNumber(game.selected), 'Defense paused', 'The Galactic Core is standing by.'],
    victory: [currentStage.name, game.selected === STAGES.length - 1 ? 'Campaign cleared' : 'Sector secured', 'The Galactic Core survived all three waves.'],
    gameover: [currentStage.name, 'Core lost', 'Spend your earned shards in the talent tree or try the sector again.'],
  };
  const [kicker, title, description] = reports[kind];
  text('panel-kicker', kicker);
  text('panel-title', title);
  text('panel-copy', description);

  if (kind === 'sectors') {
    STAGES.forEach((stage, index) => {
      const locked = index > game.profile.unlocked;
      const active = game.selected === index;
      const card = tile(sectorNumber(index) + ' · ' + stage.name, locked ? 'Locked' : active ? 'Selected' : 'Available',
        () => sendAction('select_level', { level: index + 1 }), locked);
      if (active) card.setAttribute('aria-current', 'true');
    });
  } else if (kind === 'talents') {
    for (const node of TREE) {
      const rank = game.profile.ranks[node.id];
      const cost = node.cost * (rank + 1);
      const locked = node.requires && !game.profile.ranks[node.requires];
      const price = rank === node.cap ? 'Max rank' : locked ? 'Requires ' + TREE.find(item => item.id === node.requires).name :
        cost + ' shards' + (cost > game.profile.shards ? ' needed' : ' to upgrade');
      tile(node.name + '  ' + rank + '/' + node.cap, node.description + ' · ' + price,
        () => sendAction('buy_upgrade', { id: node.id }), Boolean(rank === node.cap || locked || cost > game.profile.shards));
    }
  } else if (kind === 'draft') {
    for (const mod of game.draft) {
      const card = tile(mod.name, mod.description, () => sendAction('choose_upgrade', { id: mod.id }));
      card.dataset.mod = mod.id;
      card.style.setProperty('--mod', mod.color);
    }
  } else if (kind === 'paused') {
    panelAction('Resume', true, 'resume');
    panelAction('Restart', false, 'restart');
    panelAction('Main menu', false, 'title');
  } else {
    const summary = document.createElement('p');
    summary.className = 'caption';
    summary.textContent = format.format(game.score) + ' score  /  +' + game.earned + ' shards  /  best ' + format.format(game.profile.best);
    $('panel-items').append(summary);
    const canAdvance = kind === 'victory' && game.selected < STAGES.length - 1;
    if (canAdvance) panelAction('Next sector', true, 'next_level');
    panelAction('Replay sector', !canAdvance, 'restart');
    panelAction('Main menu', false, 'title');
  }
  $('panel-title').focus({ preventScroll: true });
}

function refresh() {
  const stage = STAGES[game.selected];
  const atTitle = game.phase === 'title';
  shell.dataset.view = game.phase;
  $('title-screen').hidden = !atTitle;
  $('hud').hidden = atTitle;
  $('pause').hidden = game.phase !== 'playing';
  if (atTitle) {
    text('sector-id', 'SECTOR ' + sectorNumber(game.selected));
    text('sector-name', stage.name);
    text('sector-count', sectorNumber(game.selected) + ' / ' + STAGES.length);
    text('wallet', game.profile.shards + (game.profile.shards === 1 ? ' shard' : ' shards'));
  } else {
    text('hud-sector', sectorNumber(game.selected));
    text('hud-stage', stage.name);
    text('hp-text', game.hp + ' / ' + game.maxHp);
    text('hud-wave', (game.wave + 1) + ' / ' + stage.waves.length);
    text('hud-score', format.format(game.score));
    const hp = $('hp');
    if (hp.childElementCount !== game.maxHp) {
      hp.replaceChildren(...Array.from({ length: game.maxHp }, () => document.createElement('i')));
      hp.setAttribute('aria-valuemax', String(game.maxHp));
    }
    hp.setAttribute('aria-valuenow', String(game.hp));
    hp.classList.toggle('danger', game.hp <= 3);
    for (let i = 0; i < hp.children.length; i += 1) hp.children[i].classList.toggle('full', i < game.hp);
    Array.from($('wave-marks').children).forEach((mark, index) => mark.classList.toggle('on', index <= game.wave));
  }
  text('hint', game.combo > 1 && game.phase === 'playing' ? 'Combo ×' + game.combo : 'Tap or drag to aim & fire');
  showPanel(menu ?? (game.draft ? 'draft' : ['paused', 'victory', 'gameover'].includes(game.phase) ? game.phase : null));
}

new ResizeObserver(renderer.resize).observe(canvas);
let previous = 0;
let status = '';
function frame(now) {
  const dt = previous ? Math.min((now - previous) / 1000, TUNING.maxFrame) : 0;
  previous = now;
  game.step(dt);
  const stats = game.getStats();
  const signature = [game.phase, stats.score, stats.wave, stats.integrity, stats.combo, stats.level].join('/');
  if (signature !== status) {
    status = signature;
    if (game.phase !== 'playing') cancelInput();
    refresh();
  }
  renderer.draw(game, dt, compact.matches);
  requestAnimationFrame(frame);
}

refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('neon-hunter-defense');
