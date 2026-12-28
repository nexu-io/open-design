import { bootstrapGameSdk } from './sdk.js';
import { BOARD, STAGES } from './config.js';
import { WordGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { WordAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'game', 'board', 'interface', 'sound', 'title', 'setup', 'stage-select', 'play',
  'title-help', 'hud', 'stage-number', 'stage-name', 'pause', 'score', 'progress', 'time',
  'timer-fill', 'play-tools', 'feedback', 'words', 'finish', 'modal', 'modal-label',
  'modal-title', 'modal-copy', 'modal-action', 'modal-restart', 'modal-menu',
].map(id => [id, byId(id)]));

const game = new WordGame();
const renderer = new Renderer(ui.board);
const audio = new WordAudio();
const titleParts = [ui.title, ui.setup, ui['title-help']];
const playParts = [ui.hud, ui['play-tools']];
const formatNumber = new Intl.NumberFormat('en-US');
const hitRadius = BOARD.tile + 5;

let drag = null;
let lastFrame;
let feedbackLeft = 0;
let modalAction = null;
let previousPhase;
let uiDirty = true;
let lastSeconds;
let lastSize = '';

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, words: game.found.size,
    timeLeft: game.time, combo: game.combo, target: game.stage.goal,
  }),
  sendAction,
  runSelfTests,
};

function sendAction(action, payload = {}) {
  const params = typeof action === 'string' ? payload ?? {} : action ?? {};
  const name = typeof action === 'string' ? action : params.type ?? params.action;
  let result = false;

  switch (name) {
    case 'start':
      if (game.phase === 'ready') result = game.start(params.level === undefined ? game.level : params.level - 1);
      break;
    case 'restart': result = game.start(); break;
    case 'pause': result = game.pause(); break;
    case 'resume': result = game.resume(); break;
    case 'next_level': result = game.next(); break;
    case 'select_stage':
      if (game.phase === 'ready') result = game.select(params.level - 1);
      break;
    case 'menu': result = game.select(game.level); break;
    case 'add_letter': result = game.add(params.index); break;
    case 'submit': result = game.submit(); break;
    case 'submit_word': result = game.submitWord(params.word); break;
    case 'clear':
      if (game.phase === 'playing') {
        endDrag();
        game.clear();
        result = true;
      }
      break;
    case 'finish':
      if (game.hasGoal) result = game.finish();
      break;
  }

  if (result && ['start', 'restart', 'next_level', 'select_stage', 'menu'].includes(name)) {
    endDrag();
    renderer.reset(game.stage);
    feedbackLeft = 0;
    lastSeconds = undefined;
  }
  if (game.phase !== 'playing') endDrag();
  processEvents();
  updateHUD();
  return result;
}

function processEvents() {
  for (const event of game.events) {
    renderer.event(event);
    audio.play(event);
    if (event.type === 'word' || event.type === 'reject') feedbackLeft = 2.5;
    if (event.type !== 'countdown') uiDirty = true;
  }
  game.events.length = 0;
}

function updateHUD() {
  if (previousPhase !== game.phase) {
    const ready = game.phase === 'ready';
    const playing = game.phase === 'playing';
    const dialogOpen = !ready && !playing;
    titleParts.forEach(element => { element.hidden = !ready; });
    playParts.forEach(element => { element.hidden = ready; element.inert = dialogOpen; });
    ui.sound.inert = dialogOpen;
    ui.modal.hidden = !dialogOpen;
    if (dialogOpen) showDialog();
    else if (previousPhase) (ready ? ui.play : ui.pause).focus();
    previousPhase = game.phase;
    uiDirty = true;
  }

  const seconds = Math.ceil(game.time);
  if (seconds !== lastSeconds) {
    const minutes = Math.floor(seconds / 60);
    ui.time.textContent = minutes + ':' + String(seconds % 60).padStart(2, '0');
    ui.time.parentElement.parentElement.classList.toggle('urgent', seconds <= 8);
    lastSeconds = seconds;
  }
  ui['timer-fill'].style.transform = 'scaleX(' + game.time / game.stage.seconds + ')';
  if (!uiDirty) return;
  uiDirty = false;

  ui['stage-select'].value = String(game.level + 1);
  ui['stage-number'].textContent = 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length;
  ui['stage-name'].textContent = game.stage.name;
  ui.score.textContent = formatNumber.format(game.score);
  ui.progress.textContent = game.found.size + ' / ' + game.stage.goal;
  ui.finish.hidden = !game.hasGoal;
  const found = [...game.found];
  const wordList = found.join(' ');
  if (ui.words.dataset.content !== wordList) {
    ui.words.dataset.content = wordList;
    const entries = found.reverse().map(word => {
      const item = document.createElement('li');
      item.textContent = word;
      return item;
    });
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'Your words will appear here.';
      entries.push(empty);
    }
    ui.words.replaceChildren(...entries);
    ui.words.scrollTop = 0;
  }

  const feedback = feedbackLeft > 0 ? game.feedback : null;
  const message = feedback ? feedback.word + ' · ' + feedback.text :
    game.hasGoal ? 'Goal reached! Keep scoring or finish the stage.' : 'Connect 3–6 letters to spell a word';
  if (ui.feedback.textContent !== message) ui.feedback.textContent = message;
  ui.feedback.dataset.kind = feedback ? (feedback.good ? 'good' : 'bad') : '';
}

