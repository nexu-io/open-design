import { bootstrapGameSdk } from './sdk.js';
import { ELEMENTS, RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TowerAudio } from './audio.js';

const game = new Game();
let drag = null;
let selected = null;
let cursor = null;
let notice = '', noticeUntil = 0;
let resultAction = 'resume';
const resetActions = new Set(['start', 'restart', 'title', 'next_level', 'select_stage', 'select_mode']);

function sendAction(action) {
  const before = game.phase;
  if (!game.action(action)) return false;
  const type = typeof action === 'string' ? action : action.type;
  if (resetActions.has(type)) {
    renderer.reset();
    notice = '';
    noticeUntil = 0;
    cursor = null;
  }
  if (before !== game.phase || resetActions.has(type)) {
    drag = selected = null;
  }
  if (type === 'start' || type === 'restart' || type === 'next_level') audio.play('start');
  paintHud();
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

const id = value => document.getElementById(value);
const canvas = id('battlefield');
const renderer = new Renderer(canvas);
const audio = new TowerAudio();
const shop = [...document.querySelectorAll('[data-element]')];
const modes = [...document.querySelectorAll('[data-mode]')];
const ui = Object.fromEntries([
  'title-screen', 'battle-ui', 'result', 'stage-number', 'stage-name', 'stage-select', 'prev-stage', 'next-stage',
  'battle-stage-number', 'battle-stage-name', 'gold', 'core', 'score', 'wave-button', 'wave-label', 'wave-progress',
  'shop-hint', 'result-title', 'result-detail', 'result-primary', 'result-secondary', 'announcement',
].map(name => [name, id(name)]));
for (const [index, stage] of STAGES.entries()) {
  ui['stage-select'].add(new Option((index + 1) + ' · ' + stage.name, index + 1));
}

const write = (node, value) => { if (node.textContent !== String(value)) node.textContent = value; };
const number = value => String(value).padStart(2, '0');
let hudPhase;

function paintHud() {
  const phase = game.phase;
  const title = phase === 'title', playing = phase === 'playing';
  if (hudPhase !== phase) {
    ui['title-screen'].hidden = !title;
    ui['battle-ui'].hidden = title;
    ui['battle-ui'].inert = !playing;
    ui.result.hidden = title || playing;
    canvas.tabIndex = playing ? 0 : -1;
    if (title && hudPhase) id('play').focus();
    if (!title && !playing) ui['result-primary'].focus();
    if (playing && hudPhase) canvas.focus({ preventScroll: true, focusVisible: false });
    hudPhase = phase;
  }

  const full = game.towers.every(Boolean);
  const numberText = 'STAGE ' + number(game.index + 1);
  if (title) {
    write(ui['stage-number'], numberText + ' / ' + STAGES.length);
    write(ui['stage-name'], game.stage.name);
    ui['stage-select'].value = game.index + 1;
    ui['prev-stage'].disabled = game.index === 0;
    ui['next-stage'].disabled = game.index === STAGES.length - 1;
    for (const button of modes) button.setAttribute('aria-pressed', button.dataset.mode === game.mode);
    return;
  }

  write(ui['battle-stage-number'], numberText + (game.mode === 'veteran' ? ' · VETERAN' : ''));
  write(ui['battle-stage-name'], game.stage.name);
  write(ui.gold, game.gold);
  write(ui.core, game.core + '/' + RULES.core);
  write(ui.score, game.score);
  const upcoming = game.wave + (game.active ? 0 : 1);
  write(ui['wave-label'], 'WAVE ' + Math.min(upcoming, game.stage.waves.length) + ' / ' + game.stage.waves.length);
  const total = (game.wave ? RULES.waveBreak : RULES.firstWaveDelay);
  const progress = game.active ? (game.enemies.length + game.queue.length) / Math.max(1, game.stage.waves[game.wave - 1]
    .reduce((sum, packet) => sum + packet[1], 0)) : 1 - game.remaining / total;
  ui['wave-progress'].style.transform = 'scaleX(' + Math.min(1, Math.max(.02, progress)) + ')';
  ui['wave-button'].disabled = !playing || game.active;
  write(ui['wave-button'], game.active ? 'Incoming' : 'Send wave · ' + Math.max(0, Math.ceil(game.remaining)) + 's');
  write(ui['shop-hint'], game.elapsed < noticeUntil ? notice : full ? 'Pads full · merge to free one' : 'Drag matching tiers together');
  for (const button of shop) {
    const cost = game.cost(button.dataset.element);
    button.disabled = !playing || full || game.gold < cost;
    write(button.lastElementChild, cost + ' GOLD');
  }

  if (playing) return;
  const won = phase === 'victory', paused = phase === 'paused';
  const finalStage = game.index === STAGES.length - 1;
  resultAction = paused ? 'resume' : won ? (finalStage ? 'title' : 'next_level') : 'restart';
  write(ui['result-title'], paused ? 'Battle paused' : won ? (finalStage ? 'Citadel secured' : 'Stage cleared') : 'Core shattered');
  write(ui['result-detail'], paused ? game.stage.name : game.score + ' score · ' + game.kills + ' defeated');
  write(ui['result-primary'], paused ? 'Resume battle' : won ? (finalStage ? 'Stage select' : 'Next stage') : 'Try again');
  write(ui['result-secondary'], paused || won ? 'Stage select' : 'Choose stage');
  ui['result-secondary'].hidden = won && finalStage;
}

function announce(message) {
  write(ui.announcement, message);
}

function hint(message) {
  notice = message;
  noticeUntil = game.elapsed + 2.6;
  announce(message);
}

function settle(from, to) {
  if (from === to || to === -1) return false;
  const target = game.towers[to];
  const success = sendAction({ type: target ? 'merge' : 'move', from, to });
  if (!success) {
    hint('Match tiers 1–' + (RULES.maxTier - 1) + ' to merge');
  } else if (target) {
    hint('Tier ' + target.tier + ' ' + ELEMENTS[target.type].name + ' forged');
  }
  return success;
}

function slotAt(x, y) {
  return game.stage.pads.findIndex(([px, py], i) =>
    Math.abs(x - px) <= 30 && y >= py - (game.towers[i] ? 43 : 22) && y <= py + 23);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  const { x, y } = renderer.point(event), from = slotAt(x, y);
  cursor = null;
  if (!game.towers[from] && selected === null) return;
  event.preventDefault();
  audio.unlock();
  drag = { from, id: event.pointerId, x, y, startX: x, startY: y, moved: false, over: from };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const { x, y } = renderer.point(event);
  Object.assign(drag, { x, y, over: slotAt(x, y) });
  drag.moved ||= Math.hypot(drag.startX - x, drag.startY - y) > 7;
});
canvas.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  const { x, y } = renderer.point(event), to = slotAt(x, y);
  const { from, moved } = drag;
  drag = null;
  if (moved || (game.towers[from] && from !== to)) {
    if (game.towers[from]) settle(from, to);
    selected = null;
  } else if (selected !== null && selected !== to) {
    const placed = settle(selected, to);
    selected = !placed && game.towers[to] ? to : null;
  } else {
    selected = game.towers[to] && selected !== to ? to : null;
  }
});
function cancelDrag(event) {
  if (drag?.id === event.pointerId) drag = null;
}
canvas.addEventListener('pointercancel', cancelDrag);
canvas.addEventListener('lostpointercapture', cancelDrag);

