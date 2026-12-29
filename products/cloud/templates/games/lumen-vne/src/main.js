import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RULES, STAGES, WEAPONS, UPGRADES, clamp } from './config.js';
import { LumenGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { LumenAudio } from './audio.js';

const STORAGE_SLOT = 'lumen-vne.v2';
const byId = id => document.getElementById(id);
const nodes = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const shell = document.querySelector('.shell');
const canvas = nodes.field;
const meter = document.querySelector('.meter');
const held = new Set();
const moveCodes = new Set(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'KeyD', 'KeyA', 'KeyW', 'KeyS']);
let pointer = null;
let announcing = 0;
let lastScreen = '';
let lastTitle = '';
let lastTimer = null;

function readProfile() {
  try {
    const value = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
    return {
      shards: Number.isFinite(value.shards) ? Math.max(0, Math.floor(value.shards)) : 0,
      best: Number.isFinite(value.best) ? Math.max(0, Math.floor(value.best)) : 0,
      muted: value.muted === true,
    };
  } catch {
    return { shards: 0, best: 0, muted: false };
  }
}

const profile = readProfile();
const game = new LumenGame(profile);
const sound = new LumenAudio(profile.muted);
const renderer = new Renderer(canvas);

function saveProfile() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ shards: game.shards, best: game.best, muted: sound.muted }));
  } catch {
    // The game also runs inside embeds without storage access.
  }
}

function stopInput() {
  held.clear();
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request !== 'object') return false;
  let accepted;
  switch (request.type) {
    case 'start':
      if (request.stage !== undefined) {
        if (!Number.isInteger(request.stage) || !STAGES[request.stage]) return false;
        game.stageIndex = request.stage;
      }
      accepted = game.start();
      break;
    case 'restart': accepted = game.start(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.nextLevel(); break;
    case 'title': accepted = game.title(); break;
    case 'select_stage': accepted = game.selectStage(request.stage); break;
    case 'move':
    case 'tap':
    case 'swipe': return game.moveTo(request.x, request.z ?? request.y);
    case 'direction': return game.setAxis(request.x, request.z ?? request.y);
    case 'dash': return game.dash();
    case 'upgrade':
    case 'choose': accepted = game.choose(request.id ?? request.index); break;
    default: return false;
  }
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(request.type)) {
    renderer.clear();
    announcing = 0;
    nodes.notice.hidden = true;
    stopInput();
  }
  if (request.type === 'pause') stopInput();
  if (game.phase === 'playing') lastTimer = null;
  processEvents();
  syncScreen();
  syncHUD();
  return true;
}

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

const stageSelect = nodes['stage-select'];
for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name, index));
}

function label(id, value) {
  const element = nodes[id];
  if (element.textContent !== String(value)) element.textContent = value;
}

function announce(text, seconds = 2.3) {
  label('notice', text);
  announcing = seconds;
  nodes.notice.hidden = false;
}

function processEvents() {
  for (const event of game.events.splice(0)) {
    renderer.accept(event);
    sound.accept(event);
    switch (event.type) {
      case 'launch': announce('SURVIVE UNTIL DAWN'); break;
      case 'wave': announce('WAVE ' + event.wave + ' / ' + game.stage.waves.length); break;
      case 'warning': announce('WARDEN INBOUND', 2.8); break;
      case 'victory':
      case 'gameover': saveProfile(); break;
    }
  }
}

function choiceButton(id, index) {
  const spec = WEAPONS[id] ?? UPGRADES[id];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'choice';
  if (spec.color) button.style.setProperty('--choice', spec.color);
  const category = document.createElement('small');
  category.textContent = (index + 1) + '  /  ' + (WEAPONS[id] ? 'WEAPON' : 'UPGRADE');
  const name = document.createElement('strong');
  name.textContent = spec.name;
  const desc = document.createElement('span');
  desc.textContent = spec.info;
  button.append(category, name, desc);
  button.addEventListener('click', () => sendAction({ type: 'upgrade', id }));
  return button;
}

