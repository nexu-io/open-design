import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, TUNING } from './config.js';
import { clamp, createGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const audio = createAudio();
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'game', 'track-view', 'title', 'hud', 'result', 'play', 'mute', 'pause',
  'restart', 'score', 'course-number', 'course-name', 'route-fill', 'speed',
  'corner-count', 'timing', 'timing-label', 'timing-detail', 'toast',
  'result-kicker', 'result-heading', 'result-copy', 'result-score',
  'final-score', 'result-action', 'result-action-label', 'courses',
  'course-previous', 'course-next', 'course-choice', 'course-setting',
  'combo', 'combo-gauge', 'nitro-charge', 'speed-lines',
].map(id => [id, byId(id)]));

const number = new Intl.NumberFormat('en-US');
const chargePips = TUNING.orbSpacing.map(() => document.createElement('i'));
ui['nitro-charge'].append(...chargePips);
ui.timing.style.setProperty('--release-start', TUNING.exitOpen);
const pad = value => String(value).padStart(2, '0');
const resultMessages = {
  paused: ['RACE PAUSED', 'TAKE A BREATHER', '', 'RESUME', 'resume'],
  gameover: ['OFF TRACK', 'WIPEOUT', 'Hold into the bend. Let go when the exit lights up.', 'RETRY', 'restart'],
  victory: ['COURSE COMPLETE', 'FINISH!', '', 'NEXT COURSE', 'next_level'],
};
const hints = {
  straight: ['APPROACHING', 'Set up for the next bend'],
  ready: ['HOLD TO DRIFT', 'Touch, click, or hold Space'],
  drift: ['KEEP HOLDING', 'Follow the gold nitro orbs'],
  release: ['RELEASE NOW', 'Release inside the lit zone'],
  cleared: ['APEX BOOST', 'Rocket down the straight'],
  finish: ['FINISH AHEAD', 'Bring it home'],
};

let shownState;
let shownRun;
let toastTime = 0;
let pointerId = null;
let spaceHeld = false;
let renderer;
let renderAvailable = false;

function setText(element, text) {
  const value = String(text);
  if (element.textContent !== value) element.textContent = value;
}

function syncHud(dt = 0) {
  const state = game.getState();
  const run = game.getRun();
  if (run !== shownRun) {
    toastTime = 0;
    ui.toast.hidden = true;
    ui.game.style.setProperty('--accent', run.track.level.accent);
    setText(ui['course-number'], 'COURSE ' + pad(run.levelIndex + 1));
    setText(ui['course-name'], run.track.level.name);
    setText(ui['course-choice'], run.track.level.name);
    setText(ui['course-setting'], run.track.level.setting + '  /  ' + pad(run.levelIndex + 1));
    shownRun = run;
  }
  if (state !== shownState) {
    ui.game.dataset.state = state;
    ui.title.hidden = state !== 'title';
    ui.hud.hidden = state !== 'playing';
    ui.result.hidden = !resultMessages[state];
    ui.courses.hidden = state === 'paused';
    if (state !== 'playing') ui['speed-lines'].style.removeProperty('--boost-veil');
    ui.restart.hidden = state === 'title';
    ui.pause.hidden = state !== 'playing' && state !== 'paused';
    ui.pause.setAttribute('aria-label', state === 'paused' ? 'Resume' : 'Pause');
    if (resultMessages[state]) {
      const [kicker, heading, copy, button, action] = resultMessages[state];
      setText(ui['result-kicker'], kicker);
      setText(ui['result-heading'], heading);
      setText(ui['result-copy'], state === 'victory'
        ? run.perfects + ' of ' + run.track.corners.length + ' perfect apexes on ' + run.track.level.name + '.'
        : copy);
      setText(ui['result-action-label'], button);
      setText(ui['final-score'], number.format(run.score));
      ui['result-action'].dataset.action = action;
      ui['result-score'].hidden = state === 'paused';
      if (renderAvailable) ui['result-action'].focus({ preventScroll: true });
    } else if (state === 'title' && shownState && renderAvailable) {
      ui.play.focus({ preventScroll: true });
    } else if (document.activeElement === ui['result-action'] || document.activeElement === ui.play) {
      document.activeElement.blur();
    }
    shownState = state;
  }
  if (state !== 'playing') return;
  const stats = game.getStats();
  const { phase, progress } = game.timing();
  const [label, detail] = phase === 'drift' && !run.held ? hints.ready : hints[phase];
  setText(ui.score, number.format(stats.score));
  setText(ui.speed, stats.speed);
  setText(ui.combo, '×' + stats.combo);
  ui['combo-gauge'].style.setProperty('--combo-progress', stats.combo / stats.cornerCount);
  for (const [index, pip] of chargePips.entries()) pip.toggleAttribute('data-charged', index < stats.charge);
  ui['nitro-charge'].setAttribute('aria-label', stats.charge + ' of ' + chargePips.length + ' charges');
  ui['speed-lines'].style.setProperty('--boost-veil', Math.min(0.43, run.boost * 0.44));
  setText(ui['corner-count'], pad(Math.min(stats.corner, stats.cornerCount)) + ' / ' + pad(stats.cornerCount));
  setText(ui['timing-label'], label);
  setText(ui['timing-detail'], detail);
  ui.timing.dataset.phase = phase;
  ui.timing.style.setProperty('--timing', clamp(progress, 0, 1));
  ui['route-fill'].style.transform = 'scaleX(' + stats.progress + ')';
  toastTime = Math.max(0, toastTime - dt);
  if (!toastTime) ui.toast.hidden = true;
}

