import { bootstrapGameSdk } from './sdk.js';
import { ART, RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { Foley } from './audio.js';

const game = new Game();
window.__omGame = Object.freeze({
  getState: () => game.snapshot(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
});

const ids = [
  'game', 'canvas', 'board-a', 'board-b', 'intro', 'issue', 'hud', 'stage-label',
  'stage-title', 'time', 'time-fill', 'found', 'pips', 'score', 'setup', 'stage',
  'mode', 'play', 'tools', 'pause', 'hint', 'hint-count', 'feedback', 'sound',
  'curtain', 'dialog-label', 'dialog-title', 'dialog-copy', 'dialog-primary', 'dialog-secondary',
];
const ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const layout = ui.game.querySelector('.layout');
const renderer = new Renderer(ui.canvas, [ui['board-a'], ui['board-b']]);
const audio = new Foley();
const serial = n => String(n).padStart(2, '0');
let lastFrame;
let modalDelay = 0;
let messageTime = 0;
let shownPhase;
let shownStage;

for (const [i, stage] of STAGES.entries()) {
  ui.stage.add(new Option(`${serial(i + 1)} · ${stage.title}`, i + 1));
}

function setText(id, value) {
  if (ui[id].textContent !== value) ui[id].textContent = value;
}

function progress() {
  const { remaining, found, score, hints, stage, timed } = game;
  setText('time', timed ? `${Math.ceil(remaining)}s` : 'Chill');
  ui['time-fill'].style.transform = `scaleX(${timed ? remaining / stage.seconds : 1})`;
  ui.hud.classList.toggle('urgent', timed && remaining <= 8);
  setText('found', `${found.size}/${stage.differences.length}`);
  setText('score', score.toLocaleString('en-US'));
  setText('hint-count', String(hints));
  ui.hint.disabled = hints === 0 || Boolean(game.hintSpot);
  for (const [i, pip] of Array.from(ui.pips.children).entries()) {
    pip.classList.toggle('filled', i < found.size);
  }
}

function sync() {
  const { phase, stageIndex, stage } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  if (shownPhase !== phase || shownStage !== stageIndex) {
    shownPhase = phase;
    shownStage = stageIndex;
    ui.game.dataset.phase = phase;
    ui.intro.hidden = ui.setup.hidden = !ready;
    ui.hud.hidden = ready;
    ui.tools.hidden = ready;
    ui.pause.disabled = !playing;
    ui.canvas.tabIndex = playing ? 0 : -1;
    ui.stage.value = stageIndex + 1;
    ui.mode.value = game.mode;
    setText('issue', `CASE ${serial(stageIndex + 1)} / ${serial(STAGES.length)}`);
    setText('stage-label', `CASE ${serial(stageIndex + 1)}`);
    setText('stage-title', stage.title);
    ui.pips.replaceChildren(...stage.differences.map(() => document.createElement('span')));
    renderer.measure();
  }
  if (!ready) progress();

  const showModal = phase === 'paused' || ((phase === 'win' || phase === 'loss') && modalDelay <= 0);
  if (showModal === !ui.curtain.hidden) return;
  ui.curtain.hidden = !showModal;
  layout.inert = showModal;
  ui.canvas.inert = showModal;
  if (!showModal) return;

  const last = stageIndex === STAGES.length - 1;
  if (phase === 'win') {
    setText('dialog-label', last ? 'FINAL CASE SOLVED' : 'CASE SOLVED');
    setText('dialog-title', last ? 'Meme detective!' : 'You got them!');
    setText('dialog-copy', `All ${stage.differences.length} differences found. ${game.score.toLocaleString('en-US')} points on the board.`);
    setText('dialog-primary', last ? 'Stage select' : 'Next stage');
  } else if (phase === 'loss') {
    setText('dialog-label', 'CASE UNSOLVED');
    setText('dialog-title', 'Time’s up!');
    setText('dialog-copy', `You found ${game.found.size} of ${stage.differences.length}. Give it another look?`);
    setText('dialog-primary', 'Try again');
  } else {
    setText('dialog-label', 'ON HOLD');
    setText('dialog-title', 'Paused');
    setText('dialog-copy', 'Your case will be here when you’re ready.');
    setText('dialog-primary', 'Resume');
  }
  ui['dialog-secondary'].hidden = phase === 'win' && last;
  ui['dialog-primary'].focus({ preventScroll: true });
}

function announce(message, seconds = 2) {
  setText('feedback', message);
  messageTime = seconds;
}

function dispatch(event) {
  if (!event) return false;
  renderer.react(event, game.timed);
  audio.play(event);
  if (event.kind === 'hit') announce(`${game.found.size} of ${game.stage.differences.length} found`);
  if (event.kind === 'repeat') announce('Already found');
  if (event.kind === 'miss') announce(game.timed ? `No difference there. −${RULES.missSeconds}s` : 'No difference there');
  if (event.kind === 'hint') announce('Look at the highlighted area');
  if (event.outcome) {
    modalDelay = event.outcome.kind === 'win' ? .78 : .55;
    audio.play(event.outcome);
  }
  if (event.kind === 'start' || event.kind === 'ready') {
    modalDelay = 0;
    announce(event.kind === 'start' ? 'Tap a difference in either picture' : '', 3);
  }
  sync();
  if (event.kind === 'start' || event.kind === 'resume') ui.canvas.focus({ preventScroll: true });
  if (event.kind === 'ready') ui.stage.focus({ preventScroll: true });
  return true;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data) return false;
  switch (data.type || data.action) {
    case 'start': return dispatch(game.start());
    case 'restart': return dispatch(game.restart());
    case 'pause': return dispatch(game.pause());
    case 'resume': return dispatch(game.resume());
    case 'next_level': return dispatch(game.next());
    case 'select_stage': return dispatch(game.select(data.level === undefined ? game.stageIndex : Number(data.level) - 1, data.mode));
    case 'hint': return dispatch(game.hint());
    case 'tap': {
      const { x, y, side = 0 } = data;
      if (x < 0 || x > ART.width || y < 0 || y > ART.height || (side !== 0 && side !== 1)) return false;
      return dispatch(game.tap(x, y, side));
    }
    default: return false;
  }
}

ui.stage.addEventListener('change', () => dispatch(game.select(Number(ui.stage.value) - 1, ui.mode.value)));
ui.mode.addEventListener('change', () => {
  dispatch(game.select(game.stageIndex, ui.mode.value));
  ui.mode.focus({ preventScroll: true });
});
ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.hint.addEventListener('click', () => { audio.unlock(); sendAction('hint'); });
ui.sound.addEventListener('click', () => ui.sound.setAttribute('aria-pressed', String(audio.toggle())));
ui['dialog-primary'].addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else if (game.stageIndex < STAGES.length - 1) sendAction('next_level');
  else sendAction('select_stage');
});
ui['dialog-secondary'].addEventListener('click', () => sendAction('select_stage'));

