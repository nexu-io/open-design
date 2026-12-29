import { bootstrapGameSdk } from './sdk.js';
import { RUNE, SPELL, STAGES } from './config.js';
import { cast, createGame, runSelfTests, spellAt, step, toggleSpirit } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('scene');
const stageSelect = byId('stage');
const playScreen = byId('play');
const overlay = byId('overlay');
const resultButton = byId('result-primary');
const spiritButton = byId('spirit');
const titleButton = root.querySelector('[data-action="start"]');
const renderer = createRenderer(canvas);
const audio = createAudio();
const playerId = 'player-1';

let game = createGame();
let hover = -1;
let cursor = -1;
let previousFrame = 0;

function getState() {
  const { phase } = game;
  return {
    selfId: playerId,
    players: { [playerId]: { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  const { score, level, moves, acorns, acornGoal, brambles, brambleGoal, charges, combo, casts, tick } = game;
  return { score, level: level + 1, moves, acorns, acornGoal, brambles, brambleGoal, charges, combo, casts, tick };
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests });

stageSelect.replaceChildren(...STAGES.map((stage, index) =>
  new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, index)));

function sync() {
  const { phase, level, moves, acorns, acornGoal, brambles, brambleGoal, score, charges, armed } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  byId('title').hidden = !ready;
  playScreen.hidden = ready;
  playScreen.inert = !playing;
  overlay.hidden = ready || playing;
  canvas.tabIndex = playing ? 0 : -1;
  byId('stage-number').textContent = `Stage ${String(level + 1).padStart(2, '0')} / ${STAGES.length}`;
  byId('stage-name').textContent = STAGES[level].name;
  byId('moves').textContent = moves;
  byId('moves').classList.toggle('low', moves <= 2);
  byId('acorns').textContent = `${acorns}/${acornGoal}`;
  byId('bramble-goal').hidden = !brambleGoal;
  byId('brambles').textContent = `${brambles}/${brambleGoal}`;
  byId('score').textContent = score.toLocaleString('en');
  spiritButton.disabled = charges === 0;
  spiritButton.setAttribute('aria-pressed', String(armed));
  byId('charges').textContent = `${charges} ${charges === 1 ? 'charge' : 'charges'}`;
  byId('spirit-note').textContent = armed ? 'Tap a tile to bloom in a cross.' : charges ? 'Tap to arm a cross-shaped spell.' : `Clear ${SPELL.chargeGroup}+ matching runes to recharge.`;
  byId('hint').textContent = armed ? 'Tap Spirit Bloom again to cancel.' : brambleGoal ? 'Clear runes beside brambles to break their roots.' : `Tap ${SPELL.minimumGroup} or more touching runes of the same kind.`;

  if (overlay.hidden) return;
  const final = level === STAGES.length - 1;
  const results = {
    paused: ['A quiet moment', 'Your runes will be here when you return.', 'Resume', 'resume'],
    win: [
      final ? 'The forest is in bloom' : 'Grove restored',
      `${acorns} acorns gathered · ${score.toLocaleString('en')} points`,
      final ? 'Play again' : 'Next stage',
      final ? 'restart' : 'next_level',
    ],
    loss: [
      moves === 0 ? 'Out of moves' : 'No spells left',
      `You gathered ${acorns} of ${acornGoal} acorns${brambleGoal ? ` and cleared ${brambles} of ${brambleGoal} brambles` : ''}.`,
      'Try again', 'restart',
    ],
  };
  const [title, summary, label, action] = results[phase];
  byId('result-title').textContent = title;
  byId('result-summary').textContent = summary;
  resultButton.textContent = label;
  resultButton.dataset.action = action;
}

function load(level, phase) {
  const next = createGame(level);
  next.tick = game.tick;
  next.phase = phase;
  game = next;
  stageSelect.value = String(level);
  byId('announcement').textContent = '';
  hover = cursor = -1;
  renderer.reset();
  sync();
  if (phase === 'playing') {
    canvas.focus({ preventScroll: true });
    void audio.unlock().then(ready => {
      if (ready && game === next && game.phase === 'playing') audio.play('start');
    });
  } else {
    titleButton.focus({ preventScroll: true });
  }
  return true;
}

function selectLevel(request, fallback) {
  const level = request?.level;
  return Number.isInteger(level) && level >= 1 && level <= STAGES.length ? level - 1 : fallback;
}

function changePhase(from, to) {
  if (game.phase !== from) return false;
  game.phase = to;
  hover = -1;
  sync();
  (to === 'playing' ? canvas : resultButton).focus({ preventScroll: true });
  return true;
}

function toggleSound() {
  const enabled = audio.toggle();
  const button = byId('sound');
  const label = enabled ? 'Mute sound' : 'Unmute sound';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(!enabled));
  button.title = label;
  byId('mute-mark').toggleAttribute('hidden', enabled);
  return true;
}

