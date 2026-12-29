import { bootstrapGameSdk } from './sdk.js';
import { ANIMALS, STAGES, TRAY_SIZE } from './config.js';
import { Battle, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BattleAudio } from './audio.js';

const battle = new Battle();
window.__omGame = {
  getState: () => battle.getState(),
  getStats: () => battle.getStats(),
  sendAction,
  runSelfTests,
};

const element = id => document.getElementById(id);
const canvas = element('arena');
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = new BattleAudio();
const cabinet = element('cabinet');
const chooser = element('stage');
const pause = element('pause');
const sound = element('sound');
const title = element('title');
const result = element('result');
const resultTitle = element('result-title');
const resultAction = element('result-action');
const announcement = element('announcement');
let outcomeDelay = 0;
let primaryAction = 'resume';
let previousFrame = null;

for (const [index, stage] of STAGES.entries()) {
  chooser.add(new Option(`${String(index + 1).padStart(2, '0')}  ·  ${stage.name}`, index));
}

function focus(node) {
  node.focus({ preventScroll: true });
}

function selectTile(tile) {
  if (!tile) return;
  renderer.focus = tile.id;
  canvas.setAttribute('aria-label', `${ANIMALS[tile.kind].name} tile, ${tile.blocked ? 'covered' : 'available'}`);
}

function refresh(focusChange = false) {
  const { phase, stage, level, score } = battle;
  cabinet.dataset.phase = phase;
  title.hidden = phase !== 'ready';
  pause.hidden = phase !== 'playing';
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  element('location').textContent = phase === 'ready'
    ? '' : `STAGE ${String(level + 1).padStart(2, '0')} · ${stage.name.toUpperCase()}`;
  chooser.value = String(level);
  result.hidden = phase === 'ready' || phase === 'playing' || outcomeDelay > 0;
  if (phase === 'playing') {
    if (focusChange) {
      const open = battle.tiles.find(tile => !tile.removed && !tile.blocked);
      selectTile(open);
      focus(canvas);
    }
    return;
  }
  if (phase === 'ready') {
    canvas.setAttribute('aria-label', 'Animal tile board');
    if (focusChange) focus(element('play'));
    return;
  }
  if (result.hidden) return;

  const won = phase === 'win';
  const paused = phase === 'paused';
  const finalStage = level === STAGES.length - 1;
  element('result-kicker').textContent = paused ? stage.name.toUpperCase() : won ? 'BOSS DEFEATED' : 'TRAY FULL';
  resultTitle.textContent = paused ? 'Paused' : won ? (finalStage ? 'Wilds saved!' : 'Victory!') : 'So close!';
  element('result-copy').textContent = paused ? 'Your battle is waiting.' : won
    ? `${stage.boss} is down. You earned ${score.toLocaleString('en-US')} points.`
    : `Make a triple before all ${TRAY_SIZE} slots fill.`;
  primaryAction = paused ? 'resume' : won ? (finalStage ? 'title' : 'next_level') : 'restart';
  resultAction.textContent = paused ? 'RESUME' : won ? (finalStage ? 'STAGE SELECT' : 'NEXT STAGE') : 'TRY AGAIN';
  element('return').hidden = won && finalStage;
  if (focusChange) focus(resultTitle);
}

function sendAction(action, options) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const detail = typeof options === 'number' ? (type === 'pick' || type === 'tap' ? { id: options } : { level: options })
    : options ?? action?.payload ?? action ?? {};
  if (type === 'pick' || type === 'tap') {
    if (!Number.isInteger(detail.id)) return false;
    const event = battle.action(type, detail);
    if (!event) return false;
    renderer.focus = -1;
    renderer.hover = -1;
    audio.pick(event.tile.kind, battle.tray.filter(tile => tile.kind === event.tile.kind).length);
    if (event.damage) audio.charge(event.tile.kind, event.combo);
    renderer.picked(event, battle, combo => audio.strike(combo));
    announcement.textContent = event.damage
      ? `${ANIMALS[event.tile.kind].name} triple dealt ${event.damage} damage. ${battle.hp} boss health left.`
      : `${ANIMALS[event.tile.kind].name} added. ${battle.tray.length} of ${TRAY_SIZE} slots filled.`;
    if (battle.phase !== 'playing') {
      outcomeDelay = battle.phase === 'win' ? .94 : .36;
      refresh();
    }
    return true;
  }
  if (!battle.action(type, detail)) return false;
  if (type !== 'pause' && type !== 'resume') {
    renderer.reset();
    outcomeDelay = 0;
    announcement.textContent = '';
  }
  refresh(type !== 'select');
  return true;
}

