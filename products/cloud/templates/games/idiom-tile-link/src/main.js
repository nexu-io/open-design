import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES, SHOWCASE, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { GardenAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = new Game();

function getState() {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.stageIndex + 1, tick: game.tick,
    cleared: game.matched.length * 4, combo: game.combo, bestCombo: game.bestCombo,
    mistakes: game.mistakes, hints: game.hints, timeRemaining: Math.ceil(game.remaining),
  };
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const ui = Object.fromEntries([
  'game', 'canvas', 'title', 'stage', 'previous', 'next', 'stage-name', 'stage-count', 'stage-detail',
  'garden', 'timed', 'play', 'showcase', 'round', 'round-label', 'round-name', 'score', 'progress',
  'third-label', 'third-value', 'progress-fill', 'tray', 'feedback', 'board', 'pause', 'undo', 'hint',
  'hints', 'modal', 'modal-seal', 'modal-label', 'modal-title', 'modal-detail', 'modal-action',
  'retry', 'stages', 'sound', 'footer-note',
].map(id => [id, byId(id)]));

const renderer = new Renderer(ui.canvas);
const audio = new GardenAudio();
let focusTile = 0;
let navigating = false;
let announcement = '';
let announcementTime = 0;
let winReveal = 0;
let modalAction = 'resume';
const MUTE_SLOT = 'idiom-tile-link.sound';

const setText = (element, value) => {
  value = String(value);
  if (element.textContent !== value) element.textContent = value;
};

const tray = Array.from({ length: 4 }, () => {
  const slot = document.createElement('span');
  ui.tray.append(slot);
  return slot;
});
STAGES.forEach(({ name }, index) => ui.stage.add(new Option(`${index + 1}. ${name}`, index + 1)));

function updateAudio() {
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', label);
  ui.sound.title = label;
}
try { audio.setMuted(sdkStorage.getItem(MUTE_SLOT) === 'off'); } catch {}
updateAudio();

function switchSound() {
  audio.setMuted(!audio.muted);
  audio.unlock();
  if (!audio.muted) audio.play({ type: 'tap' });
  try { sdkStorage.setItem(MUTE_SLOT, audio.muted ? 'off' : 'on'); } catch {}
  updateAudio();
  return true;
}

function resize() {
  const title = game.phase === 'title';
  renderer.resize(title ? ui.showcase : ui.board, title ? SHOWCASE.length : game.tiles.length, title);
}

function updateMenu() {
  const { stage, stageIndex, mode } = game;
  const level = stageIndex + 1;
  ui.stage.value = level;
  ui.previous.disabled = level === 1;
  ui.next.disabled = level === STAGES.length;
  ui.garden.setAttribute('aria-pressed', String(mode === 'garden'));
  ui.timed.setAttribute('aria-pressed', String(mode === 'timed'));
  setText(ui['stage-name'], stage.name);
  setText(ui['stage-count'], `${String(level).padStart(2, '0')} / ${STAGES.length}`);
  setText(ui['stage-detail'], `${stage.idioms.length} idioms · ${mode === 'timed' ? stage.seconds + ' sec' : 'Untimed'}`);
}

function updateRound() {
  const { stage, stageIndex, phase, selection, combo, remaining, invalid } = game;
  const timed = game.mode === 'timed';
  const played = game.matched.length;
  setText(ui['round-label'], `STAGE ${String(stageIndex + 1).padStart(2, '0')} · ${timed ? 'TIMED' : 'GARDEN'}`);
  setText(ui['round-name'], stage.name);
  setText(ui.score, game.score);
  setText(ui.progress, `${played} / ${stage.idioms.length}`);
  setText(ui['third-label'], timed ? 'TIME LEFT' : 'COMBO');
  setText(ui['third-value'], timed ? `${Math.ceil(remaining)}s` : `×${combo}`);
  ui['third-value'].dataset.urgent = timed && remaining < 10;
  ui['progress-fill'].style.width = `${played / stage.idioms.length * 100}%`;
  tray.forEach((slot, index) => {
    const char = game.tiles[selection[index]]?.char ?? '';
    setText(slot, char);
    slot.toggleAttribute('data-selected', Boolean(char));
  });
  ui.tray.dataset.invalid = invalid > 0;
  ui.undo.disabled = phase !== 'playing' || !selection.length || Boolean(invalid);
  ui.hint.disabled = phase !== 'playing' || !game.hints || Boolean(invalid) || Boolean(game.reveal.length);
  ui.pause.disabled = phase !== 'playing';
  setText(ui.hints, game.hints);
  const tile = game.tiles[focusTile];
  const message = announcement || (navigating && tile && !tile.cleared
    ? `${tile.char} · tile ${tile.id + 1} of ${game.tiles.length}`
    : game.reveal.length ? 'Follow the numbered tiles.' : 'Tap four characters in order.');
  setText(ui.feedback, message);
}

function updateModal() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory' && winReveal <= 0;
  const lost = game.phase === 'gameover';
  const show = paused || won || lost;
  const wasHidden = ui.modal.hidden;
  ui.modal.hidden = !show;
  ui.round.inert = show;
  ui.sound.inert = show;
  if (!show || !wasHidden) return;
  const last = game.stageIndex === STAGES.length - 1;
  modalAction = paused ? 'resume' : lost ? 'restart' : last ? 'title' : 'next_level';
  setText(ui['modal-seal'], paused ? '静' : lost ? '时' : game.stage.seal);
  setText(ui['modal-label'], paused ? 'PAUSED' : lost ? 'TIMED ROUND' : 'STAGE COMPLETE');
  setText(ui['modal-title'], paused ? 'Take a breather' : lost ? 'Time’s up' : last ? 'Garden in full bloom' : 'Garden cleared');
  setText(ui['modal-detail'], paused ? `Your tiles are right where you left them.` :
    `${game.matched.length} / ${game.stage.idioms.length} idioms · ${game.score} points`);
  setText(ui['modal-action'], paused ? 'RESUME' : lost ? 'TRY AGAIN' : last ? 'BACK TO STAGES' : 'NEXT STAGE');
  ui.retry.hidden = lost;
  ui.stages.hidden = won && last;
  ui['modal-action'].focus({ preventScroll: true });
}

