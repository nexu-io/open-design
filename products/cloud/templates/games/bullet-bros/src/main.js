import { bootstrapGameSdk } from './sdk.js';
import { FIELD, RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('arena');
const deck = canvas.parentElement;
const briefing = byId('briefing');
const stagePicker = byId('stage-picker');
const stageSelect = byId('stage');
const stageLabel = byId('stage-number');
const primary = byId('primary');
const alternate = byId('alternate');
const headline = byId('headline');
const eyebrow = byId('eyebrow');
const summary = byId('summary');
const mission = byId('mission');
const rounds = byId('rounds');
const targets = byId('targets');
const pips = byId('pips');
const score = byId('score');
const hint = byId('hint');
const pauseButton = byId('pause');
const soundButton = byId('sound');
const announcement = byId('announcement');

const game = createGame();
const audio = createAudio();
const renderer = createRenderer(canvas);
const held = new Set();
let gesture;
let painted = '';
let shownPhase;
let muted = false;

const publicPhase = () => ({ title: 'ready', victory: 'win', gameover: 'loss' })[game.phase] || game.phase;
const stageNumber = index => String(index + 1).padStart(2, '0');

for (const [index, stage] of STAGES.entries()) {
  const option = new Option(stageNumber(index) + ' / ' + stage.name, index);
  stageSelect.add(option);
}

function setHeadline(lines) {
  headline.replaceChildren(...lines.map(text => {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  }));
}

function setPrimary(text) {
  primary.firstChild.textContent = text + ' ';
}

function renderHud(focus = true) {
  const phase = publicPhase();
  const snapshot = [phase, game.index, game.rounds, game.hits, game.score].join();
  if (snapshot === painted) return;
  painted = snapshot;

  mission.textContent = stageNumber(game.index) + ' / ' + game.stage.name;
  rounds.textContent = game.rounds + '/' + game.stage.rounds;
  pips.replaceChildren(...Array.from({ length: game.stage.rounds }, (_, index) => {
    const pip = document.createElement('i');
    if (index < game.rounds) pip.className = 'lit';
    return pip;
  }));
  targets.textContent = (game.targets.length - game.hits) + '/' + game.targets.length;
  score.textContent = String(game.score).padStart(5, '0');
  hint.textContent = game.stage.hint;
  deck.dataset.phase = phase;

  const phaseChanged = shownPhase !== phase;
  shownPhase = phase;
  pauseButton.hidden = phase !== 'playing';
  briefing.hidden = phase === 'playing';
  if (phase === 'playing') {
    if (phaseChanged) {
      announcement.textContent = game.stage.name + '. ' + game.stage.hint;
      if (focus) canvas.focus({ preventScroll: true });
    }
    return;
  }

  briefing.dataset.screen = phase;
  stagePicker.hidden = phase !== 'ready';
  alternate.hidden = phase === 'ready';
  alternate.textContent = 'STAGES';
  switch (phase) {
    case 'ready':
      eyebrow.textContent = 'RICOCHET TRIALS';
      setHeadline(['BULLET', 'BROS']);
      summary.textContent = 'Shoot. Bounce. Clear the room.';
      stageSelect.value = game.index;
      stageLabel.textContent = stageNumber(game.index);
      setPrimary('PLAY');
      break;
    case 'paused':
      eyebrow.textContent = 'ROOM ' + stageNumber(game.index);
      setHeadline(['PAUSED']);
      summary.textContent = 'Your shot picks up where you left it.';
      setPrimary('RESUME');
      break;
    case 'win': {
      const final = game.index === STAGES.length - 1;
      eyebrow.textContent = final ? 'FINAL CIRCUIT' : 'ROOM ' + stageNumber(game.index);
      setHeadline(final ? ['CIRCUIT', 'CLEAR'] : ['ROOM', 'CLEAR']);
      summary.textContent = game.rounds ? '+' + game.rounds * RULES.roundBonus + ' bonus for spare rounds.' : 'Every target down.';
      setPrimary(final ? 'REPLAY' : 'NEXT ROOM');
      break;
    }
    case 'loss':
      eyebrow.textContent = 'ROOM ' + stageNumber(game.index);
      setHeadline(['OUT OF', 'ROUNDS']);
      summary.textContent = 'Try a new angle and make each shot count.';
      setPrimary('RETRY');
      break;
  }

  if (phaseChanged && focus) primary.focus({ preventScroll: true });
}

function angleFor(data) {
  if (typeof data === 'number') return data;
  if (!data) return undefined;
  if (Number.isFinite(data.angle)) return data.angle;
  const vertical = data.y ?? data.z;
  if (Number.isFinite(data.x) && Number.isFinite(vertical)) {
    return Math.atan2(vertical - game.player.y, data.x - game.player.x);
  }
  return undefined;
}

function sendAction(action, payload) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = typeof action === 'string' ? payload : action;
  const angle = angleFor(data);
  let accepted;
  switch (type) {
    case 'start': accepted = game.start(); break;
    case 'restart': accepted = game.restart(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.next(); break;
    case 'select_stage': accepted = game.phase === 'title' && game.select(data?.index); break;
    case 'menu': accepted = game.menu(); break;
    case 'aim': accepted = game.aim(angle); break;
    case 'aim_left': accepted = game.aim(game.player.angle - .12); break;
    case 'aim_right': accepted = game.aim(game.player.angle + .12); break;
    case 'shoot':
    case 'fire': accepted = game.fire(angle); break;
    default: return false;
  }

  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'select_stage', 'menu'].includes(type)) renderer.reset();
  if (game.phase !== 'playing') {
    held.clear();
    gesture = undefined;
  }
  renderHud();
  return true;
}

