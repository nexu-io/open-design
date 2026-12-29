import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Game, runSelfTests, clamp } from './game.js';
import { Renderer } from './renderer.js';
import { DungeonAudio } from './audio.js';

const game = new Game();
const renderer = new Renderer(document.querySelector('#field'));
const audio = new DungeonAudio();
const root = document.querySelector('.game');
const byId = id => document.getElementById(id);
const cover = byId('cover');
const hud = byId('hud');
const touch = byId('touch');
const primary = byId('primary');
const secondary = byId('secondary');
const stages = byId('stages');
const hearts = byId('hearts');
const buttons = [...touch.querySelectorAll('[data-hold]')];
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const keys = new Map([
  ['ArrowLeft', 'left'], ['KeyA', 'left'], ['ArrowRight', 'right'], ['KeyD', 'right'],
  ['Space', 'jump'], ['ArrowUp', 'jump'], ['KeyW', 'jump'],
  ['KeyX', 'attack'], ['KeyJ', 'attack'], ['KeyS', 'attack'], ['ArrowDown', 'attack'],
]);
const keyboard = new Set();
const pointers = new Map();
const menu = {
  title: ['Tiny Hero<br><em>Quest</em>', 'Find the rune. Open the gate.', 'Play'],
  paused: ['Quest paused', 'Your expedition is on hold.', 'Resume'],
  victory: ['Gate opened', '', 'Next stage'],
  gameover: ['Quest ended', 'The dungeon awaits another attempt.', 'Try again'],
};
const scoreLabel = byId('score');
const objective = byId('objective');
let lastHud = '';

LEVELS.forEach((level, index) => {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = String(index + 1).padStart(2, '0') + '  ·  ' + level.name;
  stages.append(option);
});
for (let i = 0; i < RULES.hearts; i++) {
  const heart = document.createElement('span');
  heart.className = 'heart';
  hearts.append(heart);
}

function updateHud() {
  const { score, rune, hint, player, index } = game;
  const signature = [score, rune, hint, player.health, index].join('/');
  if (signature === lastHud) return;
  lastHud = signature;
  scoreLabel.textContent = String(score).padStart(5, '0');
  scoreLabel.setAttribute('aria-label', 'Score ' + score);
  hearts.setAttribute('aria-label', player.health + ' of ' + RULES.hearts + ' hearts');
  [...hearts.children].forEach((heart, i) => heart.classList.toggle('empty', i >= player.health));
  objective.textContent = (index + 1) + ' · ' + (rune ? 'Gate open' : hint ? 'Rune required' : 'Find the rune');
  objective.toggleAttribute('data-unlocked', rune);
}

function updateScreen(focus = false) {
  const { phase, index } = game;
  const final = phase === 'victory' && index === LEVELS.length - 1;
  const showMenu = phase !== 'playing';
  root.dataset.phase = phaseNames[phase];
  cover.hidden = !showMenu;
  hud.hidden = touch.hidden = showMenu;
  if (!showMenu) {
    if (focus) document.activeElement?.blur();
    updateHud();
    return;
  }
  const [title, subtitle, label] = menu[phase];
  byId('title').innerHTML = final ? 'Crown reclaimed' : title;
  byId('subtitle').textContent = phase === 'victory'
    ? (final ? 'Expedition complete' : game.level.name + ' cleared') + ' · ' + game.score.toLocaleString() + ' pts'
    : phase === 'gameover' ? subtitle + '  ·  ' + game.score.toLocaleString() + ' pts' : subtitle;
  byId('chapter').textContent = phase === 'title' ? 'The Dungeon Expedition' : 'Stage ' + (index + 1) + ' · ' + game.level.name;
  byId('stage-select').hidden = byId('controls-guide').hidden = phase !== 'title';
  primary.textContent = final ? 'Play again' : label;
  secondary.hidden = phase === 'title';
  if (focus) primary.focus({ preventScroll: true });
}

function clearInput() {
  keyboard.clear();
  pointers.clear();
  game.clearControls();
  buttons.forEach(button => button.removeAttribute('data-active'));
}

function sendAction(action) {
  const before = game.phase;
  const previousLevel = game.level;
  switch (action) {
    case 'start': game.start(); break;
    case 'restart': game.restart(); break;
    case 'pause': game.setPaused(true); break;
    case 'resume': game.setPaused(false); break;
    case 'next_level': game.next(); break;
    case 'title': game.select(game.index); break;
    default: game.action(action); return;
  }
  if (['start', 'restart'].includes(action) || game.level !== previousLevel || action === 'title') {
    clearInput();
    renderer.reset();
    if (game.phase === 'playing') audio.play('start');
  }
  if (game.phase !== before || action === 'restart' || action === 'start') {
    clearInput();
    updateScreen(true);
  }
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : game.player.x, z: game.phase === 'title' ? 0 : game.player.y } },
    phase: phaseNames[game.phase],
    result: game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null,
  }),
  getStats: () => ({
    score: game.score, level: game.index + 1, health: game.player.health, combo: game.combo,
    defeated: game.defeated, treasures: Number(game.chest), rune: Number(game.rune),
    seconds: game.time, tick: game.tick,
  }),
  sendAction,
  runSelfTests,
};

function syncControls() {
  const held = new Set([...Array.from(keyboard, code => keys.get(code)), ...pointers.values()]);
  for (const name of ['left', 'right', 'jump', 'attack']) game.control(name, held.has(name));
  buttons.forEach(button => button.toggleAttribute('data-active', held.has(button.dataset.hold)));
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (game.phase === 'playing' && keys.has(event.code) &&
      !(event.code === 'Space' && event.target instanceof HTMLButtonElement && event.target === byId('pause'))) {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      keyboard.add(event.code);
      syncControls();
    }
  }
});
window.addEventListener('keyup', event => { if (keyboard.delete(event.code)) syncControls(); });
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

for (const button of buttons) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.phase !== 'playing') return;
    event.preventDefault();
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, button.dataset.hold);
    syncControls();
  });
  const release = event => { if (pointers.delete(event.pointerId)) syncControls(); };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, release);
  button.addEventListener('click', event => {
    if (!event.detail) { audio.unlock(); game.action(button.dataset.hold); }
  });
}
primary.addEventListener('click', () => {
  audio.unlock();
  switch (game.phase) {
    case 'title': sendAction('start'); break;
    case 'paused': sendAction('resume'); break;
    case 'gameover': sendAction('restart'); break;
    case 'victory':
      if (game.index < LEVELS.length - 1) sendAction('next_level');
      else { stages.value = 0; game.select(0); sendAction('start'); }
      break;
  }
});
secondary.addEventListener('click', () => { stages.value = game.index; sendAction('title'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
stages.addEventListener('change', () => game.select(Number(stages.value)));
byId('sound').addEventListener('click', event => {
  audio.setMuted(!audio.muted);
  event.currentTarget.textContent = audio.muted ? 'Sound off' : 'Sound on';
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  event.currentTarget.setAttribute('aria-pressed', audio.muted);
});

let previous;
let accumulator = 0;
function frame(now) {
  const dt = clamp((now - (previous ?? now)) / 1000, 0, RULES.maxFrame);
  previous = now;
  const phase = game.phase;
  if (phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      game.step(RULES.step);
      accumulator -= RULES.step;
    }
  } else accumulator = 0;
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event.type);
  }
  if (game.phase !== phase) {
    clearInput();
    updateScreen(true);
  } else if (phase === 'playing') updateHud();
  audio.score(game.phase === 'playing');
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

updateScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('tiny-hero-quest');