function syncScreen() {
  const screen = game.phase === 'paused' ? game.pauseReason : game.phase;
  const signature = [screen, game.stageIndex, game.level].join('/');
  if (signature === lastScreen) return;
  lastScreen = signature;
  const previous = lastTitle;
  lastTitle = screen;

  const title = screen === 'title';
  const playing = screen === 'playing';
  const draft = screen === 'draft';
  const over = screen === 'victory' || screen === 'gameover';
  const showPanel = !title && !playing;
  shell.dataset.screen = title ? 'title' : screen;
  nodes['title-screen'].hidden = title === false;
  nodes['title-foot'].hidden = title === false;
  nodes.hud.hidden = title;
  nodes['play-tools'].hidden = !playing;
  nodes.overlay.hidden = !showPanel;
  nodes.choices.hidden = !draft;
  nodes['panel-actions'].hidden = draft;
  nodes.retry.hidden = over && (screen === 'gameover' || game.stageIndex === STAGES.length - 1);
  nodes.notice.hidden = !playing || announcing <= 0;
  stageSelect.value = String(game.stageIndex);
  label('shards', game.shards.toLocaleString());
  label('best', game.best.toLocaleString());
  label('stage-name', game.stage.name);
  label('level-value', 'LV ' + game.level);

  if (!showPanel) {
    if (title && previous !== '') nodes.play.focus({ preventScroll: true });
    else if (playing && previous && previous !== 'title') canvas.focus({ preventScroll: true });
    return;
  }
  stopInput();
  if (draft) {
    label('panel-kicker', 'LEVEL ' + game.level);
    label('panel-title', 'Choose your upgrade');
    label('panel-summary', 'Your light holds while you decide.');
    nodes.choices.replaceChildren(...game.choices.map(choiceButton));
  } else if (screen === 'manual') {
    label('panel-kicker', 'PAUSED · ' + game.stage.zone.toUpperCase());
    label('panel-title', 'Catch your breath');
    label('panel-summary', 'Tap or drag to move. Dash costs 5 light.');
    label('continue', 'Resume');
    nodes.continue.dataset.action = 'resume';
  } else {
    const won = screen === 'victory';
    const hasNext = won && game.stageIndex < STAGES.length - 1;
    label('panel-kicker', game.stage.name.toUpperCase());
    label('panel-title', won ? (hasNext ? 'Dawn breaks' : 'First light returns') : 'Your light went out');
    label('panel-summary', '+' + game.earned + ' Shards · ' + game.score.toLocaleString() + ' score · ' + game.kills + ' shadows defeated');
    label('continue', hasNext ? 'Next stage' : 'Play again');
    nodes.continue.dataset.action = hasNext ? 'next_level' : 'restart';
  }
  nodes['panel-title'].focus({ preventScroll: true });
}

function syncHUD() {
  if (game.phase === 'title') return;
  const ratio = clamp(game.player.light / game.mods.maxLight, 0, 1);
  const percent = Math.ceil(ratio * 100);
  const time = Math.max(0, Math.ceil(game.stage.time - game.clock));
  label('light-value', percent + '%');
  if (meter.getAttribute('aria-valuenow') !== String(percent)) meter.setAttribute('aria-valuenow', percent);
  meter.classList.toggle('low', ratio < .25);
  nodes['light-fill'].style.transform = 'scaleX(' + ratio + ')';
  label('time-value', Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0'));
  label('score-value', game.score.toLocaleString());
  const until = Math.max(0, game.nextDraft - game.clock);
  nodes['level-fill'].style.transform = 'scaleX(' + clamp(1 - until / RULES.draftEvery, 0, 1) + ')';
  nodes.dash.disabled = game.player.dashWait > 0 || game.player.light <= RULES.dashCost;
  nodes.dash.style.setProperty('--charge', renderer.dashCharge(game));
}

function syncSound() {
  nodes.sound.setAttribute('aria-pressed', String(sound.muted));
  nodes.sound.querySelector('span').textContent = sound.muted ? 'Sound off' : 'Sound on';
  nodes.sound.setAttribute('aria-label', sound.muted ? 'Unmute sound' : 'Mute sound');
}

nodes.play.addEventListener('click', () => {
  sound.unlock();
  sendAction('start');
  canvas.focus({ preventScroll: true });
});
stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', stage: Number(stageSelect.value) }));
nodes.pause.addEventListener('click', () => sendAction('pause'));
nodes.dash.addEventListener('click', () => sendAction('dash'));
nodes.sound.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  syncSound();
  saveProfile();
});
nodes.continue.addEventListener('click', () => {
  sound.unlock();
  sendAction(nodes.continue.dataset.action);
});
nodes.retry.addEventListener('click', () => sendAction('restart'));
byId('return').addEventListener('click', () => sendAction('title'));

