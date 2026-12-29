import { bootstrapGameSdk } from './sdk.js';
import { GEMS, LEVELS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('scene');
const title = byId('title-screen');
const stage = byId('stage');
const mode = byId('mode');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const hud = byId('hud');
const prompt = byId('prompt');
const overlay = byId('overlay');
const heading = byId('overlay-heading');
const proceed = byId('continue');
const retry = byId('retry');
const menu = byId('menu');
const audio = createAudio();
const renderer = createRenderer(canvas, byId('board-area'));
let hover = -1;
let pointer = null;
let keyboardFocus = false;
let notice = '';
let noticeTime = 0;
let lastPhase;

const game = createGame({ emit(event, info) {
  audio.sound(event, info);
  renderer.effect(event, info, game.state);
  if (event === 'start') {
    notice = '';
    noticeTime = 0;
    hover = -1;
  }
  if (event === 'match' || event === 'miss') {
    notice = event === 'match' ? `Match! +${info.points}${info.streak > 1 ? ` · ${info.streak}× combo` : ''}` : 'No match.';
    noticeTime = 1.25;
  }
} });

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index));
}

function write(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function sendAction(action) {
  const accepted = game.action(action);
  if (accepted) sync();
  return accepted;
}

function sync() {
  const { phase, level, mode: format, turn, pairs, preview, picks, winner, seconds, pending } = game.state;
  const setup = LEVELS[level];
  const showTitle = phase === 'ready';
  const paused = phase === 'paused';
  const finished = phase === 'win' || phase === 'loss';
  const modal = paused || finished;
  const changed = phase !== lastPhase;
  const solo = format === 'solo';
  if (changed) {
    title.hidden = !showTitle;
    hud.hidden = showTitle;
    prompt.hidden = showTitle || modal;
    pause.hidden = phase !== 'playing';
    overlay.hidden = !modal;
    sound.closest('header').inert = modal;
    canvas.tabIndex = phase === 'playing' ? 0 : -1;
    if (modal) {
      write(byId('overlay-label'), paused ? 'ROUND PAUSED' : `STAGE ${level + 1} · ${setup.name.toUpperCase()}`);
      write(heading, paused ? 'Take a breather' : solo ? (finished && winner === 0 ? 'Collection complete' : 'Time’s up') : `Player ${winner + 1} wins`);
      const duelResult = pairs[0] !== pairs[1] ? `${pairs[0]}–${pairs[1]} pairs` :
        game.state.misses[0] !== game.state.misses[1] ? `${pairs[0]}–${pairs[1]} tie · fewer misses wins` :
          `${pairs[0]}–${pairs[1]} tie · the final pair wins`;
      write(byId('overlay-detail'), paused ? 'The round will pick up where you left off.' :
        solo ? `${pairs[0]} of ${setup.pairs} pairs · ${game.getStats().score} points` : duelResult);
      proceed.hidden = finished && (level === LEVELS.length - 1 || (solo && phase === 'loss'));
      write(proceed, paused ? 'Resume' : 'Next stage');
      heading.focus();
    } else if (showTitle && lastPhase) {
      play.focus();
    } else if (phase === 'playing') {
      canvas.focus();
    }
    lastPhase = phase;
  }

  if (showTitle) {
    stage.value = level;
    mode.value = format;
    const time = solo ? `${setup.seconds}s to clear` : 'Same-device duel';
    write(byId('stage-detail'), `${setup.pairs} pairs · ${time}`);
    return;
  }

  write(byId('one-score'), pairs[0]);
  write(byId('two-label'), solo ? 'TIME' : 'PLAYER 2');
  write(byId('two-score'), solo ? `${Math.ceil(seconds)}s` : pairs[1]);
  write(byId('round-stage'), `STAGE ${level + 1} / ${LEVELS.length}`);
  write(byId('round-progress'), `${pairs[0] + pairs[1]} / ${setup.pairs} pairs`);
  byId('one').classList.toggle('active', turn === 0);
  byId('two').classList.toggle('active', !solo && turn === 1);

  if (phase === 'playing') {
    const turnLabel = solo ? '' : `Player ${turn + 1} · `;
    const instruction = preview > 0 ? `Memorize the cards · ${Math.ceil(preview)}s` :
      pending ? (pending.match ? 'Pair found!' : 'Checking pair…') :
        `${turnLabel}${picks.length ? `Find the matching ${GEMS[game.state.deck[picks[0]].symbol][0].toLowerCase()}` : 'Flip any card'}`;
    const focused = game.state.deck[game.state.activeCard];
    const cardLabel = focused.owner !== null ? 'matched' :
      picks.includes(game.state.activeCard) || preview > 0 ? GEMS[focused.symbol][0] : 'face down';
    const focusLabel = keyboardFocus ? ` · Card ${game.state.activeCard + 1}, ${cardLabel}` : '';
    write(prompt, `${noticeTime > 0 ? `${notice}  ` : ''}${instruction}${focusLabel}`);
  }
}

function cardAt(event) {
  const bounds = canvas.getBoundingClientRect();
  return renderer.hit(game.state, event.clientX - bounds.left, event.clientY - bounds.top);
}

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.state.phase !== 'playing') return;
  audio.unlock();
  keyboardFocus = false;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
});
canvas.addEventListener('pointerup', (event) => {
  if (pointer !== event.pointerId) return;
  pointer = null;
  const index = cardAt(event);
  if (index >= 0) sendAction({ type: 'flip', index });
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, () => { pointer = null; });
}
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse' || game.state.phase !== 'playing') return;
  hover = cardAt(event);
  canvas.style.cursor = hover < 0 ? '' : 'pointer';
});
canvas.addEventListener('pointerleave', () => { hover = -1; });
canvas.addEventListener('blur', () => { keyboardFocus = false; });

canvas.addEventListener('keydown', (event) => {
  if (game.state.phase !== 'playing') return;
  const board = renderer.layout(game.state);
  const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -board.columns, ArrowDown: board.columns };
  if (Object.hasOwn(steps, event.key)) {
    event.preventDefault();
    keyboardFocus = true;
    game.state.activeCard = Math.max(0, Math.min(game.state.deck.length - 1, game.state.activeCard + steps[event.key]));
    sync();
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      keyboardFocus = true;
      sendAction('flip');
    }
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.state.phase === 'playing') sendAction('pause');
    else if (game.state.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const visibleButtons = [proceed, retry, menu].filter((button) => !button.hidden);
  const index = visibleButtons.indexOf(document.activeElement);
  const next = event.shiftKey ? (index < 1 ? visibleButtons.length - 1 : index - 1) : (index + 1) % visibleButtons.length;
  event.preventDefault();
  visibleButtons[next].focus();
});

stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stage.value) }));
mode.addEventListener('change', () => sendAction({ type: 'select_mode', mode: mode.value }));
play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
pause.addEventListener('click', () => sendAction('pause'));
sound.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', muted);
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
proceed.addEventListener('click', () => { audio.unlock(); sendAction(game.state.phase === 'paused' ? 'resume' : 'next_level'); });
retry.addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
menu.addEventListener('click', () => { renderer.clearEffects(); sendAction('menu'); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state.phase === 'playing') sendAction('pause');
});
new ResizeObserver(renderer.resize).observe(canvas);

let previous = null;
function frame(now) {
  const dt = previous === null ? 0 : Math.max(0, Math.min(RULES.maxFrameTime, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  if (noticeTime > 0 && game.state.phase === 'playing') noticeTime -= dt;
  sync();
  renderer.draw(game.state, now / 1000, dt, hover, keyboardFocus);
  requestAnimationFrame(frame);
}
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('memory-cards-2pg');
