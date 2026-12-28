import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { HiveAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'arena', 'title', 'hud', 'overlay', 'overlay-label', 'overlay-title', 'overlay-copy', 'overlay-actions',
  'hp', 'hp-fill', 'xp', 'xp-fill', 'score', 'wave', 'enemies', 'level', 'fps', 'pause',
  'stage-number', 'stage-name', 'stage-dots', 'prev', 'next', 'play',
].map(id => [id, byId(id)]));
const game = new Game();
const renderer = new Renderer(ui.arena);
const audio = new HiveAudio();
const keys = new Set();
const mobile = matchMedia('(pointer: coarse)');
const defaultStick = { x: 82, y: 675, dx: 0, dy: 0, active: false };
const moveCodes = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
let stick = null;
let aimPointer = null;
let shown = '';
let lastHud = '';
let fps = 60;

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function resetInput() {
  keys.clear();
  stick = null;
  aimPointer = null;
  game.move = { x: 0, y: 0 };
  game.aim = null;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const before = game.phase;
  if (!game.action(action)) return false;
  if (['start', 'restart', 'next_level', 'menu'].includes(type)) renderer.clear();
  if (before !== game.phase || ['restart', 'next_level'].includes(type)) resetInput();
  sync();
  return true;
}

function selectStage(offset) {
  sendAction({ type: 'select_stage', index: (game.stageIndex + offset + STAGES.length) % STAGES.length });
}

for (let i = 0; i < STAGES.length; i++) ui['stage-dots'].append(document.createElement('i'));

const runePaths = {
  sting: 'M12 2 3 12h6l-1 10 13-13h-7l2-7z',
  bolt: 'm13 2-8 12h6l-1 8 9-12h-6z',
  split: 'M12 21V10m0 0L5 3m7 7 7-7M3 8V3h5m8 0h5v5',
  sun: 'M12 6v-4m0 20v-4M6 12H2m20 0h-4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3m-4 4a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  heart: 'M12 21 3.5 12.5C-2 6 7 1 12 7c5-6 14-1 8.5 5.5z',
  wing: 'M3 19c4-12 8-14 17-15-1 8-4 15-17 15zm0 0 11-9',
};

function makeRune(name) {
  const icon = document.createElement('canvas');
  icon.width = icon.height = 48;
  icon.className = 'rune';
  icon.setAttribute('aria-hidden', 'true');
  const ctx = icon.getContext('2d');
  ctx.scale(2, 2);
  ctx.strokeStyle = '#ffd484';
  ctx.lineWidth = 2;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(runePaths[name]));
  return icon;
}

function button(label, action, className = 'secondary') {
  const element = document.createElement('button');
  element.className = className;
  element.dataset.action = action;
  element.textContent = label;
  return element;
}

function showDialog(label, title, copy, actions) {
  ui['overlay-label'].textContent = label;
  ui['overlay-title'].textContent = title;
  ui['overlay-copy'].textContent = copy;
  ui['overlay-actions'].replaceChildren(...actions);
  ui.overlay.hidden = false;
  actions[0].focus({ preventScroll: true });
}

function renderPhase() {
  const phase = game.phase;
  const signature = [phase, game.stageIndex, game.level].join(':');
  if (signature === shown) return;
  const wasDialog = !ui.overlay.hidden;
  shown = signature;
  ui.title.hidden = phase !== 'title';
  ui.hud.hidden = phase === 'title';
  ui.overlay.hidden = true;
  ui.pause.hidden = phase !== 'playing';
  ui.hud.inert = phase !== 'playing';
  ui['stage-number'].textContent = 'Stage ' + String(game.stageIndex + 1).padStart(2, '0') + ' / ' + STAGES.length;
  ui['stage-name'].textContent = game.stage.name;
  Array.from(ui['stage-dots'].children).forEach((dot, i) => dot.classList.toggle('selected', game.stageIndex === i));
  switch (phase) {
    case 'title':
      if (wasDialog) ui.play.focus({ preventScroll: true });
      break;
    case 'paused':
      showDialog(game.stage.name, 'Paused', 'The hive can wait.', [
        button('Resume', 'resume', 'primary'), button('Stage select', 'menu'),
      ]);
      break;
    case 'upgrade':
      showDialog('Level ' + game.level, 'Power up', 'Choose one upgrade.', game.choices.map((choice, index) => {
        const element = button('', 'upgrade', 'upgrade');
        const name = document.createElement('strong');
        const caption = document.createElement('small');
        const hint = document.createElement('kbd');
        const label = document.createElement('span');
        name.textContent = choice.name;
        caption.textContent = choice.description;
        hint.textContent = index + 1;
        hint.setAttribute('aria-hidden', 'true');
        label.append(name, caption);
        element.dataset.index = index;
        element.append(makeRune(choice.icon), label, hint);
        return element;
      }));
      break;
    case 'victory': {
      const final = game.stageIndex + 1 === STAGES.length;
      showDialog(game.stage.name, final ? 'Hive secured' : 'Stage cleared', game.score.toLocaleString() + ' points · ' + game.kills + ' defeated', [
        final ? button('Replay', 'restart', 'primary') : button('Next stage', 'next_level', 'primary'),
        button('Stage select', 'menu'),
      ]);
      break;
    }
    case 'gameover':
      showDialog(game.stage.name, 'Hive overrun', game.score.toLocaleString() + ' points · Wave ' + (game.waveIndex + 1), [
        button('Try again', 'restart', 'primary'), button('Stage select', 'menu'),
      ]);
      break;
  }
}