function toField(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * FIELD.width / rect.width, z: (event.clientY - rect.top) * FIELD.height / rect.height };
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || pointer !== null) return;
  sound.unlock();
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointer = event.pointerId;
  sendAction({ type: 'move', ...toField(event) });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) sendAction({ type: 'move', ...toField(event) });
});
function releasePointer(event) {
  if (event.pointerId === pointer) pointer = null;
}
canvas.addEventListener('pointerup', releasePointer);
canvas.addEventListener('pointercancel', releasePointer);
canvas.addEventListener('lostpointercapture', releasePointer);

function readDirection() {
  const has = (first, second) => Number(held.has(first) || held.has(second));
  sendAction({
    type: 'direction',
    x: has('ArrowRight', 'KeyD') - has('ArrowLeft', 'KeyA'),
    z: has('ArrowDown', 'KeyS') - has('ArrowUp', 'KeyW'),
  });
}

window.addEventListener('keydown', event => {
  const { code } = event;
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if (code === 'Tab' && !nodes.overlay.hidden) {
    const buttons = [...nodes.overlay.querySelectorAll('button')].filter(button => !button.closest('[hidden]'));
    const first = buttons[0];
    const last = buttons.at(-1);
    const active = document.activeElement;
    if ((event.shiftKey && (active === first || active === nodes['panel-title'])) || (!event.shiftKey && active === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
  if (code === 'Escape' || code === 'KeyP') {
    if (!event.repeat && sendAction(game.phase === 'playing' ? 'pause' : 'resume')) event.preventDefault();
  } else if (game.pauseReason === 'draft' && ['Digit1', 'Digit2', 'Digit3'].includes(code)) {
    if (!event.repeat) sendAction({ type: 'choose', index: Number(code.at(-1)) - 1 });
  } else if (game.phase === 'playing' && moveCodes.has(code)) {
    event.preventDefault();
    held.add(code);
    readDirection();
  } else if (game.phase === 'playing' && code === 'Space' && !event.target.matches('button, select')) {
    event.preventDefault();
    if (!event.repeat) sendAction('dash');
  }
});
window.addEventListener('keyup', event => {
  if (held.delete(event.code)) readDirection();
});
window.addEventListener('blur', () => {
  stopInput();
  game.clearInput();
});
document.addEventListener('visibilitychange', () => {
  lastTimer = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = lastTimer === null ? 0 : clamp((now - lastTimer) / 1000, 0, RULES.maxStep);
  lastTimer = now;
  if (game.phase === 'playing') {
    game.step(dt);
    if (announcing > 0) {
      announcing -= dt;
      if (announcing <= 0) nodes.notice.hidden = true;
    }
    sound.update(game.player.light / game.mods.maxLight);
  }
  processEvents();
  syncScreen();
  syncHUD();
  renderer.update(dt);
  renderer.draw(game);
  requestAnimationFrame(frame);
}

const observer = new ResizeObserver(() => renderer.resize());
observer.observe(canvas);
syncSound();
syncScreen();
renderer.resize();
renderer.draw(game);
requestAnimationFrame(frame);
bootstrapGameSdk('lumen-vne');
