import { bootstrapGameSdk } from './sdk.js';
import { WIDTH, HEIGHT, UPGRADES, STAGES } from './config.js';
import { Dungeon, runSelfTests, clamp } from './game.js';
import { Renderer } from './renderer.js';
import { CryptAudio } from './audio.js';

const element = (id) => document.getElementById(id);
const title = element('title');
const canvas = element('field');
const hud = element('hud');
const dialog = element('dialog');
const choices = element('choices');
const menu = element('menu');
const select = element('stage-select');
const play = element('play');
const pause = element('pause');
const next = element('continue');
const sound = element('sound');
const game = new Dungeon();
const audio = new CryptAudio();
const renderer = new Renderer(canvas);
let lastView = '';
let pointer = null;
let previousTap = null;
const held = new Set();

for (const [index, stage] of STAGES.entries()) {
  select.add(new Option(String(index + 1).padStart(2, '0') + '   ' + stage.name, index));
}

function sendAction(action) {
  const command = typeof action === 'string' ? { type: action } : action;
  if (!command) return false;
  const request = command.type === 'start' && command.stage === undefined
    ? { ...command, stage: Number(select.value) }
    : command;
  if (!game.action(request)) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(request.type)) {
    renderer.clear();
    previousTap = null;
  }
  if (request.type !== 'move' && request.type !== 'direction') syncHud();
  return true;
}

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

function label(id, text) {
  const node = element(id);
  if (node.textContent !== text) node.textContent = text;
}

function meter(id, value, max) {
  const node = element(id);
  const current = String(Math.ceil(value));
  const upper = String(max);
  if (node.getAttribute('aria-valuenow') === current && node.getAttribute('aria-valuemax') === upper) return;
  node.setAttribute('aria-valuemin', '0');
  node.setAttribute('aria-valuenow', current);
  node.setAttribute('aria-valuemax', upper);
  node.firstElementChild.style.transform = 'scaleX(' + clamp(value / max, 0, 1) + ')';
}

function draft() {
  return game.offer.map((id, index) => {
    const upgrade = UPGRADES[id];
    const evolves = game.upgrades[id] === 2 && Boolean(upgrade.evolution);
    const button = document.createElement('button');
    button.className = 'choice';
    button.type = 'button';
    const number = document.createElement('span');
    number.textContent = '0' + (index + 1);
    const text = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = evolves ? upgrade.evolution + ' · Evolution' : upgrade.name;
    const detail = document.createElement('small');
    detail.textContent = evolves ? upgrade.evolved : upgrade.description;
    text.append(name, detail);
    button.append(number, text);
    button.addEventListener('click', () => sendAction({ type: 'upgrade', id }));
    return button;
  });
}

