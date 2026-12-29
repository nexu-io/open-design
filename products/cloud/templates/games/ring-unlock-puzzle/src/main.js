import { bootstrapGameSdk } from './sdk.js';
import { STEP, stages } from './config.js';
import { RingGame, angleDelta, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { MechanismAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ids = ['machine', 'sound', 'intro', 'launch', 'stage', 'stage-count', 'previous', 'next',
  'mode', 'mode-name', 'play', 'stage-heading', 'stage-number', 'active-name', 'stage-rule',
  'instrument', 'rings-free', 'score', 'clock', 'time', 'segments', 'pause', 'hint', 'result',
  'result-tag', 'result-title', 'result-copy', 'result-primary', 'replay', 'menu', 'notice'];
const ui = Object.fromEntries(ids.map(id => [id, byId(id)]));
const cabinet = ui.machine.parentElement;
const game = new RingGame();
const audio = new MechanismAudio();
const renderer = new Renderer(ui.machine);
let drag = null;
let renderedPhase = '';
let renderedLevel = -1;
let renderedMode = null;
const label = n => String(n).padStart(2, '0');

stages.forEach((stage, index) => ui.stage.add(new Option(stage.name, index)));

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function drawHud() {
  const { phase, level, timed, removed, score, rings } = game;
  const ready = phase === 'ready';
  const modal = phase === 'paused' || phase === 'win' || phase === 'loss';
  const phaseChanged = renderedPhase !== phase;
  if (phaseChanged || renderedLevel !== level || renderedMode !== timed) {
    cabinet.dataset.phase = phase;
    ui.intro.hidden = !ready;
    ui.launch.hidden = !ready;
    ui['stage-heading'].hidden = ready;
    ui.instrument.hidden = ready;
    ui.instrument.inert = modal;
    ui.sound.inert = modal;
    ui.machine.inert = modal;
    ui.machine.tabIndex = ready ? -1 : 0;
    ui.result.hidden = !modal;
    ui.stage.value = level;
    setText(ui['stage-count'], 'Stage ' + label(level + 1) + ' / ' + label(stages.length));
    setText(ui['stage-number'], 'Stage ' + label(level + 1));
    setText(ui['active-name'], game.stage.name);
    ui.previous.disabled = level === 0;
    ui.next.disabled = level === stages.length - 1;
    ui.mode.setAttribute('aria-pressed', String(timed));
    setText(ui['mode-name'], timed ? 'Time Trial' : 'Relaxed');
    ui.clock.hidden = !timed;
    if (renderedLevel !== level) {
      ui.segments.replaceChildren(...rings.map(() => document.createElement('span')));
    }

    if (modal) {
      const won = phase === 'win';
      const paused = phase === 'paused';
      const final = won && level === stages.length - 1;
      setText(ui['result-tag'], 'Stage ' + label(level + 1) + (paused ? '' : won ? ' cleared' : ' · Time Trial'));
      setText(ui['result-title'], paused ? 'On hold' : won ? (final ? 'Master assembly cleared' : 'Lock released') : 'Time expired');
      setText(ui['result-copy'], paused ? 'Your rings are right where you left them.' :
        won ? score + ' points · Best combo ×' + game.bestCombo : removed + ' of ' + rings.length + ' rings freed');
      setText(ui['result-primary'], paused ? 'Resume' : won ? (final ? 'Choose stage' : 'Next stage') : 'Try again');
      ui.replay.hidden = phase === 'loss';
      ui.menu.hidden = final;
      ui['result-primary'].focus({ preventScroll: true });
      if (phaseChanged && !paused) audio.finish(won);
    } else if (phaseChanged && renderedPhase) {
      (ready ? ui.play : ui.machine).focus({ preventScroll: true });
    }
    renderedPhase = phase;
    renderedLevel = level;
    renderedMode = timed;
  }

  if (!ready) {
    const remaining = Math.max(0, Math.ceil(game.stage.time - game.elapsed));
    const rule = game.hint ? 'Line up the highlighted gap and pin.' :
      renderer.flash?.time > 0 ? 'That pin is held by another ring.' :
      'Match a gap to a lit pin, then let go.';
    setText(ui['stage-rule'], rule);
    setText(ui['rings-free'], removed + ' / ' + rings.length);
    setText(ui.score, score);
    if (timed) {
      setText(ui.time, Math.floor(remaining / 60) + ':' + label(remaining % 60));
      ui.time.dataset.low = String(remaining <= 10);
    }
    for (let index = 0; index < rings.length; index++) {
      const state = String(rings[index].status === 'free');
      const segment = ui.segments.children[index];
      if (segment.dataset.free !== state) segment.dataset.free = state;
    }
    ui.hint.disabled = !rings.some(ring => ring.status === 'held');
  }
}

function cancelDrag() {
  if (!drag) return;
  const { pointer } = drag;
  drag = null;
  if (ui.machine.hasPointerCapture(pointer)) ui.machine.releasePointerCapture(pointer);
}

function load(level, timed, phase = 'playing') {
  cancelDrag();
  game.load(level, timed, phase);
  renderer.reset();
  setText(ui.notice, '');
  return true;
}

function consumeEvents() {
  for (const event of game.events.splice(0)) {
    renderer.react(event, game);
    if (event.type === 'release') {
      audio.release(event.id, event.combo);
      setText(ui.notice, 'Ring ' + (event.id + 1) + ' released. ' + event.points + ' points.');
    } else if (event.type === 'blocked') {
      audio.blocked();
      setText(ui.notice, 'That pin is held by another ring.');
    }
  }
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  const id = data.ring ?? data.id ?? game.selected;
  let accepted;
  switch (data.type ?? data.action) {
    case 'start':
      if (game.phase !== 'ready') return false;
      accepted = load(game.level, game.timed);
      break;
    case 'restart':
      accepted = load(game.level, game.timed);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelDrag();
      game.phase = 'paused';
      accepted = true;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      accepted = true;
      break;
    case 'next_level':
      if (game.level >= stages.length - 1) return false;
      accepted = load(game.level + 1, game.timed, game.phase === 'ready' ? 'ready' : 'playing');
      break;
    case 'select_level':
      if (!Number.isInteger(data.level) || data.level < 1 || data.level > stages.length) return false;
      accepted = load(data.level - 1, game.timed, 'ready');
      break;
    case 'toggle_mode':
      if (game.phase !== 'ready') return false;
      accepted = load(game.level, !game.timed, 'ready');
      break;
    case 'menu':
      accepted = load(game.level, game.timed, 'ready');
      break;
    case 'select_ring':
      if (!Number.isInteger(id) || game.rings[id]?.status !== 'held' || game.phase !== 'playing') return false;
      game.selected = id;
      return true;
    case 'rotate': {
      // The bridge uses zero-based ring indices and angles in radians.
      if (!Number.isInteger(id)) return false;
      const absolute = Number.isFinite(data.angle);
      if (!game.turn(id, absolute ? data.angle : data.delta, absolute)) return false;
      if (data.commit !== false) game.release(id);
      accepted = true;
      break;
    }
    case 'release':
      if (!Number.isInteger(id)) return false;
      accepted = game.release(id);
      break;
    case 'hint':
      accepted = game.showHint();
      if (accepted) setText(ui.notice, 'Try ring ' + (game.hint.id + 1) + '. Align its gap with the highlighted pin.');
      break;
    default:
      return false;
  }
  consumeEvents();
  drawHud();
  return accepted;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function relative(event) {
  const rect = ui.machine.getBoundingClientRect();
  return { x: event.clientX - rect.left - renderer.x, z: event.clientY - rect.top - renderer.y };
}

ui.machine.addEventListener('pointerdown', event => {
  if (drag || game.phase !== 'playing' || event.button !== 0) return;
  const { x, z } = relative(event);
  const ring = renderer.hit(game, x, z);
  if (!ring) return;
  event.preventDefault();
  ui.machine.focus({ preventScroll: true });
  audio.unlock();
  game.selected = ring.id;
  game.position = { x, z };
  drag = { pointer: event.pointerId, id: ring.id, angle: Math.atan2(z, x), travel: 0, ratchet: 0 };
  ui.machine.setPointerCapture(event.pointerId);
});

function dragTo(event) {
  const { x, z } = relative(event);
  game.position = { x, z };
  if (Math.hypot(x, z) < renderer.outer * 0.12) {
    drag.angle = null;
    return;
  }
  const angle = Math.atan2(z, x);
  const delta = drag.angle === null ? 0 : angleDelta(drag.angle, angle);
  drag.angle = angle;
  drag.travel += Math.abs(delta);
  drag.ratchet += Math.abs(delta);
  game.turn(drag.id, delta);
  if (drag.ratchet >= STEP * 1.5) {
    drag.ratchet %= STEP * 1.5;
    audio.ratchet(drag.id);
  }
}

ui.machine.addEventListener('pointermove', event => {
  if (drag?.pointer === event.pointerId) dragTo(event);
});
ui.machine.addEventListener('pointerup', event => {
  if (drag?.pointer !== event.pointerId) return;
  dragTo(event);
  const { id, travel } = drag;
  cancelDrag();
  if (travel >= 0.025) sendAction({ type: 'release', id });
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  ui.machine.addEventListener(type, event => {
    if (drag?.pointer === event.pointerId) cancelDrag();
  });
}
ui.machine.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || drag) return;
  if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    game.shiftSelection(event.key === 'ArrowUp' ? -1 : 1);
    if (game.selected >= 0) setText(ui.notice, 'Ring ' + (game.selected + 1) + ' selected.');
  } else if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    audio.unlock();
    if (game.selected < 0) game.shiftSelection(1);
    const step = event.shiftKey ? STEP / 3 : STEP;
    if (game.turn(game.selected, event.key === 'ArrowLeft' ? -step : step)) {
      audio.ratchet(game.selected);
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (game.selected >= 0) sendAction({ type: 'release' });
  }
});

