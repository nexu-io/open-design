import { bootstrapGameSdk } from './sdk.js';
import { CASES, ICON_NAMES, LEVELS, RULES, SCENE, VIEW } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PuzzleAudio } from './audio.js';

const get = id => document.getElementById(id);
const ui = Object.fromEntries([
  'scene', 'menu', 'chapter', 'case', 'case-preview', 'mode', 'play', 'hud', 'case-number', 'case-title',
  'progress', 'score', 'timer', 'track', 'prompt', 'pause', 'hint', 'sound',
  'dialog', 'outcome-label', 'outcome', 'summary', 'continue', 'retry', 'home', 'announcement',
].map(id => [id, get(id)]));

const game = new Game();
const audio = new PuzzleAudio();
const digits = n => String(n).padStart(2, '0');
let selected = -1;
let pointer = null;
let overlayPhase;
let winDelay = 0;

function sendAction(action) {
  const phase = game.phase;
  const ok = game.action(action);
  if (phase !== game.phase) {
    selected = -1;
    pointer = null;
    winDelay = game.phase === 'win' ? .68 : 0;
  }
  return ok;
}

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

const renderer = new Renderer(ui.scene);
new ResizeObserver(() => renderer.resize()).observe(ui.scene);

function selectOptions(element, items) {
  element.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
}

selectOptions(ui.chapter, LEVELS.map((chapter, index) => [index, `${digits(index + 1)} · ${chapter.name}`]));

function selectCases(chapterIndex, caseIndex = 0) {
  const { cases } = LEVELS[chapterIndex];
  selectOptions(ui.case, cases.map((_, index) => [index, `Case ${index + 1} of ${cases.length}`]));
  ui.case.value = String(caseIndex);
}

function applySelection() {
  const index = CASES.findIndex(entry => entry.chapterIndex === Number(ui.chapter.value)
    && entry.caseIndex === Number(ui.case.value));
  if (game.choose(index, ui.mode.value)) text(ui['case-preview'], game.level.title);
}

selectCases(0);
ui.chapter.addEventListener('change', () => {
  selectCases(Number(ui.chapter.value));
  applySelection();
});
ui.case.addEventListener('change', applySelection);
ui.mode.addEventListener('change', applySelection);

function run(action) {
  audio.unlock();
  return sendAction(action);
}

ui.play.addEventListener('click', () => run('start'));
ui.pause.addEventListener('click', () => run('pause'));
ui.hint.addEventListener('click', () => run('hint'));
ui.retry.addEventListener('click', () => run('restart'));
ui.home.addEventListener('click', () => run('menu'));
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') run('resume');
  else if (game.phase === 'loss') run('restart');
  else run(game.index === CASES.length - 1 ? 'menu' : 'next_level');
});

ui.sound.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  if (audio.enabled) audio.unlock();
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  ui.sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
});

function scenePoint(event) {
  const rect = ui.scene.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * VIEW.width / rect.width, y: (event.clientY - rect.top) * VIEW.height / rect.height };
}

ui.scene.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const point = scenePoint(event);
  if (point.y < 126 || point.y > 578) return;
  audio.unlock();
  selected = -1;
  const alreadyHeld = game.held != null;
  const prop = !alreadyHeld && point.y >= 501;
  if (prop && !sendAction({ type: 'pick', ...point })) return;
  pointer = { id: event.pointerId, point, prop, alreadyHeld };
  ui.scene.setPointerCapture(event.pointerId);
});

ui.scene.addEventListener('pointermove', event => {
  if (game.phase === 'playing' && pointer?.id === event.pointerId && (pointer.prop || pointer.alreadyHeld)) {
    sendAction({ type: 'move', ...scenePoint(event) });
  }
});

ui.scene.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const start = pointer;
  pointer = null;
  const point = scenePoint(event);
  const moved = Math.hypot(point.x - start.point.x, point.y - start.point.y) >= RULES.dragThreshold;
  if (start.alreadyHeld || (start.prop && moved)) sendAction({ type: 'drop', ...point });
  if (!start.prop && !start.alreadyHeld && !moved) sendAction({ type: 'tap', ...point });
});

function cancelPointer(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = null;
  if (game.held != null) sendAction('cancel');
}
ui.scene.addEventListener('pointercancel', cancelPointer);
ui.scene.addEventListener('lostpointercapture', cancelPointer);

