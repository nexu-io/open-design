import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, drawCow } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const byId = id => document.getElementById(id);
const canvas = byId('scene');
const shell = byId('game');
const stage = byId('stage');
const overlay = byId('overlay');
const overlayMain = byId('overlay-main');
const hud = byId('hud');
const playDeck = byId('play-deck');
const sound = byId('sound');
const hint = byId('hint');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const renderer = createRenderer(canvas, reduceMotion);
const audio = createAudio();

let displayPhase;
let terminalSince = null;
let previousSecond = null;
let previousFrame = null;
let overlayCommand;

function announce(message) {
  byId('announcement').textContent = message;
}

function syncSound() {
  const muted = audio.isMuted();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
}

function syncHud() {
  const { timeLeft, found, total, score, hints } = game.getStats();
  const second = Math.ceil(timeLeft);
  const setText = (id, value) => {
    const element = byId(id);
    if (element.textContent !== value) element.textContent = value;
  };
  setText('found', `${found} / ${total}`);
  setText('score', String(score));
  setText('time', `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`);
  setText('hint-count', String(hints));
  byId('time').parentElement.classList.toggle('urgent', second <= 8);
  byId('time-fill').style.transform = `scaleX(${timeLeft / game.state.level.time})`;
  hint.disabled = hints === 0 || Boolean(game.state.hint) || game.state.phase !== 'playing';
  hint.setAttribute('aria-label', `Hint, ${hints} remaining`);
  if (game.state.phase === 'playing' && second <= 5 && second > 0 && second !== previousSecond) audio.play('tick');
  previousSecond = second;
}

function showOverlay(phase) {
  const { found, total, score, level } = game.getStats();
  const final = level === LEVELS.length;
  const content = {
    paused: ['TAKE A BREATHER', 'Paused', 'Your time is on hold.', 'Resume', 'resume'],
    loss: ['ROUND OVER', 'Time’s up!', `You found ${found} of ${total} cows.`, 'Try again', 'restart'],
    win: [final ? 'FINAL STAGE CLEAR' : 'STAGE CLEAR', 'Herd complete!', `${found} of ${total} cows · ${score.toLocaleString('en')} points`, final ? 'Choose a stage' : 'Next stage', final ? 'home' : 'next_level'],
  }[phase];
  const [kicker, title, copy, label, command] = content;
  byId('overlay-kicker').textContent = kicker;
  byId('overlay-title').textContent = title;
  byId('overlay-copy').textContent = copy;
  overlayMain.textContent = label;
  overlayCommand = command;
  byId('retry').hidden = phase === 'loss';
  byId('home').hidden = phase === 'win' && final;
  hud.inert = playDeck.inert = sound.inert = true;
  overlay.hidden = false;
  overlayMain.focus({ preventScroll: true });
}

function syncPhase(now) {
  const { phase } = game.state;
  if (phase !== displayPhase) {
    const oldPhase = displayPhase;
    displayPhase = phase;
    shell.dataset.phase = phase;
    const ready = phase === 'ready';
    byId('opening').hidden = byId('start-deck').hidden = !ready;
    hud.hidden = playDeck.hidden = ready;
    overlay.hidden = true;
    hud.inert = playDeck.inert = sound.inert = false;
    terminalSince = phase === 'win' || phase === 'loss' ? now : null;
    if (phase === 'paused') showOverlay(phase);
    if (oldPhase && ready) byId('play').focus({ preventScroll: true });
    if (oldPhase && phase === 'playing' && ['paused', 'win', 'loss'].includes(oldPhase)) byId('pause').focus({ preventScroll: true });
  }
  if (terminalSince !== null && now - terminalSince >= (reduceMotion.matches ? 0 : 520) && overlay.hidden) showOverlay(phase);
}

function flushEvents() {
  for (const event of game.drain()) {
    renderer.effect(event);
    audio.play(event.type, event.combo);
    if (event.type === 'scene') {
      const index = game.state.levelIndex;
      stage.value = String(index);
      byId('chapter-number').textContent = String(index + 1).padStart(2, '0');
      byId('chapter-name').textContent = game.state.level.name;
      previousSecond = null;
    }
    if (event.type === 'found') announce(`Cow found. ${game.state.found.size} of ${game.state.level.cows.length}.`);
    if (event.type === 'miss') announce('Two seconds lost.');
    if (event.type === 'hint') announce('A cow is circled on the board.');
  }
}

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  const payload = typeof input === 'object' && input !== null ? input : {};
  const changed = game.action(type, payload);
  if (changed) {
    flushEvents();
    syncPhase(performance.now());
    syncHud();
  }
  return changed;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

for (const [i, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(i + 1).padStart(2, '0')} · ${level.name}`, String(i)));
}
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
function bind(id, action) {
  byId(id).addEventListener('click', () => {
    audio.wake();
    sendAction(typeof action === 'function' ? action() : action);
  });
}
bind('play', 'start');
bind('pause', 'pause');
bind('hint', 'hint');
bind('retry', 'restart');
bind('home', 'home');
bind('overlay-main', () => overlayCommand);
sound.addEventListener('click', () => {
  audio.wake();
  audio.toggle();
  syncSound();
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.state.phase !== 'playing') return;
  const point = renderer.position(event.clientX, event.clientY);
  if (!point) return;
  audio.wake();
  sendAction({ type: 'tap', ...point });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.state.phase === 'playing') sendAction('pause');
    else if (game.state.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden) sendAction('pause');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
drawCow(byId('cow-guide').getContext('2d'), 46, 45, 1.38, 1);
syncSound();
flushEvents();
syncPhase(performance.now());
syncHud();

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.max(0, Math.min((now - previousFrame) / 1000, RULES.maxDelta));
  previousFrame = now;
  game.update(dt);
  flushEvents();
  syncPhase(now);
  if (game.state.phase === 'playing') syncHud();
  renderer.draw(game.state, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('find-the-cow-puzzle');
