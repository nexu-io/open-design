import { bootstrapGameSdk } from './sdk.js';
import { CRITTERS, STAGES, WORLD } from './config.js';
import { createGame, startRound, step, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const game = createGame();
const renderer = createRenderer($('arena'));
const audio = createAudio();
const controls = [...document.querySelectorAll('[data-action]')];
const meters = [...document.querySelectorAll('.meter')];
const actions = { a: 'left', d: 'right', w: 'jump', j: 'light', k: 'heavy', l: 'block' };
const gameplay = new Set(Object.values(actions));
const held = new Map();
const queued = new Map();
let selected = 0;
let venue = 0;
let fightNotice = 0;
let previousFrame;
let overlayAction = '';
let hudSnapshot = '';

function clearInput() {
  held.clear();
  queued.clear();
  controls.forEach(button => { button.dataset.held = 'false'; });
}

function showSelection(announce = false) {
  roster.forEach((button, index) => button.setAttribute('aria-pressed', index === selected || (selected === -1 && index === CRITTERS.length)));
  $('upload').disabled = selected === -1;
  if (announce) $('announcement').textContent = selected === -1 ? 'Random critter selected' : CRITTERS[selected].name + ' selected';
}

function showStage() {
  $('stage').value = String(venue);
  $('venue').textContent = String(venue + 1).padStart(2, '0') + ' / ' + STAGES[venue].name;
}

function paintHUD() {
  const timer = Math.ceil(game.time);
  const score = game.score + game.roundScore;
  const values = [timer, score, game.player.health, game.rival.health];
  const snapshot = values.join('|');
  if (snapshot === hudSnapshot) return;
  hudSnapshot = snapshot;
  $('timer').textContent = String(timer).padStart(2, '0');
  $('score').textContent = 'Score ' + score.toLocaleString();
  [game.player, game.rival].forEach((fighter, index) => {
    const health = Math.round(fighter.health / fighter.maxHealth * 100);
    meters[index].firstElementChild.style.width = health + '%';
    meters[index].setAttribute('aria-valuenow', health);
  });
}

function syncScreen() {
  const ready = game.phase === 'title';
  const paused = game.phase === 'paused';
  const result = game.result;
  $('hero').hidden = $('setup').hidden = !ready;
  $('hud').hidden = $('battle-controls').hidden = ready;
  $('overlay').hidden = !paused && !result;
  $('pause').disabled = Boolean(result);
  controls.forEach(button => { button.disabled = game.phase !== 'playing'; });
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  $('player-name').textContent = CRITTERS[game.player.id].name;
  $('rival-name').textContent = CRITTERS[game.rival.id].name;
  $('round-label').textContent = String(game.stageIndex + 1).padStart(2, '0') + ' / ' + STAGES.length;
  if (paused || result) {
    const final = game.stageIndex === STAGES.length - 1;
    const title = paused ? 'Paused' : result === 'win' ? (final ? 'Champion!' : 'You win!') : 'Rival wins';
    $('result-label').textContent = STAGES[game.stageIndex].name;
    $('result-title').textContent = title;
    $('result-detail').textContent = paused ? 'Resume when you’re ready.'
      : game.finish === 'tie' ? 'Time expired. A tie goes to the rival.'
      : (game.finish === 'knockout' ? 'Knockout' : 'Time expired') + ' · ' + (game.score + game.roundScore).toLocaleString() + ' points';
    overlayAction = paused ? 'resume' : result === 'loss' ? 'restart' : final ? 'select' : 'next_level';
    $('result-action').textContent = { resume: 'Resume', restart: 'Try again', select: 'Choose critter', next_level: 'Next arena' }[overlayAction];
    $('announcement').textContent = title;
  }
  hudSnapshot = '';
  paintHUD();
}

function begin(stage, pick, score = 0) {
  if (!startRound(game, stage, pick, score)) return false;
  selected = pick;
  venue = stage;
  showStage();
  showSelection();
  clearInput();
  renderer.clear();
  fightNotice = 0;
  $('round-notice').textContent = 'READY';
  $('announcement').textContent = STAGES[stage].name + '. ' + CRITTERS[game.rival.id].name + ' is your rival.';
  syncScreen();
  return true;
}

function sendAction(action) {
  const command = typeof action === 'string' ? { type: action } : action;
  if (!command || typeof command !== 'object') return false;
  const type = command.type ?? command.action;
  if (type === 'start') return begin(command.stage ?? (command.level === undefined ? venue : command.level - 1), command.critter ?? selected);
  if (type === 'restart') return begin(game.stageIndex, game.pick, game.score);
  if (type === 'next_level') {
    if (game.phase !== 'victory' || game.stageIndex + 1 >= STAGES.length) return false;
    return begin(game.stageIndex + 1, game.pick, game.score + game.roundScore);
  }
  if (type === 'select') {
    game.phase = 'title';
    game.result = null;
    game.finish = null;
    game.events.length = 0;
    $('round-notice').textContent = '';
    clearInput();
    renderer.clear();
    syncScreen();
    $('play').focus();
    return true;
  }
  if (type === 'pause' && game.phase === 'playing') {
    game.phase = 'paused';
    clearInput();
    $('round-notice').textContent = '';
    syncScreen();
    return true;
  }
  if (type === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
    syncScreen();
    return true;
  }
  if (game.phase !== 'playing' || !gameplay.has(type)) return false;
  if (typeof command.pressed === 'boolean') {
    if (command.pressed) held.set('bridge:' + type, type);
    else held.delete('bridge:' + type);
  } else queued.set(type, type === 'left' || type === 'right' || type === 'block' ? .19 : .11);
  return true;
}

window.__omGame = {
  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: phase === 'ready' ? 0 : game.player.x, z: phase === 'ready' ? 0 : game.player.y } },
      phase, result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score + game.roundScore, level: game.stageIndex + 1, tick: game.tick, time: Math.ceil(game.time),
      health: game.player.health, rivalHealth: game.rival.health, hits: game.hits, bestCombo: game.bestCombo,
    };
  },
  sendAction,
  runSelfTests,
};

