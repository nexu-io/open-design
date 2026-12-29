import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PUZZLES, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const shell = byId('shell'), canvas = byId('game');
const title = byId('title'), hud = byId('hud'), overlay = byId('overlay');
const stage = byId('stage'), mode = byId('mode'), timer = byId('timer'), fill = byId('time-fill');
const pips = byId('pips'), count = byId('count'), hint = byId('hint'), sound = byId('sound');
const resultAction = byId('result-action'), announcement = byId('announcement');
const game = new Game(), renderer = new Renderer(canvas), audio = createAudio();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let displayedPhase;
let displayedPuzzle;

LEVELS.forEach(({ name, edits }, index) => {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')}  ${name} · ${edits.length}`, index));
});

function resize() {
  const opening = game.phase === 'title';
  const heading = shell.querySelector(opening ? '.title-copy' : '.time-track');
  const footer = shell.querySelector(opening ? '.start-panel' : '.play-panel');
  const origin = shell.getBoundingClientRect().top;
  const pad = parseFloat(getComputedStyle(footer).left);
  renderer.layout(opening, pad, heading.getBoundingClientRect().bottom - origin + 10,
    footer.getBoundingClientRect().top - origin - 9);
}

function updateHUD() {
  const { phase, puzzle, remaining, found, hints, score } = game;
  const isResult = phase === 'victory' || phase === 'gameover';
  const isModal = isResult || phase === 'paused';
  if (displayedPhase !== phase || displayedPuzzle !== puzzle) {
    const wasModal = !overlay.hidden;
    title.hidden = phase !== 'title';
    hud.hidden = phase === 'title';
    hud.inert = isModal;
    overlay.hidden = !isModal;
    shell.dataset.phase = phase;
    stage.value = puzzle.stage;
    byId('round-number').textContent = `PUZZLE ${String(puzzle.number).padStart(2, '0')} / ${PUZZLES.length} · CH. ${puzzle.stage + 1}`;
    byId('scene-name').textContent = puzzle.chapter.name;
    if (displayedPuzzle !== puzzle) {
      pips.replaceChildren(...Array.from(puzzle.spots, () => document.createElement('i')));
    }
    if (isModal) {
      const final = puzzle.number === PUZZLES.length;
      const won = phase === 'victory';
      byId('result-label').textContent = won ? (final ? 'COLLECTION COMPLETE' : 'PUZZLE SOLVED') : phase === 'paused' ? 'TAKE YOUR TIME' : 'TIME EXPIRED';
      byId('result-title').textContent = won ? (final ? 'All 92 solved!' : 'Sharp eyes!') : phase === 'paused' ? 'Paused' : 'Time’s up';
      byId('result-copy').textContent = phase === 'paused'
        ? `${found.size} of ${puzzle.spots.length} differences found.`
        : `${found.size} of ${puzzle.spots.length} differences found · ${score} points`;
      resultAction.textContent = won ? (final ? 'Chapters' : 'Next puzzle') : phase === 'paused' ? 'Resume' : 'Try again';
      resultAction.dataset.action = won ? (final ? 'title' : 'next_level') : phase === 'paused' ? 'resume' : 'restart';
      overlay.querySelector('.dialog-actions').hidden = final && won;
      overlay.querySelector('[data-action="restart"]:not(.primary)').hidden = phase === 'gameover';
      resultAction.focus({ preventScroll: true });
    } else if (wasModal || displayedPhase === 'title' && phase === 'playing') {
      (phase === 'title' ? title.querySelector('.primary') : hud.querySelector('[data-action="pause"]')).focus({ preventScroll: true });
    }
    displayedPhase = phase;
    displayedPuzzle = puzzle;
    resize();
  }
  if (phase === 'title') return;
  const timed = game.mode === 'timed';
  const seconds = Math.ceil(remaining);
  const clock = timed ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Free';
  if (timer.textContent !== clock) timer.textContent = clock;
  byId('clock-label').textContent = timed ? 'TIME LEFT' : 'UNTIMED';
  timer.classList.toggle('urgent', timed && seconds <= 10);
  fill.style.transform = `scaleX(${timed ? remaining / puzzle.time : 1})`;
  count.textContent = `${found.size}/${puzzle.spots.length}`;
  Array.from(pips.children).forEach((pip, i) => pip.classList.toggle('lit', i < found.size));
  hint.textContent = `Hint · ${hints}`;
  hint.title = timed ? `Reveal a difference. Costs ${RULES.hintCost} seconds.` : 'Reveal a difference';
  hint.disabled = !hints || Boolean(game.hint);
}

function flushEvents() {
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event);
    if (event.type === 'find') announcement.textContent = `Difference found. ${game.found.size} of ${game.puzzle.spots.length}.`;
    if (event.type === 'miss') announcement.textContent = event.cost ? `No difference there. ${event.cost} seconds lost.` : 'No difference there.';
  }
}

function sendAction(action, payload = {}) {
  const input = typeof action === 'string' ? { ...payload, type: action } : action;
  if (!input || typeof input.type !== 'string') return false;
  const { type } = input;
  if (type === 'sound') {
    const muted = audio.toggle();
    sound.setAttribute('aria-pressed', muted);
    sound.setAttribute('aria-label', muted ? 'Enable sound' : 'Mute sound');
    return true;
  }
  let acted;
  if (type === 'select_stage') acted = game.select(Number(input.level) - 1);
  else if (type === 'select_mode') {
    acted = game.phase === 'title' && ['timed', 'relaxed'].includes(input.mode);
    if (acted) { game.mode = input.mode; mode.value = game.mode; }
  } else if (type === 'tap') acted = game.tap(input.x, input.y, input.panel);
  else acted = game.act(type);
  if (acted) { flushEvents(); updateHUD(); }
  return acted;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return { score: game.score, level: game.puzzle.number, chapter: game.puzzle.stage + 1,
      found: game.found.size, total: game.puzzle.spots.length, remaining: game.remaining,
      hints: game.hints, combo: game.combo, tick: game.tick };
  },
  sendAction,
  runSelfTests
};

shell.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  sendAction(button.dataset.action);
});
stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stage.value) + 1 }));
mode.addEventListener('change', () => sendAction({ type: 'select_mode', mode: mode.value }));

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const bounds = canvas.getBoundingClientRect();
  const point = renderer.pointAt(event.clientX - bounds.left, event.clientY - bounds.top);
  if (!point) return;
  event.preventDefault();
  audio.unlock();
  sendAction({ type: 'tap', ...point });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
window.addEventListener('resize', resize);
updateHUD();
renderer.draw(game, 0);

let last = performance.now();
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (game.phase === 'playing') {
    game.update(dt);
    flushEvents();
    updateHUD();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('spot-diff-92');
