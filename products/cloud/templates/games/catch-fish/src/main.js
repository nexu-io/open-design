import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, SPECIES } from './config.js';
import { Game, selfTests } from './game.js';
import { OceanRenderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const canvas = byId('ocean');
const effects = byId('effects');
const audio = new ReefAudio();
const game = new Game();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const titleScreen = byId('title-screen');
const picker = byId('level');
const utility = stage.querySelector('.utility');
const hud = byId('hud');
const pause = byId('pause');
const tray = byId('catch-tray');
const slotGrid = byId('slots');
const overlay = byId('dialog');
const dialogMain = byId('dialog-main');
const dialogRestart = byId('dialog-restart');
const dialogStages = byId('dialog-stages');
const stars = byId('stars');
const combo = byId('combo');
const keyboardPick = byId('keyboard-pick');
const announce = byId('announcement');
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
const timeLabel = byId('time');
const timer = byId('timer');
const timeFill = byId('time-fill');

let renderer;
let initialized = false;
let previousTime = null;
let lastSecond = -1;
let failureReason;
let selectedPiece = null;
let lastFocus;
let dialogAction = 'resume';

function sendAction(action, value) {
  if (action && typeof action === 'object') {
    value = action.id ?? action.level ?? action.value;
    action = action.type ?? action.action;
  }
  if (action === 'tap') action = 'collect';
  if (!initialized) return false;
  const lastBoard = game.pieces;
  const oldPhase = game.phase;
  if (!game.action(action, value)) return false;
  if (lastBoard !== game.pieces) {
    renderer?.load(game);
    selectedPiece = null;
    failureReason = undefined;
    lastSecond = -1;
    effects.querySelectorAll('.fly, .spark, .popup').forEach(node => node.remove());
    slots.forEach(slot => slot.classList.remove('flash'));
    if (game.phase === 'playing') audio.play('start');
  }
  settleEvents();
  updateHUD(true);
  if (oldPhase !== game.phase || lastBoard !== game.pieces) updatePhase();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests: selfTests,
};

for (const [index, level] of LEVELS.entries()) {
  picker.add(new Option(String(index + 1).padStart(2, '0') + '  /  ' + level.name, index));
}
slotGrid.style.setProperty('--slots', RULES.traySize);
const slots = Array.from({ length: RULES.traySize }, () => {
  const slot = document.createElement('div');
  slot.className = 'slot';
  slotGrid.append(slot);
  return slot;
});

function fillSlots() {
  for (const [index, slot] of slots.entries()) {
    const piece = game.tray[index];
    if (slot.dataset.kind === (piece?.kind ?? '')) continue;
    slot.dataset.kind = piece?.kind ?? '';
    slot.classList.toggle('filled', Boolean(piece));
    slot.replaceChildren();
    if (piece) {
      const thumbnail = new Image();
      thumbnail.alt = SPECIES[piece.kind].name;
      thumbnail.src = renderer.thumbnails[piece.kind];
      slot.append(thumbnail);
    }
  }
  byId('tray-count').textContent = game.tray.length + ' / ' + RULES.traySize;
  tray.dataset.warning = game.tray.length >= RULES.traySize - 2;
}

function updateHUD(full = false) {
  const seconds = Math.ceil(game.time);
  const changed = lastSecond !== seconds;
  if (changed || full) {
    timeLabel.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    timer.classList.toggle('urgent', seconds <= 10);
    if (changed && seconds <= 8 && seconds > 0 && game.phase === 'playing') audio.play('warning');
    lastSecond = seconds;
  }
  timeFill.style.transform = 'scaleX(' + game.time / LEVELS[game.level].seconds + ')';
  const showCombo = game.combo > 1 && game.phase === 'playing';
  combo.hidden = !showCombo;
  if (showCombo && full) combo.lastElementChild.textContent = '×' + game.combo + ' combo';
  if (!full) return;
  byId('stage-number').textContent = 'STAGE ' + String(game.level + 1).padStart(2, '0');
  byId('stage-name').textContent = LEVELS[game.level].name;
  byId('score').textContent = game.score.toLocaleString();
  byId('matches').textContent = game.matched + ' / ' + game.total;
  picker.value = game.level;
  fillSlots();
}

function updatePhase() {
  const phase = game.phase;
  const wasModal = !overlay.hidden;
  const isTitle = phase === 'title';
  const modal = ['paused', 'victory', 'gameover'].includes(phase);
  stage.dataset.phase = phase;
  titleScreen.hidden = !isTitle;
  hud.hidden = tray.hidden = isTitle;
  pause.hidden = phase !== 'playing';
  overlay.hidden = !modal;
  utility.inert = modal;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  canvas.setAttribute('aria-label', phase === 'playing'
    ? 'Sea creature heap. Use the arrow keys to browse and Enter to collect.'
    : '3D sea creature heap');
  if (!modal) {
    if (wasModal || (phase === 'playing' && stage.contains(document.activeElement))) {
      if (phase === 'playing' && lastFocus === pause) pause.focus({ preventScroll: true });
      else (isTitle ? byId('start') : canvas).focus({ preventScroll: true });
    }
    lastFocus = null;
    return;
  }
  if (!wasModal) lastFocus = document.activeElement;
  const won = phase === 'victory';
  const paused = phase === 'paused';
  let heading = 'Dive paused';
  let copy = 'Ready when you are.';
  dialogAction = 'resume';
  dialogMain.textContent = 'Resume';
  dialogRestart.hidden = !paused;
  if (won) {
    const final = game.level === LEVELS.length - 1;
    heading = final ? 'Ocean conquered!' : 'Reef cleared!';
    copy = game.score.toLocaleString() + ' points · Best combo ×' + game.bestCombo;
    dialogAction = final ? 'restart' : 'next_level';
    dialogMain.textContent = final ? 'Replay stage' : 'Next stage';
  } else if (!paused) {
    heading = failureReason === 'tray' ? 'Tray full!' : 'Time’s up!';
    copy = failureReason === 'tray' ? 'Make a triple before all seven slots fill.' : 'Chain quick matches and give it another dive.';
    dialogAction = 'restart';
    dialogMain.textContent = 'Try again';
  }
  stars.hidden = !won;
  stars.setAttribute('aria-label', game.stars() + ' of 3 stars');
  [...stars.children].forEach((node, index) => node.classList.toggle('earned', index < game.stars()));
  byId('dialog-title').textContent = heading;
  byId('dialog-copy').textContent = copy;
  if (!wasModal) dialogMain.focus({ preventScroll: true });
}

function centerOf(node) {
  const parent = stage.getBoundingClientRect();
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2 - parent.left, y: rect.top + rect.height / 2 - parent.top };
}