function buy(element) {
  audio.unlock();
  if (sendAction({ type: 'summon', element })) return;
  hint(game.towers.every(Boolean) ? 'Merge turrets to free a pad' : 'Earn gold by defeating enemies');
}

function activate(action) {
  audio.unlock();
  sendAction(action);
}

const selectStage = level => sendAction({ type: 'select_stage', level });
ui['stage-select'].addEventListener('change', event => selectStage(Number(event.target.value)));
ui['prev-stage'].addEventListener('click', () => selectStage(game.index));
ui['next-stage'].addEventListener('click', () => selectStage(game.index + 2));
for (const button of modes) button.addEventListener('click', () => sendAction({ type: 'select_mode', mode: button.dataset.mode }));
for (const button of shop) button.addEventListener('click', () => buy(button.dataset.element));
id('play').addEventListener('click', () => activate('start'));
id('pause').addEventListener('click', () => activate('pause'));
id('sound').addEventListener('click', event => event.currentTarget.setAttribute('aria-pressed', audio.toggle()));
ui['wave-button'].addEventListener('click', () => activate('next_wave'));
ui['result-primary'].addEventListener('click', () => activate(resultAction));
ui['result-secondary'].addEventListener('click', () => activate('title'));

const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (game.phase === 'playing' && (selected !== null || drag)) drag = selected = null;
    else if (game.phase === 'playing' || game.phase === 'paused') activate(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing' || event.repeat) return;
  const element = { Digit1: 'laser', Digit2: 'frost', Digit3: 'cannon' }[event.code];
  if (element) {
    buy(element);
  } else if (event.target === canvas && Object.hasOwn(directions, event.code)) {
    event.preventDefault();
    cursor = cursor === null ? 0 : (cursor + directions[event.code] + game.towers.length) % game.towers.length;
    const tower = game.towers[cursor];
    announce('Pad ' + (cursor + 1) + (tower ? ' · Tier ' + tower.tier + ' ' + ELEMENTS[tower.type].name : ' · empty'));
  } else if (event.target === canvas && (event.code === 'Enter' || event.code === 'Space')) {
    event.preventDefault();
    cursor ??= 0;
    if (selected !== null && selected !== cursor) {
      if (settle(selected, cursor)) selected = null;
    } else {
      selected = game.towers[cursor] && selected !== cursor ? cursor : null;
    }
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) sendAction('pause'); });
new ResizeObserver(() => renderer.resize()).observe(canvas);

let previous = null, lastHud = -Infinity;
function frame(now) {
  const dt = previous === null ? 0 : Math.min(.04, Math.max(0, (now - previous) / 1000));
  const before = game.phase;
  previous = now;
  game.step(dt);
  const events = game.drainEvents();
  if (events.length) {
    renderer.receive(events);
    for (const { kind, type, wave } of events) {
      audio.play(kind, type);
      if (kind === 'wave') announce('Wave ' + wave + ' incoming');
    }
  }
  if (before !== game.phase) {
    selected = drag = null;
    audio.play(game.getState().result);
    paintHud();
  } else if (game.phase === 'playing' && now - lastHud >= 90) {
    lastHud = now;
    paintHud();
  }
  renderer.render(game, dt, drag, selected, cursor);
  requestAnimationFrame(frame);
}
paintHud();
renderer.render(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('merge-tower-defense');
