import { bootstrapGameSdk } from './sdk.js';
import { JUMP, LEVELS } from './config.js';
import { JumpGame, runSelfTests } from './game.js';
import { JumpRenderer } from './renderer.js';
import { JumpAudio } from './audio.js';

const game = new JumpGame();
const audio = new JumpAudio();
let renderer;
let pointer = null;
let keyboard = false;
let dialogAction = 'resume';
let lastPads;
let lastPhase;
let lastFrame;
const popups = [];
const popDuration = 1.05;

const id = name => document.getElementById(name);
const shell = id('game');
const canvas = id('world');
const ready = id('ready');
const hud = id('hud');
const dialog = id('dialog');
const selector = id('level-select');
const play = id('play');
const pause = id('pause');
const proceed = id('continue');
const combo = id('combo');
const powerFill = id('power-fill');
const powerTarget = id('power-target');
const powerTrack = id('power-track');
const powerLabel = id('power-label');
const powerPercent = id('power-percent');
const powerHint = id('power-hint');
const stagePips = id('stage-pips');
const format = new Intl.NumberFormat();

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

for (const [index, stage] of LEVELS.entries()) {
  selector.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, String(index)));
}

function write(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function showDialog() {
  const phase = game.phase;
  const won = phase === 'victory';
  const paused = phase === 'paused';
  const finale = won && game.level === LEVELS.length - 1;
  dialogAction = paused ? 'resume' : won && !finale ? 'next_level' : 'restart';
  write(id('dialog-kicker'), paused ? LEVELS[game.level].name : won ? 'Stage cleared' : 'Run over');
  write(id('dialog-title'), paused ? 'Paused' : finale ? 'Summit reached!' : won ? 'Flight complete!' : 'Off the edge');
  write(id('dialog-score'), paused
    ? 'Hold to charge, release to jump.'
    : `${format.format(game.score)} points · ${game.perfects} bullseye${game.perfects === 1 ? '' : 's'}`);
  write(proceed, paused ? 'Resume' : won && !finale ? 'Next stage' : 'Play again');
}

function syncUI() {
  if (lastPads !== game.pads) {
    lastPads = game.pads;
    selector.value = String(game.level);
    write(id('stage-name'), LEVELS[game.level].name);
    stagePips.replaceChildren(...game.pads.slice(1).map(() => document.createElement('i')));
    id('popups').replaceChildren();
    popups.length = 0;
  }
  if (lastPhase !== game.phase) {
    ready.hidden = game.phase !== 'title';
    hud.hidden = game.phase !== 'playing';
    dialog.hidden = !ready.hidden || !hud.hidden;
    if (!dialog.hidden) {
      showDialog();
      proceed.focus({ preventScroll: true });
    } else if (lastPhase && document.activeElement?.closest('button, select')) {
      if (game.phase === 'title') play.focus({ preventScroll: true });
      else canvas.focus({ preventScroll: true });
    }
    lastPhase = game.phase;
  }
  if (hud.hidden) return;

  const charging = game.motion === 'charging';
  const idle = game.motion === 'idle';
  const target = game.targetPower;
  const shownPower = idle ? 0 : game.power;
  write(id('score'), format.format(game.score));
  write(id('stage-count'), `${game.index}/${game.pads.length - 1}`);
  Array.from(stagePips.children, (pip, index) => pip.classList.toggle('done', index < game.index));
  combo.hidden = game.combo === 0;
  write(combo, `${game.combo} bullseye streak · ×${Math.min(game.combo + 1, JUMP.comboLimit)}`);
  write(powerLabel, charging ? 'CHARGING' : idle ? 'PRESS & HOLD' : game.motion === 'falling' ? 'MISSED' : 'IN FLIGHT');
  write(powerPercent, charging ? `${Math.round(shownPower * 100)}%` : '');
  write(powerHint, idle || charging ? 'Release at the marker' : '');
  powerHint.style.visibility = idle || charging ? '' : 'hidden';
  powerFill.style.transform = `scaleX(${shownPower})`;
  powerTarget.style.left = `${target * 100}%`;
  powerTarget.style.visibility = idle || charging ? '' : 'hidden';
  powerTrack.classList.toggle('on-target', charging && Math.abs(target - shownPower) < .025);
}

function clearInput() {
  const active = pointer;
  pointer = null;
  keyboard = false;
  if (active !== null && shell.hasPointerCapture(active)) shell.releasePointerCapture(active);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const previousPads = game.pads;
  const accepted = game.act(action);
  if (!accepted) return false;
  if (previousPads !== game.pads || type === 'pause' || type === 'cancel_charge') {
    clearInput();
    audio.stopCharge();
  }
  syncUI();
  return true;
}

function addPopup(event) {
  const el = document.createElement('div');
  el.className = 'popup';
  el.textContent = `+${format.format(event.points)}`;
  if (event.perfect) {
    const label = document.createElement('small');
    label.textContent = `BULLSEYE ×${event.multiplier}`;
    el.append(label);
  }
  id('popups').append(el);
  popups.push({ event, el, age: 0 });
}

function updatePopups(dt) {
  for (let index = popups.length - 1; index >= 0; index--) {
    const popup = popups[index];
    popup.age += dt;
    if (popup.age >= popDuration) {
      popup.el.remove();
      popups.splice(index, 1);
      continue;
    }
    const { x, y, z } = popup.event;
    const point = renderer.screenPoint(x, y + 1.38, z);
    const rise = renderer.reducedMotion ? 0 : 45 * popup.age / popDuration;
    popup.el.style.transform = `translate(${point.x}px, ${point.y - rise}px) translate(-50%, -100%)`;
    popup.el.style.opacity = String(Math.min(1, (popDuration - popup.age) / .27));
  }
}

function frame(time) {
  const dt = lastFrame === undefined ? 0 : Math.max(0, Math.min((time - lastFrame) / 1000, .05));
  lastFrame = time;
  game.step(dt);
  for (const event of game.drainEvents()) {
    audio.play(event);
    if (renderer && renderer.pads === game.pads) {
      renderer.effect(event);
      if (event.type === 'land') addPopup(event);
    }
  }
  if (game.motion === 'charging') audio.update(game.power);
  if (renderer) {
    renderer.frame(game, dt);
    updatePopups(game.phase === 'paused' ? 0 : dt);
  }
  syncUI();
  requestAnimationFrame(frame);
}

selector.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(selector.value) }));
play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
pause.addEventListener('click', () => sendAction('pause'));
proceed.addEventListener('click', () => {
  audio.unlock();
  sendAction(dialogAction);
});
id('stages').addEventListener('click', () => sendAction('title'));

