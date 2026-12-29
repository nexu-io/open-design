import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ARENA, FOES, MODES, SKILLS, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ArcherAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const ui = {
  root: $('game'), canvas: $('arena'), effects: $('effects'), title: $('title-layer'),
  start: $('start'), stageSelect: $('stage-select'), modeSelect: $('mode-select'),
  mute: $('mute'), pause: $('pause'), hud: $('hud'), roomIndex: $('room-index'),
  roomName: $('room-name'), score: $('score'), health: $('health'),
  healthFill: $('health-fill'), healthValue: $('health-value'), roomProgress: $('room-progress'),
  bossHud: $('boss-hud'), bossName: $('boss-name'), bossHealth: $('boss-health'), bossFill: $('boss-fill'),
  footer: $('playing-footer'), builtSkills: $('built-skills'), hint: $('play-hint'),
  joystick: $('joystick'), knob: $('joystick-knob'), overlay: $('overlay'),
  kicker: $('overlay-kicker'), heading: $('overlay-title'), caption: $('overlay-caption'),
  skillOptions: $('skill-options'), primary: $('overlay-primary'), restart: $('overlay-restart'),
  titleButton: $('overlay-title-button'), webglNotice: $('webgl-notice'),
};

const STORAGE_PREFIX = 'ace-archer-3d.v2.';
const STICK_RADIUS = 38;
const FIXED_STEP = 1 / 120;
const MAX_FRAME = 0.05;
const DIRECTIONS = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};
const BRIDGE_DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

function readSetting(key) {
  try {
    return sdkStorage.getItem(STORAGE_PREFIX + key);
  } catch {
    return null;
  }
}

function writeSetting(key, value) {
  try {
    sdkStorage.setItem(STORAGE_PREFIX + key, String(value));
  } catch {
    // Embedded previews can run with storage disabled.
  }
}

const savedUnlock = Number(readSetting('unlocked'));
let unlocked = Number.isInteger(savedUnlock) ? Math.max(0, Math.min(savedUnlock, STAGES.length - 1)) : 0;
const game = new Game();
const audio = new ArcherAudio(readSetting('muted') === '1');
const keys = new Set();
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const bridgeMove = { x: 0, z: 0 };
let pointer = null;
let renderer;
let lastFrame = 0;
let visualTime = 0;
let accumulator = 0;
let trackedState;
let primaryAction = '';
let hudKey = '';
let equippedKey;


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = Object.freeze({
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
});

function fillStages() {
  ui.stageSelect.replaceChildren(...STAGES.map((stage, index) => {
    const locked = index > unlocked;
    const option = new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name + (locked ? ' (locked)' : ''), index);
    option.disabled = locked;
    return option;
  }));
  ui.stageSelect.value = String(game.startStage);
}

function toggleMute() {
  audio.mute(!audio.muted);
  writeSetting('muted', audio.muted ? 1 : 0);
  updateMute();
  return true;
}

function updateMute() {
  ui.mute.setAttribute('aria-pressed', String(audio.muted));
  ui.mute.lastElementChild.textContent = audio.muted ? 'Sound off' : 'Sound on';
}

function resetInput() {
  const id = pointer?.id;
  pointer = null;
  if (id !== undefined && ui.canvas.hasPointerCapture(id)) ui.canvas.releasePointerCapture(id);
  ui.joystick.hidden = true;
  ui.knob.style.transform = '';
  bridgeMove.x = bridgeMove.z = 0;
  keys.clear();
}

