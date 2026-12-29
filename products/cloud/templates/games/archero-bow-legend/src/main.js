import { bootstrapGameSdk } from './sdk.js';
import { WIDTH, HEIGHT, CHAPTERS, MODES, ROOMS, SKILLS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TempleAudio } from './audio.js';

const $ = id => document.getElementById(id);
const canvas = $('arena');
const game = new Game();
const audio = new TempleAudio();


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.state),
  state: () => game.state,
  getStats: () => ({ ...(game.getStats()), tick: ++__omTick }),
  sendAction: dispatch,
  start: () => dispatch('start'),
  restart: () => dispatch('restart'),
  runSelfTests,
};

const renderer = new Renderer(canvas);
const arrows = new Map([
  ['arrowleft', [-1, 0]], ['a', [-1, 0]], ['arrowright', [1, 0]], ['d', [1, 0]],
  ['arrowup', [0, -1]], ['w', [0, -1]], ['arrowdown', [0, 1]], ['s', [0, 1]],
]);
const keys = new Set();
const number = new Intl.NumberFormat('en-US');
let pad = null;
let lastDialog = '';
let announcementTime = 0;
let skillsShown = '';
let lastTimestamp = 0;

const paths = {
  sound: 'M3 9h4l5-4v14l-5-4H3z M15.5 8.5a5 5 0 0 1 0 7 M18 5.5a9 9 0 0 1 0 13',
  muted: 'M3 9h4l5-4v14l-5-4H3z M16 9l5 6m0-6-5 6',
  pause: 'M8 5v14M16 5v14',
  multishot: 'M3 8h17m-3-3 3 3-3 3M3 16h17m-3-3 3 3-3 3',
  diagonal: 'M4 12h7m0 0 8-8m-5 0h5v5m-8 3 8 8m-5 0h5v-5',
  ricochet: 'm3 17 6-9 5 7 6-9m-5 1 5-1 1 5',
  piercing: 'M3 12h17m-4-4 4 4-4 4M9 5v14',
  blaze: 'M12 21c-4 0-7-2.5-7-6 0-3.5 2.5-5 4-7 .5 1 .5 2 1 2.5C13 8 13 5 12 2c5 3 7 8 7 12 0 4-2.8 7-7 7Z',
  haste: 'M13 2 4 14h7l-1 8 10-12h-7z',
  win: 'm3 7 5 4 4-7 4 7 5-4-2 12H5z M7 22h10',
  defeat: 'm4 5 16 14m0-14L4 19M4 5v6m0-6h6m10 0h-6m6 0v6',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

$('crest').innerHTML = `<svg viewBox="0 0 96 96" fill="none" aria-hidden="true">
  <path d="M48 3 92 48 48 93 4 48Z" fill="#202a1e" fill-opacity=".72" stroke="currentColor" stroke-opacity=".65"/>
  <circle cx="48" cy="48" r="32" fill="#3a3b27" fill-opacity=".54" stroke="currentColor" stroke-width="1.1"/>
  <path d="M48 10 86 48 48 86 10 48Z" stroke="currentColor" stroke-opacity=".4"/>
  <path d="M35 26c24 1 32 21 30 34M32 28l31 34M31 66 66 31m-9 1 9-1-1 9" stroke="#ffe7a4" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="m34 61-7 1-3 9 9-3 2-7M48 7l4 4-4 4-4-4Zm37 37 4 4-4 4-4-4ZM11 44l4 4-4 4-4-4Zm37 37 4 4-4 4-4-4Z" fill="currentColor"/>
</svg>`;
$('pause').innerHTML = icon('pause');
function updateSound() {
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  $('sound').innerHTML = icon(audio.muted ? 'muted' : 'sound');
  $('sound').ariaLabel = label;
  $('sound').title = label;
  $('sound').setAttribute('aria-pressed', String(audio.muted));
}
updateSound();

function button(label, action, cssClass) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  if (action) element.dataset.action = action;
  if (cssClass) element.className = cssClass;
  return element;
}

for (const chapter of CHAPTERS) {
  const control = button(chapter.label);
  control.dataset.room = chapter.room;
  $('chapters').append(control);
}
for (const [key, mode] of Object.entries(MODES)) {
  const control = button(mode.label);
  control.dataset.mode = key;
  $('modes').append(control);
}

