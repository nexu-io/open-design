import { bootstrapGameSdk } from './sdk.js';
import { BUILDINGS, NIGHTS, clamp, price } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer, drawSymbol } from './renderer.js';
import { DormAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('game');
const cabinet = canvas.parentElement;
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new DormAudio();
const buttons = {};
const keys = new Map();
let lastStatus;
let keyboardTile = null;
let drag = null;
let noticeTimer;

function text(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

function toggle(id, visible) { byId(id).hidden = !visible; }

function showNotice(message) {
  clearTimeout(noticeTimer);
  text('notice', message);
  toggle('notice', true);
  noticeTimer = setTimeout(() => toggle('notice', false), 1550);
}

function resetUI() {
  keyboardTile = null;
  drag = null;
  clearTimeout(noticeTimer);
  toggle('notice', false);
}

function renderHUD() {
  const { status, level } = game;
  const title = status === 'title';
  const playing = status === 'playing';
  const dialog = !title && !playing;
  const night = NIGHTS[level];
  if (status !== lastStatus) {
    const previousStatus = lastStatus;
    lastStatus = status;
    toggle('title', title);
    toggle('pause', playing);
    toggle('hud', !title);
    toggle('controls', !title);
    toggle('dialog', dialog);
    byId('controls').inert = dialog;
    cabinet.querySelector('.utility').inert = dialog;
    if (dialog) {
      const paused = status === 'paused';
      const victory = status === 'victory';
      const final = level === NIGHTS.length - 1;
      text('result-kicker', `NIGHT ${level + 1} / ${night.name.toUpperCase()}`);
      text('result', paused ? 'On hold' : victory ? (final ? 'Night shift complete' : 'Night survived') : game.result);
      text('result-detail', paused ? 'The dorm is quiet for now.' : victory
        ? `${game.result} · ${game.stats().score} points`
        : `Your shift ended with ${game.stats().score} points.`);
      text('continue', paused ? 'RESUME' : victory ? (final ? 'NIGHT SELECT' : 'NEXT NIGHT') : 'TRY AGAIN');
      toggle('retry', paused || victory);
      toggle('return', !victory || !final);
      byId('continue').focus();
    } else if (playing) canvas.focus({ preventScroll: true });
    else if (previousStatus) byId('play').focus({ preventScroll: true });
  }
  if (title) {
    text('night-name', night.name);
    for (const [index, button] of keys) button.setAttribute('aria-pressed', String(index === level));
    return;
  }
  const stats = game.stats();
  const search = game.phase === 'search';
  const room = game.room;
  text('phase', search ? 'EXPLORE' : 'DAWN IN');
  text('timer', `${Math.floor(stats.time / 60)}:${String(stats.time % 60).padStart(2, '0')}`);
  text('coins', String(stats.coins));
  text('door-health', room ? `${stats.doorHp}/${room.maxHp}` : '—');
  byId('ghost-health').max = game.ghost.maxHp;
  byId('ghost-health').value = stats.ghostHp;

  for (const [type, button] of Object.entries(buttons)) {
    button.disabled = !room;
    button.setAttribute('aria-pressed', String(type === 'door' ? game.selected?.tile === -1 : game.preferred === type && game.selected?.tile !== -1));
  }
  if (!room) {
    text('instruction', search ? 'Find a vacant bed' : 'Get out of the hallway');
    text('description', 'Drag your student or tap a vacant bed.');
    toggle('upgrade', false);
    return;
  }
  if (!game.selected) {
    const type = game.preferred;
    text('instruction', `${BUILDINGS[type].name} · ${price(type)} coins`);
    text('description', `Tap a floor tile to build · +${stats.income} coins/sec`);
    toggle('upgrade', false);
    return;
  }
  const { tile, type } = game.selected;
  const levelAtTile = game.itemAt(tile).level;
  const item = BUILDINGS[type];
  text('instruction', `${item.name}${levelAtTile ? ` · Lv ${levelAtTile}` : ''}`);
  text('description', item.detail);
  const atMax = levelAtTile >= item.max;
  const cost = price(type, levelAtTile);
  const upgrade = byId('upgrade');
  toggle('upgrade', true);
  upgrade.disabled = atMax || game.coins < cost;
  text('upgrade', atMax ? 'Max level' : `${levelAtTile ? 'Upgrade' : 'Build'} · ${cost}`);
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const type = data.type ?? data.action;
  let accepted = true;
  switch (type) {
    case 'start':
    case 'restart':
      resetUI();
      audio.unlock();
      game.start(Number.isInteger(data.level) ? clamp(data.level - 1, 0, NIGHTS.length - 1) : game.level);
      break;
    case 'next_level':
      if (game.status !== 'victory' || game.level + 1 >= NIGHTS.length) return false;
      return sendAction({ type: 'start', level: game.level + 2 });
    case 'title':
      resetUI();
      game.status = 'title';
      break;
    case 'select_level':
      if (game.status !== 'title' || !Number.isInteger(data.level) || data.level < 1 || data.level > NIGHTS.length) return false;
      game.level = data.level - 1;
      break;
    case 'pause':
      if (game.status !== 'playing') return false;
      resetUI();
      game.pause();
      break;
    case 'resume':
      if (game.status !== 'paused') return false;
      audio.unlock();
      game.resume();
      break;
    case 'mute':
      audio.setMuted(typeof data.muted === 'boolean' ? data.muted : !audio.muted);
      if (!audio.muted) audio.unlock();
      byId('mute').setAttribute('aria-pressed', String(audio.muted));
      text('mute', audio.muted ? 'Muted' : 'Sound on');
      break;
    case 'move':
    case 'drag': accepted = game.moveTo(data.x, data.y); break;
    case 'enter_room': accepted = Number.isInteger(data.room) && game.enterRoom(data.room - 1); break;
    case 'tap': accepted = game.interact(data.x, data.y); break;
    case 'select': accepted = game.select(data.building); break;
    case 'build':
    case 'upgrade': accepted = game.construct(data.tile ?? game.selected?.tile, data.building); break;
    default: return false;
  }
  renderHUD();
  return !!accepted;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.status),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
};

for (const [index, night] of NIGHTS.entries()) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = String(index + 1).padStart(2, '0');
  button.setAttribute('aria-label', `Night ${index + 1}, ${night.name}`);
  button.addEventListener('click', () => sendAction({ type: 'select_level', level: index + 1 }));
  byId('nights').append(button);
  keys.set(index, button);
}

