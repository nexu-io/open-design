import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ATHLETICS, EVENTS, STAGES, clamp } from './config.js';
import { createGame, runSelfTests, timingFor } from './game.js';
import { createRenderer } from './renderer.js';
import { createStadiumAudio } from './audio.js';

const game = createGame();
const elements = Object.fromEntries([
  'arena', 'title-screen', 'stage', 'stage-index', 'stage-name', 'stage-pips', 'previous', 'following',
  'play', 'event-hint', 'race-hud', 'metric-label', 'metric', 'second-label', 'second', 'third-label',
  'third', 'timing', 'timing-label', 'timing-value', 'window-band', 'cursor', 'race-call',
  'stride', 'skill', 'pause', 'sound', 'dialog', 'medal', 'result-event',
  'dialog-title', 'result-detail', 'continue', 'retry', 'events'
].map(id => [id, document.getElementById(id)]));
const renderer = createRenderer(elements.arena);
const audio = createStadiumAudio();
const STORAGE_SLOT = 'super-athlete-sprint:v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const ordinals = ['1ST', '2ND', '3RD'];

let records = {};
try {
  const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}');
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) records = stored;
} catch {
  // Records can stay in memory if browser storage is disabled.
}

let sound = true;
let previousFrame;
let displayedRound;
let displayedPhase;
let newRecord = false;

function label(id, value) {
  const element = elements[id];
  if (element.textContent !== value) element.textContent = value;
}

function updateStage(round) {
  const event = EVENTS[round.stage.mode];
  elements.stage.value = String(round.index);
  label('stage-index', `EVENT ${String(round.index + 1).padStart(2, '0')} / ${STAGES.length} · ${event.name.toUpperCase()}`);
  label('stage-name', round.stage.name);
  label('event-hint', event.hint);
  Array.from(elements['stage-pips'].children).forEach((pip, i) => pip.classList.toggle('current', i === round.index));
}

function saveRecord(round) {
  if (round.foul) return;
  const throwing = round.stage.mode === 'throw';
  const mark = throwing ? round.mark : round.elapsed;
  const old = records[round.index];
  if (typeof old !== 'number' || (throwing ? mark > old : mark < old)) {
    records[round.index] = mark;
    newRecord = true;
    try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records)); } catch { /* In-memory record is still available. */ }
  }
}

function refreshScreen(round) {
  const fresh = displayedRound !== round;
  if (!fresh && displayedPhase === round.phase) return;
  displayedRound = round;
  displayedPhase = round.phase;
  if (fresh) {
    newRecord = false;
    renderer.reset();
    updateStage(round);
  }
  const title = round.phase === 'title';
  const playing = round.phase === 'playing';
  const paused = round.phase === 'paused';
  const won = round.phase === 'victory';
  const completed = won || round.phase === 'gameover';
  const last = round.index === STAGES.length - 1;
  elements['title-screen'].hidden = !title;
  elements['race-hud'].hidden = !playing;
  elements.dialog.hidden = title || playing;
  elements.medal.hidden = paused;
  elements.retry.hidden = !won || last;
  elements.continue.dataset.move = paused ? 'resume' : won ? (last ? 'title' : 'next_level') : 'restart';
  label('continue', paused ? 'RESUME' : won ? (last ? 'EVENT SELECT' : 'NEXT EVENT') : 'TRY AGAIN');
  elements.events.hidden = won && last;

  if (title || playing) return;
  if (completed) saveRecord(round);
  elements.medal.dataset.result = round.result || '';
  label('result-event', round.stage.name);
  label('dialog-title', paused ? 'PAUSED' : won ? (last ? 'CHAMPION' : 'GOLD MEDAL') : round.foul ? 'FOUL' : 'SO CLOSE');
  let detail = 'Your event is on hold.';
  if (completed) {
    const scoring = round.stage.mode === 'throw'
      ? round.foul ? 'The release line was crossed.' : `${round.mark.toFixed(1)} m · Gold target ${round.stage.target} m`
      : `${ordinals[round.rank - 1]} place · ${round.elapsed.toFixed(2)} s`;
    detail = newRecord ? `${scoring} · Personal best` : scoring;
  }
  label('result-detail', detail);
  elements.continue.focus({ preventScroll: true });
}