window.__omGame = {
  getState() {
    const phase = publicPhase();
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, shots: game.shots,
      hits: game.hits, rounds: game.rounds, targets: game.targets.length - game.hits,
      combo: game.bestCombo, elapsed: game.time,
    };
  },
  sendAction,
  runSelfTests,
};

stageSelect.addEventListener('change', () => sendAction('select_stage', { index: Number(stageSelect.value) }));
primary.addEventListener('click', () => {
  audio.unlock();
  const action = {
    title: 'start', paused: 'resume', gameover: 'restart',
    victory: game.index < STAGES.length - 1 ? 'next_level' : 'restart',
  }[game.phase];
  sendAction(action);
});
alternate.addEventListener('click', () => sendAction('menu'));
pauseButton.addEventListener('click', () => sendAction('pause'));
soundButton.setAttribute('aria-pressed', 'false');
soundButton.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  audio.unlock();
  soundButton.setAttribute('aria-pressed', String(muted));
  soundButton.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  soundButton.title = muted ? 'Unmute sound' : 'Mute sound';
});

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  };
}

function pointerAngle(point) {
  if (gesture) {
    const dx = point.x - gesture.x;
    const dy = point.y - gesture.y;
    const threshold = RULES.tapThreshold * FIELD.width / canvas.clientWidth;
    if (Math.hypot(dx, dy) >= threshold) gesture.swiping = true;
    if (gesture.swiping && Math.hypot(dx, dy) > 1) return Math.atan2(dy, dx);
  }
  return angleFor(point);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || game.shot || gesture || event.button !== 0) return;
  audio.unlock();
  const point = pointerPosition(event);
  gesture = { ...point, id: event.pointerId, swiping: false };
  canvas.setPointerCapture(event.pointerId);
  game.aim(angleFor(point));
});
canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || game.shot || (gesture && gesture.id !== event.pointerId)) return;
  if (gesture || event.pointerType === 'mouse') game.aim(pointerAngle(pointerPosition(event)));
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  sendAction('fire', pointerAngle(pointerPosition(event)));
  gesture = undefined;
});
canvas.addEventListener('lostpointercapture', event => {
  if (gesture?.id === event.pointerId) gesture = undefined;
});

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat && sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing') return;
  if (event.code.startsWith('Arrow')) {
    event.preventDefault();
    if (!held.has(event.code) && !game.shot) {
      const direction = event.code === 'ArrowLeft' || event.code === 'ArrowUp' ? -1 : 1;
      game.aim(game.player.angle + direction * .045);
    }
    held.add(event.code);
  }
  if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      sendAction('fire');
    }
  }
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', () => {
  held.clear();
  gesture = undefined;
});

renderHud(false);
let previous;
let time = 0;
function frame(timestamp) {
  const dt = previous === undefined ? 0 : Math.min(.033, Math.max(0, (timestamp - previous) / 1000));
  previous = timestamp;
  time += dt;

  if (game.phase === 'playing') {
    if (!game.shot) {
      const turn = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
      const fine = Number(held.has('ArrowDown')) - Number(held.has('ArrowUp'));
      game.aim(game.player.angle + (turn + fine * .3) * RULES.turnSpeed * dt);
    }
    game.update(dt);
  }

  for (const event of game.events) {
    renderer.emit(event);
    audio.play(event);
  }
  game.events.length = 0;
  renderHud();
  renderer.draw(game, time, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('bullet-bros');