for (const [type, data] of Object.entries(BUILDINGS)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', data.name);
  const icon = document.createElement('canvas');
  icon.width = icon.height = 42;
  icon.setAttribute('aria-hidden', 'true');
  drawSymbol(icon.getContext('2d'), type, 21, 21, 36, data.color);
  button.append(icon, data.label);
  button.addEventListener('click', () => {
    keyboardTile = null;
    sendAction({ type: 'select', building: type });
  });
  byId('shop').append(button);
  buttons[type] = button;
}

byId('play').onclick = () => sendAction('start');
byId('pause').onclick = () => sendAction('pause');
byId('mute').onclick = () => sendAction('mute');
byId('retry').onclick = () => sendAction('restart');
byId('return').onclick = () => sendAction('title');
byId('upgrade').onclick = () => sendAction('upgrade');
byId('continue').onclick = () => {
  if (game.status === 'paused') sendAction('resume');
  else if (game.status === 'victory') sendAction(game.level + 1 < NIGHTS.length ? 'next_level' : 'title');
  else sendAction('restart');
};

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.status !== 'playing') return;
  audio.unlock();
  keyboardTile = null;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId || game.room) return;
  if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) drag.moved = true;
  if (!drag.moved) return;
  const point = renderer.point(event.clientX, event.clientY);
  game.moveTo(point.x, point.y);
});
canvas.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  if (!drag.moved) {
    const point = renderer.point(event.clientX, event.clientY);
    sendAction({ type: 'tap', ...point });
  }
  drag = null;
});
canvas.addEventListener('lostpointercapture', () => { drag = null; });

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (game.status === 'playing' || game.status === 'paused') {
      event.preventDefault();
      sendAction(game.status === 'paused' ? 'resume' : 'pause');
    }
    return;
  }
  if (game.status !== 'playing' || event.altKey || event.ctrlKey || event.metaKey) return;
  if (!game.room && /^[1-6]$/.test(event.key)) {
    event.preventDefault();
    sendAction({ type: 'enter_room', room: Number(event.key) });
  } else if (game.room && event.key.startsWith('Arrow')) {
    event.preventDefault();
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[event.key];
    keyboardTile = (keyboardTile ?? 0) + step;
    keyboardTile = (keyboardTile + game.room.tiles.length) % game.room.tiles.length;
    canvas.focus({ preventScroll: true });
  } else if (game.room && event.key === 'Enter' && document.activeElement === canvas && keyboardTile !== null) {
    event.preventDefault();
    sendAction({ type: 'build', tile: keyboardTile });
  }
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
renderHUD();
let previous = performance.now();
let visualTime = 0;
function animate(now) {
  const dt = clamp((now - previous) / 1000, 0, 0.05);
  previous = now;
  game.update(dt);
  for (const event of game.drain()) {
    renderer.event(event);
    audio.play(event);
    if (event.type === 'denied') showNotice(event.message);
  }
  if (game.status === 'playing' && game.phase === 'siege') audio.pulse(game.ghost.target === game.player.room && !!game.room);
  if (game.status !== 'paused') visualTime += renderer.reduced.matches ? dt * 0.25 : dt;
  renderHUD();
  renderer.frame(game, visualTime, dt, keyboardTile);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
bootstrapGameSdk('haunted-dorm-clash');