function sync() {
  const onTitle = game.phase === 'title';
  ui.game.dataset.phase = game.phase;
  ui.title.hidden = !onTitle;
  ui.round.hidden = onTitle;
  ui.canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  setText(ui['footer-note'], !onTitle && matchMedia('(pointer: fine)').matches ? 'ARROWS + ENTER' : '');
  if (onTitle) updateMenu();
  else updateRound();
  updateModal();
}

function flushEvents() {
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event);
    if (event.type === 'match') {
      announcement = `${event.word} · +${event.points}`;
      announcementTime = 1.65;
      if (game.tiles[focusTile]?.cleared) focusTile = game.tiles.find(tile => !tile.cleared)?.id ?? 0;
    }
    if (event.type === 'miss') {
      announcement = game.mode === 'timed'
        ? `Try another order · −${RULES.timedMistake} sec` : 'Try another order.';
      announcementTime = 1.05;
    }
    if (event.type === 'win') winReveal = renderer.motion.matches ? 0 : .55;
  }
}

function sendAction(action, payload = {}) {
  const command = typeof action === 'string' ? { ...payload, type: action } : action;
  const type = command?.type ?? command?.action;
  const phase = game.phase;
  let accepted;
  switch (type) {
    case 'start': accepted = phase === 'title' && game.start(); break;
    case 'restart': accepted = game.start(); break;
    case 'next_level': accepted = game.nextLevel(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'title': accepted = game.title(); break;
    case 'select_stage': accepted = game.selectStage(command.level ?? command.stage); break;
    case 'select_mode': accepted = game.setMode(command.mode); break;
    case 'tap':
    case 'select_tile': accepted = game.tap(command.id ?? command.index); break;
    case 'undo': accepted = game.undo(); break;
    case 'hint': accepted = game.hint(); break;
    case 'toggle_mute': return switchSound();
    default: return false;
  }
  if (!accepted) return false;
  if (type === 'start' || type === 'restart' || type === 'next_level') {
    announcement = '';
    announcementTime = 0;
    winReveal = 0;
    focusTile = 0;
    navigating = false;
  }
  if (type === 'hint' || type === 'undo') announcement = '';
  flushEvents();
  sync();
  if (phase !== game.phase || type === 'restart') resize();
  if (game.phase === 'playing' && (phase !== 'playing' || type === 'restart')) ui.canvas.focus({ preventScroll: true });
  if (game.phase === 'title' && phase !== 'title') ui.play.focus({ preventScroll: true });
  return true;
}

function userAction(action, payload) {
  audio.unlock();
  return sendAction(action, payload);
}

ui.previous.addEventListener('click', () => userAction('select_stage', { level: game.stageIndex }));
ui.next.addEventListener('click', () => userAction('select_stage', { level: game.stageIndex + 2 }));
ui.stage.addEventListener('change', () => userAction('select_stage', { level: Number(ui.stage.value) }));
for (const mode of ['garden', 'timed']) {
  ui[mode].addEventListener('click', () => userAction('select_mode', { mode }));
}
for (const [id, action] of [['play', 'start'], ['pause', 'pause'], ['undo', 'undo'], ['hint', 'hint'],
  ['stages', 'title'], ['retry', 'restart'], ['sound', 'toggle_mute']]) {
  ui[id].addEventListener('click', () => userAction(action));
}
ui['modal-action'].addEventListener('click', () => userAction(modalAction));

ui.canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  const rect = ui.canvas.getBoundingClientRect();
  const id = renderer.hit(event.clientX - rect.left, event.clientY - rect.top);
  if (id < 0) return;
  navigating = false;
  focusTile = id;
  userAction('tap', { id });
});