function setBridgeMove(x, z) {
  if (game.state !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  const length = Math.max(1, Math.hypot(x, z));
  bridgeMove.x = x / length;
  bridgeMove.z = z / length;
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'mute') return toggleMute();
  if (type === 'move' || type === 'drag') return setBridgeMove(action.x, action.z ?? action.y);
  if (Object.hasOwn(BRIDGE_DIRECTIONS, type)) return setBridgeMove(...BRIDGE_DIRECTIONS[type]);
  if (type === 'release' || type === 'stop' || type === 'shoot') {
    if (game.state !== 'playing') return false;
    resetInput();
    return true;
  }
  if (type === 'select_stage') {
    const level = action.level;
    if (!Number.isInteger(level) || level < 1 || level > unlocked + 1 || !game.preview(level - 1)) return false;
    ui.stageSelect.value = String(level - 1);
    return true;
  }
  if (type === 'select_mode') {
    if (game.state !== 'title' || !Object.hasOwn(MODES, action.mode)) return false;
    game.mode = action.mode;
    ui.modeSelect.value = action.mode;
    return true;
  }
  if (type === 'upgrade') {
    if (!game.upgrade(action.id)) return false;
    updateSkillChoice();
    return true;
  }
  if (!game.action(type)) return false;
  if (type === 'start' || type === 'restart' || type === 'next_level') game.emit('start', game.player);
  syncState();
  updateHud();
  return true;
}

function beginDrag(event) {
  if (game.state !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  const rect = ui.canvas.getBoundingClientRect();
  pointer = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: 0, z: 0 };
  ui.canvas.setPointerCapture(event.pointerId);
  ui.joystick.style.left = (event.clientX - rect.left) + 'px';
  ui.joystick.style.top = (event.clientY - rect.top) + 'px';
  ui.joystick.hidden = false;
}

function drag(event) {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.clientX;
  const dz = event.clientY - pointer.clientY;
  const length = Math.max(STICK_RADIUS, Math.hypot(dx, dz));
  pointer.x = dx / length;
  pointer.z = dz / length;
  ui.knob.style.transform = 'translate(' + pointer.x * STICK_RADIUS + 'px,' + pointer.z * STICK_RADIUS + 'px)';
}

function endDrag(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = null;
  ui.joystick.hidden = true;
  ui.knob.style.transform = '';
}

function getMovement() {
  if (pointer) return [pointer.x, pointer.z];
  let x = bridgeMove.x;
  let z = bridgeMove.z;
  for (const code of keys) {
    const axis = DIRECTIONS[code];
    x += axis[0];
    z += axis[1];
  }
  return [x, z];
}

function text(element, value) {
  const label = String(value);
  if (element.textContent !== label) element.textContent = label;
}

function meter(element, fill, value, max) {
  element.setAttribute('aria-valuemin', '0');
  element.setAttribute('aria-valuemax', String(max));
  element.setAttribute('aria-valuenow', String(value));
  fill.style.transform = 'scaleX(' + value / max + ')';
}

const progress = STAGES.map(() => {
  const pip = document.createElement('i');
  pip.setAttribute('aria-hidden', 'true');
  return pip;
});
ui.roomProgress.append(...progress);

function updateHud() {
  if (game.state === 'title') return;
  const { stage, room, player, score, skills, state } = game;
  const bosses = game.enemies.filter((enemy) => enemy.radius > 0.8);
  const bossHealth = bosses.reduce((total, enemy) => total + enemy.hp, 0);
  const key = [stage, state, player.hp, player.maxHp, score, bossHealth].join('|');
  if (hudKey !== key) {
    hudKey = key;
    text(ui.roomIndex, 'Room ' + String(stage + 1).padStart(2, '0') + ' / ' + STAGES.length);
    text(ui.roomName, room.name);
    text(ui.score, score.toLocaleString('en-US'));
    text(ui.healthValue, player.hp + ' / ' + player.maxHp);
    meter(ui.health, ui.healthFill, player.hp, player.maxHp);
    progress.forEach((pip, index) => {
      pip.className = index < stage || (index === stage && state === 'victory') ? 'cleared' : index === stage ? 'current' : '';
    });
    ui.roomProgress.setAttribute('aria-label', 'Room ' + (stage + 1) + ' of ' + STAGES.length);
    ui.bossHud.hidden = bossHealth <= 0 || state !== 'playing';
    if (!ui.bossHud.hidden) {
      text(ui.bossName, bosses.length > 1 ? room.name : FOES[bosses[0].type].name);
      meter(ui.bossHealth, ui.bossFill, bossHealth, bosses.reduce((total, enemy) => total + enemy.maxHp, 0));
    }
  }
  const equipped = SKILLS.map(({ id }) => skills[id] || 0).join(',');
  if (equippedKey !== equipped) {
    equippedKey = equipped;
    ui.builtSkills.replaceChildren(...SKILLS.filter(({ id }) => skills[id]).map((skill) => {
      const chip = document.createElement('span');
      chip.textContent = skill.mark + ' ' + skill.name + ' ' + skills[skill.id];
      return chip;
    }));
  }
  ui.hint.hidden = game.stage > 0 || game.clock >= 9 ||
    Boolean(pointer && Math.hypot(pointer.x, pointer.z) > ARENA.dodgeDeadzone);
}