function showDialog() {
  const paused = game.phase === 'paused';
  const win = game.phase === 'win';
  const final = win && game.level === STAGES.length - 1;
  ui['modal-label'].textContent = game.stage.name;
  ui['modal-title'].textContent = paused ? 'Paused' : final ? 'Final stage clear' : win ? 'Stage clear' : 'Time’s up';
  ui['modal-copy'].textContent = paused ? 'Your timer is paused.' :
    formatNumber.format(game.score) + ' points · ' + game.found.size + ' / ' + game.stage.goal + ' words';
  ui['modal-action'].textContent = paused ? 'Resume' : final ? 'Pick a stage' : win ? 'Next stage' : 'Try again';
  modalAction = paused ? 'resume' : final ? 'menu' : win ? 'next_level' : 'restart';
  ui['modal-restart'].hidden = !paused && !win;
  ui['modal-menu'].hidden = final;
  ui['modal-action'].focus();
}

function endDrag() {
  if (!drag) return;
  const { id } = drag;
  drag = null;
  if (ui.board.hasPointerCapture(id)) ui.board.releasePointerCapture(id);
}

function position(event) {
  const rect = ui.board.getBoundingClientRect();
  return renderer.point(event.clientX - rect.left, event.clientY - rect.top);
}

function trace(to) {
  const from = drag.point;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  if (!length) return;

  // Sweep the segment so quick swipes also register tiles between pointer samples.
  const hits = [];
  for (const [index, tile] of renderer.nodes.entries()) {
    const x = from.x - tile.x;
    const y = from.y - tile.y;
    const distance = x * x + y * y - hitRadius * hitRadius;
    if (distance <= 0) continue;
    const dot = x * dx + y * dy;
    const discriminant = dot * dot - length * distance;
    if (discriminant < 0) continue;
    const entry = (-dot - Math.sqrt(discriminant)) / length;
    if (entry >= 0 && entry <= 1) hits.push({ index, entry });
  }
  hits.sort((a, b) => a.entry - b.entry).forEach(hit => game.add(hit.index));
  drag.point = to;
}

ui.board.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  const point = position(event);
  const index = renderer.nodes.findIndex(tile => Math.hypot(tile.x - point.x, tile.y - point.y) <= hitRadius);
  if (index < 0) return;
  event.preventDefault();
  audio.unlock();
  game.clear();
  game.add(index);
  drag = { id: event.pointerId, point };
  ui.board.setPointerCapture(event.pointerId);
});

ui.board.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  for (const sample of event.getCoalescedEvents?.() || []) trace(position(sample));
  trace(position(event));
});

ui.board.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  trace(position(event));
  endDrag();
  sendAction('submit');
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  ui.board.addEventListener(name, event => {
    if (drag?.id === event.pointerId) sendAction('clear');
  });
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    event.preventDefault();
    return;
  }
  if (event.key === 'Tab' && !ui.modal.hidden) {
    const buttons = [...ui.modal.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey ? document.activeElement === buttons[0] : document.activeElement === buttons.at(-1)) {
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
      event.preventDefault();
    }
    return;
  }
  if (game.phase !== 'playing' || drag || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key === 'Enter' && game.path.length) {
    event.preventDefault();
    audio.unlock();
    sendAction('submit');
  } else if (event.key === 'Backspace') {
    game.path.pop();
    event.preventDefault();
  } else if (/^[a-z]$/i.test(event.key)) {
    const index = game.stage.letters.findIndex((letter, i) => letter === event.key.toUpperCase() && !game.path.includes(i));
    if (index >= 0) {
      event.preventDefault();
      audio.unlock();
      sendAction('add_letter', { index });
    }
  }
});

for (const [button, action] of [
  ['play', 'start'], ['pause', 'pause'], ['finish', 'finish'],
  ['modal-restart', 'restart'], ['modal-menu', 'menu'],
]) {
  ui[button].addEventListener('click', () => {
    audio.unlock();
    sendAction(action);
  });
}
ui['modal-action'].addEventListener('click', () => {
  audio.unlock();
  sendAction(modalAction);
});
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  ui.sound.title = ui.sound.getAttribute('aria-label');
});
ui['stage-select'].addEventListener('change', () => sendAction('select_stage', { level: Number(ui['stage-select'].value) }));
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden) sendAction('pause');
});

function resize() {
  const { width, height } = ui.game.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const size = [width, height, dpr].join('/');
  if (size === lastSize || !width || !height) return;
  lastSize = size;
  if (drag) sendAction('clear');
  ui.interface.style.setProperty('--fit', renderer.resize(width, height, dpr));
}

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.max(0, Math.min(.05, (now - lastFrame) / 1000));
  lastFrame = now;
  game.step(dt);
  if (game.phase !== 'playing') endDrag();
  if (feedbackLeft > 0) {
    feedbackLeft -= dt;
    if (feedbackLeft <= 0) uiDirty = true;
  }
  processEvents();
  updateHUD();
  renderer.draw(game, dt, drag?.point);
  requestAnimationFrame(frame);
}

STAGES.forEach((stage, i) => {
  const option = document.createElement('option');
  option.value = String(i + 1);
  option.textContent = String(i + 1).padStart(2, '0') + ' · ' + stage.name;
  ui['stage-select'].append(option);
});
resize();
renderer.reset(game.stage);
updateHUD();
renderer.draw(game, 0);
new ResizeObserver(resize).observe(ui.game);
requestAnimationFrame(frame);
bootstrapGameSdk('circle-word');