canvas.addEventListener('pointerdown', event => {
  if (battle.phase !== 'playing' || event.button !== 0 || !event.isPrimary) return;
  event.preventDefault();
  focus(canvas);
  audio.unlock();
  const tile = renderer.hit(battle.tiles, ...renderer.point(event));
  if (!tile) return;
  if (tile.blocked) {
    audio.blocked();
    announcement.textContent = 'This tile is covered. Pick an exposed tile first.';
    return;
  }
  sendAction('pick', tile.id);
});
canvas.addEventListener('pointermove', event => {
  if (battle.phase !== 'playing' || event.pointerType === 'touch') return;
  const tile = renderer.hit(battle.tiles, ...renderer.point(event));
  renderer.hover = tile && !tile.blocked ? tile.id : -1;
  canvas.style.cursor = renderer.hover >= 0 ? 'pointer' : 'default';
});
canvas.addEventListener('pointerleave', () => {
  renderer.hover = -1;
  canvas.style.cursor = 'default';
});
canvas.addEventListener('focus', () => {
  if (battle.phase === 'playing' && renderer.focus === -1) {
    selectTile(battle.tiles.find(tile => !tile.removed && !tile.blocked));
  }
});
canvas.addEventListener('blur', () => { renderer.focus = -1; });

const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};
canvas.addEventListener('keydown', event => {
  if (battle.phase !== 'playing') return;
  const direction = directions[event.key];
  const confirm = event.key === 'Enter' || event.code === 'Space';
  if (!direction && !confirm) return;
  event.preventDefault();
  const open = battle.tiles.filter(tile => !tile.removed && !tile.blocked);
  const current = open.find(tile => tile.id === renderer.focus);
  if (!current) {
    selectTile(open[0]);
    return;
  }
  if (confirm) {
    audio.unlock();
    sendAction('pick', current.id);
    if (battle.phase === 'playing') selectTile(battle.tiles.find(tile => !tile.removed && !tile.blocked));
    return;
  }
  const [dx, dy] = direction;
  let nearest;
  let best = Infinity;
  for (const tile of open) {
    const x = tile.x - current.x;
    const y = tile.y - current.y;
    const forward = x * dx + y * dy;
    if (forward <= 0) continue;
    const distance = forward + Math.abs(x * dy - y * dx) * 2.2;
    if (distance < best) {
      best = distance;
      nearest = tile;
    }
  }
  selectTile(nearest);
});

element('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
chooser.addEventListener('change', () => sendAction('select', Number(chooser.value)));
pause.addEventListener('click', () => sendAction('pause'));
sound.addEventListener('click', async () => {
  const enabled = audio.toggle();
  sound.setAttribute('aria-pressed', String(enabled));
  element('sound-label').textContent = enabled ? 'Sound on' : 'Sound off';
  if (enabled) {
    await audio.unlock();
    audio.charge(0, 1);
  }
});
resultAction.addEventListener('click', () => {
  audio.unlock();
  sendAction(primaryAction);
});
element('return').addEventListener('click', () => sendAction('title'));
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat) return;
  if (battle.phase === 'playing') sendAction('pause');
  else if (battle.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => { previousFrame = null; });

const observer = new ResizeObserver(() => renderer.resize());
observer.observe(cabinet);
renderer.resize();
refresh();

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.max(0, Math.min(.04, (now - previousFrame) / 1000));
  previousFrame = now;
  battle.step(dt);
  if (outcomeDelay > 0) {
    outcomeDelay = Math.max(0, outcomeDelay - dt);
    if (outcomeDelay === 0) {
      audio.outcome(battle.phase);
      refresh(true);
    }
  }
  renderer.draw(battle, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('monster-tile-sheep');
