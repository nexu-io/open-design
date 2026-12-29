import { bootstrapGameSdk } from './sdk.js';
import { BOARD, COLORS, LEVELS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { DepotAudio } from './audio.js';

const element = id => document.getElementById(id);
const canvas = element('board');
const picker = element('stage-picker');
const title = element('title-card');
const hud = element('hud');
const modal = element('modal-layer');
const dialogMain = element('dialog-main');
const dialogSecondary = element('dialog-secondary');
const toolbar = document.querySelector('.toolbar');
const pause = element('pause');
const sound = element('sound');
const play = element('play');
const help = element('parking-help');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new DepotAudio();
let lastView = '';
let lastInfo = '';

LEVELS.forEach((level, i) => picker.add(new Option(`${String(i + 1).padStart(2, '0')} · ${level.name}`, i)));

function refresh() {
  const { phase, index, level, served, total, score, motion, lead } = game;
  const onTitle = phase === 'ready';
  const hasDialog = ['paused', 'win', 'loss'].includes(phase);
  const view = `${phase}:${index}`;
  if (view !== lastView) {
    const previousPhase = lastView.split(':')[0];
    lastView = view;
    title.hidden = !onTitle;
    hud.hidden = onTitle;
    modal.hidden = !hasDialog;
    toolbar.hidden = hasDialog;
    pause.hidden = phase !== 'playing';
    help.hidden = phase !== 'playing';
    picker.value = index;
    element('stage-number').textContent = `STAGE ${String(index + 1).padStart(2, '0')} / ${LEVELS.length}`;
    element('stage-name').textContent = level.name;
    if (hasDialog) {
      const final = index === LEVELS.length - 1;
      const messages = {
        paused: ['ON BREAK', 'Paused', 'Your buses will be here when you return.', 'RESUME', 'Stage select'],
        win: ['ALL ABOARD', final ? 'All routes cleared' : 'Stage clear', `${total} passengers boarded · ${score.toLocaleString()} points`,
          final ? 'STAGE SELECT' : 'NEXT STAGE', final ? 'Replay stage' : 'Stage select'],
        loss: ['BAYS FULL', 'Gridlock', game.reason, 'TRY AGAIN', 'Stage select'],
      };
      const [overline, headline, description, primary, secondary] = messages[phase];
      element('dialog-label').textContent = overline;
      element('dialog-title').textContent = headline;
      element('dialog-description').textContent = description;
      dialogMain.textContent = primary;
      dialogSecondary.textContent = secondary;
      dialogMain.focus({ preventScroll: true });
    } else if (['paused', 'win', 'loss'].includes(previousPhase)) {
      (onTitle ? play : pause).focus({ preventScroll: true });
    }
  }
  const info = `${view}:${served}:${score}:${motion?.type}`;
  if (info === lastInfo) return;
  lastInfo = info;
  element('boarded').textContent = `${served}/${total} aboard`;
  element('score').textContent = `${score.toLocaleString()} pts`;
  element('meter').style.width = `${100 * served / total}%`;
  if (motion?.type === 'boarding') help.textContent = 'Passengers boarding…';
  else if (motion) help.textContent = 'Bus in motion…';
  else if (index === 0) help.textContent = 'Tap a bus at the front of its lane.';
  else if (lead) help.textContent = `Find a ${COLORS[lead].name.toLowerCase()} bus for the queue.`;
}

function load(index, phase) {
  game.load(index, phase);
  renderer.reset();
  lastInfo = '';
  refresh();
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  switch (type) {
    case 'start': {
      const index = data.level === undefined ? game.index : Number(data.level) - 1;
      if (!Number.isInteger(index) || !LEVELS[index]) return false;
      load(index, 'playing');
      return true;
    }
    case 'restart':
      load(game.index, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'win' || game.index >= LEVELS.length - 1) return false;
      load(game.index + 1, 'playing');
      return true;
    case 'select_level': {
      const index = Number(data.level) - 1;
      if (game.phase !== 'ready' || !Number.isInteger(index) || !LEVELS[index]) return false;
      load(index, 'ready');
      return true;
    }
    case 'title':
      load(game.index, 'ready');
      return true;
    case 'dispatch':
      return game.dispatch(data.busId ?? data.id ?? game.lanes[data.lane]?.[0]?.id);
    case 'tap': {
      const bus = game.busAt(data.x, data.y);
      return Boolean(bus && game.dispatch(bus.id));
    }
    default:
      return false;
  }
  refresh();
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function boardPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * BOARD.width / rect.width,
    y: (event.clientY - rect.top) * BOARD.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  sendAction({ type: 'tap', ...boardPoint(event) });
});
canvas.addEventListener('pointermove', event => {
  const { x, y } = boardPoint(event);
  const bus = game.phase === 'playing' && !game.motion && game.busAt(x, y);
  renderer.hovered = bus && game.lanes[bus.column][0] === bus ? bus.id : null;
  canvas.style.cursor = renderer.hovered ? 'pointer' : '';
});
canvas.addEventListener('pointerleave', () => {
  renderer.hovered = null;
  canvas.style.cursor = '';
});

picker.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(picker.value) + 1 }));
play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
  pause.focus({ preventScroll: true });
});
pause.addEventListener('click', () => sendAction('pause'));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', 'Mute sound');
});

dialogMain.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (game.index === LEVELS.length - 1) sendAction('title');
  else sendAction('next_level');
});
dialogSecondary.addEventListener('click', () => {
  sendAction(game.phase === 'win' && game.index === LEVELS.length - 1 ? 'restart' : 'title');
});

document.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const first = event.shiftKey ? dialogSecondary : dialogMain;
    const last = event.shiftKey ? dialogMain : dialogSecondary;
    if (document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  const lane = ['a', 'b', 'c', 'd'].indexOf(event.key.toLowerCase());
  if (lane >= 0 && !event.altKey && !event.ctrlKey && !event.metaKey && game.phase === 'playing') {
    audio.unlock();
    sendAction({ type: 'dispatch', lane });
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let previous = null;
function frame(now) {
  const dt = previous === null ? 0 : Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event);
  }
  refresh();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

sound.setAttribute('aria-label', 'Mute sound');
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
refresh();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('bus-queue-sort');