function action(name) {
  const oldRun = game.getRun();
  const result = game.sendAction(name);
  if (oldRun !== game.getRun() || name === 'pause') {
    if (name === 'pause') game.sendAction('cancel_drift');
    pointerId = null;
    spaceHeld = false;
    if (oldRun !== game.getRun() && result === 'playing') audio.play('start');
  }
  syncHud();
  return result;
}

function runSelfTests() {
  const tests = {};
  function check(name, verify) {
    try {
      const [pass, detail] = verify();
      tests[name] = { pass: Boolean(pass), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  }
  check('canvasMounted', () => [
    ui['track-view'] instanceof HTMLCanvasElement && ui['track-view'].isConnected,
    'The race canvas is mounted in the game shell.',
  ]);
  check('levelSolvableOrInit', () => {
    const test = createGame();
    test.sendAction('start');
    let perfects = 0;
    const layouts = new Set();
    for (let level = 0; level < LEVELS.length; level += 1) {
      layouts.add(test.getRun().track.level.name);
      for (let tick = 0; tick < 6000 && test.getState() === 'playing'; tick += 1) {
        const { phase } = test.timing();
        if (phase === 'ready') test.sendAction('hold');
        if (phase === 'release') test.sendAction('release');
        test.step(TUNING.simulationStep);
      }
      const stats = test.getStats();
      if (test.getState() !== 'victory' || stats.perfects !== stats.cornerCount) {
        return [false, 'An ideal run failed on course ' + stats.level + '.'];
      }
      perfects += stats.perfects;
      test.sendAction('next_level');
    }
    return [layouts.size === LEVELS.length, 'Cleared all three courses with ' + perfects + ' perfect exits.'];
  });
  check('titleCourseSelection', () => {
    const test = createGame();
    test.sendAction('course_previous');
    const wrapped = test.getRun().track.level === LEVELS.at(-1);
    test.sendAction('course_next');
    test.sendAction('course_next');
    const selected = test.getRun().track.level;
    test.sendAction('start');
    const started = test.getRun().track.level === selected;
    test.sendAction('restart');
    return [wrapped && selected === LEVELS[1] && started && test.getRun().track.level === selected,
      'Title navigation wraps, and Start and Retry use the selected course.'];
  });
  check('nitroExtendsPerfectBoost', () => {
    const test = createGame();
    test.sendAction('start');
    for (let tick = 0; tick < 1000 && test.getState() === 'playing'; tick += 1) {
      const { phase } = test.timing();
      if (phase === 'ready') test.sendAction('hold');
      if (phase === 'release') {
        const { charge, orbs } = test.getStats();
        test.sendAction('release');
        const { boosting } = test.getStats();
        return [charge === orbs && orbs === TUNING.orbSpacing.length
          && boosting > TUNING.boostSeconds && test.getStats().charge === 0,
        'Collecting the inside-line orbs lengthens the next boost.'];
      }
      test.step(TUNING.simulationStep);
    }
    return [false, 'The first release window was not reached.'];
  });
  check('startTransitionsToPlaying', () => {
    const test = createGame();
    const initial = test.getState() === 'title';
    test.sendAction('start');
    const started = test.getState() === 'playing';
    test.sendAction('pause');
    const paused = test.getState() === 'paused';
    test.sendAction('resume');
    return [initial && started && paused && test.getState() === 'playing', 'Start, pause, and resume change race state.'];
  });
  check('coreActionUpdatesState', () => {
    const test = createGame();
    test.sendAction('start');
    while (test.timing().phase === 'straight' && test.getState() === 'playing') test.step(1 / 120);
    test.sendAction('drift_start');
    for (let tick = 0; tick < 500 && test.timing().phase !== 'release' && test.getState() === 'playing'; tick += 1) test.step(1 / 120);
    const drifting = test.getStats().drifting > 0.48;
    test.sendAction('drift_end');
    const { score, combo, boosting } = test.getStats();
    return [drifting && score === TUNING.apexPoints && combo === 1 && boosting > 0, 'Hold builds drift, and a timed release adds score, combo, and boost.'];
  });
  check('restartResetsCleanly', () => {
    const test = createGame();
    test.sendAction('start');
    for (let tick = 0; tick < 1000 && test.getState() === 'playing'; tick += 1) test.step(1 / 120);
    const crashed = test.getState() === 'gameover';
    test.sendAction('restart');
    const stats = test.getStats();
    return [crashed && test.getState() === 'playing' && stats.distance === 0 && stats.score === 0 && stats.lives === 1 && stats.held === 0, 'Missing the bend crashes the car, and Retry resets the course.'];
  });
  return tests;
}

window.__omGame = Object.freeze({
  getState: game.getState,
  getStats: game.getStats,
  sendAction: action,
  runSelfTests,
});

function pressButton(target, name) {
  target.addEventListener('click', () => {
    audio.unlock();
    action(typeof name === 'function' ? name() : name);
  });
}

pressButton(ui.play, 'start');
pressButton(ui['course-previous'], 'course_previous');
pressButton(ui['course-next'], 'course_next');
pressButton(ui.courses, 'course_select');
pressButton(ui.pause, () => game.getState() === 'paused' ? 'resume' : 'pause');
pressButton(ui.restart, 'restart');
pressButton(ui['result-action'], () => ui['result-action'].dataset.action);

function displayMute(muted) {
  ui.mute.setAttribute('aria-pressed', String(muted));
  ui.mute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
}
ui.mute.addEventListener('click', () => {
  audio.unlock();
  displayMute(audio.toggle());
});
displayMute(audio.isMuted());

const canvas = ui['track-view'];
canvas.addEventListener('pointerdown', event => {
  if (game.getState() !== 'playing' || !event.isPrimary || event.button !== 0 || pointerId !== null) return;
  const bounds = canvas.getBoundingClientRect();
  if (event.clientX > bounds.right - 104 && event.clientY < bounds.top + 48) return;
  event.preventDefault();
  audio.unlock();
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  action('drift_start');
});
function endPointer(event, cancelled = false) {
  if (event.pointerId !== pointerId) return;
  pointerId = null;
  if (!spaceHeld) action(cancelled ? 'cancel_drift' : 'drift_end');
}
canvas.addEventListener('pointerup', event => endPointer(event));
canvas.addEventListener('pointercancel', event => endPointer(event, true));
canvas.addEventListener('lostpointercapture', event => endPointer(event, true));
canvas.addEventListener('contextmenu', event => event.preventDefault());

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    audio.unlock();
    if (game.getState() === 'title') action('start');
    else if (game.getState() === 'playing') {
      spaceHeld = true;
      action('drift_start');
    }
  }
  if (event.code === 'Escape' && ['playing', 'paused'].includes(game.getState())) {
    event.preventDefault();
    spaceHeld = false;
    pointerId = null;
    action('cancel_drift');
    action(game.getState() === 'playing' ? 'pause' : 'resume');
  }
});
window.addEventListener('keyup', event => {
  if (event.code !== 'Space' || !spaceHeld) return;
  event.preventDefault();
  spaceHeld = false;
  if (pointerId === null) action('drift_end');
});

