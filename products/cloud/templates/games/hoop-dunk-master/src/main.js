import { bootstrapGameSdk } from './sdk.js';
import { STAGES, VIEW } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const court = byId('court');
const select = byId('stage');
const game = createGame();
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let renderer;
let audio;
let lastPhase;
let pointer = null;
let spaceHeld = false;
let next = 'restart';

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  const level = action?.level === undefined ? game.state.level : Number(action.level) - 1;
  if (!game.action(name, level)) return false;
  if (['pause', 'restart', 'menu', 'start', 'next_level', 'cancel', 'release', 'shoot'].includes(name)) clearInput();
  if (['restart', 'menu', 'start', 'next_level'].includes(name)) {
    audio?.stopCharge();
    renderer?.event({ type: 'menu' });
  }
  sync();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.state.phase === 'title' ? 0 : game.stage().ballX, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, tick, made, used, streak, bestStreak, elapsed, power } = game.state;
    return { score, level: level + 1, tick, made, shots: used, shotsLeft: game.stage().shots - used, streak, bestStreak, elapsed, power };
  },
  sendAction,
  runSelfTests,
};

renderer = createRenderer(court);
audio = createAudio();
const ui = Object.fromEntries([
  'title', 'hud', 'power', 'pause', 'overlay', 'stage-number', 'stage-name', 'score', 'made', 'shots', 'streak',
  'status-kicker', 'status-title', 'status-copy', 'continue', 'announcement', 'fill', 'sweet', 'needle', 'shot-hint',
].map(id => [id, byId(id)]));

for (const [index, stage] of STAGES.entries()) {
  select.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, index + 1));
}

function setText(id, value) {
  const text = String(value);
  if (ui[id].textContent !== text) ui[id].textContent = text;
}

function sync() {
  const { state } = game;
  const stage = game.stage();
  const title = state.phase === 'title';
  const playing = state.phase === 'playing';
  const paused = state.phase === 'paused';
  const won = state.phase === 'victory';
  const hasNext = state.level < STAGES.length - 1;
  if (state.phase !== lastPhase) {
    const previous = lastPhase;
    lastPhase = state.phase;
    ui.title.hidden = !title;
    ui.hud.hidden = title;
    ui.power.hidden = !playing;
    ui.pause.hidden = !playing;
    ui.overlay.hidden = title || playing;
    court.tabIndex = playing ? 0 : -1;
    if (title) {
      select.value = state.level + 1;
      if (previous) byId('play').focus();
    } else if (playing) {
      court.focus({ preventScroll: true });
    } else {
      next = paused ? 'resume' : won && hasNext ? 'next_level' : won ? 'menu' : 'restart';
      setText('status-kicker', `STAGE ${state.level + 1} / ${STAGES.length}`);
      setText('status-title', paused ? 'Paused' : won ? (hasNext ? 'Stage cleared' : 'Finals champion') : 'Out of shots');
      setText('status-copy', `${state.made} / ${stage.goal} baskets · ${state.score} points`);
      setText('continue', paused ? 'Resume' : won ? (hasNext ? 'Next stage' : 'Play again') : 'Try again');
      byId('menu').hidden = won && !hasNext;
      ui['status-title'].focus({ preventScroll: true });
    }
  }
  if (!title) {
    setText('stage-number', `STAGE ${String(state.level + 1).padStart(2, '0')} / ${STAGES.length}`);
    setText('stage-name', stage.name);
    setText('score', state.score);
    setText('made', `${state.made} / ${stage.goal}`);
    setText('shots', stage.shots - state.used);
    setText('streak', state.streak);
  }
  if (playing) {
    const { min, max } = game.target();
    const power = state.power;
    ui.sweet.style.left = `${min * 100}%`;
    ui.sweet.style.width = `${(max - min) * 100}%`;
    ui.fill.style.width = `${power * 100}%`;
    ui.needle.style.left = `${power * 100}%`;
    setText('shot-hint', state.shot ? 'BALL IN PLAY' : !state.charging ? 'HOLD TO CHARGE'
      : power >= min && power <= max ? 'RELEASE NOW' : 'FIND THE GREEN');
  }
}

function clearInput() {
  const id = pointer;
  pointer = null;
  spaceHeld = false;
  if (id !== null && court.hasPointerCapture(id)) court.releasePointerCapture(id);
}

function act(name) {
  audio.unlock();
  return sendAction(name);
}

function togglePause() {
  if (game.state.phase === 'playing') act('pause');
  else if (game.state.phase === 'paused') act('resume');
}

select.addEventListener('change', () => sendAction({ type: 'select', level: select.value }));
byId('play').addEventListener('click', () => act('start'));
ui.pause.addEventListener('click', togglePause);
ui.continue.addEventListener('click', () => act(next));
byId('menu').addEventListener('click', () => sendAction('menu'));
byId('sound').addEventListener('click', event => {
  audio.unlock();
  const enabled = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', enabled);
  event.currentTarget.textContent = enabled ? 'Sound on' : 'Sound off';
});

court.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer !== null || !act('charge')) return;
  event.preventDefault();
  pointer = event.pointerId;
  court.setPointerCapture(pointer);
});
court.addEventListener('pointerup', event => {
  if (event.pointerId === pointer) act('release');
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  court.addEventListener(name, event => {
    if (event.pointerId === pointer) sendAction('cancel');
  });
}

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape') {
    togglePause();
  } else if (event.code === 'Space' && !event.target.closest('button, select') && act('charge')) {
    event.preventDefault();
    spaceHeld = true;
  }
});
window.addEventListener('keyup', event => {
  if (event.code === 'Space' && spaceHeld) {
    event.preventDefault();
    act('release');
  }
});
window.addEventListener('blur', () => sendAction('cancel'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

renderer.resize();
new ResizeObserver(renderer.resize).observe(court);
sync();
let previous;
function loop(now) {
  const dt = previous === undefined ? 0 : Math.min(VIEW.maxStep, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  for (const event of game.drain()) {
    renderer.event(event);
    audio.event(event);
    if (event.points !== undefined) {
      const line = { swish: 'Swish', rim: 'Rim in', short: 'Too short', long: 'Too long' }[event.type];
      setText('announcement', event.points ? `${line}, ${event.points} points. ${event.streak} in a row.` : line);
    }
  }
  audio.update(game.state.power);
  renderer.frame(game, dt);
  if (game.state.phase === 'playing' || game.state.phase !== lastPhase) sync();
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
bootstrapGameSdk('hoop-dunk-master');