function skillCard(skill) {
  const button = document.createElement('button');
  const symbol = document.createElement('i');
  const copy = document.createElement('span');
  const name = document.createElement('strong');
  const description = document.createElement('small');
  const rank = document.createElement('span');
  button.type = 'button';
  button.className = 'skill-option';
  button.dataset.skill = skill.id;
  button.setAttribute('aria-pressed', 'false');
  symbol.setAttribute('aria-hidden', 'true');
  symbol.textContent = skill.mark;
  name.textContent = skill.name;
  description.textContent = skill.detail;
  rank.className = 'skill-rank';
  rank.textContent = 'Rank ' + ((game.skills[skill.id] || 0) + 1);
  copy.append(name, description);
  button.append(symbol, copy, rank);
  return button;
}

function updateSkillChoice() {
  const chosen = game.chosen;
  for (const card of ui.skillOptions.children) {
    const selected = card.dataset.skill === chosen;
    card.setAttribute('aria-pressed', String(selected));
    card.disabled = Boolean(chosen) && !selected;
  }
  ui.primary.disabled = !chosen && game.offers.length > 0;
}

function openOverlay() {
  const stage = game.stage + 1;
  ui.skillOptions.replaceChildren();
  ui.skillOptions.hidden = true;
  ui.primary.disabled = false;
  ui.restart.hidden = false;
  if (game.state === 'paused') {
    text(ui.kicker, 'Room ' + stage);
    text(ui.heading, 'Paused');
    text(ui.caption, game.room.name);
    text(ui.primary, 'Resume');
    primaryAction = 'resume';
  } else if (game.state === 'gameover') {
    text(ui.kicker, game.room.name);
    text(ui.heading, 'The vault wins');
    text(ui.caption, game.score.toLocaleString('en-US') + ' points · ' + game.kills + ' foes defeated');
    text(ui.primary, 'Try again');
    primaryAction = 'restart';
    ui.restart.hidden = true;
  } else if (stage === STAGES.length) {
    text(ui.kicker, 'Final room cleared');
    text(ui.heading, 'Vault conquered');
    text(ui.caption, game.score.toLocaleString('en-US') + ' points · ' + game.kills + ' foes defeated');
    text(ui.primary, 'Play again');
    primaryAction = 'restart';
    ui.restart.hidden = true;
  } else {
    text(ui.kicker, 'Room ' + stage + ' cleared');
    text(ui.heading, 'Choose your upgrade');
    text(ui.caption, 'Next room · ' + STAGES[stage].name);
    text(ui.primary, 'Enter next room');
    primaryAction = 'next_level';
    ui.skillOptions.hidden = game.offers.length === 0;
    ui.skillOptions.append(...game.offers.map(skillCard));
    updateSkillChoice();
  }
  ui.heading.focus({ preventScroll: true });
}

