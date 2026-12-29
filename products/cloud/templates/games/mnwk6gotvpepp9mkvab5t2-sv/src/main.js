import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DEFAULTS, LIMITS, STAGES } from './config.js';
import { Game, restoreProfile, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { InkAudio } from './audio.js';

const $ = id => document.getElementById(id);
const STORAGE_SLOT = 'ink-studio-profile-v2';
const audio = new InkAudio();
const overlay = $('overlay');
const drawing = $('drawing');
const stageMenu = $('stage');
const modeMenu = $('mode');
const writing = $('writing');
let padDirty = true;
let outputDirty = true;
let backdropDirty = true;
let demoDirty = true;
let pointer = null;
let overlayMode = '';
let primaryAction;
let secondaryAction;
let hintOverride = '';

function readProfile() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); }
  catch { return undefined; }
}

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(game.profile)); }
  catch { /* The current session still holds the handwriting. */ }
}

function sound(kind, combo) {
  if (game.profile.settings.sound) audio.play(kind, combo);
}

function feedback({ kind, points, combo }) {
  sound(kind, combo);
  if (kind === 'save') renderer.burst(points, combo, game.position);
  if (kind === 'save' || kind === 'skip') navigator.vibrate?.(kind === 'save' ? 22 : 10);
  if (kind === 'empty') hintOverride = 'Draw a stroke before saving this letter.';
}

const game = new Game(readProfile(), feedback);
const renderer = new Renderer({
  backdrop: $('backdrop'), demo: $('demo'), drawing, output: $('output'),
}, () => { backdropDirty = true; });

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.position[0], z: game.position[1] } },
      phase: game.phase,
      result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.stageIndex + 1, tick: game.tick, combo: game.combo,
      learned: game.learned, saved: game.saved, skipped: game.skipped,
    };
  },
  sendAction: send,
  runSelfTests,
};

function stopPointer() {
  if (pointer === null) return;
  const id = pointer;
  pointer = null;
  if (drawing.hasPointerCapture(id)) drawing.releasePointerCapture(id);
  game.end();
}

function setOptions(options) {
  if (!options || typeof options !== 'object') return false;
  game.profile.settings = restoreProfile({ settings: { ...game.profile.settings, ...options } }).settings;
  syncOptions();
  persist();
  padDirty = outputDirty = true;
  return true;
}

function send(action) {
  if (!action) return false;
  const type = typeof action === 'string' ? action : action.type;
  if (type === 'set_options') return setOptions(action.options);
  const previousStage = game.stageIndex;
  const previousMode = game.mode;
  const stroke = ['stroke_start', 'stroke_move', 'stroke_end'].includes(type);
  if (!stroke && ['start', 'restart', 'next_level', 'title', 'pause', 'train', 'write', 'save', 'skip', 'clear'].includes(type)) {
    stopPointer();
  }
  hintOverride = '';
  const changed = game.dispatch(action);
  if (stroke) {
    padDirty = padDirty || changed;
    return changed;
  }
  if (changed) {
    if (['start', 'restart', 'next_level'].includes(type)) {
      renderer.popups.length = renderer.particles.length = 0;
      renderer.shake = 0;
      sound('start');
    }
    if (type === 'save') persist();
    if (type === 'clear') {
      sound('clear');
      navigator.vibrate?.(8);
    }
    if (type === 'set_text' && writing.value !== game.text) writing.value = game.text;
    if (previousStage !== game.stageIndex || previousMode !== game.mode || type === 'restart') {
      $('output-scroll').scrollTop = 0;
    }
    padDirty = outputDirty = demoDirty = true;
  }
  refresh();
  return changed;
}

function showOverlay(mode, heading, copy, primary, secondary) {
  if (overlay.open && overlayMode === mode) return;
  overlayMode = mode;
  $('overlay-heading').textContent = heading;
  $('overlay-copy').textContent = copy;
  $('overlay-copy').hidden = !copy;
  $('tools').hidden = mode !== 'settings';
  $('overlay-primary').textContent = primary.label;
  $('overlay-secondary').hidden = !secondary;
  if (secondary) $('overlay-secondary').textContent = secondary.label;
  primaryAction = primary.run;
  secondaryAction = secondary?.run;
  if (!overlay.open) overlay.showModal();
  $('overlay-primary').focus();
}

function closeOverlay() {
  overlayMode = '';
  if (overlay.open) overlay.close();
}

const resume = { label: 'Resume', run: () => send('resume') };
const lessons = { label: 'Lessons', run: () => send('title') };
const retry = { label: 'Try again', run: () => send('restart') };

function refreshHint() {
  $('hint').textContent = hintOverride || (game.stage.opacity
    ? 'Trace the guide, then save your letter.'
    : 'Write “' + game.letter + '” from memory.');
}

