import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { OrbitalAudio } from './audio.js';
import { STAGES, STORAGE_SLOT, SYMBOLS, VIEW } from './config.js';
import { Duel, runSelfTests } from './game.js';
import { boardLayout, Renderer } from './renderer.js';

const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
const duel = new Duel();
const audio = new OrbitalAudio();
const selfId = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const progression = new Set();
let renderer;
let cardButtons = [];
let modalDelay = 0;
let displayedPhase;
let displayedStage;
let paintedClock;
let paintedTurn;
let focusIndex = 0;
let returnFocus;
let previousFrame;

try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '[]');
  if (Array.isArray(saved)) {
    saved.filter(level => Number.isInteger(level) && STAGES[level]).forEach(level => progression.add(level));
  }
} catch {
  // An embedded game may lack permission to use local storage.
}

window.__omGame = {
  getState() {
    const phase = phases[duel.phase];
    return {
      selfId,
      players: { [selfId]: { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const score = duel.score?.player ?? 0;
    const rivalScore = duel.score?.rival ?? 0;
    return {
      score, rivalScore, level: duel.level + 1, tick: duel.tick,
      remaining: duel.stage.pairs - score - rivalScore, moves: duel.moves ?? 0,
      combo: duel.streak ?? 0, bestCombo: duel.bestCombo ?? 0,
      elapsed: duel.elapsed ?? 0, wins: progression.size,
    };
  },
  sendAction,
  runSelfTests,
};

renderer = new Renderer(ui.field, matchMedia('(prefers-reduced-motion: reduce)'));

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  switch (input?.type ?? input?.action) {
    case 'start':
      if (duel.phase !== 'title') return false;
      duel.start();
      beginRound();
      break;
    case 'restart':
      duel.start();
      beginRound();
      break;
    case 'next_level':
      if (!duel.next()) return false;
      beginRound();
      break;
    case 'select_stage':
      if (!duel.select(input.level - 1)) return false;
      break;
    case 'pause':
      if (!duel.pause()) return false;
      returnFocus = document.activeElement;
      break;
    case 'resume':
      if (!duel.resume()) return false;
      audio.unlock();
      syncPanel();
      (returnFocus instanceof HTMLButtonElement && returnFocus.closest('#match') ? returnFocus : ui.pause).focus();
      return true;
    case 'menu':
      duel.home();
      modalDelay = 0;
      syncPanel();
      ui.play.focus();
      return true;
    case 'tap':
    case 'flip':
    case 'flip_card':
    case 'primary':
      if (!duel.flip(input.index ?? input.cardIndex ?? focusIndex)) return false;
      audio.unlock();
      break;
    default:
      return false;
  }
  syncPanel();
  syncHUD();
  return true;
}

function setCardFocus(index) {
  if (cardButtons[focusIndex]) cardButtons[focusIndex].tabIndex = -1;
  focusIndex = index;
  cardButtons[index].tabIndex = 0;
}

function beginRound() {
  modalDelay = 0;
  paintedTurn = null;
  paintedClock = null;
  focusIndex = 0;
  const rects = boardLayout(duel.stage);
  renderer?.reset(rects);
  cardButtons = rects.map(({ x, y, w, h }, index) => {
    const button = document.createElement('button');
    button.className = 'card-target';
    button.type = 'button';
    button.dataset.index = index;
    button.tabIndex = index === 0 ? 0 : -1;
    Object.assign(button.style, {
      left: x / VIEW.width * 100 + '%',
      top: y / VIEW.height * 100 + '%',
      width: w / VIEW.width * 100 + '%',
      height: h / VIEW.height * 100 + '%',
    });
    return button;
  });
  ui.cards.replaceChildren(...cardButtons);
  audio.unlock();
  audio.play('start');
  syncPanel();
  syncHUD();
  cardButtons[0].focus({ preventScroll: true });
}

function put(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function syncPanel() {
  const { phase, stage, level } = duel;
  const changed = phase !== displayedPhase;
  if (phase === 'title' && (changed || displayedStage !== level)) {
    displayedStage = level;
    ui.stages.value = level + 1;
    put(ui['stage-info'], stage.sector + '  ·  ' + stage.pairs + ' pairs');
    put(ui.record, progression.size + ' / ' + STAGES.length + ' stages cleared');
  }
  const wasVisible = !ui.message.hidden;
  const finished = phase === 'victory' || phase === 'gameover';
  const showMessage = phase === 'paused' || (finished && modalDelay <= 0);
  if (!changed && wasVisible === showMessage) return;
  ui.launch.hidden = phase !== 'title';
  ui.match.hidden = phase === 'title';
  ui.match.inert = showMessage;
  ui.message.hidden = !showMessage;
  displayedPhase = phase;
  if (!showMessage) return;

  const won = phase === 'victory';
  const paused = phase === 'paused';
  const final = level === STAGES.length - 1;
  ui.message.dataset.kind = won ? 'win' : paused ? 'pause' : 'loss';
  put(ui['message-kicker'], stage.name);
  put(ui['message-title'], paused ? 'Duel paused' : won ? (final ? 'Crown secured' : 'Round won') : duel.score.player === duel.score.rival ? 'Dead heat' : 'Rival wins');
  put(ui['message-copy'], paused ? 'Your cards will be right here.' :
    'You ' + duel.score.player + ' · Rival ' + duel.score.rival +
    (won ? (final ? ' · Final stage cleared' : ' · Stage cleared') : ' · Win more pairs to clear the stage.'));
  put(ui.continue, paused ? 'Resume' : won ? (final ? 'Play again' : 'Next stage') : 'Try again');
  ui.continue.dataset.action = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
  ui.continue.focus();
}

function syncHUD() {
  if (duel.phase === 'title') return;
  const { score, stage, level, side, step } = duel;
  const visibleTurn = [duel.phase, step, side, duel.selected.length, score.player, score.rival].join(':');
  if (paintedTurn !== visibleTurn) {
    paintedTurn = visibleTurn;
    put(ui.mission, 'Stage ' + String(level + 1).padStart(2, '0') + ' / ' + stage.name);
    put(ui['player-score'], score.player);
    put(ui['rival-score'], score.rival);
    ui.match.dataset.turn = step === 'preview' || duel.phase !== 'playing' ? '' : side;
    const remaining = stage.pairs - score.player - score.rival;
    put(ui.pairs, remaining === 1 ? '1 pair remaining' : remaining + ' pairs remaining');
    const hints = {
      preview: 'Memorize the symbols',
      pick: duel.selected.length ? 'Your turn · Find its match' : 'Your turn · Pick a card',
      resolve: side === 'player' ? (duel.matched ? 'Pair found!' : 'No match') : (duel.matched ? 'Rival found a pair' : 'Rival missed'),
      think: 'Rival is picking',
      swap: side === 'player' ? 'Rival up next' : 'You’re up next',
    };
    put(ui.prompt, remaining ? hints[step] : 'All pairs claimed');
    duel.cards.forEach((card, index) => {
      const target = cardButtons[index];
      const description = duel.faceUp(index) ? SYMBOLS[card.symbol] : 'Face down';
      const owner = card.owner ? (card.owner === 'player' ? ' · Yours' : ' · Rival’s') : '';
      target.setAttribute('aria-label', 'Card ' + (index + 1) + ' · ' + description + owner);
      target.setAttribute('aria-disabled', !duel.canFlip || !!card.owner || duel.selected.includes(index));
    });
  }
  const ratio = step === 'preview' ? Math.max(0, duel.wait / stage.preview) : duel.clock / stage.turn;
  const tone = side === 'rival' ? 'rival' : ratio < .25 ? 'urgent' : 'player';
  const clock = tone + ratio;
  if (paintedClock !== clock) {
    paintedClock = clock;
    ui['time-fill'].style.transform = 'scaleX(' + ratio + ')';
    ui['time-fill'].dataset.tone = tone;
  }
}

function consumeEvents() {
  for (const event of duel.events) {
    renderer.event(event);
    audio.play(event.type, event.side, event.combo);
    if (event.type === 'victory' || event.type === 'gameover') modalDelay = .62;
    if (event.type === 'victory') {
      progression.add(duel.level);
      try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify([...progression])); } catch {
        // Keep progress in memory when storage is unavailable.
      }
    }
  }
  duel.events.length = 0;
}

function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  modalDelay = Math.max(0, modalDelay - dt);
  duel.update(dt);
  consumeEvents();
  syncPanel();
  syncHUD();
  renderer.draw(duel, dt);
  requestAnimationFrame(frame);
}