const portraits = new Map();
const roster = [...CRITTERS.map(critter => critter.name), 'Random'].map((name, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'fighter';
  if (index < CRITTERS.length) {
    const portrait = document.createElement('canvas');
    portrait.width = portrait.height = 64;
    portrait.setAttribute('aria-hidden', 'true');
    portraits.set(index, portrait);
    renderer.portrait(portrait, index);
    button.append(portrait);
  } else {
    const icon = document.createElement('span');
    icon.className = 'random';
    icon.textContent = '?';
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
  }
  const caption = document.createElement('span');
  caption.textContent = name;
  button.append(caption);
  button.addEventListener('click', () => {
    selected = index < CRITTERS.length ? index : -1;
    showSelection(true);
  });
  $('fighters').append(button);
  return button;
});

CRITTERS.forEach((critter, index) => {
  if (critter.image) renderer.setImage(index, critter.image, (ok, current) => {
    if (ok && current) renderer.portrait(portraits.get(index), index);
  });
});
STAGES.forEach((stage, index) => {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = String(index + 1).padStart(2, '0') + ' · ' + stage.name;
  $('stage').append(option);
});
$('stage').addEventListener('change', () => {
  game.stageIndex = venue = Number($('stage').value);
  showStage();
});
$('upload').addEventListener('click', () => $('art-file').click());
$('art-file').addEventListener('change', () => {
  const file = $('art-file').files[0];
  if (!file || selected < 0) return;
  const id = selected;
  const url = URL.createObjectURL(file);
  renderer.setImage(id, url, (ok, current) => {
    URL.revokeObjectURL(url);
    if (!current) return;
    if (ok) renderer.portrait(portraits.get(id), id);
    $('announcement').textContent = ok ? CRITTERS[id].name + ' artwork updated.' : 'This image could not load.';
    if (!ok) $('upload').textContent = 'Retry upload';
    else $('upload').textContent = 'Upload art';
  });
  $('art-file').value = '';
});

$('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
$('sound').addEventListener('click', () => {
  const enabled = audio.toggle();
  $('sound').setAttribute('aria-pressed', enabled);
  $('sound').textContent = enabled ? 'Sound on' : 'Sound off';
});
$('pause').addEventListener('click', () => sendAction(game.phase === 'paused' ? 'resume' : 'pause'));
$('restart').addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
$('select').addEventListener('click', () => sendAction('select'));
$('result-action').addEventListener('click', () => { audio.unlock(); sendAction(overlayAction); });

function tap(type) {
  queued.set(type, .115);
}

function onKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
  if (event.key === 'Escape' && !event.repeat) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  const key = event.key.toLowerCase();
  const type = actions[key];
  if (!type || game.phase !== 'playing') return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  held.set('keyboard:' + key, type);
  if (type !== 'left' && type !== 'right' && type !== 'block') tap(type);
}
window.addEventListener('keydown', onKey);
window.addEventListener('keyup', event => held.delete('keyboard:' + event.key.toLowerCase()));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  previousFrame = null;
});

controls.forEach(button => {
  const type = button.dataset.action;
  const release = event => held.delete('pointer:' + event.pointerId);
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    event.preventDefault();
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    held.set('pointer:' + event.pointerId, type);
    tap(type);
  });
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
  button.addEventListener('click', event => {
    if (event.detail === 0 && game.phase === 'playing') {
      audio.unlock();
      sendAction(type);
    }
  });
});

function getInput(dt) {
  const active = new Set([...held.values(), ...queued.keys()]);
  if (!game.intro && game.freeze <= 0) {
    for (const [type, remaining] of queued) {
      if (remaining <= dt) queued.delete(type);
      else queued.set(type, remaining - dt);
    }
  }
  controls.forEach(button => {
    const pressed = active.has(button.dataset.action) ? 'true' : 'false';
    if (button.dataset.held !== pressed) button.dataset.held = pressed;
  });
  return {
    move: Number(active.has('right')) - Number(active.has('left')),
    jump: active.has('jump'), block: active.has('block'), light: active.has('light'), heavy: active.has('heavy'),
  };
}

new ResizeObserver(renderer.resize).observe($('arena'));
renderer.resize();
showSelection();
showStage();
syncScreen();
renderer.render(game, selected, 0, 0);

function frame(now) {
  const dt = previousFrame == null ? 0 : Math.min(WORLD.maxStep, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  if (game.phase === 'playing') {
    const oldPhase = game.phase;
    const oldHeight = game.player.y;
    step(game, dt, getInput(dt));
    if (oldHeight === 0 && game.player.y > 0) audio.play('jump');
    for (const event of game.events.splice(0)) {
      renderer.burst(event);
      audio.play(event.type);
      if (event.type === 'fight') fightNotice = .48;
    }
    if (oldPhase !== game.phase) {
      clearInput();
      syncScreen();
    } else paintHUD();
    fightNotice = Math.max(0, fightNotice - dt);
    const notice = game.phase === 'playing' ? (game.intro ? 'READY' : fightNotice ? 'CLASH!' : '') : '';
    if ($('round-notice').textContent !== notice) $('round-notice').textContent = notice;
  }
  renderer.render(game, selected, now / 1000, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('ws-e4eb4c78-1943-46e2-8b66-e83458e1d2ca-sv');
