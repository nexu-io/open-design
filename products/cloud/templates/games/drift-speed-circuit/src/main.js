import { bootstrapGameSdk } from './sdk.js';
import { APEX, LEVELS, RULES } from './config.js';
import { Race, clamp, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { RaceAudio } from './audio.js';

const el = id => document.getElementById(id);
const race = new Race();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const canvas = el('track');
const title = el('title-panel');
const result = el('result-panel');
const hud = el('hud');
const course = {
  previous: el('prev'), next: el('next'), number: el('course-no'),
  name: el('course-name'), info: el('course-info'),
};
const resultView = {
  kicker: el('result-kicker'), title: el('result-title'), info: el('result-info'),
  primary: el('result-action'), secondary: el('result-other'),
};
const dashboard = {
  name: el('race-name'), time: el('time'), score: el('score'), speed: el('speed'),
  progress: el('progress'), progressBar: el('progress').firstElementChild, integrity: el('integrity'),
  combo: el('combo'), cue: el('cue'), note: el('cue-note'), timing: el('timing-track'),
};
const pause = el('pause');
const sound = el('sound');
let renderer;
let audio;
let pointer = null;
let keyboard = null;

function action(input) {
  const name = typeof input === 'string' ? input : input?.type ?? input?.action;
  const previous = race.phase;
  const handled = race.action(name);
  if (race.phase !== previous || name === 'restart') {
    pointer = null;
    keyboard = null;
    if (race.phase !== 'paused' && previous !== 'paused') renderer?.clear();
    updatePanels();
  }
  return handled;
}

// Install the host API immediately. The first frame and audio unlock happen independently.
window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: race.x, z: race.z } },
    phase: phases[race.phase],
    result: race.result,
  }),
  getStats: () => ({
    tick: race.tick, score: race.score, level: race.level.number, speed: Math.round(race.speed),
    combo: race.combo, bestCombo: race.bestCombo, cleanDrifts: race.clean, health: race.health,
    timeLeft: race.time, progress: race.z / race.level.length, turbo: race.turbo,
  }),
  sendAction: action,
  runSelfTests,
};

renderer = new Renderer(canvas);
audio = new RaceAudio();
new ResizeObserver(() => renderer.resize()).observe(canvas);

function numbered(number) { return String(number).padStart(2, '0'); }

function updatePanels() {
  const { phase, level, score, bestCombo, index, reason } = race;
  title.hidden = phase !== 'title';
  hud.hidden = phase !== 'playing';
  pause.hidden = phase !== 'playing';
  result.hidden = phase === 'title' || phase === 'playing';
  course.number.textContent = 'COURSE ' + numbered(level.number) + ' / ' + numbered(LEVELS.length);
  course.name.textContent = level.name;
  course.info.textContent = level.grade + ' · ' + level.corners.length + ' turns';
  course.previous.disabled = index === 0;
  course.next.disabled = index === LEVELS.length - 1;
  dashboard.name.textContent = numbered(level.number) + ' ' + level.name;
  if (phase === 'paused') {
    resultView.kicker.textContent = level.name;
    resultView.title.textContent = 'PAUSED';
    resultView.info.textContent = 'Hold to drift. Release when the apex lights up.';
    resultView.primary.textContent = 'RESUME';
    resultView.secondary.textContent = 'BACK TO COURSES';
  } else if (phase === 'victory') {
    resultView.kicker.textContent = level.name;
    resultView.title.textContent = index === LEVELS.length - 1 ? 'CROWN CLEARED' : 'COURSE CLEAR';
    resultView.info.textContent = score.toLocaleString() + ' points · Best chain ×' + bestCombo;
    resultView.primary.textContent = index === LEVELS.length - 1 ? 'RACE AGAIN' : 'NEXT COURSE';
    resultView.secondary.textContent = 'BACK TO COURSES';
  } else if (phase === 'gameover') {
    resultView.kicker.textContent = level.name;
    resultView.title.textContent = 'RUN ENDED';
    resultView.info.textContent = reason + ' · ' + score.toLocaleString() + ' points';
    resultView.primary.textContent = 'TRY AGAIN';
    resultView.secondary.textContent = 'BACK TO COURSES';
  }
}