function playSpell(index) {
  if (game.phase !== 'playing' || !Number.isInteger(index) || index < 0 || index >= game.cells.length) return false;
  const event = cast(game, index);
  if (!event) {
    renderer.reject(index);
    audio.play('reject');
    byId('announcement').textContent = game.armed ? 'Choose a spot near a rune.' : 'Choose a group of matching runes.';
    return false;
  }
  renderer.effect(game, event);
  audio.play('cast', event);
  if (game.phase === 'win' || game.phase === 'loss') audio.play(game.phase);
  byId('announcement').textContent = `${event.burst.length} cleared. ${game.acorns} of ${game.acornGoal} acorns. ${game.moves} moves left.`;
  sync();
  if (!overlay.hidden) resultButton.focus({ preventScroll: true });
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': return load(selectLevel(action, Number(stageSelect.value)), 'playing');
    case 'restart': return load(game.level, 'playing');
    case 'next_level': return game.level < STAGES.length - 1 && load(game.level + 1, 'playing');
    case 'select_stage': return load(selectLevel(action, game.level), 'ready');
    case 'title': return load(game.level, 'ready');
    case 'pause': return changePhase('playing', 'paused');
    case 'resume': return changePhase('paused', 'playing');
    case 'mute': return toggleSound();
    case 'spirit':
      if (!toggleSpirit(game)) return false;
      sync();
      if (game.armed) audio.play('arm');
      canvas.focus({ preventScroll: true });
      return true;
    case 'tap':
    case 'cast': {
      let index = action?.index;
      if (index === undefined && Number.isInteger(action?.row) && Number.isInteger(action?.col)
          && action.row >= 0 && action.row < game.size && action.col >= 0 && action.col < game.size) {
        index = action.row * game.size + action.col;
      }
      return playSpell(index === undefined ? cursor : index);
    }
    default: return false;
  }
}

root.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) sendAction(button.dataset.action);
});

stageSelect.addEventListener('change', () => {
  const tick = game.tick;
  game = createGame(Number(stageSelect.value));
  game.tick = tick;
});

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || game.phase !== 'playing') return;
  const index = renderer.hit(event.clientX, event.clientY, game);
  if (index < 0) return;
  event.preventDefault();
  cursor = -1;
  canvas.focus({ preventScroll: true });
  if (event.pointerType !== 'mouse') hover = -1;
  playSpell(index);
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || event.pointerType !== 'mouse') return;
  cursor = -1;
  hover = renderer.hit(event.clientX, event.clientY, game);
  canvas.style.cursor = hover >= 0 ? 'pointer' : '';
});
canvas.addEventListener('pointerleave', () => { hover = -1; });

const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
root.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (!overlay.hidden && event.code === 'Tab') {
    const buttons = [...overlay.querySelectorAll('button')];
    if ((event.shiftKey && document.activeElement === buttons[0]) ||
        (!event.shiftKey && document.activeElement === buttons.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
  if (event.target !== canvas || game.phase !== 'playing') return;
  const direction = arrows[event.code];
  if (direction) {
    event.preventDefault();
    if (cursor < 0) {
      cursor = game.cells.findIndex(Boolean);
    } else {
      const row = Math.max(0, Math.min(game.size - 1, Math.floor(cursor / game.size) + direction[0]));
      const col = Math.max(0, Math.min(game.size - 1, cursor % game.size + direction[1]));
      cursor = row * game.size + col;
    }
    const tile = game.cells[cursor];
    const rune = tile ? RUNE[tile.kind]?.name ?? 'Bramble' : 'Empty';
    byId('announcement').textContent = `${rune}${tile?.acorn ? ' with acorn' : ''}, row ${Math.floor(cursor / game.size) + 1}, column ${cursor % game.size + 1}.`;
  } else if (event.code === 'Enter' || event.code === 'Space') {
    event.preventDefault();
    if (cursor < 0) cursor = game.cells.findIndex(Boolean);
    playSpell(cursor);
  } else if (event.code === 'KeyB') {
    sendAction('spirit');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousFrame ? Math.min(0.05, Math.max(0, (now - previousFrame) / 1000)) : 0;
  previousFrame = now;
  step(game, dt);
  const index = cursor >= 0 ? cursor : hover;
  const spell = game.phase === 'playing' ? spellAt(game, index) : [];
  const highlight = game.armed || spell.length >= SPELL.minimumGroup ? spell : [];
  renderer.draw(game, dt, highlight, cursor);
  requestAnimationFrame(frame);
}

sync();
renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('totoro-magic-tale');