STAGES.forEach((stage, index) => ui.stages.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name, index + 1)));
ui.stages.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stages.value) }));
ui.previous.addEventListener('click', () => sendAction({ type: 'select_stage', level: (duel.level + STAGES.length - 1) % STAGES.length + 1 }));
ui.next.addEventListener('click', () => sendAction({ type: 'select_stage', level: (duel.level + 1) % STAGES.length + 1 }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.menu.addEventListener('click', () => sendAction('menu'));
ui.continue.addEventListener('click', () => sendAction(ui.continue.dataset.action));
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  ui.sound.setAttribute('aria-pressed', !audio.muted);
  put(ui.sound, audio.muted ? 'Sound off' : 'Sound on');
});
ui.cards.addEventListener('click', event => {
  if (!event.target.matches('.card-target')) return;
  const index = Number(event.target.dataset.index);
  setCardFocus(index);
  sendAction({ type: 'flip', index });
});
ui.cards.addEventListener('keydown', event => {
  const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -duel.stage.cols, ArrowDown: duel.stage.cols };
  const move = moves[event.key];
  if (!Number.isInteger(move)) return;
  event.preventDefault();
  const index = Math.max(0, Math.min(cardButtons.length - 1, focusIndex + move));
  setCardFocus(index);
  cardButtons[index].focus();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) sendAction(duel.phase === 'paused' ? 'resume' : 'pause');
});
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && duel.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(ui.stage);
syncPanel();
requestAnimationFrame(frame);
bootstrapGameSdk('star-match-rivals-sg');