function announceRoom() {
  $('announcement').textContent = ROOMS[game.level - 1].name;
  $('announcement').hidden = false;
  announcementTime = 1.55;
}

function releaseInputs() {
  if (pad && canvas.hasPointerCapture(pad.id)) canvas.releasePointerCapture(pad.id);
  pad = null;
  keys.clear();
  game.action('stop');
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const changed = game.action(action);
  if (!changed) return false;
  if (['start', 'restart', 'next_level', 'title', 'pause', 'resume'].includes(type)) releaseInputs();
  if (['start', 'restart', 'next_level'].includes(type)) announceRoom();
  if (type === 'title') {
    $('announcement').hidden = true;
    renderer.clearEffects();
  }
  syncUI();
  if (type === 'skill') audio.play('skill');
  if (['start', 'restart', 'next_level', 'resume'].includes(type)) canvas.focus({ preventScroll: true });
  if (type === 'title') document.querySelector('.play').focus({ preventScroll: true });
  return true;
}

function showDialog(key) {
  const data = {
    paused: ['pause', 'EXPEDITION ON HOLD', 'Paused', 'Take a breath before returning to the temple.', [['Resume', 'resume'], ['Restart run', 'restart'], ['Title screen', 'title']]],
    clear: ['win', `ROOM ${game.level} CLEARED`, 'Choose a Blessing', 'Carry one upgrade into the next room.', [['Enter next room', 'next_level']]],
    victory: ['win', 'TEMPLE CONQUERED', 'The Sun Is Yours', `${number.format(game.score)} score · ${game.kills} foes defeated`, [['Play again', 'restart'], ['Title screen', 'title']]],
    gameover: ['defeat', 'EXPEDITION ENDED', 'The Bow Falls', `Room ${game.level} · ${number.format(game.score)} score`, [['Try again', 'restart'], ['Title screen', 'title']]],
  }[key];
  if (!data) return;
  const [mark, kicker, title, copy, actions] = data;
  $('dialog-mark').innerHTML = icon(mark);
  $('dialog-kicker').textContent = kicker;
  $('dialog-title').textContent = title;
  $('dialog-copy').textContent = copy;
  $('choices').hidden = key !== 'clear';
  $('choices').replaceChildren();
  if (key === 'clear') {
    for (const id of game.draft) {
      const skill = SKILLS[id];
      const control = button('', '', 'choice');
      const rank = (game.skills[id] ?? 0) + 1;
      control.dataset.skill = id;
      control.innerHTML = `<span>${icon(skill.glyph)}</span><span><strong>${skill.name} · Rank ${rank}</strong><small>${skill.description}</small></span>`;
      $('choices').append(control);
    }
  }
  $('dialog-actions').replaceChildren(...actions.map(([label, action], index) => button(label, action, index ? 'secondary' : 'primary')));
  $('dialog-title').focus({ preventScroll: true });
}

function syncUI() {
  const state = game.state;
  const onTitle = state === 'title';
  $('title-screen').hidden = !onTitle;
  $('pause').hidden = state !== 'playing';
  $('hud').hidden = onTitle;
  $('hint').hidden = state !== 'playing' || game.level !== 1 || game.roomTime > 9 || !!pad;
  if (onTitle) {
    for (const control of $('chapters').children) control.setAttribute('aria-pressed', String(Number(control.dataset.room) === game.startRoom));
    for (const control of $('modes').children) control.setAttribute('aria-pressed', String(control.dataset.mode === game.mode));
  }
  const dialogKey = state === 'paused' && game.cleared ? 'clear' : state;
  const dialogOpen = !onTitle && state !== 'playing';
  $('dialog').hidden = !dialogOpen;
  if (dialogOpen && dialogKey !== lastDialog) {
    releaseInputs();
    $('announcement').hidden = true;
    showDialog(dialogKey);
  }
  if (dialogKey === 'clear') {
    for (const control of $('choices').children) control.setAttribute('aria-pressed', String(control.dataset.skill === game.selectedSkill));
    $('dialog-actions').firstElementChild.disabled = !game.selectedSkill;
  }
  lastDialog = dialogKey;
}