shell.addEventListener('pointerdown', event => {
  if (event.target.closest('button, select, label') || event.button !== 0 || pointer !== null || keyboard) return;
  if (!sendAction('charge')) return;
  audio.unlock();
  pointer = event.pointerId;
  shell.setPointerCapture(pointer);
  event.preventDefault();
});
shell.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  clearInput();
  sendAction('release');
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  shell.addEventListener(type, event => {
    if (event.pointerId === pointer) sendAction('cancel_charge');
  });
}

const isJumpButton = event => event.code === 'Space' || event.code === 'ArrowUp';
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (!isJumpButton(event) || game.phase !== 'playing' || event.target.closest?.('button, select')) return;
  event.preventDefault();
  if (!event.repeat && pointer === null && sendAction('charge')) {
    keyboard = true;
    audio.unlock();
  }
});
window.addEventListener('keyup', event => {
  if (keyboard && isJumpButton(event)) {
    event.preventDefault();
    keyboard = false;
    sendAction('release');
  }
});
window.addEventListener('blur', () => sendAction('cancel_charge'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = undefined;
});

canvas.tabIndex = -1;
try {
  renderer = new JumpRenderer(canvas);
} catch (error) {
  id('render-error').hidden = false;
  play.disabled = true;
  console.error('Unable to initialize 3D renderer', error);
}
syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('jump-jump-3d');
