import { bootstrapGameSdk } from './sdk.js';
import { CARDS, ENERGY_CAP, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const $ = id => document.getElementById(id);
const game = new Game();
const renderer = new Renderer($('canvas'), $('field'));
const audio = new FlightAudio();
const cardButtons = Array.from(document.querySelectorAll('[data-card]'));
const slotButtons = Array.from(document.querySelectorAll('[data-slot]'));
const sheet = $('sheet');
let sheetMode = '';
let displayState = '';
let displayedDie = -1;
let lastFrame = 0;

const pips = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const dots = Array.from({ length: 9 }, () => document.createElement('i'));
$('dice').append(...dots);
STAGES.forEach((stage, index) => {
  const label = `${String(index + 1).padStart(2, '0')} / ${stage.name}`;
  $('stage').add(new Option(label, index));
});

function boardReset(level, phase) {
  game.reset(level, phase);
  renderer.reset();
  sheetMode = '';
  if (sheet.open) sheet.close();
  refresh();
}

function setStage(index) {
  if (game.phase !== 'title' || !Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
  boardReset(index, 'title');
  return true;
}

function showSheet(mode) {
  sheetMode = mode;
  const settings = {
    rules: ['FLIGHT MANUAL', 'How to play', '', 'Back', ''],
    paused: ['FLIGHT DECK', 'Game paused', 'Your fleet will hold here until you resume.', 'Resume', 'Restart stage'],
    victory: ['MISSION COMPLETE', 'Fleet home!', `Skyward landed every aircraft. Score ${game.score.toLocaleString()}.`,
      game.level < STAGES.length - 1 ? 'Next stage' : 'Stage select', game.level < STAGES.length - 1 ? 'Stage select' : 'Replay stage'],
    gameover: ['MISSION FAILED', 'Ember wins', 'Ember landed its fleet first. Ready for another sortie?', 'Retry stage', 'Stage select'],
  };
  const [tag, title, copy, primary, secondary] = settings[mode];
  $('sheetTag').textContent = tag;
  $('sheetTitle').textContent = title;
  $('sheetContent').textContent = copy;
  if (mode === 'rules') $('sheetContent').append($('rules').content.cloneNode(true));
  $('sheetPrimary').textContent = primary;
  $('sheetSecondary').textContent = secondary;
  $('sheetSecondary').hidden = !secondary;
  if (!sheet.open) sheet.showModal();
  $('sheetPrimary').focus();
}

function sendAction(action) {
  const { type, level, slot, card } = typeof action === 'string' ? { type: action } : action ?? {};
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      if (level != null && !setStage(level - 1)) return false;
      audio.unlock();
      boardReset(game.level, 'playing');
      return true;
    case 'restart':
      audio.unlock();
      boardReset(game.level, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      showSheet('paused');
      refresh();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      sheetMode = '';
      if (sheet.open) sheet.close();
      refresh();
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= STAGES.length - 1) return false;
      boardReset(game.level + 1, 'playing');
      return true;
    case 'select_stage': return setStage(level - 1);
    case 'title':
      boardReset(game.level, 'title');
      return true;
    case 'roll':
    case 'primary':
      if (game.turn) return false;
      audio.unlock();
      return game.roll();
    case 'card': return game.select(card);
    case 'move': return !game.turn && game.move(slot);
    case 'pass': return game.pass();
    default: return false;
  }
}

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

function refresh() {
  const stats = game.getStats();
  const title = game.phase === 'title';
  const selecting = !game.turn && game.step === 'choose';
  const rolling = game.step === 'rolling';
  const signature = [game.phase, game.level, game.turn, game.step, game.card, game.message,
    stats.score, stats.landed, stats.rivalLanded, stats.energy, stats.die].join('|');
  if (signature !== displayState) {
    displayState = signature;
    $('intro').hidden = $('menu').hidden = !title;
    $('hud').hidden = $('controls').hidden = $('pause').hidden = title;
    $('stage').value = game.level;
    $('previous').disabled = game.level === 0;
    $('nextStage').disabled = game.level === STAGES.length - 1;
    $('stageRule').textContent = game.stage.rule;
    $('stageBrief').textContent = game.stage.brief;
    $('missionTitle').textContent = game.stage.name;
    $('missionNumber').textContent = `STAGE ${String(stats.level).padStart(2, '0')} / ${STAGES.length}`;
    $('skyCount').textContent = `${stats.landed} / ${game.stage.fleet}`;
    $('rivalCount').textContent = `${stats.rivalLanded} / ${game.stage.fleet}`;
    $('turnDot').dataset.rival = Boolean(game.turn);
    $('turnLabel').textContent = game.turn ? 'EMBER’S TURN' : 'YOUR TURN';
    $('score').textContent = `SCORE ${stats.score.toLocaleString()}`;
    $('status').textContent = game.message;
    $('energy').textContent = `${stats.energy} / ${ENERGY_CAP}`;
    $('pulseHint').textContent = `Range ${game.stage.range ?? CARDS.pulse.range}`;
    const legal = selecting ? game.options() : [];
    $('choices').hidden = !legal.length;
    $('roll').hidden = Boolean(legal.length);
    $('roll').textContent = selecting ? 'Pass turn' : rolling ? 'Rolling…' : 'Roll dice';
    $('roll').disabled = game.phase !== 'playing' || game.turn !== 0 || (!selecting && game.step !== 'roll');
    const movingFocus = $('roll').hidden && document.activeElement === $('roll');
    slotButtons.forEach((button, i) => {
      button.hidden = i >= game.stage.fleet;
      button.disabled = game.phase !== 'playing' || !legal.some(option => option.slot === i);
    });
    if (movingFocus) slotButtons.find(button => !button.disabled)?.focus();
    for (const button of cardButtons) {
      const { card } = button.dataset;
      button.disabled = game.phase !== 'playing' || !selecting || !game.canUse(card);
      button.setAttribute('aria-pressed', String(game.card === card));
    }
    $('dice').classList.toggle('rolling', rolling && game.phase === 'playing');
    $('dice').setAttribute('aria-label', rolling ? 'Rolling dice' : stats.die ? `Rolled ${stats.die}` : 'No die rolled');
    if (['victory', 'gameover'].includes(game.phase) && !sheet.open) showSheet(game.phase);
  }
  const face = rolling && game.phase === 'playing' ? 1 + Math.floor(performance.now() / 63) % 6 : stats.die;
  if (displayedDie !== face) {
    displayedDie = face;
    dots.forEach((dot, i) => { dot.style.visibility = pips[face].includes(i) ? 'visible' : 'hidden'; });
  }
}

function run(type, data) {
  const acted = sendAction({ type, ...data });
  if (acted) refresh();
}
$('play').addEventListener('click', () => run('start'));
$('previous').addEventListener('click', () => setStage(game.level - 1));
$('nextStage').addEventListener('click', () => setStage(game.level + 1));
$('stage').addEventListener('change', event => setStage(Number(event.target.value)));
$('roll').addEventListener('click', () => run(game.step === 'choose' ? 'pass' : 'roll'));
$('pause').addEventListener('click', () => run('pause'));
$('manual').addEventListener('click', () => {
  if (game.phase === 'playing') game.phase = 'paused';
  showSheet('rules');
  refresh();
});
$('sound').addEventListener('click', () => {
  audio.toggle();
  $('sound').textContent = audio.enabled ? 'Sound on' : 'Sound off';
  $('sound').setAttribute('aria-pressed', String(audio.enabled));
});
cardButtons.forEach(button => button.addEventListener('click', () => run('card', { card: button.dataset.card })));
slotButtons.forEach(button => button.addEventListener('click', () => run('move', { slot: Number(button.dataset.slot) })));
$('canvas').addEventListener('pointerup', event => {
  if (!event.isPrimary || event.button !== 0) return;
  const slot = renderer.activate(event.clientX, event.clientY);
  if (slot != null) run('move', { slot });
});
function dismiss() {
  if (game.phase === 'paused') run('resume');
  else if (game.phase === 'victory' || game.phase === 'gameover') run('title');
  else { sheetMode = ''; sheet.close(); }
}
$('sheetPrimary').addEventListener('click', () => {
  if (sheetMode === 'victory' && game.level < STAGES.length - 1) run('next_level');
  else if (sheetMode === 'gameover') run('restart');
  else dismiss();
});
$('sheetSecondary').addEventListener('click', () => {
  run(sheetMode === 'paused' || (sheetMode === 'victory' && game.level === STAGES.length - 1) ? 'restart' : 'title');
});
sheet.addEventListener('cancel', event => {
  event.preventDefault();
  dismiss();
});
document.addEventListener('keydown', event => {
  if (event.repeat || sheet.open || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.target instanceof HTMLSelectElement) return;
  if (event.key === 'Escape' && game.phase === 'playing') run('pause');
  if (event.code === 'Space' && event.target === document.body && game.phase === 'playing') {
    event.preventDefault();
    run('roll');
  }
  if (['1', '2', '3'].includes(event.key)) run('move', { slot: Number(event.key) - 1 });
});

function frame(now) {
  const dt = lastFrame ? Math.min(0.05, Math.max(0, (now - lastFrame) / 1000)) : 0;
  lastFrame = now;
  game.update(dt);
  for (const event of game.events.splice(0)) {
    audio.play(event.type, event);
    renderer.event(event);
  }
  refresh();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

refresh();
const resize = () => { renderer.resize(); renderer.draw(game, 0); };
const observer = new ResizeObserver(resize);
observer.observe($('game'));
observer.observe($('field'));
observer.observe($('field').parentElement);
resize();
requestAnimationFrame(frame);
bootstrapGameSdk('power-ludo-chess');
