import { bootstrapGameSdk } from './sdk.js';
import { FIELD, GEAR, STAGES } from './config.js';
import { advance, aim, chooseUpgrade, choicesFor, createGame, openChest, runSelfTests, start, useSkill } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const audio = createAudio();
const stageSelect = byId('stage-select');
const keys = new Set();
const scoreFormat = new Intl.NumberFormat('en-US');
const phaseNames = { title: 'ready', armory: 'ready', playing: 'playing', upgrade: 'paused', paused: 'paused', victory: 'win', gameover: 'loss' };
let game = createGame();
let renderer;
let pointer = null;
let previousTime;
let waveBanner = 0;
let previousFocus;

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: FIELD.heroY } },
      phase: phaseNames[game.phase],
      result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, stageCount: STAGES.length, tick: game.tick,
      wave: game.wave + 1, waveCount: STAGES[game.level].waves.length,
      health: game.hp, maxHealth: game.maxHp, kills: game.kills, combo: game.combo,
      bestCombo: game.bestCombo, skillCooldown: game.skillIn, enemies: game.enemies.length,
      gear: game.gear, chests: game.opened.filter(Boolean).length, elapsed: game.time,
    };
  },
  sendAction,
  runSelfTests,
};

function load(level, phase, keepGear = false) {
  if (!Number.isInteger(level) || !STAGES[level]) return false;
  const old = game;
  game = createGame(level);
  keys.clear();
  pointer = null;
  previousFocus = null;
  if (keepGear) {
    game.opened = [...old.opened];
    game.gear = old.gear;
  }
  renderer.reset();
  waveBanner = 0;
  if (phase === 'playing') start(game);
  else game.phase = phase;
  refresh();
  return true;
}

// Host levels are one-based. Chest indices are zero-based. Aim uses playfield coordinates.
function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  const level = request?.level === undefined ? game.level : request.level - 1;
  switch (request?.type) {
    case 'start':
    case 'battle':
      return load(level, 'playing', level === game.level);
    case 'restart':
      return load(game.level, 'playing', true);
    case 'next_level':
      return load(game.level + 1, 'playing', true);
    case 'stage_select':
    case 'select_stage':
      return load(level, 'title');
    case 'title':
      return load(game.level, 'title');
    case 'armory':
      if (game.phase !== 'title') return false;
      game.phase = 'armory';
      refresh();
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      previousFocus = document.activeElement;
      game.phase = 'paused';
      refresh();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      refresh();
      previousFocus?.focus({ preventScroll: true });
      previousFocus = null;
      return true;
    case 'open_chest':
    case 'equip':
      if (!openChest(game, request.index)) return false;
      if (game.phase === 'armory') updateChests(true);
      flushEvents();
      return true;
    case 'upgrade':
      if (!chooseUpgrade(game, request.id)) return false;
      refresh();
      return true;
    case 'aim':
    case 'move':
      return aim(game, request.x);
    case 'skill':
    case 'dawnburst':
      if (!useSkill(game)) return false;
      flushEvents();
      updateHud();
      return true;
    case 'mute': {
      const muted = audio.toggle();
      byId('sound').setAttribute('aria-pressed', String(muted));
      byId('sound').setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
      return true;
    }
    default:
      return false;
  }
}

function card({ action, value, title, copy, glyph, color, status, selected }) {
  const button = document.createElement('button');
  button.className = 'card';
  button.type = 'button';
  button.dataset.action = action;
  button.dataset.value = value;
  button.style.setProperty('--accent', color);
  if (selected !== undefined) button.setAttribute('aria-pressed', String(selected));
  const icon = document.createElement('i');
  icon.className = 'glyph';
  icon.dataset.glyph = glyph;
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  const name = document.createElement('strong');
  const note = document.createElement('small');
  name.textContent = title;
  note.textContent = copy;
  text.append(name, note);
  button.append(icon, text);
  if (status) {
    const state = document.createElement('span');
    state.className = 'status';
    state.textContent = status;
    button.append(state);
  }
  return button;
}

function updateChests(restoreFocus = false) {
  const active = document.activeElement;
  const chests = byId('chests');
  const buttons = GEAR.map((gear, index) => card({
    action: 'open_chest', value: index, glyph: 'chest', color: gear.color,
    title: game.opened[index] ? gear.name : 'Starter chest ' + (index + 1),
    copy: game.opened[index] ? gear.description : 'Open to reveal gear',
    status: game.gear === index ? 'Equipped' : game.opened[index] ? 'Equip' : 'Open',
    selected: game.gear === index,
  }));
  chests.replaceChildren(...buttons);
  if (restoreFocus && active?.dataset.action === 'open_chest') buttons[Number(active.dataset.value)]?.focus({ preventScroll: true });
}

function writeText(id, value) {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
}