function flyToSlot(piece, slot) {
  if (reduced.matches || !renderer) return;
  const source = renderer.screenPoint(piece.id);
  if (!source) return;
  const destination = centerOf(slots[slot]);
  const fly = new Image();
  fly.className = 'fly';
  fly.alt = '';
  fly.src = renderer.thumbnails[piece.kind];
  fly.style.cssText = '--x:' + source.x + 'px;--y:' + source.y + 'px;--dx:' + (destination.x - source.x) +
    'px;--dy:' + (destination.y - source.y) + 'px';
  fly.addEventListener('animationend', () => fly.remove(), { once: true });
  effects.append(fly);
}

function settleEvents() {
  for (const event of game.events.splice(0)) {
    switch (event.type) {
      case 'collect':
        flyToSlot(event.piece, event.slot);
        audio.play('collect', event.slot);
        announce.textContent = SPECIES[event.piece.kind].name + ' collected.';
        break;
      case 'match': {
        const slot = slots[event.slots[1]];
        const point = centerOf(slot);
        const label = '+' + event.points + (event.combo > 1 ? '  ·  ×' + event.combo + ' combo' : '');
        renderer?.burst(point.x, point.y - 11, event.kind, event.combo, label, reduced.matches);
        for (const index of event.slots) {
          const node = slots[index];
          node.classList.remove('flash');
          void node.offsetWidth;
          node.classList.add('flash');
        }
        if (game.phase !== 'victory') audio.play('match', event.combo);
        announce.textContent = 'Matched three ' + SPECIES[event.kind].name + '. ' + label;
        break;
      }
      case 'gameover':
        failureReason = event.reason;
        audio.play('gameover');
        break;
      case 'victory':
        audio.play('victory');
        break;
    }
  }
}