function syncState() {
  if (trackedState === game.state) return;
  trackedState = game.state;
  resetInput();
  hudKey = '';
  ui.root.dataset.state = game.state;
  const title = game.state === 'title';
  const playing = game.state === 'playing';
  const modal = !title && !playing;
  ui.title.hidden = !title;
  ui.pause.hidden = !playing;
  ui.hud.hidden = title;
  ui.bossHud.hidden = true;
  ui.footer.hidden = !playing;
  ui.overlay.hidden = !modal;
  ui.canvas.inert = modal;
  ui.mute.inert = modal;
  if (game.state === 'victory' && game.stage === unlocked && unlocked < STAGES.length - 1) {
    unlocked++;
    writeSetting('unlocked', unlocked);
    fillStages();
  }
  if (modal) openOverlay();
  else if (playing) ui.canvas.focus({ preventScroll: true });
  else ui.start.focus({ preventScroll: true });
}

ui.canvas.addEventListener('pointerdown', beginDrag);
ui.canvas.addEventListener('pointermove', drag);
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.canvas.addEventListener(name, endDrag);
}
ui.canvas.addEventListener('contextmenu', (event) => event.preventDefault());
ui.start.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
ui.mute.addEventListener('click', toggleMute);
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.primary.addEventListener('click', () => {
  audio.unlock();
  sendAction(primaryAction);
});
ui.restart.addEventListener('click', () => {
  audio.unlock();
  sendAction('restart');
});
ui.titleButton.addEventListener('click', () => sendAction('title'));
ui.skillOptions.addEventListener('click', (event) => {
  const skill = event.target.closest('button[data-skill]');
  if (skill && sendAction({ type: 'upgrade', id: skill.dataset.skill })) ui.primary.focus({ preventScroll: true });
});
ui.stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stageSelect.value) + 1 }));
ui.modeSelect.addEventListener('change', () => sendAction({ type: 'select_mode', mode: ui.modeSelect.value }));

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && !event.repeat) {
    if (game.state === 'playing') sendAction('pause');
    else if (game.state === 'paused') sendAction('resume');
    return;
  }
  if (event.code === 'Tab' && !ui.overlay.hidden) {
    const buttons = [...ui.overlay.querySelectorAll('button:not([disabled]):not([hidden])')];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === ui.heading)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  if (game.state !== 'playing' || !Object.hasOwn(DIRECTIONS, event.code)) return;
  event.preventDefault();
  audio.unlock();
  keys.add(event.code);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  lastFrame = 0;
  accumulator = 0;
  if (document.hidden && game.state === 'playing') sendAction('pause');
});

function frame(now) {
  const elapsed = lastFrame ? Math.min(Math.max((now - lastFrame) / 1000, 0), MAX_FRAME) : 0;
  lastFrame = now;
  if (game.state === 'playing') {
    accumulator += elapsed;
    const [x, z] = getMovement();
    while (accumulator >= FIXED_STEP && game.state === 'playing') {
      game.step(FIXED_STEP, x, z);
      accumulator -= FIXED_STEP;
    }
  } else {
    accumulator = 0;
  }
  syncState();
  updateHud();
  for (const event of game.events) audio.play(event.type);
  if (renderer) {
    if (game.state !== 'paused' && !motion.matches) visualTime += elapsed;
    renderer.render(game, elapsed, visualTime);
  } else game.events.length = 0;
  requestAnimationFrame(frame);
}

fillStages();
ui.modeSelect.append(...Object.entries(MODES).map(([id, mode]) => new Option(mode.name, id)));
ui.modeSelect.value = game.mode;
updateMute();
syncState();

try {
  renderer = new Renderer(ui.canvas, ui.effects);
  new ResizeObserver(() => renderer.resize()).observe(ui.canvas);
} catch (error) {
  ui.webglNotice.hidden = false;
  console.error('Ace Archer could not initialize the arena.', error);
}
requestAnimationFrame(frame);
bootstrapGameSdk('ace-archer-3d');
