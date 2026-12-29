import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createRun, objective, selfTests, stepRun } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const root = $('game');
const canvas = $('world');
const joystick = $('joystick');
const stick = joystick.firstElementChild;
const stageDialog = $('stage-dialog');
const audio = createAudio();
const movement = new Map([
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]], ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]], ['ArrowDown', [0, 1]], ['KeyS', [0, 1]],
]);
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const pressed = new Set();
const emptyDirection = { x: 0, z: 0 };
let remote = emptyDirection;
let drag = null;
let selected = 0;
let run = createRun();
let muted = false;
let renderer;
let graphicsFailed = false;
const show = (id, visible) => { $(id).hidden = !visible; };
const label = (id, text) => { const element = $(id); if (element.textContent !== String(text)) element.textContent = text; };
const number = index => String(index + 1).padStart(2, '0');

function state() {
  const phase = phases[run.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: run.player.x, z: run.player.z } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function stats() {
  return {
    tick: run.tick, score: run.score, level: run.levelIndex + 1, coins: run.coins,
    supplies: run.supplies, combo: run.combo, builds: run.steps, remaining: run.remaining,
    dinosaurs: run.ranks.filter(Boolean).length, upgrades: run.ranks.filter(rank => rank > 1).length,
  };
}

window.__omGame = { getState: state, getStats: stats, sendAction, runSelfTests: selfTests };

function clearMovement() {
  const pointer = drag?.id;
  drag = null;
  pressed.clear();
  remote = emptyDirection;
  joystick.hidden = true;
  if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
}

function setPhase(phase) {
  clearMovement();
  run.phase = phase;
  if (stageDialog.open) stageDialog.close();
  updateUI();
  const focus = phase === 'title' ? $('play') : phase === 'playing' ? null : $('continue');
  if (focus) focus.focus({ preventScroll: true });
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function begin(index = selected) {
  selected = index;
  run = createRun(selected, 'playing');
  setPhase('playing');
  audio.wake();
  audio.play('start');
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start':
      if (run.phase !== 'title' || graphicsFailed) return false;
      begin();
      return true;
    case 'restart':
      if (graphicsFailed) return false;
      begin(run.levelIndex);
      return true;
    case 'pause':
      if (run.phase !== 'playing') return false;
      setPhase('paused');
      return true;
    case 'resume':
      if (run.phase !== 'paused') return false;
      setPhase('playing');
      audio.wake();
      return true;
    case 'next_level':
      if (run.phase !== 'victory' || selected === LEVELS.length - 1) return false;
      begin(selected + 1);
      return true;
    case 'select_level': {
      const index = action?.level - 1;
      if (run.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
      selected = index;
      run = createRun(index);
      updateUI();
      return true;
    }
    case 'menu':
      run = createRun(selected);
      setPhase('title');
      return true;
    case 'move': {
      const x = action?.x ?? 0;
      const z = action?.z ?? 0;
      if (run.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      remote = { x: Math.max(-1, Math.min(1, x)), z: Math.max(-1, Math.min(1, z)) };
      return true;
    }
    case 'stop':
      remote = emptyDirection;
      return true;
    default:
      return false;
  }
}

function updateUI() {
  const { phase, level, levelIndex, coins, supplies, remaining, steps, score, hold } = run;
  const atTitle = phase === 'title';
  const modal = phase !== 'playing' && !atTitle;
  const phaseChanged = root.dataset.phase !== phase;
  if (phaseChanged) root.dataset.phase = phase;
  show('title-screen', atTitle);
  show('hud', !atTitle);
  show('overlay', modal);
  $('hud').inert = modal;
  if (atTitle) {
    label('stage-number', number(selected));
    label('stage-name', LEVELS[selected].name);
    label('stage-terrain', LEVELS[selected].terrain);
    return;
  }
  label('hud-terrain', 'Stage ' + number(levelIndex) + ' / ' + level.terrain);
  label('hud-stage', level.name);
  label('coins', coins);
  label('supplies', supplies);
  const seconds = Math.ceil(remaining);
  label('timer', Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
  $('timer-box').classList.toggle('urgent', seconds <= 15);
  const target = objective(run);
  label('task-step', target ? 'Build ' + (steps + 1) + ' of ' + level.plan.length : 'Expedition complete');
  label('task-score', score + ' pts');
  label('task-title', target ? (target.upgrade ? 'Upgrade ' : 'Open ') + target.habitat.name : 'Park established');
  if (target) {
    const [x, z] = target.habitat.position;
    const near = Math.hypot(run.player.x - x, run.player.z - z) <= RULES.padRadius;
    const cost = target.coins + ' coins / ' + target.supplies + ' supplies';
    label('task-help', target.affordable ? (near ? 'Hold here to build' : 'Stand on the glowing pad')
      : 'Gather ' + cost);
  } else label('task-help', 'All habitats in this plan are ready.');
  $('build-progress').style.transform = 'scaleX(' + Math.min(1, hold / RULES.buildHold) + ')';
  if (!modal) return;

  if (phase === 'paused') {
    label('overlay-kicker', level.name);
    label('overlay-title', 'Expedition paused');
    label('overlay-description', 'Your park will be here when you return.');
    label('continue', 'RESUME');
    show('retry', true);
  } else if (phase === 'victory') {
    label('overlay-kicker', 'Stage ' + number(levelIndex) + ' complete');
    label('overlay-title', levelIndex === LEVELS.length - 1 ? 'A dino empire!' : 'Park thriving!');
    label('overlay-description', score + ' points · ' + stats().dinosaurs + (stats().dinosaurs === 1 ? ' dinosaur' : ' dinosaurs'));
    label('continue', levelIndex === LEVELS.length - 1 ? 'MAIN MENU' : 'NEXT STAGE');
    show('retry', true);
  } else {
    label('overlay-kicker', level.name);
    label('overlay-title', 'Time ran out');
    label('overlay-description', steps + ' of ' + level.plan.length + ' builds finished. ' + score + ' points earned.');
    label('continue', 'TRY AGAIN');
    show('retry', false);
  }
}

LEVELS.forEach((level, index) => {
  const option = document.createElement('button');
  const tag = document.createElement('span');
  const name = document.createElement('strong');
  const location = document.createElement('span');
  option.className = 'stage-option';
  option.type = 'button';
  tag.textContent = number(index);
  name.textContent = level.name;
  location.textContent = level.terrain;
  option.append(tag, name, location);
  option.addEventListener('click', () => {
    sendAction({ type: 'select_level', level: index + 1 });
    stageDialog.close();
  });
  $('stage-list').append(option);
});

$('stage-picker').addEventListener('click', () => {
  const choices = $('stage-list').children;
  for (let i = 0; i < choices.length; i += 1) choices[i].setAttribute('aria-current', String(i === selected));
  stageDialog.showModal();
  choices[selected].focus();
});
$('close-stages').addEventListener('click', () => stageDialog.close());
$('play').addEventListener('click', () => sendAction('start'));
$('pause').addEventListener('click', () => sendAction('pause'));
$('retry').addEventListener('click', () => sendAction('restart'));
$('home').addEventListener('click', () => sendAction('menu'));
$('continue').addEventListener('click', () => {
  if (run.phase === 'paused') sendAction('resume');
  else if (run.phase === 'gameover') sendAction('restart');
  else sendAction(selected === LEVELS.length - 1 ? 'menu' : 'next_level');
});
$('sound').addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.wake();
  $('sound').setAttribute('aria-pressed', String(!muted));
  label('sound', muted ? 'Sound off' : 'Sound on');
});

canvas.addEventListener('pointerdown', event => {
  if (run.phase !== 'playing' || drag || event.button !== 0) return;
  const bounds = canvas.getBoundingClientRect();
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, direction: emptyDirection };
  canvas.setPointerCapture(event.pointerId);
  joystick.hidden = false;
  joystick.style.left = event.clientX - bounds.left + 'px';
  joystick.style.top = event.clientY - bounds.top + 'px';
  stick.style.transform = '';
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const x = event.clientX - drag.x;
  const z = event.clientY - drag.y;
  const ratio = Math.max(35, Math.hypot(x, z));
  drag.direction = { x: x / ratio, z: z / ratio };
  stick.style.transform = 'translate(' + (drag.direction.x * 20) + 'px,' + (drag.direction.z * 20) + 'px)';
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    joystick.hidden = true;
  });
}

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !stageDialog.open && (run.phase === 'playing' || run.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(run.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (event.key === 'Tab' && !$('overlay').hidden) {
    const buttons = [...$('overlay').querySelectorAll('button')].filter(button => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    const next = index < 0 ? 0 : (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();
    return;
  }
  if (run.phase !== 'playing' || !movement.has(event.code)) return;
  event.preventDefault();
  pressed.add(event.code);
});

window.addEventListener('keyup', event => pressed.delete(event.code));
window.addEventListener('blur', clearMovement);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function direction() {
  if (drag) return drag.direction;
  if (!pressed.size) return remote;
  let x = 0;
  let z = 0;
  for (const code of pressed) {
    const [dx, dz] = movement.get(code);
    x += dx;
    z += dz;
  }
  return { x: Math.sign(x), z: Math.sign(z) };
}

try {
  renderer = createRenderer(canvas, $('effects'));
  new ResizeObserver(() => renderer.resize()).observe(canvas);
  renderer.resize();
} catch (error) {
  graphicsFailed = true;
  $('play').disabled = true;
  document.querySelector('.gesture').textContent = 'WebGL is required to explore this island.';
  console.error(error);
}
updateUI();

let previous = 0;
let animatedTime = 0;
function frame(now) {
  const dt = previous ? Math.min(0.1, Math.max(0, (now - previous) / 1000)) : 0;
  previous = now;
  animatedTime += dt;
  if (run.phase === 'playing') {
    const input = direction();
    const steps = Math.ceil(dt / 0.05);
    const events = [];
    for (let i = 0; i < steps; i += 1) events.push(...stepRun(run, input, dt / steps));
    if (root.dataset.phase !== run.phase) setPhase(run.phase);
    for (const event of events) {
      audio.play(event.type, event.combo);
      renderer?.burst(event);
    }
    updateUI();
  }
  renderer?.draw(run, animatedTime, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('dino-park-tycoon-3d');