ui.canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const point = renderer.project(event.clientX, event.clientY);
  if (!point) return;
  event.preventDefault();
  renderer.cursor = null;
  ui.canvas.focus({ preventScroll: true });
  audio.unlock();
  sendAction({ type: 'tap', ...point });
});

ui.canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const step = event.shiftKey ? 4 : 13;
  const movement = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (Object.hasOwn(movement, event.key)) {
    event.preventDefault();
    const [dx, dy] = movement[event.key];
    const cursor = renderer.cursor || { x: ART.width / 2, y: ART.height / 2, side: 0 };
    cursor.x = Math.max(0, Math.min(ART.width, cursor.x + dx));
    cursor.y += dy;
    if (cursor.y < 0 && cursor.side === 1) { cursor.side = 0; cursor.y = ART.height - step; }
    if (cursor.y > ART.height && cursor.side === 0) { cursor.side = 1; cursor.y = step; }
    cursor.y = Math.max(0, Math.min(ART.height, cursor.y));
    renderer.cursor = cursor;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    if (renderer.cursor) sendAction({ type: 'tap', ...renderer.cursor });
    else renderer.cursor = { x: ART.width / 2, y: ART.height / 2, side: 0 };
  }
});

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && !ui.curtain.hidden) {
    event.preventDefault();
    const [primary, secondary] = [ui['dialog-primary'], ui['dialog-secondary']];
    (secondary.hidden || document.activeElement === secondary ? primary : secondary).focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = undefined;
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min((now - lastFrame) / 1000, RULES.maxStep);
  lastFrame = now;
  modalDelay -= dt;
  if (messageTime > 0) {
    messageTime -= dt;
    if (messageTime <= 0) setText('feedback', '');
  }
  const event = game.update(dt);
  if (event) dispatch(event);
  else sync();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.measure()).observe(ui.game);
sync();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('meme-spot-diff-3x');