function refresh() {
  const ready = game.phase === 'ready';
  const training = game.mode === 'train';
  $('title-screen').hidden = !ready;
  $('workspace').hidden = ready;
  $('pause').hidden = ready || Boolean(game.result);
  $('train-panel').hidden = !training;
  $('write-panel').hidden = training;
  $('train').setAttribute('aria-pressed', training);
  $('write').setAttribute('aria-pressed', !training);
  stageMenu.value = game.stageIndex;
  if (ready) stageMenu.disabled = modeMenu.value === 'write';

  if (!ready && training) {
    $('chapter').textContent = 'Lesson ' + (game.stageIndex + 1) + ' of ' + STAGES.length;
    $('lesson').textContent = game.stage.name;
    $('score').textContent = game.score;
    $('letters').replaceChildren(...Array.from(game.stage.letters, (letter, index) => {
      const chip = document.createElement('li');
      chip.textContent = letter;
      if (index === game.index) chip.setAttribute('aria-current', 'step');
      if (game.outcomes[index]) {
        chip.dataset.status = game.outcomes[index];
        chip.setAttribute('aria-label', letter + ', ' + game.outcomes[index]);
      }
      return chip;
    }));
    $('drawing-label').textContent = game.letter ? 'Draw ' + game.letter : 'Lesson complete';
    if (game.letter) refreshHint();
  }
  $('learned').textContent = game.learned + ' of 26 letters trained';

  if (ready) {
    closeOverlay();
    return;
  }
  if (game.phase === 'paused') {
    if (overlayMode !== 'settings') showOverlay('pause', 'On pause', 'Your current strokes are here when you return.', resume, lessons);
  } else if (game.result === 'win') {
    const next = game.stageIndex < STAGES.length - 1
      ? { label: 'Next lesson', run: () => send('next_level') }
      : { label: 'Write with my letters', run: () => send('write') };
    showOverlay('win', 'Lesson complete', game.saved + ' saved · ' + game.skipped + ' skipped · ' + game.score + ' points', next, lessons);
  } else if (game.result === 'loss') {
    showOverlay('loss', 'No letters saved', 'Try tracing and saving a letter to add it to your alphabet.', retry, lessons);
  } else {
    closeOverlay();
  }
}

function syncOptions() {
  for (const [name, value] of Object.entries(game.profile.settings)) {
    if (name === 'sound') $(name).checked = value;
    else $(name).value = value;
  }
}

STAGES.forEach((stage, index) => stageMenu.add(new Option((index + 1) + '. ' + stage.name, index)));
for (const name of Object.keys(DEFAULTS)) {
  const input = $(name);
  if (LIMITS[name]) [input.min, input.max] = LIMITS[name];
  input.addEventListener('input', () => {
    const value = name === 'sound' ? input.checked : LIMITS[name] ? input.valueAsNumber : input.value;
    setOptions({ [name]: value });
  });
}
syncOptions();
refresh();

function activate(fn) {
  return () => {
    if (game.profile.settings.sound) audio.unlock();
    fn();
  };
}

$('play').addEventListener('click', activate(() => send({ type: 'start', mode: modeMenu.value })));
stageMenu.addEventListener('change', () => send({ type: 'select_stage', level: Number(stageMenu.value) }));
modeMenu.addEventListener('change', refresh);
for (const id of ['pause', 'train', 'write', 'clear', 'skip', 'save', 'home']) {
  $(id).addEventListener('click', activate(() => send(id === 'home' ? 'title' : id)));
}
$('settings').addEventListener('click', activate(() => {
  stopPointer();
  game.dispatch('pause');
  showOverlay('settings', 'Ink settings', '', { label: 'Done', run: () => send('resume') });
}));
$('overlay-primary').addEventListener('click', activate(() => primaryAction?.()));
$('overlay-secondary').addEventListener('click', activate(() => secondaryAction?.()));
overlay.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') send('resume');
  else if (game.result) send('title');
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !overlay.open && game.phase === 'playing') send('pause');
});
writing.addEventListener('input', () => send({ type: 'set_text', text: writing.value }));

drawing.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || !game.canDraw) return;
  if (game.profile.settings.sound) audio.unlock();
  if (!game.point(renderer.point(event), true)) return;
  pointer = event.pointerId;
  if (hintOverride) {
    hintOverride = '';
    refreshHint();
  }
  drawing.setPointerCapture(pointer);
  padDirty = true;
});
drawing.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const points = event.getCoalescedEvents?.();
  for (const item of points?.length ? points : [event]) game.point(renderer.point(item));
  padDirty = true;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  drawing.addEventListener(type, event => {
    if (event.pointerId !== pointer) return;
    if (type === 'pointerup') game.point(renderer.point(event));
    stopPointer();
    padDirty = true;
  });
}

function resize() {
  backdropDirty = demoDirty = padDirty = outputDirty = true;
}
window.addEventListener('resize', resize);
const observer = new ResizeObserver(resize);
for (const node of [$('demo'), drawing, $('output-scroll')]) observer.observe(node);

let lastTime;
function frame(time) {
  const dt = Math.min(.05, (time - (lastTime ?? time)) / 1000);
  lastTime = time;
  game.update(dt);
  const moving = renderer.particles.length > 0 || renderer.popups.length > 0 || renderer.shake > 0;
  if (game.phase === 'ready' || moving) renderer.animate(dt);
  if (backdropDirty) {
    renderer.background();
    backdropDirty = false;
  }
  if (game.phase === 'ready') {
    if (!renderer.reduced.matches || demoDirty) renderer.title();
    demoDirty = false;
  } else if (game.mode === 'train' && (padDirty || moving)) {
    renderer.pad(game);
    padDirty = false;
  } else if (game.mode === 'write' && outputDirty) {
    const hasInk = renderer.write(game);
    $('output-empty').hidden = hasInk;
    $('output-empty').textContent = game.learned
      ? 'Type some trained letters to see your handwriting here.'
      : 'Save your first letter in Train to start writing.';
    outputDirty = false;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mnwk6gotvpepp9mkvab5t2-sv');