function syncHud() {
  if (game.state === 'title') return;
  const stats = game.getStats();
  const setText = (id, value) => {
    const node = $(id);
    if (node.textContent !== value) node.textContent = value;
  };
  const room = ROOMS[stats.level - 1];
  setText('room-number', `ROOM ${String(stats.level).padStart(2, '0')} / ${ROOMS.length}`);
  setText('room-name', room.name);
  setText('hp-text', `${stats.hp} / ${stats.maxHp}`);
  setText('score', number.format(stats.score));
  if ($('hp-meter').getAttribute('aria-valuenow') !== String(stats.hp)) $('hp-meter').setAttribute('aria-valuenow', String(stats.hp));
  $('hp-fill').style.transform = `scaleX(${stats.hp / stats.maxHp})`;
  const boss = game.enemies.find(foe => foe.type === 'boss');
  $('boss').hidden = !boss;
  if (boss) {
    setText('boss-name', room.boss);
    $('boss-fill').style.transform = `scaleX(${boss.hp / boss.maxHp})`;
  }
  const signature = JSON.stringify(game.skills);
  if (signature !== skillsShown) {
    skillsShown = signature;
    const kit = $('kit');
    kit.replaceChildren();
    for (const [skill, rank] of Object.entries(game.skills)) {
      const token = document.createElement('span');
      token.title = `${SKILLS[skill].name}, rank ${rank}`;
      token.setAttribute('aria-label', token.title);
      token.innerHTML = `${icon(SKILLS[skill].glyph)}${rank}`;
      kit.append(token);
    }
    kit.hidden = !kit.children.length;
  }
}

$('stage').addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  if (target.id === 'sound') {
    audio.toggle();
    updateSound();
    return;
  }
  audio.unlock();
  if (target.id === 'pause') dispatch('pause');
  if (target.dataset.action) dispatch(target.dataset.action);
  if (target.dataset.room) dispatch({ type: 'stage', room: Number(target.dataset.room) });
  if (target.dataset.mode) dispatch({ type: 'mode', mode: target.dataset.mode });
  if (target.dataset.skill) dispatch({ type: 'skill', skill: target.dataset.skill });
});

function arenaPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * WIDTH / rect.width, y: (event.clientY - rect.top) * HEIGHT / rect.height };
}

function updateKeyboard() {
  if (pad) return;
  let x = 0;
  let y = 0;
  for (const key of keys) {
    const vector = arrows.get(key);
    x += vector[0];
    y += vector[1];
  }
  game.action({ type: 'move', x: Math.sign(x), y: Math.sign(y) });
}

canvas.addEventListener('pointerdown', event => {
  if (game.state !== 'playing' || pad || event.button !== 0) return;
  audio.unlock();
  event.preventDefault();
  game.action('stop');
  pad = { ...arenaPoint(event), dx: 0, dy: 0, id: event.pointerId };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pad?.id) return;
  const point = arenaPoint(event);
  const x = point.x - pad.x;
  const y = point.y - pad.y;
  const scale = Math.max(29, Math.hypot(x, y));
  pad.dx = x / scale;
  pad.dy = y / scale;
  game.action({ type: 'move', x: pad.dx, y: pad.dy });
});
function releasePointer(event) {
  if (event.pointerId !== pad?.id) return;
  pad = null;
  game.action('release');
  updateKeyboard();
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, releasePointer);

window.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if ((key === 'escape' || key === 'p') && !event.repeat) {
    if (game.state === 'playing' || (game.state === 'paused' && !game.cleared)) {
      event.preventDefault();
      dispatch(game.state === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (!arrows.has(key) || game.state !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  keys.add(key);
  updateKeyboard();
});
window.addEventListener('keyup', event => {
  if (!keys.delete(event.key.toLowerCase())) return;
  updateKeyboard();
});
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') dispatch('pause');
  lastTimestamp = 0;
});
new ResizeObserver(() => renderer.resize()).observe($('stage'));
window.addEventListener('resize', () => renderer.resize());

function frame(timestamp) {
  const dt = lastTimestamp ? Math.min(0.033, Math.max(0, (timestamp - lastTimestamp) / 1000)) : 0;
  lastTimestamp = timestamp;
  game.step(dt);
  const events = game.events.splice(0);
  renderer.consume(events);
  for (const event of events) audio.play(event.type, event);
  if (announcementTime > 0) {
    announcementTime -= dt;
    if (announcementTime <= 0) $('announcement').hidden = true;
  }
  syncUI();
  syncHud();
  renderer.draw(game, dt, pad);
  requestAnimationFrame(frame);
}
syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('archero-bow-legend');