function suspendInput() {
  spaceHeld = false;
  pointerId = null;
  action('cancel_drift');
  if (game.getState() === 'playing') action('pause');
}
window.addEventListener('blur', suspendInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendInput();
});

syncHud();
try {
  renderer = createRenderer(canvas);
  renderer.draw(game, 0);
  renderAvailable = true;
} catch (error) {
  console.error('Apex Drift 3D could not initialize WebGL.', error);
  const notice = document.createElement('p');
  notice.className = 'unavailable';
  notice.textContent = '3D graphics are unavailable in this browser.';
  ui.game.append(notice);
}

let lastFrame = 0;
let accumulator = 0;
function frame(timestamp) {
  const dt = lastFrame ? clamp((timestamp - lastFrame) / 1000, 0, TUNING.maxFrame) : 0;
  lastFrame = timestamp;
  if (game.getState() === 'playing') {
    accumulator += dt;
    while (accumulator >= TUNING.simulationStep) {
      game.step(TUNING.simulationStep);
      accumulator -= TUNING.simulationStep;
    }
  } else {
    accumulator = 0;
  }
  const run = game.getRun();
  for (const event of game.takeEvents()) {
    audio.play(event.type);
    if (event.type === 'perfect' || event.type === 'good' || event.type === 'great') {
      const perfect = event.type === 'perfect';
      const label = perfect ? 'PERFECT APEX ×' + event.combo + '!' : event.type === 'good' ? 'GOOD DRIFT' : 'GREAT!';
      ui.toast.replaceChildren(document.createTextNode(label));
      if (perfect) {
        const info = document.createElement('small');
        info.textContent = '+' + number.format(event.points) + '  /  NITRO BOOST';
        ui.toast.append(info);
      }
      toastTime = perfect ? 1.05 : 0.61;
      ui.toast.dataset.grade = event.type;
      ui.toast.style.setProperty('--callout-time', toastTime + 's');
      ui.toast.hidden = false;
    }
  }
  syncHud(dt);
  audio.update(game.getState(), run.speed, run.drift, run.boost);
  if (renderAvailable) renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('apex-drift-3d');
