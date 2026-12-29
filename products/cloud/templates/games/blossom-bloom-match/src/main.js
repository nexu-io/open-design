import { bootstrapGameSdk } from './sdk.js';
import { FIELD, FLOWERS, SCORING, STAGES } from './config.js';
import { Garden, runSelfTests } from './game.js';
import { flowerPosition, boardLayout, GardenRenderer } from './renderer.js';
import { GardenAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('garden');
const canvas = byId('field');
const titleScreen = byId('title-screen');
const stages = byId('stages');
const round = byId('round');
const hud = round.querySelector('.hud');
const progress = byId('time-left');
const curtain = byId('curtain');
const mainButton = byId('dialog-primary');
const tip = byId('round-tip');
const audio = new GardenAudio();
const game = new Garden();
const stageNumber = index => String(index + 1).padStart(2, '0');
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
const number = new Intl.NumberFormat('en-US');

let renderer;
let held = null;
let pointer = null;
let hover = -1;
let keyboard = null;
let activeDialog = null;
let dialogAt = 0;
let previousFrame;
let lastTime = -1;

function publicState() {
  const phase = phaseNames[game.phase] || game.phase;
  const position = held?.point;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: position?.x ?? 0, z: position?.y ?? 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null
  };
}

window.__omGame = {
  getState: publicState,
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick,
    moves: game.moves, matched: game.cleared, remaining: game.total - game.cleared,
    combo: game.chain, bestCombo: game.bestChain, timeLeft: game.seconds
  }),
  sendAction,
  runSelfTests
};

renderer = new GardenRenderer(canvas);
new ResizeObserver(() => renderer.resize()).observe(canvas);
STAGES.forEach(({ name }, index) => stages.add(new Option(`${stageNumber(index)}  ·  ${name}`, index)));

function say(message) {
  if (tip.textContent !== message) tip.textContent = message;
}

function refreshHud() {
  const seconds = Math.ceil(game.seconds);
  if (seconds !== lastTime) {
    byId('time').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    hud.toggleAttribute('data-urgent', seconds <= 10);
    lastTime = seconds;
  }
  progress.value = game.seconds;
}

function syncBoard() {
  const remaining = game.total - game.cleared;
  byId('remaining').textContent = remaining === 1 ? '1 bouquet left' : `${remaining} bouquets left`;
  byId('score').textContent = number.format(game.score);
  byId('first-tip').hidden = game.level !== 0 || game.moves > 0;
}

function syncPhase() {
  root.dataset.phase = game.phase;
  titleScreen.hidden = game.phase !== 'title';
  round.hidden = game.phase === 'title';
  const playing = game.phase === 'playing';
  canvas.tabIndex = playing ? 0 : -1;
  byId('pause').disabled = !playing;
  if (playing || game.phase === 'title') {
    curtain.hidden = true;
    activeDialog = null;
    root.querySelector('#sound').inert = false;
    round.inert = false;
  }
}

function showDialog() {
  if (!curtain.hidden) return;
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const finalStage = game.level === STAGES.length - 1;
  activeDialog = paused ? 'resume' : won && !finalStage ? 'next_level' : won ? 'stages' : 'restart';
  byId('dialog-kicker').textContent = paused ? 'TAKE A BREATHER' : `STAGE ${stageNumber(game.level)}`;
  byId('dialog-title').textContent = paused ? 'Paused' : won ? (finalStage ? 'Full bloom!' : 'Shelf clear!') : 'Time’s up';
  const bonus = Math.ceil(game.seconds) * SCORING.second;
  byId('dialog-body').textContent = paused ? STAGES[game.level].name : won
    ? `${number.format(game.score)} points · ${number.format(bonus)} time bonus`
    : `${game.total - game.cleared} bouquets left to clear.`;
  mainButton.textContent = paused ? 'Resume' : won ? (finalStage ? 'Choose a stage' : 'Next stage') : 'Try again';
  byId('retry').hidden = !paused;
  byId('stages-back').hidden = won && finalStage;
  round.inert = true;
  byId('sound').inert = true;
  curtain.hidden = false;
  if (document.hasFocus()) mainButton.focus({ preventScroll: true });
}

function begin(level, phase = 'playing') {
  if (!game.load(level, phase)) return false;
  cancelSelection();
  keyboard = null;
  renderer.reset();
  stages.value = String(level);
  byId('stage-number').textContent = stageNumber(level);
  byId('stage-name').textContent = STAGES[level].name;
  progress.max = STAGES[level].seconds;
  lastTime = -1;
  refreshHud();
  syncBoard();
  syncPhase();
  say('Match three in one pot.');
  if (phase === 'playing') audio.play('start');
  return true;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  switch (data?.type) {
    case 'start':
      return begin(data.level === undefined ? game.level : data.level - 1);
    case 'restart':
      return begin(game.level);
    case 'next_level':
      return game.phase === 'victory' && begin(game.level + 1);
    case 'stages':
      return begin(game.level, 'title');
    case 'pause':
      if (!game.pause()) return false;
      cancelSelection();
      syncPhase();
      showDialog();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      syncPhase();
      return true;
    case 'move':
      return transfer(data.from, data.slot, data.to);
    default:
      return false;
  }
}

function playEvents() {
  for (const event of game.takeEvents()) {
    renderer.react(event, game.pots.length);
    audio.play(event.type, event);
    if (event.type === 'match') say(event.chain > 1 ? `Combo ×${event.chain}!` : 'Bouquet matched!');
    if (event.type === 'win' || event.type === 'loss') {
      syncPhase();
      cancelSelection();
      dialogAt = performance.now() + (event.type === 'win' ? 660 : 120);
    }
  }
}