function sync() {
  renderPhase();
  if (game.phase === 'title') return;
  const { hp, maxHp } = game.player;
  const enemies = game.enemies.items.length;
  const frameRate = Math.round(fps);
  const signature = [hp, maxHp, game.xp, game.xpGoal, game.level, game.score, game.waveIndex, enemies, frameRate].join(':');
  if (signature === lastHud) return;
  lastHud = signature;
  ui.hp.textContent = Math.ceil(hp) + ' / ' + maxHp;
  ui['hp-fill'].style.width = hp / maxHp * 100 + '%';
  ui.xp.textContent = game.xp + ' / ' + game.xpGoal + ' XP';
  ui['xp-fill'].style.width = game.xp / game.xpGoal * 100 + '%';
  ui.level.textContent = 'LEVEL ' + game.level;
  ui.score.textContent = game.score.toLocaleString();
  ui.wave.textContent = 'Wave ' + (game.waveIndex + 1) + ' / ' + game.stage.waves.length;
  ui.enemies.textContent = enemies + (enemies === 1 ? ' enemy' : ' enemies');
  ui.fps.textContent = frameRate + ' FPS';
}

function driveMovement() {
  const x = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const y = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'));
  game.action({ type: 'move', x: x + (stick?.dx ?? 0), y: y + (stick?.dy ?? 0) });
}

document.addEventListener('keydown', event => {
  audio.unlock();
  if (moveCodes.has(event.code) && game.phase === 'playing') {
    event.preventDefault();
    keys.add(event.code);
    driveMovement();
  } else if (event.code === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (game.phase === 'upgrade' && ['Digit1', 'Digit2', 'Digit3'].includes(event.code) && !event.repeat) {
    sendAction({ type: 'upgrade', index: Number(event.code.at(-1)) - 1 });
  } else if (event.code === 'Tab' && !ui.overlay.hidden) {
    const choices = Array.from(ui['overlay-actions'].children);
    const active = choices.indexOf(document.activeElement);
    event.preventDefault();
    const offset = event.shiftKey ? -1 : 1;
    const next = active < 0 ? 0 : (active + offset + choices.length) % choices.length;
    choices[next].focus();
  }
});

document.addEventListener('keyup', event => {
  if (keys.delete(event.code)) driveMovement();
});
document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  audio.unlock();
  if (target === ui.prev || target === ui.next) {
    selectStage(target === ui.prev ? -1 : 1);
  } else if (target.dataset.action) {
    sendAction({ type: target.dataset.action, index: Number(target.dataset.index) });
  }
});

function pointerPosition(event) {
  const rect = ui.arena.getBoundingClientRect();
  return { x: (event.clientX - rect.left) / rect.width * FIELD.width, y: (event.clientY - rect.top) / rect.height * FIELD.height };
}
function updatePointer(event) {
  const { x, y } = pointerPosition(event);
  if (event.pointerId === stick?.id) {
    const vx = x - stick.x;
    const vy = y - stick.y;
    const magnitude = Math.max(32, Math.hypot(vx, vy));
    stick.dx = vx / magnitude;
    stick.dy = vy / magnitude;
    driveMovement();
  } else if (event.pointerType === 'mouse' || event.pointerId === aimPointer) {
    game.action({ type: 'aim', x, y });
  }
}
ui.arena.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing') return;
  audio.unlock();
  if (event.pointerType !== 'mouse') {
    const pos = pointerPosition(event);
    if (!stick && pos.x < FIELD.width * .48 && pos.y > FIELD.height * .52) {
      stick = { id: event.pointerId, ...pos, dx: 0, dy: 0, active: true };
    } else {
      if (aimPointer !== null) return;
      aimPointer = event.pointerId;
    }
    ui.arena.setPointerCapture(event.pointerId);
  }
  updatePointer(event);
});
ui.arena.addEventListener('pointermove', event => {
  if (game.phase === 'playing') updatePointer(event);
});
function releasePointer(event) {
  if (event.pointerId === stick?.id) {
    stick = null;
    driveMovement();
  } else if (event.pointerId === aimPointer) {
    aimPointer = null;
    game.action('clear_aim');
  }
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.arena.addEventListener(type, releasePointer);
}
ui.arena.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') game.action('clear_aim');
});
function suspendInput() {
  resetInput();
  if (game.phase === 'playing') sendAction('pause');
}
window.addEventListener('blur', suspendInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendInput();
});
new ResizeObserver(() => renderer.resize()).observe(ui.arena);

let lastTime = 0;
let displayTime = 0;
function frame(now) {
  const raw = lastTime ? (now - lastTime) / 1000 : 0;
  lastTime = now;
  const dt = Math.min(1 / 30, Math.max(0, raw));
  if (raw > 0 && raw < .2) fps += (1 / raw - fps) * .045;
  displayTime += dt;
  const before = game.phase;
  game.step(dt);
  if (game.phase !== before) resetInput();
  renderer.events(game.events);
  for (const event of game.events) audio.play(event.type);
  game.events.length = 0;
  renderer.frame(dt, displayTime, game, stick || (mobile.matches ? defaultStick : null));
  sync();
  requestAnimationFrame(frame);
}

sync();
requestAnimationFrame(frame);
bootstrapGameSdk('d8aonkqjv5nc73bhj46g-sv');
