import { bootstrapGameSdk } from './sdk.js';
import { COURSES, MODES, STAGES, TIMING } from './config.js';
import { RiverGame, runSelfTests } from './game.js';
import { RiverRenderer } from './renderer.js';
import { RiverAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = new RiverGame();
const audio = new RiverAudio();
const canvas = byId('river');
const renderer = new RiverRenderer(canvas);


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = Object.freeze({
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
});

const root = byId('game');
const title = byId('title-screen');
const hud = byId('hud');
const playControls = byId('play-controls');
const overlay = byId('overlay');
const pause = byId('pause');
const grab = byId('grab');
const play = byId('play');
const mute = byId('mute');
const stageNote = byId('stage-note');
const resultTitle = byId('result-title');
const resultAction = byId('result-action');
const retry = byId('retry');
const progress = byId('progress');
const time = byId('time');
const hint = byId('timing-hint');
const stageNumber = byId('stage-number');
const stageName = byId('stage-name');
const score = byId('score');
const haul = byId('haul');
let shownState;

const formatScore = new Intl.NumberFormat('en-US');

const results = {
  paused: { kicker: 'Taking a breather', title: 'Paused', action: 'Resume', command: 'resume' },
  gameover: { kicker: 'Time’s up', title: 'River wins', action: 'Try again', command: 'restart' },
  victory: { kicker: 'Target reached', title: 'Stage clear!', action: 'Next stage', command: 'next_level' },
  finale: { kicker: 'Golden Rapids cleared', title: 'Run complete!', action: 'Play again', command: 'replay' },
};

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateSelection() {
  const stage = STAGES[game.selection.stage];
  const seconds = stage.seconds + MODES[game.selection.mode].seconds;
  setText(stageNote, `${stage.name} · ${stage.goal} catch target · ${seconds}s`);
}

for (const [key, options] of Object.entries({ stage: STAGES, course: COURSES, mode: MODES })) {
  const select = byId(`${key}-select`);
  options.forEach((option, i) => select.add(new Option(key === 'stage' ? String(i + 1).padStart(2, '0') : option.name, i)));
  select.addEventListener('change', () => {
    game.select(key, Number(select.value));
    updateSelection();
    renderer.draw(0, game);
  });
}

function updateHud() {
  const stats = game.stats();
  setText(stageNumber, `Stage ${String(stats.level).padStart(2, '0')}`);
  setText(stageName, game.stage.name);
  setText(score, formatScore.format(stats.score));
  setText(time, `${stats.timeLeft}s`);
  time.toggleAttribute('data-urgent', stats.timeLeft <= 7);
  setText(haul, `${stats.haul} / ${stats.target}`);
  if (progress.max !== stats.target) progress.max = stats.target;
  if (progress.value !== stats.haul) progress.value = stats.haul;

  let label = 'Wait for fish to enter the ring';
  let signal = 'waiting';
  const target = game.target();
  if (game.cooldown > TIMING.grabLock) {
    label = 'Zapped · recover';
    signal = 'hazard';
  } else if (target?.type === 'eel') {
    label = 'Electric eel · hold off';
    signal = 'hazard';
  } else if (stats.frenzy > 0) {
    const prompt = target && game.cooldown === 0 ? 'grab now!' : 'double points';
    label = `Frenzy · ${prompt} · ${Math.ceil(stats.frenzy)}s`;
    signal = 'frenzy';
  } else if (target && game.cooldown === 0) {
    label = 'In reach · grab now!';
    signal = 'ready';
  }
  setText(hint, label);
  if (hint.dataset.signal !== signal) hint.dataset.signal = signal;
}

function syncState() {
  const { state } = game;
  if (shownState === state) return;
  const previous = shownState;
  shownState = state;
  root.dataset.state = state;
  const playing = state === 'playing';
  const onTitle = state === 'title';
  title.hidden = !onTitle;
  hud.hidden = !playing;
  playControls.hidden = !playing;
  pause.hidden = !playing;
  overlay.hidden = onTitle || playing;

  if (playing) {
    updateHud();
    grab.focus({ preventScroll: true, focusVisible: false });
  } else if (!onTitle) {
    const view = results[state === 'victory' && !game.nextAvailable ? 'finale' : state];
    const stats = game.stats();
    setText(byId('result-kicker'), view.kicker);
    setText(resultTitle, view.title);
    setText(byId('result-copy'), state === 'paused'
      ? `${game.stage.name} · ${stats.timeLeft}s remaining`
      : `${stats.haul} of ${stats.target} caught at ${game.stage.name}.`);
    setText(byId('result-score'), formatScore.format(stats.score));
    setText(byId('result-combo'), `x${stats.bestCombo}`);
    setText(resultAction, view.action);
    resultAction.dataset.command = view.command;
    retry.hidden = view.command === 'restart' || view.command === 'replay';
    resultTitle.focus({ preventScroll: true });
  } else if (previous) {
    play.focus({ preventScroll: true });
  }
}

function sendAction(action) {
  if (!game.action(action)) return false;
  const startsRound = ['start', 'restart', 'next_level', 'replay'].includes(action);
  if (startsRound || action === 'title') renderer.reset();
  if (startsRound) {
    audio.play({ type: 'start' });
    updateHud();
  }
  syncState();
  return true;
}

function playAction(action) {
  audio.unlock();
  sendAction(action);
}

play.addEventListener('click', () => playAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
grab.addEventListener('click', () => playAction('grab'));
resultAction.addEventListener('click', () => playAction(resultAction.dataset.command));
retry.addEventListener('click', () => playAction('restart'));
byId('home').addEventListener('click', () => sendAction('title'));
mute.addEventListener('click', () => {
  const muted = audio.toggle();
  mute.setAttribute('aria-pressed', String(muted));
  setText(mute, muted ? 'Sound off' : 'Sound on');
});
canvas.addEventListener('pointerdown', event => {
  if (event.button === 0 && event.isPrimary) playAction('grab');
});

document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  const key = event.key.toLowerCase();
  if (key === 'escape' || key === 'p') {
    if (game.state === 'playing' || game.state === 'paused') {
      event.preventDefault();
      sendAction(game.state === 'playing' ? 'pause' : 'resume');
    }
  } else if (event.code === 'Space' && game.state === 'playing' && (!(event.target instanceof HTMLButtonElement) || event.target === grab)) {
    event.preventDefault();
    playAction('grab');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

updateSelection();
syncState();
renderer.resize();
renderer.draw(0, game);
new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(0, game);
}).observe(canvas);

let previousTime = performance.now();
function animate(now) {
  const dt = Math.min(TIMING.maxFrame, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  game.update(dt);
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.play(event);
  }
  syncState();
  renderer.draw(dt, game);
  if (game.state === 'playing') updateHud();
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
bootstrapGameSdk('barehand-fish-catch');