function updateHud() {
  const stage = STAGES[game.level];
  writeText('wave-label', 'Wave ' + (game.wave + 1) + ' / ' + stage.waves.length);
  writeText('score', scoreFormat.format(game.score) + ' pts');
  const health = byId('health');
  if (health.max !== game.maxHp) health.max = game.maxHp;
  if (health.value !== game.hp) health.value = game.hp;
  writeText('health-value', game.hp + '/' + game.maxHp);
  const ready = game.skillIn <= 0;
  const skill = byId('skill');
  const disabled = !ready || game.phase !== 'playing';
  if (skill.disabled !== disabled) skill.disabled = disabled;
  writeText('skill-status', ready ? 'Ready' : Math.ceil(game.skillIn) + 's');
}

function showModal() {
  const heading = byId('modal-heading');
  const action = byId('modal-action');
  const choices = byId('choices');
  action.hidden = game.phase === 'upgrade';
  choices.replaceChildren();
  if (game.phase === 'upgrade') {
    byId('modal-kicker').textContent = 'Wave ' + (game.wave + 1) + ' cleared';
    heading.textContent = 'Choose an upgrade';
    byId('modal-copy').textContent = 'Pick one blessing for the rest of this battle.';
    choices.append(...choicesFor(game).map(option => card({
      action: 'upgrade', value: option.id, title: option.name, copy: option.description,
      glyph: option.glyph, color: option.color, status: game.ranks[option.id] ? 'Rank ' + (game.ranks[option.id] + 1) : '',
    })));
  } else if (game.phase === 'paused') {
    byId('modal-kicker').textContent = STAGES[game.level].name;
    heading.textContent = 'Battle paused';
    byId('modal-copy').textContent = 'Your village is waiting.';
    action.dataset.action = 'resume';
    action.textContent = 'Resume';
  } else {
    const won = game.result === 'win';
    const next = won && game.level + 1 < STAGES.length;
    byId('modal-kicker').textContent = won ? 'Stage cleared' : 'Defeat';
    heading.textContent = won ? 'Village saved' : 'The gate fell';
    byId('modal-copy').textContent = scoreFormat.format(game.score) + ' points · ' + game.kills + ' monsters defeated';
    action.dataset.action = next ? 'next_level' : 'restart';
    action.textContent = next ? 'Next stage' : 'Battle again';
  }
  heading.focus({ preventScroll: true });
}

function refresh() {
  const title = game.phase === 'title';
  const armory = game.phase === 'armory';
  const inBattle = !title && !armory;
  const modal = inBattle && game.phase !== 'playing';
  byId('title-screen').hidden = !title;
  byId('armory').hidden = !armory;
  byId('hud').hidden = !inBattle;
  byId('hud').inert = modal;
  byId('modal').hidden = !modal;
  if (game.phase !== 'playing') {
    keys.clear();
    pointer = null;
  }
  const stage = STAGES[game.level];
  byId('stage-name').textContent = stage.name;
  byId('battle-stage').textContent = stage.name;
  stageSelect.value = String(game.level + 1);
  if (armory) {
    byId('armory-stage').textContent = 'Stage ' + (game.level + 1) + ' · ' + stage.name;
    updateChests();
    byId('armory-heading').focus({ preventScroll: true });
  }
  if (modal) showModal();
  updateHud();
  flushEvents();
}

function flushEvents() {
  for (const event of game.events) {
    if (event.type === 'wave') {
      waveBanner = 1.9;
      byId('announcement').textContent = 'Wave ' + event.wave + ' incoming';
    }
    renderer.event(event);
    audio.event(event);
  }
  game.events.length = 0;
}

function pointAt(event) {
  const rect = canvas.getBoundingClientRect();
  aim(game, (event.clientX - rect.left) / rect.width * FIELD.width);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  pointAt(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) pointAt(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === pointer) pointer = null;
  });
}

const movement = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
window.addEventListener('keydown', event => {
  if (event.target.closest?.('select, input, textarea')) return;
  if (event.code === 'Escape' && !event.repeat) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  if (event.code in movement) {
    keys.add(event.code);
    event.preventDefault();
  }
  if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      sendAction('skill');
    }
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
byId('game').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  sendAction({ type: button.dataset.action, index: Number(button.dataset.value), id: button.dataset.value });
});
STAGES.forEach((stage, index) => {
  stageSelect.add(new Option((index + 1) + ' · ' + stage.name, String(index + 1)));
});
stageSelect.addEventListener('change', () => sendAction({ type: 'stage_select', level: Number(stageSelect.value) }));

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.033, (now - previousTime) / 1000);
  previousTime = now;
  if (game.phase === 'playing') {
    const direction = Math.sign([...keys].reduce((sum, key) => sum + movement[key], 0));
    if (direction) aim(game, game.x + direction * 65);
    const phase = game.phase;
    advance(game, dt);
    if (game.phase !== phase) refresh();
    else {
      flushEvents();
      updateHud();
    }
    waveBanner = Math.max(0, waveBanner - dt);
  }
  byId('announcement').style.opacity = Math.min(1, waveBanner * 1.8);
  renderer.render(game, dt, now / 1000);
  requestAnimationFrame(frame);
}

renderer = createRenderer(canvas, reducedMotion);
new ResizeObserver(() => renderer.resize()).observe(canvas);
refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('village-defense');
