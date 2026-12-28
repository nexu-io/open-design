import { bootstrapGameSdk } from './sdk.js';
import { STAGES, PALETTE } from './config.js';
import { Run, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { NightAudio } from './audio.js';

const get = id => document.getElementById(id);
const canvas = get('view');
const audio = new NightAudio();
const run = new Run();
const title = get('title');
const result = get('result');
const controls = get('controls');
const hud = get('hud');
const popups = get('popups');
const score = get('score');
const chain = get('chain');
const progress = get('progress');
const resume = get('continue');
let renderer;
let renderedPhase;
let gesture;
let lastTime = 0;

const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const formatScore = value => String(value).padStart(5, '0');
const stageNumber = () => String(run.index + 1).padStart(2, '0');

function reset(index, phase) {
  run.reset(index, phase);
  renderer?.setCourse(run);
  audio.reset();
  popups.replaceChildren();
  gesture = undefined;
  renderedPhase = undefined;
  updateHud();
}

function sendAction(action) {
  switch (action) {
    case 'start':
      if (run.phase === 'playing') return false;
      reset(run.index, 'playing');
      return true;
    case 'restart':
      reset(run.index, 'playing');
      return true;
    case 'pause':
      if (run.phase !== 'playing') return false;
      run.phase = 'paused';
      gesture = undefined;
      updateHud();
      return true;
    case 'resume':
      if (run.phase !== 'paused') return false;
      run.phase = 'playing';
      updateHud();
      return true;
    case 'next_level':
      if (run.index === STAGES.length - 1) return false;
      reset(run.index + 1, 'playing');
      return true;
    default:
      return run.action(action);
  }
}

window.__omGame = {
  getState() {
    const phase = phases[run.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: run.player.x, z: run.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: run.score, level: run.index + 1, tick: run.tick,
      distance: Math.max(0, run.player.z - 2), progress: run.progress,
      combo: run.combo, bestCombo: run.bestCombo, jade: run.jade, defeated: run.defeated,
    };
  },
  sendAction,
  runSelfTests,
};

function updateHud() {
  const phase = run.phase;
  if (phase !== renderedPhase) {
    title.hidden = phase !== 'title';
    hud.hidden = phase === 'title';
    controls.hidden = phase !== 'playing';
    const showResult = ['paused', 'victory', 'gameover'].includes(phase);
    result.hidden = !showResult;
    get('stage-number').textContent = 'Stage ' + stageNumber() + ' / ' + STAGES.length;
    get('stage-name').textContent = run.stage.name;
    get('hud-stage').textContent = stageNumber() + ' · ' + run.stage.name;
    get('result-stage').textContent = 'Stage ' + stageNumber() + ' · ' + run.stage.name;
    if (showResult) {
      const final = phase === 'victory' && run.index === STAGES.length - 1;
      get('result-title').textContent = {
        paused: 'Paused', victory: final ? 'Citadel claimed' : 'Stage clear', gameover: 'Run ended',
      }[phase];
      get('result-copy').textContent = phase === 'paused' ? run.stage.name :
        run.reason + ' · ' + run.score.toLocaleString() + ' points';
      resume.textContent = { paused: 'Resume', victory: final ? 'Stage select' : 'Next stage', gameover: 'Try again' }[phase];
      get('retry').hidden = phase !== 'paused';
      get('menu').hidden = final;
      resume.focus({ preventScroll: true });
    } else if (phase === 'playing') {
      canvas.focus({ preventScroll: true });
    }
    renderedPhase = phase;
  }
  const currentScore = formatScore(run.score);
  if (score.textContent !== currentScore) score.textContent = currentScore;
  const percent = Math.round(run.progress * 100);
  if (progress.getAttribute('aria-valuenow') !== String(percent)) {
    progress.setAttribute('aria-valuenow', String(percent));
    progress.firstElementChild.style.transform = 'scaleX(' + run.progress + ')';
  }
  chain.hidden = run.combo < 2;
  if (!chain.hidden) chain.textContent = '×' + run.combo + ' CHAIN';
}

function popup(event, x, y) {
  const label = document.createElement('span');
  label.className = 'popup';
  const text = { warning: 'INCOMING', jade: 'JADE', vault: 'VAULT', hit: 'SHURIKEN', dodge: 'DODGE' }[event.type];
  label.textContent = event.value ? text + ' +' + event.value : text;
  label.style.left = x + '%';
  label.style.top = y + '%';
  label.style.setProperty('--spark', event.type === 'warning' ? '#ff9a82' :
    event.type === 'jade' ? '#' + PALETTE.jade.toString(16) : '#ffe0aa');
  label.addEventListener('animationend', () => label.remove(), { once: true });
  popups.append(label);
}

function play(action) {
  audio.unlock();
  return sendAction(action);
}
function select(delta) { reset((run.index + delta + STAGES.length) % STAGES.length, 'title'); }
function menu() {
  reset(run.index, 'title');
  get('play').focus({ preventScroll: true });
}

get('prev').onclick = () => select(-1);
get('next').onclick = () => select(1);
get('play').onclick = () => play('start');
get('pause').onclick = () => play('pause');
get('throw').onclick = () => play('throw');
get('mute').onclick = () => {
  audio.unlock();
  const muted = audio.toggle();
  get('mute').setAttribute('aria-pressed', String(muted));
  get('mute').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
};
get('menu').onclick = menu;
get('retry').onclick = () => play('restart');
resume.onclick = () => {
  if (run.phase === 'paused') play('resume');
  else if (run.phase === 'victory') {
    if (!play('next_level')) menu();
  } else play('restart');
};

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (run.phase !== 'playing' || gesture || event.button !== 0) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  gesture = undefined;
  const swipe = Math.max(Math.abs(dx), Math.abs(dy)) >= 24;
  if (!swipe) play('jump');
  else if (Math.abs(dx) > Math.abs(dy)) play(dx < 0 ? 'left' : 'right');
  else play('dash');
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (gesture?.id === event.pointerId) gesture = undefined;
  });
}