function refreshHud(round, timing) {
  const throwing = round.stage.mode === 'throw';
  const hurdling = round.stage.mode === 'hurdles';
  const countdown = Math.ceil(round.countdown);
  elements.skill.hidden = !throwing && !hurdling;
  const skillLabel = throwing ? 'RELEASE' : 'JUMP';
  if (elements.skill.firstChild.nodeValue !== skillLabel) elements.skill.firstChild.nodeValue = skillLabel;
  label('metric-label', throwing ? 'RUN-UP' : 'DISTANCE');
  label('metric', `${Math.floor(round.distance)} / ${round.stage.length} m`);
  label('second-label', throwing ? 'GOLD MARK' : 'PLACE');
  label('second', throwing ? `${round.stage.target} m` : ordinals[round.rank - 1]);
  label('third-label', throwing ? 'SPEED' : 'TIME');
  label('third', throwing ? `${round.speed.toFixed(1)} m/s` : `${round.elapsed.toFixed(1)} s`);

  const approach = timing.active;
  const gap = round.elapsed - round.lastTap;
  const span = approach ? ATHLETICS.approach : ATHLETICS.cadence * 1.6;
  const point = approach ? span - timing.seconds : round.lastTap < 0 ? 0 : gap;
  const center = approach ? span - timing.lead : ATHLETICS.cadence;
  const width = approach ? timing.width : ATHLETICS.cadenceTolerance;
  const inBeat = round.lastTap >= 0 && Math.abs(gap - center) <= width;
  const hot = approach ? timing.hot : inBeat;
  elements.timing.dataset.hot = String(hot);
  elements.timing.hidden = Boolean(countdown || round.flight);
  elements['window-band'].style.left = `${(center - width) / span * 100}%`;
  elements['window-band'].style.width = `${2 * width / span * 100}%`;
  elements.cursor.style.left = `${clamp(point / span, 0, .988) * 100}%`;
  label('timing-label', approach ? (throwing ? 'RELEASE WINDOW' : 'JUMP WINDOW') : 'STRIDE RHYTHM');
  label('timing-value', hot ? 'NOW' : approach ? 'WAIT FOR GOLD' : round.combo > 1 ? `×${round.combo} COMBO` : 'TAP TO THE BEAT');
  label('race-call', countdown ? `ON YOUR MARKS · ${countdown}`
    : round.flight ? 'DISCUS IN FLIGHT'
      : timing.hot ? (throwing ? 'RELEASE NOW' : 'JUMP NOW')
        : round.elapsed < .7 ? 'GO!' : '');
}

function dispatch(name) {
  const changed = game.action(name);
  if (changed) {
    refreshScreen(game.round);
    if (game.round.phase === 'playing') refreshHud(game.round, timingFor(game.round));
  }
  return Boolean(changed);
}

window.__omGame = {
  getState() {
    const { phase, result, distance } = game.round;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: distance } },
      phase: phases[phase],
      result
    };
  },
  getStats() {
    const { score, index, tick, distance, speed, combo, bestCombo, elapsed, rank, clears, hits, mark } = game.round;
    return { score, level: index + 1, tick, distance, speed, combo, bestCombo, elapsed, rank, clears, hits, mark };
  },
  sendAction(action) {
    const name = typeof action === 'string' ? action : action?.type ?? action?.action;
    return dispatch(name);
  },
  runSelfTests
};

function choose(index) {
  game.select((index + STAGES.length) % STAGES.length);
  refreshScreen(game.round);
}

STAGES.forEach((stage, i) => {
  elements.stage.add(new Option(`${i + 1}. ${stage.name} · ${EVENTS[stage.mode].name}`, i));
  elements['stage-pips'].append(document.createElement('i'));
});

elements.stage.addEventListener('change', () => choose(Number(elements.stage.value)));
elements.previous.addEventListener('click', () => choose(game.round.index - 1));
elements.following.addEventListener('click', () => choose(game.round.index + 1));

function control(element, move) {
  element.addEventListener('click', () => {
    audio.unlock();
    dispatch(move());
  });
}

function actionControl(element, move) {
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (!event.isPrimary && event.pointerType !== 'touch')) return;
    if (element === elements.arena) {
      const bounds = element.getBoundingClientRect();
      if (event.clientX > bounds.right - 104 && event.clientY < bounds.top + 48) return;
    }
    audio.unlock();
    dispatch(move);
  });
  element.addEventListener('click', event => {
    if (event.detail === 0) {
      audio.unlock();
      dispatch(move);
    }
  });
}

control(elements.play, () => 'start');
control(elements.pause, () => 'pause');
control(elements.continue, () => elements.continue.dataset.move);
control(elements.retry, () => 'restart');
control(elements.events, () => 'title');
actionControl(elements.stride, 'stride');
actionControl(elements.skill, 'action');
actionControl(elements.arena, 'stride');
elements.sound.addEventListener('click', () => {
  sound = !sound;
  audio.setEnabled(sound);
  elements.sound.setAttribute('aria-pressed', String(sound));
  elements.sound.textContent = sound ? 'Sound on' : 'Sound off';
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  const phase = game.round.phase;
  let move;
  if (phase === 'title' && event.target === document.body && (event.code === 'Enter' || event.code === 'Space')) move = 'start';
  if (phase === 'playing') {
    if (event.code === 'Space' && (!event.target.closest?.('button') || event.target === elements.stride || event.target === elements.skill)) move = 'stride';
    if (event.code === 'ArrowUp' || event.code === 'KeyX') move = 'action';
    if (event.code === 'Escape' || event.code === 'KeyP') move = 'pause';
  }
  if (phase === 'paused' && (event.code === 'Escape' || event.code === 'KeyP')) move = 'resume';
  if (!move) return;
  event.preventDefault();
  audio.unlock();
  dispatch(move);
});

document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && game.round.phase === 'playing') dispatch('pause');
});

function frame(now) {
  const dt = previousFrame === undefined ? 0 : clamp((now - previousFrame) / 1000, 0, .04);
  previousFrame = now;
  game.step(dt);
  const round = game.round;
  const timing = timingFor(round);
  refreshScreen(round);
  if (round.phase === 'playing') refreshHud(round, timing);
  for (const event of game.drain()) {
    audio.play(event.name, event);
    renderer.react(event);
  }
  renderer.render(round, dt, timing);
  requestAnimationFrame(frame);
}

new ResizeObserver(renderer.resize).observe(elements.arena);
renderer.resize();
refreshScreen(game.round);
requestAnimationFrame(frame);
bootstrapGameSdk('super-athlete-sprint');