const click = (element, action) => element.addEventListener('click', () => {
  audio.unlock();
  sendAction(action);
});
click(ui.play, 'start');
click(ui.next, 'next_level');
click(ui.mode, 'toggle_mode');
click(ui.pause, 'pause');
click(ui.hint, 'hint');
click(ui.replay, 'restart');
click(ui.menu, 'menu');
ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) + 1 }));
ui.previous.addEventListener('click', () => sendAction({ type: 'select_level', level: game.level }));
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  audio.unlock();
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});
ui['result-primary'].addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'loss') sendAction('restart');
  else sendAction(game.level < stages.length - 1 ? 'next_level' : 'menu');
});
document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !ui.result.hidden) {
    const buttons = [ui['result-primary'], ui.replay, ui.menu].filter(button => !button.hidden);
    const current = buttons.indexOf(document.activeElement);
    const direction = event.shiftKey ? -1 : 1;
    event.preventDefault();
    buttons[(current + direction + buttons.length) % buttons.length].focus();
  }
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let last = null;
function frame(now) {
  const dt = last === null ? 0 : Math.max(0, Math.min((now - last) / 1000, 0.05));
  last = now;
  game.update(dt);
  renderer.resize();
  if (renderer.width && renderer.height) renderer.render(game, now / 1000, dt);
  drawHud();
  requestAnimationFrame(frame);
}
renderer.resize();
drawHud();
requestAnimationFrame(frame);
bootstrapGameSdk('ring-unlock-puzzle');