function syncHud() {
  const ready = game.phase === 'title';
  const modal = !ready && game.phase !== 'playing';
  if (!ready) {
    const { player, guardian } = game;
    const remaining = Math.max(0, Math.ceil(game.stage.time - game.elapsed));
    label('room', String(game.index + 1).padStart(2, '0') + ' / ' + game.stage.name);
    label('clock', game.exitOpen ? 'GATE OPEN' : guardian ? 'GUARDIAN' : '0' + Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0'));
    label('rank', 'LV ' + game.level);
    label('score', String(game.score).padStart(5, '0') + ' PTS');
    meter('health', player.hp, player.maxHp);
    meter('experience', Math.min(game.xp, game.xpGoal), game.xpGoal);
    element('boss').hidden = !guardian || guardian.hp <= 0;
    if (guardian && guardian.hp > 0) {
      label('boss-name', game.stage.boss);
      meter('boss-health', guardian.hp, guardian.maxHp);
    }
    label('objective', game.exitOpen ? 'Reach the open gate ↑' : game.elapsed < 5.4 ? 'Gather souls to level up' : '');
  }
  const view = game.phase + ':' + game.reason;
  if (view === lastView) return;
  const previous = lastView;
  lastView = view;
  title.hidden = !ready;
  hud.hidden = ready;
  hud.inert = modal;
  sound.inert = modal;
  dialog.hidden = !modal;

  if (!modal) {
    if (ready) select.value = String(game.index);
    if (previous) (ready ? play : pause).focus({ preventScroll: true });
    return;
  }
  pointer = null;
  held.clear();
  const upgrading = game.reason === 'upgrade';
  choices.hidden = !upgrading;
  menu.hidden = upgrading;
  if (upgrading) {
    label('dialog-tag', 'LEVEL ' + game.level);
    label('dialog-name', 'Choose a spell');
    label('dialog-copy', 'Stack weapon ranks to unlock evolutions.');
    choices.replaceChildren(...draft());
    choices.firstElementChild.focus({ preventScroll: true });
    return;
  }

  const won = game.phase === 'victory';
  const lost = game.phase === 'gameover';
  const final = game.index === STAGES.length - 1;
  label('dialog-tag', won ? 'CRYPT CLEARED' : lost ? 'RUN ENDED' : 'REST A MOMENT');
  label('dialog-name', won ? (final ? 'Dungeon escaped' : 'Gate reached') : lost ? 'The crypt claims you' : 'Paused');
  label('dialog-copy', won || lost ? game.score.toLocaleString('en') + ' points · ' + game.kills + ' defeated · Best chain ' + game.bestCombo : 'Drag or use WASD to move. Double-tap or press Space to dash.');
  next.textContent = won ? (final ? 'Choose a crypt' : 'Next crypt') : lost ? 'Try again' : 'Resume';
  next.dataset.action = won ? (final ? 'title' : 'next_level') : lost ? 'restart' : 'resume';
  element('restart').hidden = lost;
  element('crypts').hidden = won && final;
  next.focus({ preventScroll: true });
}

play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
select.addEventListener('change', () => sendAction({ type: 'select_stage', stage: Number(select.value) }));
pause.addEventListener('click', () => sendAction('pause'));
next.addEventListener('click', () => sendAction(next.dataset.action));
element('restart').addEventListener('click', () => sendAction('restart'));
element('crypts').addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * WIDTH / rect.width, z: (event.clientY - rect.top) * HEIGHT / rect.height };
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  const start = point(event);
  const now = performance.now();
  pointer = { id: event.pointerId, start, x: game.player.x, z: game.player.z, time: now, moved: false };
  canvas.setPointerCapture(event.pointerId);
  if (previousTap && now - previousTap.time < 300 && Math.hypot(start.x - previousTap.x, start.z - previousTap.z) < 34) {
    sendAction('dash');
    pointer.moved = true;
    previousTap = null;
  }
});
canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const current = point(event);
  const x = current.x - pointer.start.x;
  const z = current.z - pointer.start.z;
  if (Math.hypot(x, z) >= 3) pointer.moved = true;
  if (pointer.moved) game.action({ type: 'move', x: pointer.x + x * 1.26, z: pointer.z + z * 1.26 });
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (pointer?.id !== event.pointerId) return;
    const now = performance.now();
    if (type === 'pointerup' && !pointer.moved && now - pointer.time < 220) previousTap = { ...pointer.start, time: now };
    pointer = null;
    game.action('stop');
    updateDirection();
  });
}

const directions = {
  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0],
  arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
};
function updateDirection() {
  let x = 0;
  let z = 0;
  for (const key of held) {
    x += directions[key][0];
    z += directions[key][1];
  }
  game.action({ type: 'direction', x, z });
}
window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 'tab' && !dialog.hidden) {
    const actions = [...dialog.querySelectorAll('button')].filter((node) => node.getClientRects().length);
    const edge = event.shiftKey ? actions[0] : actions.at(-1);
    if (document.activeElement === edge || !dialog.contains(document.activeElement)) {
      (event.shiftKey ? actions.at(-1) : actions[0])?.focus();
      event.preventDefault();
    }
  } else if (key === 'escape' && !event.repeat) {
    if (sendAction(game.phase === 'playing' ? 'pause' : 'resume')) event.preventDefault();
  } else if (game.reason === 'upgrade' && /^[1-3]$/.test(key)) {
    if (!event.repeat) sendAction({ type: 'upgrade', index: Number(key) - 1 });
  } else if (game.phase === 'playing' && directions[key]) {
    event.preventDefault();
    held.add(key);
    updateDirection();
  } else if (game.phase === 'playing' && key === ' ' && event.target !== sound) {
    event.preventDefault();
    if (!event.repeat) sendAction('dash');
  }
});
window.addEventListener('keyup', (event) => {
  if (held.delete(event.key.toLowerCase())) updateDirection();
});
function releaseInput() {
  held.clear();
  pointer = null;
  previousTap = null;
  game.stop();
}
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseInput();
    sendAction('pause');
  }
});
window.addEventListener('resize', () => renderer.resize());

let last = null;
let time = 0;
function frame(now) {
  const dt = last === null ? 0 : clamp((now - last) / 1000, 0, .04);
  last = now;
  time += dt;
  game.step(dt);
  const events = game.events.splice(0);
  renderer.consume(events);
  for (const event of events) audio.event(event.type);
  audio.step(game.phase === 'playing', Boolean(game.guardian?.hp));
  renderer.draw(game, time, dt);
  syncHud();
  requestAnimationFrame(frame);
}
syncHud();
requestAnimationFrame(frame);
bootstrapGameSdk('dungeon-escape-horde');