function transfer(from, slot, to) {
  const moved = game.move(from, slot, to);
  if (!moved) return false;
  cancelSelection();
  say('Match three in one pot.');
  syncBoard();
  playEvents();
  return true;
}

function cancelSelection() {
  const id = pointer?.id;
  pointer = held = null;
  hover = -1;
  root.removeAttribute('data-dragging');
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function locate(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * FIELD.width / bounds.width,
    y: (event.clientY - bounds.top) * FIELD.height / bounds.height
  };
}

function drop(to) {
  if (!held || to < 0 || to === held.from) return false;
  if (transfer(held.from, held.slot, to)) return true;
  if (game.pots[to]?.length === FIELD.capacity) {
    audio.play('reject');
    say('That pot is full.');
  }
  return false;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  keyboard = null;
  audio.unlock();
  const point = locate(event);
  const flower = renderer.pickFlower(game.pots, point);
  const target = renderer.pickPot(game.pots.length, point);
  if (!held && !flower) return;
  pointer = { id: event.pointerId, point, flower, target, wasHeld: Boolean(held), dragging: false };
  canvas.setPointerCapture(event.pointerId);
  if (!held) {
    held = flower;
    audio.play('lift', flower);
  }
});

canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = locate(event);
  if (!pointer.dragging && Math.hypot(point.x - pointer.point.x, point.y - pointer.point.y) < 7) return;
  if (!pointer.dragging && pointer.flower) held = pointer.flower;
  pointer.dragging = true;
  held.point = { x: point.x, y: point.y - (event.pointerType === 'mouse' ? 0 : 22) };
  hover = renderer.pickPot(game.pots.length, point);
  root.setAttribute('data-dragging', '');
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const interaction = pointer;
  pointer = null;
  root.removeAttribute('data-dragging');
  hover = -1;
  if (interaction.dragging) {
    drop(renderer.pickPot(game.pots.length, locate(event)));
    cancelSelection();
  } else if (interaction.wasHeld) {
    if (interaction.target === held.from) cancelSelection();
    else drop(interaction.target);
  }
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (pointer?.id === event.pointerId) cancelSelection();
  });
}

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  audio.unlock();
  keyboard ||= { pot: 0, slot: 0 };
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    keyboard.pot = (keyboard.pot + game.pots.length + (event.key === 'ArrowLeft' ? -1 : 1)) % game.pots.length;
    keyboard.slot = 0;
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const count = Math.max(1, game.pots[keyboard.pot].length);
    keyboard.slot = (keyboard.slot + count + (event.key === 'ArrowUp' ? -1 : 1)) % count;
  } else if (held) {
    if (keyboard.pot === held.from) cancelSelection();
    else if (drop(keyboard.pot)) keyboard.slot = 0;
  } else {
    const { pot, slot } = keyboard;
    const flower = game.pots[pot][slot];
    if (flower) {
      held = { from: pot, slot, flower };
      audio.play('lift', held);
    }
  }
  if (game.phase !== 'playing') return;
  if (held) {
    const center = flowerPosition(boardLayout(game.pots.length)[keyboard.pot], keyboard.slot);
    held.point = { x: center.x, y: center.y - 18 };
  }
  const flower = FLOWERS[game.pots[keyboard.pot][keyboard.slot]];
  const position = `Pot ${keyboard.pot + 1}${flower ? `, ${flower.name}` : ', empty'}.`;
  say(held ? `Holding ${FLOWERS[held.flower].name.toLowerCase()}. ${position}` : position);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (held) cancelSelection();
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') {
      sendAction('resume');
      canvas.focus({ preventScroll: true });
    }
  }
  if (event.key === 'Tab' && !curtain.hidden) {
    const actions = [...curtain.querySelectorAll('button:not([hidden])')];
    const index = actions.indexOf(document.activeElement);
    event.preventDefault();
    actions[(index + actions.length + (event.shiftKey ? -1 : 1)) % actions.length].focus();
  }
});

function bindButton(id, action) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    if (!sendAction(action())) return;
    if (game.phase === 'playing') canvas.focus({ preventScroll: true });
    else if (game.phase === 'title') stages.focus({ preventScroll: true });
  });
}

bindButton('play', () => ({ type: 'start', level: Number(stages.value) + 1 }));
bindButton('pause', () => 'pause');
bindButton('dialog-primary', () => activeDialog);
bindButton('retry', () => 'restart');
bindButton('stages-back', () => 'stages');
byId('sound').addEventListener('click', event => {
  audio.enabled = !audio.enabled;
  event.currentTarget.setAttribute('aria-pressed', String(!audio.enabled));
  event.currentTarget.setAttribute('aria-label', audio.enabled ? 'Mute sound' : 'Unmute sound');
  audio.unlock();
  if (audio.enabled) audio.play('lift');
});
stages.addEventListener('change', () => begin(Number(stages.value), 'title'));
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = Math.max(0, Math.min(FIELD.maxStep, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  game.update(dt);
  playEvents();
  refreshHud();
  if ((game.phase === 'victory' || game.phase === 'gameover') && now >= dialogAt) showDialog();
  renderer.draw(game, dt, held, hover, keyboard);
  requestAnimationFrame(frame);
}

begin(0, 'title');
requestAnimationFrame(frame);
bootstrapGameSdk('blossom-bloom-match');