function keyboardChoices() {
  if (game.held != null) {
    return Object.entries(SCENE.targets).map(([name, point]) => ({ ...point, type: 'drop', name }));
  }
  return game.level.clues.filter(clue => !game.found.has(clue.id) && game.unlocked(clue)).map(clue => ({
    ...game.cluePoint(clue), type: clue.type === 'tap' ? 'tap' : 'pick', name: ICON_NAMES[clue.icon],
  }));
}

ui.scene.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (event.key === 'Escape' && game.held != null) {
    event.preventDefault();
    sendAction('cancel');
    selected = -1;
    return;
  }
  const choices = keyboardChoices();
  if (!choices.length) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    selected = selected < 0 ? (forward ? 0 : choices.length - 1)
      : (selected + (forward ? 1 : -1) + choices.length) % choices.length;
    ui.announcement.textContent = choices[selected].name;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    run(choices[selected] ?? choices[0]);
    selected = -1;
  }
});

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateUI() {
  const ready = game.phase === 'ready';
  const paused = game.phase === 'paused';
  const won = game.phase === 'win';
  const lost = game.phase === 'loss';
  const dialog = paused || lost || (won && winDelay === 0);
  const activeView = dialog ? game.phase : ready ? 'ready' : 'playing';

  ui.menu.hidden = !ready;
  ui.hud.hidden = ready;
  ui.hud.inert = game.phase !== 'playing';
  ui.dialog.hidden = !dialog;
  ui.scene.tabIndex = game.phase === 'playing' ? 0 : -1;

  if (ready) {
    if (overlayPhase !== activeView) {
      ui.chapter.value = String(game.level.chapterIndex);
      selectCases(game.level.chapterIndex, game.level.caseIndex);
      ui.mode.value = game.mode;
      text(ui['case-preview'], game.level.title);
      if (overlayPhase) ui.play.focus();
    }
  } else {
    text(ui['case-number'], `CASE ${digits(game.index + 1)} / ${CASES.length}  ·  ${game.mode.toUpperCase()}`);
    text(ui['case-title'], game.level.title);
    text(ui.progress, `${game.found.size} / ${game.level.clues.length} clues`);
    text(ui.score, `${game.score} pts`);
    text(ui.timer, game.mode === 'sprint' ? `${Math.ceil(game.remaining)}s` : '');
    text(ui.prompt, game.message);
    if (ui.track.children.length !== game.level.clues.length) {
      ui.track.replaceChildren(...game.level.clues.map(() => document.createElement('i')));
    }
    game.level.clues.forEach((clue, index) => ui.track.children[index].classList.toggle('found', game.found.has(clue.id)));
    if (overlayPhase !== activeView) {
      if (dialog) {
        const finale = game.index === CASES.length - 1;
        text(ui['outcome-label'], paused ? 'INTERMISSION' : lost ? 'SPRINT OVER' : finale ? 'FINAL CASE SOLVED' : 'CASE SOLVED');
        text(ui.outcome, paused ? 'Case on hold' : lost ? 'Time’s up' : finale ? 'All hail the King' : 'Alibi cracked');
        text(ui.summary, paused ? 'Your clues are right where you left them.'
          : lost ? `You found ${game.found.size} of ${game.level.clues.length} clues. Replay for another shot.`
            : `${game.message} You earned ${game.score} points.`);
        text(ui.continue, paused ? 'Resume' : lost ? 'Try again' : finale ? 'Finish' : 'Next case');
        ui.retry.hidden = lost;
        ui.continue.focus();
      } else if (game.phase === 'playing') {
        ui.scene.focus({ preventScroll: true });
      }
    }
  }
  overlayPhase = activeView;
}

let previous;
function frame(now) {
  const dt = previous == null ? 0 : Math.min(RULES.maxStep, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  winDelay = Math.max(0, winDelay - dt);
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    audio.play(event);
    if (event.type === 'reveal' || event.type === 'miss' || event.type === 'hint') text(ui.announcement, game.message);
  }
  updateUI();
  const cursor = selected >= 0 && game.phase === 'playing' ? keyboardChoices()[selected] : null;
  renderer.draw(game, dt, cursor);
  requestAnimationFrame(frame);
}

updateUI();
requestAnimationFrame(frame);
bootstrapGameSdk('meme-spotter-king');