function moveFocus(direction) {
  const present = game.tiles.filter(tile => !tile.cleared);
  if (!present.length) return;
  const current = game.tiles[focusTile];
  let id = focusTile;
  if (!navigating || !current || current.cleared) {
    focusTile = present[0].id;
  } else {
    for (let count = 0; count < game.tiles.length; count++) {
      id = (id + direction + game.tiles.length) % game.tiles.length;
      if (!game.tiles[id].cleared) {
        focusTile = id;
        break;
      }
    }
  }
  announcement = '';
  navigating = true;
  updateRound();
}

document.addEventListener('keydown', event => {
  if (!ui.modal.hidden && event.key === 'Tab') {
    const buttons = Array.from(ui.modal.querySelectorAll('button:not([hidden])'));
    const start = buttons[0];
    const end = buttons.at(-1);
    if (event.shiftKey && document.activeElement === start) {
      event.preventDefault();
      end.focus();
    } else if (!event.shiftKey && document.activeElement === end) {
      event.preventDefault();
      start.focus();
    }
    return;
  }
  if (event.key === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
    event.preventDefault();
    userAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (event.target !== ui.canvas || game.phase !== 'playing') return;
  const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -renderer.cols, ArrowDown: renderer.cols }[event.key];
  if (direction) {
    event.preventDefault();
    moveFocus(direction);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    navigating = true;
    userAction('tap', { id: focusTile });
  } else if (event.key === 'Backspace') {
    event.preventDefault();
    userAction('undo');
  }
});

window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

sync();
resize();
let lastFrame = null;
function frame(timestamp) {
  const dt = lastFrame === null ? 0 : Math.min(RULES.maxDelta, Math.max(0, (timestamp - lastFrame) / 1000));
  lastFrame = timestamp;
  if (game.phase === 'playing' && !document.hidden) {
    const invalid = game.invalid;
    const time = Math.ceil(game.remaining);
    game.step(dt);
    announcementTime = Math.max(0, announcementTime - dt);
    if (game.events.length || (invalid && !game.invalid) || time !== Math.ceil(game.remaining) ||
      (announcement && !announcementTime)) {
      if (!announcementTime) announcement = '';
      flushEvents();
      sync();
    }
  } else if (winReveal) {
    winReveal = Math.max(0, winReveal - dt);
    if (!winReveal) updateModal();
  }
  renderer.render(game, dt, navigating && game.phase === 'playing' ? focusTile : -1);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('idiom-tile-link');