const keyboard = {
  Space: 'jump', ArrowUp: 'jump', KeyW: 'jump',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'dash', ShiftRight: 'dash', ArrowDown: 'dash', KeyS: 'dash',
  KeyX: 'throw', KeyF: 'throw',
};
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' && !event.repeat) {
    if (run.phase === 'playing') play('pause');
    else if (run.phase === 'paused') play('resume');
    return;
  }
  if (run.phase === 'title' && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) {
    event.preventDefault();
    if (!event.repeat) select(event.code === 'ArrowLeft' ? -1 : 1);
  }
  const action = keyboard[event.code];
  if (run.phase !== 'playing' || !action || (event.code === 'Space' && event.target.closest?.('button'))) return;
  event.preventDefault();
  if (!event.repeat) play(action);
});
document.addEventListener('visibilitychange', () => {
  lastTime = 0;
  if (document.hidden && run.phase === 'playing') sendAction('pause');
});
const touchHint = matchMedia('(pointer: coarse)');
const updateHint = () => {
  get('hint').textContent = touchHint.matches ?
    'Tap twice to double-jump · Swipe sideways to dodge · Swipe up or down to dash' :
    'Space to jump · ← → to dodge · Shift to dash · X to throw';
};
touchHint.addEventListener('change', updateHint);
updateHint();
updateHud();

try {
  renderer = new Renderer(canvas);
  renderer.setCourse(run);
  new ResizeObserver(() => renderer.resize()).observe(canvas);
} catch (error) {
  get('hint').textContent = 'WebGL is unavailable. Enable hardware acceleration to play.';
  get('play').disabled = true;
  console.error(error);
}

function frame(now) {
  const dt = lastTime ? Math.min(.033, (now - lastTime) / 1000) : 0;
  lastTime = now;
  run.step(dt);
  const events = run.events.splice(0);
  audio.update(dt, run.phase === 'playing', run.index, events);
  renderer?.render(run, dt, events, popup);
  updateHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('ninja-parkour-run');