function updateCursor() {
  if (game.phase !== 'playing' || !selectedPiece || !renderer) {
    keyboardPick.hidden = true;
    return;
  }
  const point = renderer.screenPoint(selectedPiece.id);
  keyboardPick.hidden = !point;
  if (point) {
    keyboardPick.style.left = point.x + 'px';
    keyboardPick.style.top = point.y + 'px';
  }
}

function frame(now) {
  const dt = previousTime === null ? 0 : Math.min((now - previousTime) / 1000, .05);
  previousTime = now;
  const oldPhase = game.phase;
  game.step(dt);
  if (oldPhase !== game.phase) {
    settleEvents();
    updatePhase();
  }
  if (game.phase === 'playing' || oldPhase !== game.phase) updateHUD();
  renderer?.render(game, dt, reduced.matches);
  updateCursor();
  requestAnimationFrame(frame);
}

picker.addEventListener('change', () => sendAction('select_level', Number(picker.value)));
byId('start').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
pause.addEventListener('click', () => sendAction('pause'));
byId('sound').addEventListener('click', event => {
  const muted = audio.toggle();
  if (!muted) audio.unlock();
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  event.currentTarget.querySelector('use').setAttribute('href', muted ? '#sound-off' : '#sound-on');
});
dialogMain.addEventListener('click', () => { audio.unlock(); sendAction(dialogAction); });
dialogRestart.addEventListener('click', () => sendAction('restart'));
dialogStages.addEventListener('click', () => sendAction('title'));
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  selectedPiece = null;
  const id = renderer?.pick(event.clientX, event.clientY);
  if (id) sendAction('collect', id);
});
canvas.addEventListener('blur', () => { selectedPiece = null; });
canvas.addEventListener('keydown', event => {
  const arrows = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
  if (game.phase !== 'playing' || ![...arrows, 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  const available = game.piles.map(pile => game.top(pile)).filter(Boolean);
  const current = available.indexOf(selectedPiece);
  if (arrows.includes(event.key)) {
    const direction = arrows.indexOf(event.key) < 2 ? -1 : 1;
    selectedPiece = available[current < 0 ? 0 : (current + direction + available.length) % available.length];
  } else if (current < 0) {
    selectedPiece = available[0];
  } else {
    audio.unlock();
    const cell = selectedPiece.cell;
    sendAction('collect', selectedPiece.id);
    selectedPiece = game.top(game.piles[cell]) ?? available[current + 1] ?? available[current - 1];
  }
  if (selectedPiece && game.phase === 'playing') {
    announce.textContent = SPECIES[selectedPiece.kind].name + ' selected.';
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [dialogMain, ...(dialogRestart.hidden ? [] : [dialogRestart]), dialogStages];
    const index = buttons.indexOf(document.activeElement);
    if (event.shiftKey && index === 0) { event.preventDefault(); buttons.at(-1).focus(); }
    if (!event.shiftKey && index === buttons.length - 1) { event.preventDefault(); buttons[0].focus(); }
  }
});
document.addEventListener('visibilitychange', () => {
  previousTime = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  renderer = new OceanRenderer(canvas, stage, effects);
  renderer.load(game);
  new ResizeObserver(() => renderer.resize()).observe(stage);
  initialized = true;
  updateHUD(true);
  updatePhase();
  requestAnimationFrame(frame);
} catch (error) {
  console.error('Ocean renderer initialization failed.', error);
  byId('start').disabled = true;
  titleScreen.querySelector('p').textContent = 'Turn on WebGL in your browser to play.';
}
bootstrapGameSdk('catch-fish');