function updateHud() {
  const { progress, level, time, speed, score, combo, health, settled, turbo, held } = race;
  const percent = race.z / level.length;
  dashboard.time.textContent = time.toFixed(1) + 's';
  dashboard.speed.textContent = String(Math.round(speed)).padStart(3, '0');
  dashboard.score.textContent = score.toLocaleString();
  dashboard.combo.textContent = '×' + combo;
  dashboard.progressBar.style.transform = 'scaleX(' + percent + ')';
  dashboard.progress.setAttribute('aria-valuenow', String(Math.floor(percent * 100)));
  dashboard.integrity.setAttribute('aria-label', 'Car integrity ' + health + ' of ' + RULES.health);
  for (let i = 0; i < dashboard.integrity.children.length; i += 1) {
    dashboard.integrity.children[i].classList.toggle('spent', i >= health);
  }

  const within = !settled && progress >= -.58;
  const charged = race.charge >= RULES.minHold;
  const apex = within && Math.abs(progress - APEX) <= level.window && held && charged;
  const turn = race.corner?.severity > 0 ? 'RIGHT TURN' : 'LEFT TURN';
  dashboard.timing.hidden = !within;
  dashboard.cue.parentElement.dataset.apex = String(apex);
  if (apex) {
    dashboard.cue.textContent = 'RELEASE NOW';
    dashboard.note.textContent = 'APEX';
  } else if (!settled && progress >= -RULES.entryFraction) {
    dashboard.cue.textContent = held ? 'HOLD THE DRIFT' : 'HOLD TO DRIFT';
    dashboard.note.textContent = turn;
  } else if (turbo > 0) {
    dashboard.cue.textContent = 'TURBO';
    dashboard.note.textContent = 'CLEAN EXIT';
  } else {
    dashboard.cue.textContent = within ? turn : 'FULL THROTTLE';
    dashboard.note.textContent = within ? 'CORNER AHEAD' : '';
  }
  if (within) {
    const [zone, marker] = dashboard.timing.children;
    const meter = point => (point + .35) / 1.35 * 100 + '%';
    zone.style.left = meter(APEX - level.window);
    zone.style.width = level.window * 2 / 1.35 * 100 + '%';
    marker.style.left = meter(clamp(progress, -.35, 1));
  }
}

function select(index) {
  race.select(index);
  updatePanels();
}
course.previous.onclick = () => select(race.index - 1);
course.next.onclick = () => select(race.index + 1);
el('play').onclick = () => { audio.unlock(); action('start'); };
pause.onclick = () => { action('pause'); resultView.primary.focus(); };
resultView.primary.onclick = () => {
  audio.unlock();
  if (race.phase === 'paused') action('resume');
  else if (race.phase === 'victory' && race.index < LEVELS.length - 1) action('next_level');
  else action('restart');
};
resultView.secondary.onclick = () => { action('menu'); el('play').focus(); };
sound.onclick = () => {
  audio.setMuted(!audio.muted);
  sound.setAttribute('aria-pressed', String(!audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Sound off' : 'Sound on');
  sound.textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON';
};

canvas.addEventListener('pointerdown', event => {
  if (race.phase !== 'playing' || event.button !== 0 || pointer !== null) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  action('press');
});
function finishPointer(event, type) {
  if (event.pointerId !== pointer) return;
  pointer = null;
  if (keyboard === null) action(type);
}
canvas.addEventListener('pointerup', event => finishPointer(event, 'release'));
canvas.addEventListener('pointercancel', event => finishPointer(event, 'cancel'));
canvas.addEventListener('lostpointercapture', event => finishPointer(event, 'cancel'));
canvas.addEventListener('contextmenu', event => event.preventDefault());

const driftCodes = ['Space', 'ArrowUp', 'ShiftLeft', 'ShiftRight'];
window.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (race.phase === 'playing') action('pause');
    else if (race.phase === 'paused') action('resume');
  }
  if (race.phase !== 'playing' || !driftCodes.includes(event.code)) return;
  if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
  event.preventDefault();
  if (keyboard !== null) return;
  audio.unlock();
  keyboard = event.code;
  action('press');
});
window.addEventListener('keyup', event => {
  if (event.code !== keyboard) return;
  event.preventDefault();
  keyboard = null;
  if (pointer === null) action('release');
});
function pauseOnLeave() {
  if (race.phase === 'playing') action('pause');
}
window.addEventListener('blur', pauseOnLeave);
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseOnLeave(); });

let last;
function frame(now) {
  const dt = last === undefined ? 0 : clamp((now - last) / 1000, 0, 1 / 30);
  last = now;
  const phase = race.phase;
  race.step(dt);
  if (race.phase !== phase) updatePanels();
  const events = race.events.splice(0);
  renderer.render(race, dt, events);
  audio.update(race, events);
  if (race.phase === 'playing') updateHud();
  requestAnimationFrame(frame);
}

updatePanels();
requestAnimationFrame(frame);
bootstrapGameSdk('drift-speed-circuit');
